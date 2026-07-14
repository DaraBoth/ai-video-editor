/**
 * Caption line grouping — word timings → short punchy caption groups
 * (social-media style). Pure + unit-tested.
 */

export interface TimedWord {
  text: string;
  startUs: number;
  endUs: number;
}

export interface CaptionGroup {
  text: string;
  startUs: number;
  endUs: number;
  /** Word timings re-anchored relative to the group start (clip-relative). */
  words: TimedWord[];
}

export interface CaptionOptions {
  /** Line budget — shorts-style captions stay short. */
  maxChars?: number;
  maxDurationUs?: number;
  /** A pause longer than this forces a new caption. */
  maxGapUs?: number;
  minDurationUs?: number;
}

const SENTENCE_END = /[.!?…]$/;

export function groupWordsIntoCaptions(
  words: TimedWord[],
  options: CaptionOptions = {},
): CaptionGroup[] {
  const maxChars = options.maxChars ?? 28;
  const maxDurationUs = options.maxDurationUs ?? 2_600_000;
  const maxGapUs = options.maxGapUs ?? 700_000;
  const minDurationUs = options.minDurationUs ?? 400_000;

  const groups: CaptionGroup[] = [];
  let current: TimedWord[] = [];

  const flush = () => {
    if (current.length === 0) return;
    const startUs = current[0]!.startUs;
    const endUs = Math.max(current[current.length - 1]!.endUs, startUs + minDurationUs);
    groups.push({
      text: current.map((w) => w.text).join(' '),
      startUs,
      endUs,
      words: current.map((w) => ({
        text: w.text,
        startUs: w.startUs - startUs,
        endUs: w.endUs - startUs,
      })),
    });
    current = [];
  };

  for (const word of words) {
    const text = word.text.trim();
    if (!text) continue;
    const clean = { ...word, text };

    if (current.length > 0) {
      const first = current[0]!;
      const prev = current[current.length - 1]!;
      const chars = current.reduce((n, w) => n + w.text.length + 1, 0) + text.length;
      const gap = clean.startUs - prev.endUs;
      const duration = clean.endUs - first.startUs;
      const prevEndsSentence = SENTENCE_END.test(prev.text);

      if (chars > maxChars || duration > maxDurationUs || gap > maxGapUs || prevEndsSentence) {
        flush();
      }
    }
    current.push(clean);
  }
  flush();

  // Clamp overlapping neighbours (caption N must end before N+1 starts).
  for (let i = 0; i < groups.length - 1; i += 1) {
    const here = groups[i]!;
    const next = groups[i + 1]!;
    if (here.endUs > next.startUs) here.endUs = next.startUs;
  }
  return groups.filter((g) => g.endUs > g.startUs);
}
