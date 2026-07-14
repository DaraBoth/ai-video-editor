/**
 * Keyframe thumbnail extraction — WebCodecs decode of sync samples only.
 * Each keyframe is independently decodable, so we decode → draw → close one
 * frame at a time: bounded memory, no decoder queue buildup (§5 risk #2).
 */
import type { VideoTrackProbe } from '../demux/mp4Demuxer';
import { keyframeAtOrBefore } from '../demux/mp4Demuxer';

export interface ThumbnailResult {
  /** Seconds label used in the OPFS filename. */
  second: number;
  blob: Blob;
}

const THUMB_WIDTH = 160;

function canvasFor(video: VideoTrackProbe): OffscreenCanvas {
  const rotated = video.rotation === 90 || video.rotation === 270;
  const srcW = rotated ? video.height : video.width;
  const srcH = rotated ? video.width : video.height;
  return new OffscreenCanvas(THUMB_WIDTH, Math.max(1, Math.round((THUMB_WIDTH * srcH) / srcW)));
}

function drawRotated(
  ctx: OffscreenCanvasRenderingContext2D,
  frame: VideoFrame,
  canvas: OffscreenCanvas,
  rotation: number,
): void {
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  const rotated = rotation === 90 || rotation === 270;
  const drawW = rotated ? canvas.height : canvas.width;
  const drawH = rotated ? canvas.width : canvas.height;
  ctx.drawImage(frame, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

/**
 * Decode one keyframe per target time and encode to WebP.
 * Returns [] when the codec can't be decoded here (caller falls back to a
 * placeholder tile — never a hard import failure).
 */
export async function extractThumbnails(
  blob: Blob,
  video: VideoTrackProbe,
  targetTimesUs: number[],
  onProgress?: (done: number, total: number) => void,
): Promise<ThumbnailResult[]> {
  if (typeof VideoDecoder === 'undefined') return [];

  const config: VideoDecoderConfig = {
    codec: video.codec,
    codedWidth: video.width,
    codedHeight: video.height,
  };
  if (video.description) config.description = video.description;

  try {
    const support = await VideoDecoder.isConfigSupported(config);
    if (!support.supported) return [];
  } catch {
    return [];
  }

  // Dedupe targets to distinct keyframes.
  const wanted = new Map<number, { tUs: number; offset: number; size: number }>();
  for (const tUs of targetTimesUs) {
    const kf = keyframeAtOrBefore(video.keyframes, tUs);
    if (kf) wanted.set(kf.offset, kf);
  }

  const canvas = canvasFor(video);
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const results: ThumbnailResult[] = [];
  let done = 0;

  for (const kf of [...wanted.values()].sort((a, b) => a.tUs - b.tUs)) {
    let frame: VideoFrame | null = null;
    try {
      frame = await decodeSingleKeyframe(blob, kf, config);
      if (frame) {
        drawRotated(ctx, frame, canvas, video.rotation);
        const webp = await canvas.convertToBlob({ type: 'image/webp', quality: 0.75 });
        results.push({ second: Math.floor(kf.tUs / 1_000_000), blob: webp });
      }
    } catch {
      // Skip the failed frame; remaining thumbs still render.
    } finally {
      frame?.close();
    }
    done += 1;
    onProgress?.(done, wanted.size);
  }

  return results;
}

async function decodeSingleKeyframe(
  blob: Blob,
  kf: { tUs: number; offset: number; size: number },
  config: VideoDecoderConfig,
): Promise<VideoFrame | null> {
  const data = await blob.slice(kf.offset, kf.offset + kf.size).arrayBuffer();

  return new Promise<VideoFrame | null>((resolve, reject) => {
    let output: VideoFrame | null = null;
    const decoder = new VideoDecoder({
      output: (frame) => {
        // Keep only the first output; close any extras immediately.
        if (output) frame.close();
        else output = frame;
      },
      error: (err) => reject(err),
    });
    decoder.configure(config);
    decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: kf.tUs, data }));
    decoder
      .flush()
      .then(() => {
        decoder.close();
        resolve(output);
      })
      .catch((err: unknown) => {
        try {
          decoder.close();
        } catch {
          /* already closed */
        }
        reject(err instanceof Error ? err : new Error(String(err)));
      });
  });
}
