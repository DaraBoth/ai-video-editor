import { describe, expect, it } from 'vitest';
import { groupWordsIntoCaptions, type TimedWord } from './captions';

function words(spec: Array<[string, number, number]>): TimedWord[] {
  return spec.map(([text, startMs, endMs]) => ({
    text,
    startUs: startMs * 1000,
    endUs: endMs * 1000,
  }));
}

describe('groupWordsIntoCaptions', () => {
  it('groups short phrases into one caption', () => {
    const groups = groupWordsIntoCaptions(
      words([
        ['hello', 0, 300],
        ['world', 350, 700],
      ]),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.text).toBe('hello world');
    expect(groups[0]!.words[1]).toMatchObject({ startUs: 350_000, endUs: 700_000 });
  });

  it('breaks on character budget', () => {
    const groups = groupWordsIntoCaptions(
      words([
        ['supercalifragilistic', 0, 400],
        ['expialidocious', 450, 900],
        ['again', 950, 1200],
      ]),
      { maxChars: 24 },
    );
    expect(groups.length).toBeGreaterThanOrEqual(2);
  });

  it('breaks on long pauses', () => {
    const groups = groupWordsIntoCaptions(
      words([
        ['first', 0, 300],
        ['second', 2000, 2300], // 1.7s gap
      ]),
      { maxGapUs: 700_000 },
    );
    expect(groups).toHaveLength(2);
  });

  it('breaks after sentence-ending punctuation', () => {
    const groups = groupWordsIntoCaptions(
      words([
        ['Done.', 0, 300],
        ['Next', 350, 600],
      ]),
    );
    expect(groups).toHaveLength(2);
    expect(groups[0]!.text).toBe('Done.');
  });

  it('clamps overlapping neighbours and enforces min duration', () => {
    const groups = groupWordsIntoCaptions(
      words([
        ['a.', 0, 100],
        ['b', 150, 250],
      ]),
      { minDurationUs: 400_000 },
    );
    expect(groups).toHaveLength(2);
    expect(groups[0]!.endUs).toBeLessThanOrEqual(groups[1]!.startUs);
  });

  it('skips empty tokens', () => {
    const groups = groupWordsIntoCaptions(
      words([
        ['  ', 0, 100],
        ['ok', 150, 400],
      ]),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.text).toBe('ok');
  });
});
