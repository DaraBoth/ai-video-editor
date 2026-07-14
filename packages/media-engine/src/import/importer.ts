/**
 * Import pipeline (worker-side): stream-copy → fingerprint → probe →
 * keyframe index → thumbnails → validated Asset (§2.2).
 * Raw bytes go File → OPFS in 16 MB chunks; memory stays constant for any size.
 */
import { AssetSchema, type Asset } from '@ave/core-timeline';
import {
  createStorageWriter,
  deleteEntry,
  getDirHandle,
  opfsPaths,
  readFileBlob,
  writeJson,
} from '@ave/storage';
import { probeMp4, type Mp4ProbeResult } from '../demux/mp4Demuxer';
import { detectAssetKind, sanitizedExtension } from '../demux/videoMeta';
import { extractThumbnails } from './thumbnails';

const COPY_CHUNK_BYTES = 16 * 1024 * 1024;
const FINGERPRINT_SLICE = 1024 * 1024;
const MAX_THUMBS = 8;

export type ImportPhase = 'copy' | 'probe' | 'thumbnails' | 'finalize' | 'done' | 'error';

export interface ImportJobEvent {
  jobId: string;
  assetId: string;
  fileName: string;
  phase: ImportPhase;
  /** 0–100 within the whole import. */
  pct: number;
  message?: string;
}

export interface ImportRequest {
  projectId: string;
  assetId: string;
  jobId: string;
  file: File;
}

/** sha-256 of (first 1 MB + last 1 MB + byteLength) — dedupe fingerprint (§2.2). */
async function fingerprint(file: File): Promise<string> {
  const head = await file.slice(0, Math.min(FINGERPRINT_SLICE, file.size)).arrayBuffer();
  const tail = await file.slice(Math.max(0, file.size - FINGERPRINT_SLICE)).arrayBuffer();
  const sizeBytes = new TextEncoder().encode(String(file.size));
  const merged = new Uint8Array(head.byteLength + tail.byteLength + sizeBytes.byteLength);
  merged.set(new Uint8Array(head), 0);
  merged.set(new Uint8Array(tail), head.byteLength);
  merged.set(sizeBytes, head.byteLength + tail.byteLength);
  const digest = await crypto.subtle.digest('SHA-256', merged);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `sha256:${hex}`;
}

async function streamCopy(
  file: File,
  destPath: string,
  onProgress: (pct: number) => void,
): Promise<void> {
  const writer = await createStorageWriter(destPath);
  try {
    let offset = 0;
    while (offset < file.size) {
      const end = Math.min(offset + COPY_CHUNK_BYTES, file.size);
      const chunk = await file.slice(offset, end).arrayBuffer();
      await writer.write(chunk);
      offset = end;
      onProgress(Math.round((offset / file.size) * 100));
    }
    await writer.close();
  } catch (err) {
    // Never leave a truncated copy behind — a partial video corrupts playback.
    await writer.abort().catch(() => undefined);
    throw err;
  }

  // Belt-and-braces: verify the copy is byte-complete (disk-full detection).
  const copied = await readFileBlob(destPath);
  if (!copied || copied.size !== file.size) {
    // A truncated copy must not linger — it would eat the remaining quota.
    await deleteEntry(destPath).catch(() => undefined);
    throw new Error(
      `copy verification failed: wrote ${copied?.size ?? 0} of ${file.size} bytes — storage is likely full`,
    );
  }
}

function thumbnailTargets(durationUs: number): number[] {
  const durationS = durationUs / 1_000_000;
  const count = Math.max(1, Math.min(MAX_THUMBS, Math.floor(durationS / 2)));
  const targets: number[] = [];
  for (let i = 0; i < count; i += 1) {
    targets.push(Math.round(((i + 0.5) / count) * durationUs));
  }
  return targets;
}

async function imageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const dims = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dims;
  } catch {
    return null;
  }
}

export async function runImport(
  request: ImportRequest,
  emit: (event: ImportJobEvent) => void,
): Promise<Asset> {
  const { projectId, assetId, jobId, file } = request;
  const progress = (phase: ImportPhase, pct: number, message?: string) =>
    emit({ jobId, assetId, fileName: file.name, phase, pct, message });

  const kind = detectAssetKind(file.type, file.name);
  if (!kind) {
    throw new Error(
      `unsupported file type '${file.type || file.name}' — MP4/MOV video, M4A audio, or PNG/JPEG/WebP images for now`,
    );
  }

  const ext = sanitizedExtension(file.name, kind === 'image' ? 'png' : 'mp4');
  const originalPath = opfsPaths.original(projectId, assetId, ext);

  // 1. Stream the bytes into OPFS (0–60% of the progress bar).
  progress('copy', 0);
  await streamCopy(file, originalPath, (pct) => progress('copy', Math.round(pct * 0.6)));

  // 2. Fingerprint + probe (60–75%).
  progress('probe', 62);
  const hash = await fingerprint(file);

  let probe: Mp4ProbeResult | null = null;
  let imageDims: { width: number; height: number } | null = null;
  if (kind === 'video' || kind === 'audio') {
    probe = await probeMp4(file);
    if (kind === 'video' && !probe.video) {
      throw new Error('no decodable video track found in container');
    }
  } else {
    imageDims = await imageDimensions(file);
  }
  progress('probe', 75);

  // 3. Keyframe index → index.json (used by the playback scheduler, Phase 4).
  if (probe?.video) {
    await writeJson(opfsPaths.sampleIndex(projectId, assetId), {
      trackId: probe.video.trackId,
      codec: probe.video.codec,
      keyframesUs: probe.video.keyframes.map((k) => k.tUs),
    });
  }

  // 4. Thumbnails (75–95%). Failure is cosmetic, never fatal.
  let posterPath: string | undefined;
  if (probe?.video) {
    await getDirHandle(opfsPaths.thumbsDir(projectId, assetId), { create: true });
    const thumbs = await extractThumbnails(
      file,
      probe.video,
      thumbnailTargets(probe.video.durationUs),
      (done, total) => progress('thumbnails', 75 + Math.round((done / total) * 20)),
    );
    for (const thumb of thumbs) {
      const path = opfsPaths.thumb(projectId, assetId, thumb.second);
      const writer = await createStorageWriter(path);
      await writer.write(await thumb.blob.arrayBuffer());
      await writer.close();
      posterPath ??= path;
    }
  }

  // 5. Assemble + validate the Asset document (95–100%).
  progress('finalize', 96);
  const asset: Asset = AssetSchema.parse({
    id: assetId,
    kind,
    fileName: file.name,
    byteSize: file.size,
    hash,
    opfs: { original: originalPath, ...(posterPath ? { poster: posterPath } : {}) },
    media: {
      durationUs: probe?.durationUs ?? 0,
      ...(probe?.video
        ? {
            video: {
              codec: probe.video.codec,
              width: probe.video.width,
              height: probe.video.height,
              fps: probe.video.fps,
              rotation: probe.video.rotation,
            },
          }
        : {}),
      ...(probe?.audio
        ? {
            audio: {
              codec: probe.audio.codec,
              sampleRate: probe.audio.sampleRate,
              channels: probe.audio.channels,
            },
          }
        : {}),
      ...(imageDims && kind === 'image'
        ? {
            video: {
              codec: 'image',
              width: imageDims.width,
              height: imageDims.height,
              fps: { num: 30, den: 1 },
              rotation: 0,
            },
          }
        : {}),
    },
    analysis: {},
  } satisfies Asset);

  progress('done', 100);
  return asset;
}
