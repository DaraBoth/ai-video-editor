/**
 * Command envelopes — the ONLY mutation path for the project document (§3.3).
 * Manual edits, AI suggestions, and chat commands all compile to these.
 * The reducer arrives in Phase 5; the shapes are frozen now so the storage
 * layer (ops.log, Phase 3) and the suggestion compiler (Phase 7) build against
 * a stable contract.
 */
import { z } from 'zod';
import {
  ClipSchema,
  EffectSchema,
  ProjectSettingsSchema,
  AssetSchema,
  TrackKindSchema,
  TransitionSchema,
  UsSchema,
  KeyframeableNumberSchema,
  EasingSchema,
} from './schema';

export const CommandOriginSchema = z.union([
  z.object({ kind: z.literal('user') }).strict(),
  z
    .object({
      kind: z.literal('agent'),
      agent: z.enum(['director', 'editor', 'storyteller', 'social']),
      suggestionId: z.string(),
    })
    .strict(),
  z.object({ kind: z.literal('chat'), messageId: z.string() }).strict(),
]);

/** payload schemas per command type ------------------------------------- */

export const CommandPayloadSchemas = {
  'clip.insert': z.object({ trackId: z.string(), clip: ClipSchema }).strict(),
  'clip.delete': z.object({ clipId: z.string(), ripple: z.boolean() }).strict(),
  'clip.trim': z
    .object({
      clipId: z.string(),
      edge: z.enum(['start', 'end']),
      deltaUs: z.number().int(),
      ripple: z.boolean(),
    })
    .strict(),
  'clip.split': z
    .object({ clipId: z.string(), atTimelineUs: UsSchema, newClipId: z.string() })
    .strict(),
  'clip.move': z
    .object({ clipId: z.string(), toTrackId: z.string(), toTimelineInUs: UsSchema })
    .strict(),
  'clip.setSpeed': z
    .object({
      clipId: z.string(),
      speed: z.object({ num: z.number().int().positive(), den: z.number().int().positive() }),
    })
    .strict(),
  'clip.setAudio': z
    .object({
      clipId: z.string(),
      patch: z
        .object({
          gain: z.number().min(0).optional(),
          fadeInUs: UsSchema.optional(),
          fadeOutUs: UsSchema.optional(),
          muted: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  'track.add': z
    .object({
      track: z.object({ id: z.string(), kind: TrackKindSchema, name: z.string() }).strict(),
      index: z.number().int().nonnegative(),
    })
    .strict(),
  'track.remove': z.object({ trackId: z.string() }).strict(),
  'track.reorder': z
    .object({ trackId: z.string(), toIndex: z.number().int().nonnegative() })
    .strict(),
  'track.patch': z
    .object({
      trackId: z.string(),
      patch: z
        .object({
          name: z.string().optional(),
          muted: z.boolean().optional(),
          locked: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  'effect.add': z
    .object({ clipId: z.string(), effect: EffectSchema, index: z.number().int().nonnegative() })
    .strict(),
  'effect.remove': z.object({ clipId: z.string(), effectId: z.string() }).strict(),
  'effect.setParam': z
    .object({
      clipId: z.string(),
      effectId: z.string(),
      param: z.string(),
      value: KeyframeableNumberSchema,
    })
    .strict(),
  'effect.toggle': z
    .object({ clipId: z.string(), effectId: z.string(), enabled: z.boolean() })
    .strict(),
  'transition.set': z.object({ clipId: z.string(), transition: TransitionSchema }).strict(),
  'transition.remove': z.object({ clipId: z.string() }).strict(),
  'keyframe.set': z
    .object({
      clipId: z.string(),
      target: z.string(), // e.g. 'transform.scale' or 'effects.fx_1.exposure'
      tUs: UsSchema,
      value: z.number(),
      easing: EasingSchema,
    })
    .strict(),
  'keyframe.remove': z.object({ clipId: z.string(), target: z.string(), tUs: UsSchema }).strict(),
  'subtitle.setText': z.object({ clipId: z.string(), text: z.string() }).strict(),
  'subtitle.setStyle': z
    .object({ clipId: z.string(), stylePatch: z.record(z.union([z.string(), z.number()])) })
    .strict(),
  'asset.register': z.object({ asset: AssetSchema }).strict(),
  'asset.remove': z.object({ assetId: z.string() }).strict(),
  'asset.setAnalysis': z
    .object({
      assetId: z.string(),
      kind: z.string().min(1),
      status: z.enum(['none', 'queued', 'running', 'done', 'failed']),
    })
    .strict(),
  'settings.update': z.object({ patch: ProjectSettingsSchema.partial() }).strict(),
  'project.rename': z.object({ name: z.string().min(1) }).strict(),
  /** Atomic all-tracks ripple cut: remove [startUs, endUs) and close the gap
   *  on EVERY track — the only way bulk edits keep video/captions in sync. */
  'timeline.deleteRange': z
    .object({ startUs: UsSchema, endUs: UsSchema })
    .strict()
    .refine((r) => r.endUs > r.startUs, 'endUs must be after startUs'),
} as const;

export type CommandType = keyof typeof CommandPayloadSchemas;

export const COMMAND_TYPES = Object.keys(CommandPayloadSchemas) as CommandType[];

const commandTypeSchema = z.enum(
  Object.keys(CommandPayloadSchemas) as [CommandType, ...CommandType[]],
);

/** The envelope written to ops.log. `ts` is audit-only — never read in reduction. */
export const CommandEnvelopeSchema = z
  .object({
    id: z.string(),
    type: commandTypeSchema,
    payload: z.unknown(),
    origin: CommandOriginSchema,
    baseVersion: z.number().int().nonnegative(),
    ts: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((cmd, ctx) => {
    const payloadSchema = CommandPayloadSchemas[cmd.type];
    const result = payloadSchema.safeParse(cmd.payload);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ ...issue, path: ['payload', ...issue.path] });
      }
    }
  });

export type CommandOrigin = z.infer<typeof CommandOriginSchema>;
export type CommandEnvelope = z.infer<typeof CommandEnvelopeSchema>;
export type CommandPayload<T extends CommandType> = z.infer<(typeof CommandPayloadSchemas)[T]>;

/** A batch applied atomically = one undo step (e.g. an applied AI suggestion). */
export const CommandBatchSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    commands: z.array(CommandEnvelopeSchema).min(1),
  })
  .strict();

export type CommandBatch = z.infer<typeof CommandBatchSchema>;
