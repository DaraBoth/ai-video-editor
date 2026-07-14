import { describe, expect, it } from 'vitest';
import { detectSilenceRanges, totalSilenceUs } from './silence';

const SR = 16000;

/** tone(1s) + silence(1s) + tone(1s) */
function makeSignal(pattern: Array<'tone' | 'silence'>, secondsEach = 1): Float32Array {
  const samples = new Float32Array(pattern.length * secondsEach * SR);
  pattern.forEach((kind, i) => {
    if (kind === 'tone') {
      const base = i * secondsEach * SR;
      for (let s = 0; s < secondsEach * SR; s += 1) {
        samples[base + s] = 0.5 * Math.sin((2 * Math.PI * 440 * s) / SR);
      }
    }
  });
  return samples;
}

describe('detectSilenceRanges', () => {
  it('finds a mid-file silence with edge padding', () => {
    const pcm = makeSignal(['tone', 'silence', 'tone']);
    const ranges = detectSilenceRanges(pcm, SR, { padMs: 100, minSilenceMs: 400 });
    expect(ranges).toHaveLength(1);
    const [range] = ranges;
    // Silence spans 1.0s–2.0s; padding pulls edges in by 100ms.
    expect(range!.startUs).toBeGreaterThanOrEqual(1_000_000);
    expect(range!.startUs).toBeLessThan(1_250_000);
    expect(range!.endUs).toBeGreaterThan(1_750_000);
    expect(range!.endUs).toBeLessThanOrEqual(2_000_000);
  });

  it('ignores silences shorter than the minimum', () => {
    // 200ms gap only.
    const pcm = new Float32Array(SR * 2.2);
    for (let s = 0; s < SR; s += 1) pcm[s] = 0.5 * Math.sin((2 * Math.PI * 440 * s) / SR);
    for (let s = SR * 1.2; s < SR * 2.2; s += 1)
      pcm[Math.floor(s)] = 0.5 * Math.sin((2 * Math.PI * 440 * s) / SR);
    const ranges = detectSilenceRanges(pcm, SR, { minSilenceMs: 500 });
    expect(ranges).toHaveLength(0);
  });

  it('handles fully silent and fully loud inputs', () => {
    expect(detectSilenceRanges(new Float32Array(SR), SR, { padMs: 0 })).toHaveLength(1);
    expect(detectSilenceRanges(makeSignal(['tone']), SR)).toHaveLength(0);
    expect(detectSilenceRanges(new Float32Array(0), SR)).toHaveLength(0);
  });

  it('sums total silence', () => {
    expect(
      totalSilenceUs([
        { startUs: 0, endUs: 500_000 },
        { startUs: 1_000_000, endUs: 1_250_000 },
      ]),
    ).toBe(750_000);
  });
});
