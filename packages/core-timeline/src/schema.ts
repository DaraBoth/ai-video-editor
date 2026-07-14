/**
 * Zod schemas for the timeline document — the executable form of
 * ARCHITECTURE.md §3.2. Every persisted or AI-generated structure is validated
 * against these before it touches the store.
 */
import { z } from 'zod';
import { type Us } from './time';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** Integer microseconds ≥ 0 (WebCodecs-aligned; no floats in the document). */
export const UsSchema = z.number().int().nonnegative();

export const RationalSchema = z.object({
  num: z.number().int().positive(),
  den: z.number().int().positive(),
});

export const EasingSchema = z.enum([
  'linear',
  'easeIn',
  'easeOut',
  'easeInOut',
  'easeInCubic',
  'easeOutCubic',
  'easeInOutCubic',
  'stepStart',
  'stepEnd',
]);

/** One uniform shape for every animatable parameter (§3.2). tUs is clip-relative. */
export function keyframeable<T extends z.ZodTypeAny>(value: T) {
  return z.union([
    z.object({ static: value }).strict(),
    z
      .object({
        keyframes: z
          .array(z.object({ tUs: UsSchema, value, easing: EasingSchema }).strict())
          .min(1),
      })
      .strict(),
  ]);
}

export const KeyframeableNumberSchema = keyframeable(z.number());

// ---------------------------------------------------------------------------
// Clip building blocks
// ---------------------------------------------------------------------------

export const CropSchema = z
  .object({
    l: z.number().min(0).max(1),
    t: z.number().min(0).max(1),
    r: z.number().min(0).max(1),
    b: z.number().min(0).max(1),
  })
  .strict();

export const TransformSchema = z
  .object({
    x: KeyframeableNumberSchema,
    y: KeyframeableNumberSchema,
    scale: KeyframeableNumberSchema,
    rotation: KeyframeableNumberSchema,
    opacity: KeyframeableNumberSchema,
    crop: keyframeable(CropSchema),
  })
  .strict();

export const DEFAULT_TRANSFORM = {
  x: { static: 0 },
  y: { static: 0 },
  scale: { static: 1 },
  rotation: { static: 0 },
  opacity: { static: 1 },
  crop: { static: { l: 0, t: 0, r: 0, b: 0 } },
} satisfies z.infer<typeof TransformSchema>;

export const EffectSchema = z
  .object({
    id: z.string(),
    /** Registry key resolved by the GPU effect graph (e.g. 'colorGrade', 'blur', 'lut'). */
    type: z.string().min(1),
    enabled: z.boolean(),
    params: z.record(KeyframeableNumberSchema),
  })
  .strict();

export const TransitionSchema = z
  .object({
    /** Registry key in the WGSL transition library (e.g. 'crossDissolve', 'wipeLeft'). */
    type: z.string().min(1),
    durationUs: UsSchema,
    params: z.record(z.union([z.number(), z.string(), z.boolean()])),
  })
  .strict();

export const ClipAudioSchema = z
  .object({
    gain: z.number().min(0),
    fadeInUs: UsSchema,
    fadeOutUs: UsSchema,
    muted: z.boolean(),
  })
  .strict();

export const WordTimingSchema = z
  .object({ text: z.string(), startUs: UsSchema, endUs: UsSchema })
  .strict();

