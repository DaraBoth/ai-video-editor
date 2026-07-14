import { describe, expect, it } from 'vitest';
import { applyCommand, applyCommands } from './reducer';
import { compileKeepRanges, normalizeRanges } from './keepRanges';
import {
  DEFAULT_TRANSFORM,
  projectDurationUs,
  type MediaClip,
  type Project,
  type SubtitleClip,
} from './schema';
import type { CommandEnvelope } from './commands';

function clip(id: string, inUs: number, durUs: number, sourceInUs = 0): MediaClip {
  return {
    id,
    kind: 'media',
    assetId: 'ast_1',
    timelineInUs: inUs,
    durationUs: durUs,
    sourceInUs,
    speed: { num: 1, den: 1 },
    transform: DEFAULT_TRANSFORM,
    effects: [],
    audio: { gain: 1, fadeInUs: 0, fadeOutUs: 0, muted: false },
  };
}

function subtitle(id: string, inUs: number, durUs: number): SubtitleClip {
  return {
    id,
    kind: 'subtitle',
    timelineInUs: inUs,
    durationUs: durUs,
    text: 'hello world',
    words: [
      { text: 'hello', startUs: 0, endUs: durUs / 2 },
      { text: 'world', startUs: durUs / 2, endUs: durUs },
    ],
    style: { fontFamily: 'Inter', fontSizePx: 48, fill: '#fff', position: 'bottom', offsetYPx: 0 },
  };
}

function makeProject(clips: MediaClip[], subs: SubtitleClip[] = []): Project {
  return {
    schemaVersion: 1,
    id: 'prj_1',
    name: 'Test',
    version: 0,
    settings: {
      width: 1080,
      height: 1920,
      fps: { num: 30, den: 1 },
      sampleRate: 48000,
      background: '#000000',
    },
    assets: {
      ast_1: {
        id: 'ast_1',
        kind: 'video',
        fileName: 'a.mp4',
        byteSize: 1000,
        hash: 'sha256:abc',
        opfs: { original: 'media/ast_1/original.mp4' },
        media: { durationUs: 600_000_000 },
        analysis: {},
      },
    },
    timeline: {
      tracks: [
        { id: 'trk_s1', kind: 'subtitle', name: 'Captions', muted: false, locked: false, clips: subs },
        { id: 'trk_v1', kind: 'video', name: 'V1', muted: false, locked: false, clips },
      ],
    },
  };
}

function envelope(project: Project, type: string, payload: unknown): CommandEnvelope {
  return {
    id: `cmd_${project.version}`,
    type,
    payload,
    origin: { kind: 'user' as const },
    baseVersion: project.version,
    ts: 0,
  } as CommandEnvelope;
}

