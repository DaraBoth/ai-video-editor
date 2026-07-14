/**
 * Keep-ranges compiler — the inverse of silence cuts and the engine behind
 * "give me the best 30 seconds". Takes timeline-time ranges to KEEP, compiles
 * `timeline.deleteRange` commands for everything else (last-to-first so
 * positions stay valid), and validates each against the real reducer.
 */
import type { CommandEnvelope, CommandPayload } from './commands';
import { applyCommand } from './reducer';
import { projectDurationUs, type Project } from './schema';

export interface TimelineRange {
  startUs: number;
  endUs: number;
}

export interface KeepRangesPlan {
  commands: Array<{ type: 'timeline.deleteRange'; payload: CommandPayload<'timeline.deleteRange'> }>;
  removedUs: number;
  keptUs: number;
}

/** Sort, clamp to [0, duration], drop empties, merge overlaps/adjacencies. */
export function normalizeRanges(ranges: TimelineRange[], durationUs: number): TimelineRange[] {
  const clamped = ranges
    .map((r) => ({
      startUs: Math.max(0, Math.min(r.startUs, durationUs)),
      endUs: Math.max(0, Math.min(r.endUs, durationUs)),
    }))
    .filter((r) => r.endUs > r.startUs)
    .sort((a, b) => a.startUs - b.startUs);

  const merged: TimelineRange[] = [];
  for (const range of clamped) {
    const last = merged[merged.length - 1];
    if (last && range.startUs <= last.endUs) {
      last.endUs = Math.max(last.endUs, range.endUs);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

export function compileKeepRanges(project: Project, keep: TimelineRange[]): KeepRangesPlan {
  const durationUs = projectDurationUs(project);
  const keepRanges = normalizeRanges(keep, durationUs);
  if (keepRanges.length === 0) return { commands: [], removedUs: 0, keptUs: durationUs };

  // Complement: the gaps between keep ranges are what gets deleted.
  const gaps: TimelineRange[] = [];
  let cursor = 0;
  for (const range of keepRanges) {
    if (range.startUs > cursor) gaps.push({ startUs: cursor, endUs: range.startUs });
    cursor = range.endUs;
  }
  if (cursor < durationUs) gaps.push({ startUs: cursor, endUs: durationUs });

  // Last-to-first: earlier gap positions are unaffected by later deletions.
  gaps.sort((a, b) => b.startUs - a.startUs);

  let scratch = project;
  const plan: KeepRangesPlan = { commands: [], removedUs: 0, keptUs: 0 };
  let seq = 0;

  for (const gap of gaps) {
    const pending = {
      type: 'timeline.deleteRange' as const,
      payload: { startUs: gap.startUs, endUs: gap.endUs },
    };
    try {
      seq += 1;
      const envelope: CommandEnvelope = {
        id: `cmd_keep_scratch_${seq}`,
        type: pending.type,
        payload: pending.payload,
        origin: { kind: 'user' },
        baseVersion: scratch.version,
        ts: 0,
      };
      scratch = applyCommand(scratch, envelope);
      plan.commands.push(pending);
      plan.removedUs += gap.endUs - gap.startUs;
    } catch {
      // Degenerate gap (e.g. splits a clip below one frame) — skip it.
    }
  }

  plan.keptUs = durationUs - plan.removedUs;
  return plan;
}
