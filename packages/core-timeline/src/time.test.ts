import { describe, expect, it } from 'vitest';
import {
  formatTimecode,
  frameDurationUs,
  frameToUs,
  secondsToUs,
  snapUsToFrame,
  usToFrame,
  type Fps,
} from './time';

const NTSC_2997: Fps = { num: 30000, den: 1001 };
const EXACT_30: Fps = { num: 30, den: 1 };
const EXACT_60: Fps = { num: 60, den: 1 };

describe('frame/us conversions', () => {
  it('is exact for integer rates', () => {
    expect(frameToUs(0, EXACT_30)).toBe(0);
    expect(frameToUs(1, EXACT_30)).toBe(33_333);
    expect(frameToUs(30, EXACT_30)).toBe(1_000_000);
    expect(frameToUs(60, EXACT_60)).toBe(1_000_000);
  });

  it('roundtrips frame -> us -> frame for NTSC 29.97 across a long range', () => {
    // 2 hours of NTSC video, every 997th frame (prime stride hits varied remainders).
    const totalFrames = Math.floor(2 * 3600 * (30000 / 1001));
    for (let f = 0; f < totalFrames; f += 997) {
      expect(usToFrame(frameToUs(f, NTSC_2997), NTSC_2997)).toBe(f);
    }
  });

  it('maps any timestamp within a frame interval to that frame', () => {
    for (const f of [0, 1, 2, 100, 12345]) {
      const start = frameToUs(f, NTSC_2997);
      const nextStart = frameToUs(f + 1, NTSC_2997);
      expect(usToFrame(start, NTSC_2997)).toBe(f);
      expect(usToFrame(nextStart - 1, NTSC_2997)).toBe(f);
      expect(usToFrame(nextStart, NTSC_2997)).toBe(f + 1);
    }
  });

  it('snaps timestamps to exact frame starts', () => {
    const snapped = snapUsToFrame(secondsToUs(1.0001), EXACT_30);
    expect(snapped).toBe(1_000_000);
  });

  it('computes nominal frame duration', () => {
    expect(frameDurationUs(EXACT_30)).toBe(33_333);
    expect(frameDurationUs(NTSC_2997)).toBe(33_367);
  });

  it('rejects non-integer and negative inputs', () => {
    expect(() => frameToUs(1.5, EXACT_30)).toThrow(RangeError);
    expect(() => frameToUs(-1, EXACT_30)).toThrow(RangeError);
    expect(() => usToFrame(-5, EXACT_30)).toThrow(RangeError);
    expect(() => frameToUs(1, { num: 0, den: 1 })).toThrow(RangeError);
  });
});

describe('formatTimecode', () => {
  it('formats hours/minutes/seconds/millis', () => {
    expect(formatTimecode(0)).toBe('00:00:00.000');
    expect(formatTimecode(61_500_000)).toBe('00:01:01.500');
    expect(formatTimecode(3_723_004_000)).toBe('01:02:03.004');
    expect(formatTimecode(3_723_004_000, { withMillis: false })).toBe('01:02:03');
  });
});