describe('timeline.deleteRange', () => {
  it('cuts through the middle of a clip and closes the gap on ALL tracks', () => {
    const project = makeProject(
      [clip('clp_1', 0, 20_000_000)],
      [subtitle('sub_1', 2_000_000, 4_000_000), subtitle('sub_2', 12_000_000, 3_000_000)],
    );
    const next = applyCommand(
      project,
      envelope(project, 'timeline.deleteRange', { startUs: 5_000_000, endUs: 10_000_000 }),
    );

    expect(projectDurationUs(next)).toBe(15_000_000);
    const video = next.timeline.tracks[1]!.clips as MediaClip[];
    expect(video).toHaveLength(2);
    expect(video[0]).toMatchObject({ id: 'clp_1', timelineInUs: 0, durationUs: 5_000_000 });
    expect(video[1]).toMatchObject({
      timelineInUs: 5_000_000,
      durationUs: 10_000_000,
      sourceInUs: 10_000_000,
    });
    expect(video[1]!.id).not.toBe('clp_1'); // derived id for the right piece

    // Subtitle before the cut untouched; after the cut shifted by 5s.
    const subs = next.timeline.tracks[0]!.clips;
    expect(subs[0]).toMatchObject({ id: 'sub_1', timelineInUs: 2_000_000 });
    expect(subs[1]).toMatchObject({ id: 'sub_2', timelineInUs: 7_000_000 });
  });

  it('drops clips fully inside the cut and trims boundary overlaps', () => {
    const project = makeProject([
      clip('clp_1', 0, 5_000_000),
      clip('clp_2', 5_000_000, 5_000_000),
      clip('clp_3', 10_000_000, 5_000_000),
    ]);
    // Cut [4s, 11s): trims clp_1 tail, removes clp_2, trims clp_3 head.
    const next = applyCommand(
      project,
      envelope(project, 'timeline.deleteRange', { startUs: 4_000_000, endUs: 11_000_000 }),
    );
    const video = next.timeline.tracks[1]!.clips as MediaClip[];
    expect(video).toHaveLength(2);
    expect(video[0]).toMatchObject({ id: 'clp_1', durationUs: 4_000_000 });
    expect(video[1]).toMatchObject({
      id: 'clp_3',
      timelineInUs: 4_000_000,
      durationUs: 4_000_000,
      sourceInUs: 1_000_000,
    });
    expect(projectDurationUs(next)).toBe(8_000_000);
  });

  it('re-anchors word timings on split subtitles', () => {
    const project = makeProject([], [subtitle('sub_1', 0, 4_000_000)]);
    const next = applyCommand(
      project,
      envelope(project, 'timeline.deleteRange', { startUs: 1_000_000, endUs: 3_000_000 }),
    );
    const subs = next.timeline.tracks[0]!.clips as SubtitleClip[];
    expect(subs).toHaveLength(2);
    expect(subs[0]!.words).toEqual([{ text: 'hello', startUs: 0, endUs: 2_000_000 }]);
    expect(subs[1]!.words).toEqual([{ text: 'world', startUs: 0, endUs: 1_000_000 }]);
  });
});

describe('normalizeRanges', () => {
  it('clamps, sorts, merges overlapping and adjacent ranges', () => {
    expect(
      normalizeRanges(
        [
          { startUs: 8_000_000, endUs: 12_000_000 },
          { startUs: -5, endUs: 3_000_000 },
          { startUs: 2_000_000, endUs: 4_000_000 },
        ],
        10_000_000,
      ),
    ).toEqual([
      { startUs: 0, endUs: 4_000_000 },
      { startUs: 8_000_000, endUs: 10_000_000 },
    ]);
  });
});

describe('compileKeepRanges', () => {
  it('keeps two windows and removes everything else', () => {
    const project = makeProject([clip('clp_1', 0, 30_000_000)]);
    const plan = compileKeepRanges(project, [
      { startUs: 5_000_000, endUs: 10_000_000 },
      { startUs: 20_000_000, endUs: 25_000_000 },
    ]);
    expect(plan.keptUs).toBe(10_000_000);
    expect(plan.removedUs).toBe(20_000_000);

    const envelopes = plan.commands.map((c, i) => ({
      id: `cmd_${i}`,
      type: c.type,
      payload: c.payload,
      origin: { kind: 'user' as const },
      baseVersion: project.version + i,
      ts: 0,
    })) as CommandEnvelope[];
    const result = applyCommands(project, envelopes);
    expect(projectDurationUs(result)).toBe(10_000_000);

    // The kept content is source [5s,10s) followed by source [20s,25s).
    const video = result.timeline.tracks[1]!.clips as MediaClip[];
    expect(video[0]).toMatchObject({ timelineInUs: 0, sourceInUs: 5_000_000 });
    expect(video[1]).toMatchObject({ timelineInUs: 5_000_000, sourceInUs: 20_000_000 });
  });

  it('returns an empty plan when keeping everything', () => {
    const project = makeProject([clip('clp_1', 0, 10_000_000)]);
    const plan = compileKeepRanges(project, [{ startUs: 0, endUs: 10_000_000 }]);
    expect(plan.commands).toHaveLength(0);
    expect(plan.removedUs).toBe(0);
  });
});
