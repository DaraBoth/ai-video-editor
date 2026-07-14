/**
 * Silence detection — windowed RMS with merge + padding. Pure function so it's
 * unit-testable; runs in ml.worker on the 16 kHz mono PCM lane.
 */

export interface SilenceRange {
  startUs: number;
  endUs: number;
}

export interface SilenceOptions {
  /** Windows quieter than this are silent. */
  thresholdDb?: number;
  /** Ignore silences shorter than this. */
  minSilenceMs?: number;
  /** Keep this much breathing room at each silence edge. */
  padMs?: number;
  windowMs?: number;
}

export function detectSilenceRanges(
  pcm: Float32Array,
  sampleRate: number,
  options: SilenceOptions = {},
): SilenceRange[] {
  const thresholdDb = options.thresholdDb ?? -38;
  const minSilenceMs = options.minSilenceMs ?? 500;
  const padMs = options.padMs ?? 120;
  const windowMs = options.windowMs ?? 20;

  const windowSize = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const windowCount = Math.floor(pcm.length / windowSize);
  if (windowCount === 0) return [];

  // 1. Mark silent windows.
  const silent = new Array<boolean>(windowCount);
  for (let w = 0; w < windowCount; w += 1) {
    let sum = 0;
    const base = w * windowSize;
    for (let i = 0; i < windowSize; i += 1) {
      const v = pcm[base + i]!;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / windowSize);
    const db = 20 * Math.log10(rms + 1e-12);
    silent[w] = db < thresholdDb;
  }

  // 2. Merge runs, filter by min duration, apply edge padding.
  const ranges: SilenceRange[] = [];
  const windowUs = windowMs * 1000;
  const padUs = padMs * 1000;
  const minSilenceUs = minSilenceMs * 1000;

  let runStart = -1;
  for (let w = 0; w <= windowCount; w += 1) {
    const isSilent = w < windowCount && silent[w]!;
    if (isSilent && runStart === -1) runStart = w;
    if (!isSilent && runStart !== -1) {
      const startUs = runStart * windowUs + padUs;
      const endUs = w * windowUs - padUs;
      if (endUs - startUs >= minSilenceUs) ranges.push({ startUs, endUs });
      runStart = -1;
    }
  }
  return ranges;
}

/** Total silent time — the headline number for the "remove pauses" suggestion. */
export function totalSilenceUs(ranges: SilenceRange[]): number {
  return ranges.reduce((sum, r) => sum + (r.endUs - r.startUs), 0);
}
