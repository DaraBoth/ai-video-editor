import { describe, expect, it } from 'vitest';
import { applyCommands } from './reducer';
import { compileSilenceCuts } from './silenceCuts';
import { DEFAULT_TRANSFORM, projectDurationUs, type MediaClip, type Project } from './schema';
import type { CommandEnvelope } from './commands';

function makeProject(clips: MediaClip[]): Project {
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
        media: { durationUs: 60_000_000 },
        analysis: {},
      },
    },
    timeline: {
      tracks: [{ id: 'trk_v1', kind: 'video', name: 'V1', muted: false, locked: false, clips }],
    },
  };
}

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

let seq = 0;
function toEnvelopes(project: Project, commands: Array<{ type: string; payload: unknown }>) {
  return commands.map((c, i) => {
    seq += 1;
    return {
      id: `cmd_t${seq}`,
      type: c.type,
      payload: c.payload,
      origin: { kind: 'user' as const },
      baseVersion: project.version + i,
      ts: 0,
    } as CommandEnvelope;
  });
}

describe('compileSilenceCuts', () => {
  it('cuts a mid-clip silence with split/split/ripple-delete', () => {
    const project = makeProject([clip('clp_1', 0, 20_000_000)]);
    const plan = compileSilenceCuts(project, 'ast_1', [{ startUs: 8_000_000, endUs: 10_000_000 }]);

    expect(plan.cutCount).toBe(1);
    expect(plan.removedUs).toBe(2_000_000);
    expect(plan.commands.map((c) => c.type)).toEqual(['clip.split', 'clip.split', 'clip.delete']);

    const result = applyCommands(project, toEnvelopes(project, plan.commands));
    expect(projectDurationUs(result)).toBe(18_000_000);
    // Two clips remain, seamlessly joined at 8s.
    const clips = result.timeline.tracks[0]!.clips as MediaClip[];
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ timelineInUs: 0, durationUs: 8_000_000, sourceInUs: 0 });
    expect(clips[1]).toMatchObject({
      timelineInUs: 8_000_000,
      durationUs: 10_000_000,
      sourceInUs: 10_000_000,
    });
  });

  it('removes multiple silences and keeps positions consistent (reverse order)', () => {
    const project = makeProject([clip('clp_1', 0, 30_000_000)]);
    const plan = compileSilenceCuts(project, 'ast_1', [
      { startUs: 5_000_000, endUs: 6_000_000 },
      { startUs: 20_000_000, endUs: 22_000_000 },
    ]);
    expect(plan.cutCount).toBe(2);
    const result = applyCommands(project, toEnvelopes(project, plan.commands));
    expect(projectDurationUs(result)).toBe(27_000_000);
  });

  it('handles silences touching clip edges with fewer commands', () => {
    const project = makeProject([clip('clp_1', 0, 10_000_000)]);
    const startPlan = compileSilenceCuts(project, 'ast_1', [{ startUs: 0, endUs: 1_500_000 }]);
    expect(startPlan.commands.map((c) => c.type)).toEqual(['clip.split', 'clip.delete']);

    const endPlan = compileSilenceCuts(project, 'ast_1', [
      { startUs: 8_500_000, endUs: 10_000_000 },
    ]);
    expect(endPlan.commands.map((c) => c.type)).toEqual(['clip.split', 'clip.delete']);

    const applied = applyCommands(project, toEnvelopes(project, startPlan.commands));
    expect(projectDurationUs(applied)).toBe(8_500_000);
  });

  it('respects sourceInUs offsets and clip trims', () => {
    // Clip shows asset time [10s, 25s]; silence at asset [12s, 13s] → timeline [2s, 3s].
    const project = makeProject([clip('clp_1', 0, 15_000_000, 10_000_000)]);
    const plan = compileSilenceCuts(project, 'ast_1', [{ startUs: 12_000_000, endUs: 13_000_000 }]);
    expect(plan.cutCount).toBe(1);
    const result = applyCommands(project, toEnvelopes(project, plan.commands));
    expect(projectDurationUs(result)).toBe(14_000_000);
  });

  it('skips silences shorter than the minimum cut', () => {
    const project = makeProject([clip('clp_1', 0, 10_000_000)]);
    const plan = compileSilenceCuts(project, 'ast_1', [{ startUs: 1_000_000, endUs: 1_200_000 }]);
    expect(plan.cutCount).toBe(0);
    expect(plan.commands).toHaveLength(0);
  });

  it('ignores silences outside any clip of the asset', () => {
    const project = makeProject([clip('clp_1', 0, 10_000_000, 0)]);
    // Clip covers asset [0s,10s]; silence at [40s,45s] maps nowhere.
    const plan = compileSilenceCuts(project, 'ast_1', [{ startUs: 40_000_000, endUs: 45_000_000 }]);
    expect(plan.cutCount).toBe(0);
  });
});
