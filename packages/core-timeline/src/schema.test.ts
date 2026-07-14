import { describe, expect, it } from 'vitest';
import { CommandEnvelopeSchema } from './commands';
import {
  DEFAULT_TRANSFORM,
  ProjectSchema,
  projectDurationUs,
  validateProjectInvariants,
  type MediaClip,
  type Project,
} from './schema';

function makeClip(overrides: Partial<MediaClip> = {}): MediaClip {
  return {
    id: 'clp_1',
    kind: 'media',
    assetId: 'ast_1',
    timelineInUs: 0,
    durationUs: 5_000_000,
    sourceInUs: 0,
    speed: { num: 1, den: 1 },
    transform: DEFAULT_TRANSFORM,
    effects: [],
    audio: { gain: 1, fadeInUs: 0, fadeOutUs: 0, muted: false },
    ...overrides,
  };
}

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
        media: {
          durationUs: 60_000_000,
          video: {
            codec: 'avc1.640028',
            width: 1920,
            height: 1080,
            fps: { num: 30, den: 1 },
            rotation: 0,
          },
          audio: { codec: 'mp4a.40.2', sampleRate: 48000, channels: 2 },
        },
        analysis: {},
      },
    },
    timeline: {
      tracks: [{ id: 'trk_v1', kind: 'video', name: 'V1', muted: false, locked: false, clips }],
    },
  };
}

describe('ProjectSchema', () => {
  it('accepts a valid project', () => {
    const project = makeProject([makeClip()]);
    expect(ProjectSchema.parse(project)).toBeTruthy();
    expect(validateProjectInvariants(project)).toEqual([]);
    expect(projectDurationUs(project)).toBe(5_000_000);
  });

  it('rejects overlapping clips on one track', () => {
    const project = makeProject([
      makeClip(),
      makeClip({ id: 'clp_2', timelineInUs: 4_000_000 }), // overlaps clp_1 [0, 5s)
    ]);
    const result = ProjectSchema.safeParse(project);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes('overlap'))).toBe(true);
    }
  });

  it('rejects unsorted clips', () => {
    const project = makeProject([
      makeClip({ id: 'clp_2', timelineInUs: 10_000_000 }),
      makeClip({ id: 'clp_1', timelineInUs: 0 }),
    ]);
    expect(ProjectSchema.safeParse(project).success).toBe(false);
  });

  it('rejects subtitle clips on a video track', () => {
    const project = makeProject([]);
    project.timeline.tracks[0]!.clips.push({
      id: 'clp_s',
      kind: 'subtitle',
      timelineInUs: 0,
      durationUs: 1_000_000,
      text: 'hello',
      style: {
        fontFamily: 'Inter',
        fontSizePx: 48,
        fill: '#ffffff',
        position: 'bottom',
        offsetYPx: 0,
      },
    });
    expect(ProjectSchema.safeParse(project).success).toBe(false);
  });
});

describe('validateProjectInvariants', () => {
  it('flags dangling asset references', () => {
    const project = makeProject([makeClip({ assetId: 'ast_missing' })]);
    const issues = validateProjectInvariants(project);
    expect(issues.some((i) => i.message.includes('dangling assetId'))).toBe(true);
  });

  it('flags clips reading past the end of their source (speed-aware)', () => {
    // 40s of timeline at 2x speed consumes 80s of a 60s source.
    const project = makeProject([makeClip({ durationUs: 40_000_000, speed: { num: 2, den: 1 } })]);
    const issues = validateProjectInvariants(project);
    expect(issues.some((i) => i.message.includes('reads past end'))).toBe(true);
  });
});

describe('CommandEnvelopeSchema', () => {
  const base = {
    id: 'cmd_1',
    origin: { kind: 'user' } as const,
    baseVersion: 0,
    ts: 1_752_480_000_000,
  };

  it('accepts a valid trim command', () => {
    const result = CommandEnvelopeSchema.safeParse({
      ...base,
      type: 'clip.trim',
      payload: { clipId: 'clp_1', edge: 'end', deltaUs: -1_400_000, ripple: true },
    });
    expect(result.success).toBe(true);
  });

  it('rejects a payload that does not match the command type', () => {
    const result = CommandEnvelopeSchema.safeParse({
      ...base,
      type: 'clip.trim',
      payload: { clipId: 'clp_1' }, // missing edge/deltaUs/ripple
    });
    expect(result.success).toBe(false);
  });

  it('rejects unknown command types', () => {
    const result = CommandEnvelopeSchema.safeParse({
      ...base,
      type: 'clip.explode',
      payload: {},
    });
    expect(result.success).toBe(false);
  });
});
