/**
 * 16 kHz mono PCM extraction (main thread): decodeAudioData resamples to the
 * OfflineAudioContext rate, channels are averaged to mono, and the result is
 * transferred (zero-copy) into ml.worker for Whisper + silence detection.
 */
import { readFileBlob } from '@ave/storage';

export const PCM_SAMPLE_RATE = 16000;

export async function extractPcm16kMono(opfsPath: string): Promise<Float32Array | null> {
  const blob = await readFileBlob(opfsPath);
  if (!blob) return null;

  try {
    const bytes = await blob.arrayBuffer();
    // A 1-frame context is enough for decodeAudioData; rendering isn't used.
    const ctx = new OfflineAudioContext(1, 1, PCM_SAMPLE_RATE);
    const buffer = await ctx.decodeAudioData(bytes);

    const length = buffer.length;
    const mono = new Float32Array(length);
    for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) mono[i]! += data[i]!;
    }
    if (buffer.numberOfChannels > 1) {
      const inv = 1 / buffer.numberOfChannels;
      for (let i = 0; i < length; i += 1) mono[i]! *= inv;
    }
    return mono;
  } catch {
    return null;
  }
}
