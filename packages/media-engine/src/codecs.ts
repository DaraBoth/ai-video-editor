/**
 * WebCodecs availability + per-codec probes (ARCHITECTURE.md §5 risk #4).
 * Every import runs these so unsupported sources are proxied instead of
 * failing mysteriously.
 */

export interface WebCodecsSupport {
  videoDecoder: boolean;
  videoEncoder: boolean;
  audioDecoder: boolean;
  audioEncoder: boolean;
}

export function probeWebCodecs(): WebCodecsSupport {
  return {
    videoDecoder: typeof VideoDecoder !== 'undefined',
    videoEncoder: typeof VideoEncoder !== 'undefined',
    audioDecoder: typeof AudioDecoder !== 'undefined',
    audioEncoder: typeof AudioEncoder !== 'undefined',
  };
}

/** Codec strings we probe at boot; per-asset probes use the asset's own string. */
export const PROBE_CODECS = {
  h264: 'avc1.640028', // High@4.0 — universal editing proxy target
  hevc: 'hvc1.1.6.L120.90',
  vp9: 'vp09.00.10.08',
  av1: 'av01.0.08M.08',
} as const;

export async function canDecodeVideo(codec: string): Promise<boolean> {
  if (typeof VideoDecoder === 'undefined') return false;
  try {
    const support = await VideoDecoder.isConfigSupported({
      codec,
      codedWidth: 1920,
      codedHeight: 1080,
    });
    return support.supported === true;
  } catch {
    return false;
  }
}

export async function canEncodeVideo(codec: string): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  try {
    const support = await VideoEncoder.isConfigSupported({
      codec,
      width: 1920,
      height: 1080,
      bitrate: 8_000_000,
      framerate: 30,
    });
    return support.supported === true;
  } catch {
    return false;
  }
}

export interface CodecMatrix {
  h264Decode: boolean;
  h264Encode: boolean;
  hevcDecode: boolean;
  vp9Decode: boolean;
  av1Decode: boolean;
}

export async function probeCodecMatrix(): Promise<CodecMatrix> {
  const [h264Decode, h264Encode, hevcDecode, vp9Decode, av1Decode] = await Promise.all([
    canDecodeVideo(PROBE_CODECS.h264),
    canEncodeVideo(PROBE_CODECS.h264),
    canDecodeVideo(PROBE_CODECS.hevc),
    canDecodeVideo(PROBE_CODECS.vp9),
    canDecodeVideo(PROBE_CODECS.av1),
  ]);
  return { h264Decode, h264Encode, hevcDecode, vp9Decode, av1Decode };
}