export const SubtitleStyleSchema = z
  .object({
    fontFamily: z.string(),
    fontSizePx: z.number().positive(),
    fill: z.string(),
    stroke: z.string().optional(),
    strokeWidthPx: z.number().nonnegative().optional(),
    /** Vertical placement preset; fine positioning comes from offsetY. */
    position: z.enum(['bottom', 'center', 'top']),
    offsetYPx: z.number(),
    /** Kinetic preset key rendered by the caption engine (e.g. 'karaoke', 'wordPop'). */
    animation: z.string().optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Clips (discriminated by `kind`)
// ---------------------------------------------------------------------------

const clipBase = {
  id: z.string(),
  /** Start position on the timeline. */
  timelineInUs: UsSchema,
  /** Duration occupied on the timeline (post-speed for media clips). */
  durationUs: UsSchema.refine((v) => v > 0, 'clip duration must be > 0'),
};

/** Video/audio/image content referencing an imported or generated asset. */
export const MediaClipSchema = z
  .object({
    ...clipBase,
    kind: z.literal('media'),
    assetId: z.string(),
    /** In-point within the source asset. */
    sourceInUs: UsSchema,
    speed: RationalSchema,
    transform: TransformSchema,
    effects: z.array(EffectSchema),
    transitionIn: TransitionSchema.optional(),
    audio: ClipAudioSchema,
  })
  .strict();

export const SubtitleClipSchema = z
  .object({
    ...clipBase,
    kind: z.literal('subtitle'),
    text: z.string(),
    /** Word-level timings (clip-relative) for karaoke/kinetic rendering. */
    words: z.array(WordTimingSchema).optional(),
    style: SubtitleStyleSchema,
  })
  .strict();

/** Motion-graphics clip referencing a HyperFrames composition in OPFS. */
export const OverlayClipSchema = z
  .object({
    ...clipBase,
    kind: z.literal('overlay'),
    /** OPFS path of the composition HTML (linter-enforced capturable subset). */
    compositionPath: z.string(),
    /** Template parameter values substituted into the composition. */
    params: z.record(z.union([z.number(), z.string(), z.boolean()])),
    transform: TransformSchema,
  })
  .strict();

export const ClipSchema = z.discriminatedUnion('kind', [
  MediaClipSchema,
  SubtitleClipSchema,
  OverlayClipSchema,
]);

// ---------------------------------------------------------------------------
// Tracks & timeline
// ---------------------------------------------------------------------------

export const TrackKindSchema = z.enum(['video', 'audio', 'subtitle', 'overlay']);

/** Which clip kinds may live on which track kind. */
export const TRACK_ACCEPTS: Record<z.infer<typeof TrackKindSchema>, ReadonlyArray<string>> = {
  video: ['media'],
  audio: ['media'],
  subtitle: ['subtitle'],
  overlay: ['overlay', 'media'],
};

export const TrackSchema = z
  .object({
    id: z.string(),
    kind: TrackKindSchema,
    name: z.string(),
    muted: z.boolean(),
    locked: z.boolean(),
    clips: z.array(ClipSchema),
  })
  .strict()
  .superRefine((track, ctx) => {
    let previousEnd = -1;
    let previousStart = -1;
    track.clips.forEach((clip, i) => {
      if (!TRACK_ACCEPTS[track.kind].includes(clip.kind)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', i, 'kind'],
          message: `clip kind '${clip.kind}' not allowed on '${track.kind}' track`,
        });
      }
      if (clip.timelineInUs < previousStart) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', i, 'timelineInUs'],
          message: 'clips must be sorted by timelineInUs',
        });
      }
      if (clip.timelineInUs < previousEnd) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', i, 'timelineInUs'],
          message: 'clips on a track must not overlap',
        });
      }
      previousStart = clip.timelineInUs;
      previousEnd = clip.timelineInUs + clip.durationUs;
    });
  });

export const TimelineSchema = z
  .object({
    /** Ordered top → bottom for compositing. */
    tracks: z.array(TrackSchema),
  })
  .strict();

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export const AnalysisStatusSchema = z.enum(['none', 'queued', 'running', 'done', 'failed']);

