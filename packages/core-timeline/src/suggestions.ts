/**
 * AI suggestion & edit-plan schemas (§3.4) — the human-approval contract.
 * Produced by the agent guild (Phase 7), rendered by the AI Review screen.
 * Frozen now because agents.worker and the review UI build against it.
 */
import { z } from 'zod';
import { CommandEnvelopeSchema } from './commands';
import { UsSchema } from './schema';

export const AgentNameSchema = z.enum(['director', 'editor', 'storyteller', 'social']);

export const SuggestionCategorySchema = z.enum([
  'cut-silence',
  'hook',
  'pacing',
  'broll',
  'subtitle',
  'reframe',
  'music',
  'thumbnail',
]);

export const EvidenceSchema = z
  .object({
    assetId: z.string(),
    rangeUs: z.tuple([UsSchema, UsSchema]),
    kind: z.enum(['transcript', 'silence', 'scene', 'motion']),
    quote: z.string().optional(),
  })
  .strict();

export const SuggestionSchema = z
  .object({
    id: z.string(),
    agent: AgentNameSchema,
    category: SuggestionCategorySchema,
    title: z.string(),
    reasoning: z.string(),
    confidence: z.number().min(0).max(100),
    impact: z
      .object({
        metric: z.enum(['retention', 'watch-time', 'engagement']),
        estimate: z.string(),
        basis: z.string(),
      })
      .strict(),
    evidence: z.array(EvidenceSchema),
    commands: z.array(CommandEnvelopeSchema),
    baseVersion: z.number().int().nonnegative(),
    status: z.enum(['proposed', 'applied', 'ignored', 'stale']),
    dependsOn: z.array(z.string()),
  })
  .strict();

export const EditPlanSchema = z
  .object({
    overallScore: z.number().min(0).max(100),
    dimensions: z
      .object({
        hook: z.number().min(0).max(100),
        pacing: z.number().min(0).max(100),
        clarity: z.number().min(0).max(100),
        visualVariety: z.number().min(0).max(100),
        audioQuality: z.number().min(0).max(100),
      })
      .strict(),
    summary: z.string(),
    suggestions: z.array(SuggestionSchema),
  })
  .strict();

/** Unified local-analysis annotation (§3.5): one shape for every analyzer. */
export const AnnotationSchema = z
  .object({
    type: z.enum(['silence', 'scene', 'speech', 'motion', 'hookWindow']),
    startUs: UsSchema,
    endUs: UsSchema,
    confidence: z.number().min(0).max(1),
    data: z.record(z.unknown()),
  })
  .strict();

export type AgentName = z.infer<typeof AgentNameSchema>;
export type SuggestionCategory = z.infer<typeof SuggestionCategorySchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type Suggestion = z.infer<typeof SuggestionSchema>;
export type EditPlan = z.infer<typeof EditPlanSchema>;
export type Annotation = z.infer<typeof AnnotationSchema>;
