/**
 * Time math for the timeline document.
 *
 * All document time is INTEGER MICROSECONDS (`Us`), matching WebCodecs timestamps
 * (ARCHITECTURE.md §3.1). Frame rates are exact rationals. Frame/time conversions
 * use BigInt internally so 29.97fps (30000/1001) never accumulates float drift.
 */

/** Integer microseconds. Enforced by `assertUs` at API boundaries. */
export type Us = number;

/** Exact rational frame rate, e.g. NTSC 29.97 = { num: 30000, den: 1001 }. */
export interface Fps {
  num: number;
  den: number;
}

export const MICROS_PER_SECOND = 1_000_000;

export function assertUs(value: number, label = 'time'): Us {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer (µs), got ${value}`);
  }
  return value;
}

export function assertFps(fps: Fps): Fps {
  if (
    !Number.isSafeInteger(fps.num) ||
    fps.num <= 0 ||
    !Number.isSafeInteger(fps.den) ||
    fps.den <= 0
  ) {
    throw new RangeError(`fps must be a positive integer rational, got ${fps.num}/${fps.den}`);
  }
  return fps;
}

export function secondsToUs(seconds: number): Us {
  return Math.round(seconds * MICROS_PER_SECOND);
}

export function usToSeconds(us: Us): number {
  return us / MICROS_PER_SECOND;
}

/** Exact start time of frame `frame`: floor(frame * 1e6 * den / num). */
export function frameToUs(frame: number, fps: Fps): Us {
  assertFps(fps);
  if (!Number.isSafeInteger(frame) || frame < 0) {
    throw new RangeError(`frame must be a non-negative safe integer, got ${frame}`);
  }
  return Number((BigInt(frame) * 1_000_000n * BigInt(fps.den)) / BigInt(fps.num));
}

/**
 * The frame a timestamp belongs to: the largest f with frameToUs(f) <= us.
 * Closed-form candidate plus a one-step correction keeps it exact for all
 * rational rates (floor-division edge cases at non-integer frame durations).
 */
export function usToFrame(us: Us, fps: Fps): number {
  assertUs(us);
  assertFps(fps);
  let frame = Number((BigInt(us) * BigInt(fps.num)) / (1_000_000n * BigInt(fps.den)));
  while (frameToUs(frame + 1, fps) <= us) frame += 1;
  while (frame > 0 && frameToUs(frame, fps) > us) frame -= 1;
  return frame;
}

/** Snap a timestamp to the exact start of the frame it falls inside. */
export function snapUsToFrame(us: Us, fps: Fps): Us {
  return frameToUs(usToFrame(us, fps), fps);
}

/** Nominal duration of a single frame in µs (rounded — use frameToUs for exact sums). */
export function frameDurationUs(fps: Fps): Us {
  assertFps(fps);
  const num = BigInt(fps.num);
  return Number((1_000_000n * BigInt(fps.den) + num / 2n) / num);
}

/** HH:MM:SS.mmm — display formatting only, never document data. */
export function formatTimecode(us: Us, opts: { withMillis?: boolean } = {}): string {
  assertUs(us);
  const totalMs = Math.floor(us / 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const base = `${pad(h)}:${pad(m)}:${pad(s)}`;
  return opts.withMillis === false ? base : `${base}.${pad(ms, 3)}`;
}