export const AssetSchema = z
  .object({
    id: z.string(),
    kind: z.enum(['video', 'audio', 'image', 'generated']),
    fileName: z.string(),
    byteSize: z.number().int().nonnegative(),
    /** sha-256 of (first 1MB + last 1MB + byteLength) — import dedupe. */
    hash: z.string(),
    opfs: z
      .object({
        original: z.string(),
        proxy: z.string().optional(),
        poster: z.string().optional(),
      })
      .strict(),
    media: z
      .object({
        durationUs: UsSchema,
        video: z
          .object({
            codec: z.string(),
            width: z.number().int().positive(),
            height: z.number().int().positive(),
            fps: RationalSchema,
            rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
          })
          .strict()
          .optional(),
        audio: z
          .object({
            codec: z.string(),
            sampleRate: z.number().int().positive(),
            channels: z.number().int().positive(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    analysis: z.record(AnalysisStatusSchema),
    /** Present on kind='generated' (fal.ai lane): reproducibility of AI assets. */
    provenance: z
      .object({
        provider: z.string(),
        model: z.string(),
        prompt: z.string(),
        seed: z.number().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export const ProjectSettingsSchema = z
  .object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: RationalSchema,
    sampleRate: z.number().int().positive(),
    background: z.string(),
  })
  .strict();

export const ProjectSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string(),
    name: z.string(),
    /** Monotonic; equals the number of applied commands. */
    version: z.number().int().nonnegative(),
    settings: ProjectSettingsSchema,
    assets: z.record(AssetSchema),
    timeline: TimelineSchema,
  })
  .strict();

export type Rational = z.infer<typeof RationalSchema>;
export type Easing = z.infer<typeof EasingSchema>;
export type Transform = z.infer<typeof TransformSchema>;
export type Effect = z.infer<typeof EffectSchema>;
export type Transition = z.infer<typeof TransitionSchema>;
export type MediaClip = z.infer<typeof MediaClipSchema>;
export type SubtitleClip = z.infer<typeof SubtitleClipSchema>;
export type OverlayClip = z.infer<typeof OverlayClipSchema>;
export type Clip = z.infer<typeof ClipSchema>;
export type TrackKind = z.infer<typeof TrackKindSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type Timeline = z.infer<typeof TimelineSchema>;
export type Asset = z.infer<typeof AssetSchema>;
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;
export type Project = z.infer<typeof ProjectSchema>;

// ---------------------------------------------------------------------------
// Cross-entity invariants (beyond per-shape validation)
// ---------------------------------------------------------------------------

export interface InvariantIssue {
  path: string;
  message: string;
}

/** Checks references and source bounds that zod's local validation can't see. */
export function validateProjectInvariants(project: Project): InvariantIssue[] {
  const issues: InvariantIssue[] = [];
  const trackIds = new Set<string>();
  const clipIds = new Set<string>();

  project.timeline.tracks.forEach((track, ti) => {
    if (trackIds.has(track.id)) {
      issues.push({ path: `timeline.tracks[${ti}]`, message: `duplicate track id ${track.id}` });
    }
    trackIds.add(track.id);

    track.clips.forEach((clip, ci) => {
      const path = `timeline.tracks[${ti}].clips[${ci}]`;
      if (clipIds.has(clip.id)) {
        issues.push({ path, message: `duplicate clip id ${clip.id}` });
      }
      clipIds.add(clip.id);

      if (clip.kind === 'media') {
        const asset = project.assets[clip.assetId];
        if (!asset) {
          issues.push({ path, message: `dangling assetId ${clip.assetId}` });
          return;
        }
        // Timeline duration × speed = consumed source duration.
        const sourceSpanUs = Math.round((clip.durationUs * clip.speed.num) / clip.speed.den);
        if (clip.sourceInUs + sourceSpanUs > asset.media.durationUs) {
          issues.push({
            path,
            message: `clip reads past end of asset ${clip.assetId} (${clip.sourceInUs + sourceSpanUs} > ${asset.media.durationUs})`,
          });
        }
        if (clip.transitionIn && clip.transitionIn.durationUs > clip.durationUs) {
          issues.push({ path, message: 'transitionIn longer than the clip itself' });
        }
      }
    });
  });

  return issues;
}

/** Total timeline duration (derived — never stored, per §3.2). */
export function projectDurationUs(project: Project): Us {
  let end = 0;
  for (const track of project.timeline.tracks) {
    const last = track.clips.at(-1);
    if (last) end = Math.max(end, last.timelineInUs + last.durationUs);
  }
  return end;
}
