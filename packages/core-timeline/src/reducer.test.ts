import { describe, expect, it } from 'vitest';
import { applyCommand, applyCommands, CommandError } from './reducer';
import { DEFAULT_TRANSFORM, type MediaClip, type Project } from './schema';
import type { CommandEnvelope, CommandType } from './commands';

function makeClip(
  id: string,
  inUs: number,
  durUs: number,
  overrides: Partial<MediaClip> = {},
): MediaClip {
  return {
    id,
    kind: 'media',
    assetId: 'ast_1',
    timelineInUs: inUs,
    durationUs: durUs,
    sourceInUs: 0,
    speed: { num: 1, den: 1 },
    transform: DEFAULT_TRANSFORM,
    effects: [],
    audio: { gain: 1, fadeInUs: 0, fadeOutUs: 0, muted: false },
    ...overrides,
  };
}

function makeProject(clips: MediaClip[] = []): Project {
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
        { id: 'trk_v1', kind: 'video', name: 'V1', muted: false, locked: false, clips },
        { id: 'trk_v2', kind: 'video', name: 'V2', muted: false, locked: false, clips: [] },
      ],
    },
  };
}

let commandCounter = 0;
function cmd(type: CommandType, payload: unknown, baseVersion: number): CommandEnvelope {
  commandCounter += 1;
  return {
    id: `cmd_${commandCounter}`,
    type,
    payload,
    origin: { kind: 'user' },
    baseVersion,
    ts: 0,
  } as CommandEnvelope;
}

describe('applyCommand', () => {
  it('rejects stale baseVersion', () => {
    const project = makeProject();
    expect(() => applyCommand(project, cmd('project.rename', { name: 'x' }, 99))).toThrow(
      CommandError,
    );
  });

  it('registers assets and bumps version', () => {
    const project = makeProject();
    const asset = { ...project.assets.ast_1!, id: 'ast_2' };
    const next = applyCommand(project, cmd('asset.register', { asset }, 0));
    expect(next.version).toBe(1);
    expect(next.assets.ast_2).toBeTruthy();
    expect(project.assets.ast_2).toBeUndefined(); // immutability
  });

  it('refuses to remove an asset still referenced by a clip', () => {
    const project = makeProject([makeClip('clp_1', 0, 5_000_000)]);
    expect(() => applyCommand(project, cmd('asset.remove', { assetId: 'ast_1' }, 0))).toThrow(
      /referenced by clip/,
    );
  });

  it('splits a clip preserving source continuity', () => {
    const project = makeProject([makeClip('clp_1', 0, 10_000_000, { sourceInUs: 2_000_000 })]);
    const next = applyCommand(
      project,
      cmd('clip.split', { clipId: 'clp_1', atTimelineUs: 4_000_000, newClipId: 'clp_2' }, 0),
    );
    const clips = next.timeline.tracks[0]!.clips as MediaClip[];
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ id: 'clp_1', timelineInUs: 0, durationUs: 4_000_000 });
    expect(clips[1]).toMatchObject({
      id: 'clp_2',
      timelineInUs: 4_000_000,
      durationUs: 6_000_000,
      sourceInUs: 6_000_000, // 2s original in-point + 4s consumed
    });
  });

  it('ripple-deletes and closes the gap', () => {
    const project = makeProject([
      makeClip('clp_1', 0, 5_000_000),
      makeClip('clp_2', 5_000_000, 3_000_000),
      makeClip('clp_3', 9_000_000, 2_000_000),
    ]);
    const next = applyCommand(project, cmd('clip.delete', { clipId: 'clp_2', ripple: true }, 0));
    const clips = next.timeline.tracks[0]!.clips;
    expect(clips.map((c) => [c.id, c.timelineInUs])).toEqual([
      ['clp_1', 0],
      ['clp_3', 6_000_000], // shifted left by 3s
    ]);
  });

  it('trims the start edge and advances sourceIn', () => {
    const project = makeProject([makeClip('clp_1', 1_000_000, 8_000_000, { sourceInUs: 500_000 })]);
    const next = applyCommand(
      project,
      cmd('clip.trim', { clipId: 'clp_1', edge: 'start', deltaUs: 2_000_000, ripple: false }, 0),
    );
    const clip = next.timeline.tracks[0]!.clips[0] as MediaClip;
    expect(clip.timelineInUs).toBe(3_000_000);
    expect(clip.durationUs).toBe(6_000_000);
    expect(clip.sourceInUs).toBe(2_500_000);
  });

  it('rejects moves that create overlaps', () => {
    const project = makeProject([
      makeClip('clp_1', 0, 5_000_000),
      makeClip('clp_2', 6_000_000, 3_000_000),
    ]);
    expect(() =>
      applyCommand(
        project,
        cmd('clip.move', { clipId: 'clp_2', toTrackId: 'trk_v1', toTimelineInUs: 2_000_000 }, 0),
      ),
    ).toThrow(/overlap/);
  });

  it('moves a clip across compatible tracks', () => {
    const project = makeProject([makeClip('clp_1', 0, 5_000_000)]);
    const next = applyCommand(
      project,
      cmd('clip.move', { clipId: 'clp_1', toTrackId: 'trk_v2', toTimelineInUs: 1_000_000 }, 0),
    );
    expect(next.timeline.tracks[0]!.clips).toHaveLength(0);
    expect(next.timeline.tracks[1]!.clips[0]).toMatchObject({
      id: 'clp_1',
      timelineInUs: 1_000_000,
    });
  });

  it('applies batches sequentially with consecutive versions', () => {
    const project = makeProject();
    const next = applyCommands(project, [
      cmd('project.rename', { name: 'A' }, 0),
      cmd('project.rename', { name: 'B' }, 1),
    ]);
    expect(next.version).toBe(2);
    expect(next.name).toBe('B');
  });
});
