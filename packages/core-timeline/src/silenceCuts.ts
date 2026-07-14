/**
 * Silence-cut compiler — deterministic, zero-LLM (§0 P0 "one-click silence
 * removal"). Maps asset-time silence ranges through every timeline clip using
 * the asset, then compiles split/split/ripple-delete command sequences.
 *
 * Correct-by-construction: each candidate command batch is validated by
 * running the real reducer against a scratch copy; a cut that fails validation
 * is skipped instead of corrupting the plan. Cuts are compiled last-to-first
 * so ripple shifts never invalidate earlier positions.
 */
import { newId, type IdFactoryOptions, createIdFactory } from './ids';
import { applyCommand } from './reducer';
import type { CommandEnvelope, CommandPayload, CommandType } from './commands';
import type { MediaClip, Project } from './schema';

export interface AssetTimeRange {
  startUs: number;
  endUs: number;
}

export interface PendingCut<T extends CommandType = CommandType> {
  type: T;
  payload: CommandPayload<T>;
}

export interface SilenceCutPlan {
  commands: PendingCut[];
  cutCount: number;
  removedUs: number;
}

interface TimelineCut {
  startUs: number;
  endUs: number;
}

/** Map an asset-time range into timeline time through one clip (speed-aware). */
function mapRangeThroughClip(clip: MediaClip, range: AssetTimeRange): TimelineCut | null {
  const speed = clip.speed.num / clip.speed.den;
  const sourceEndUs = clip.sourceInUs + Math.round(clip.durationUs * speed);
  const overlapStart = Math.max(range.startUs, clip.sourceInUs);
  const overlapEnd = Math.min(range.endUs, sourceEndUs);
  if (overlapEnd <= overlapStart) return null;
  return {
    startUs: clip.timelineInUs + Math.round((overlapStart - clip.sourceInUs) / speed),
    endUs: clip.timelineInUs + Math.round((overlapEnd - clip.sourceInUs) / speed),
  };
}

function scratchEnvelope(
  scratch: Project,
  cut: PendingCut,
  makeId: (prefix: 'cmd') => string,
): CommandEnvelope {
  return {
    id: makeId('cmd'),
    type: cut.type,
    payload: cut.payload,
    origin: { kind: 'user' },
    baseVersion: scratch.version,
    ts: 0,
  } as CommandEnvelope;
}

export function compileSilenceCuts(
  project: Project,
  assetId: string,
  silences: AssetTimeRange[],
  options: { minCutUs?: number; idFactory?: IdFactoryOptions } = {},
): SilenceCutPlan {
  const minCutUs = options.minCutUs ?? 350_000;
  const makeId = options.idFactory ? createIdFactory(options.idFactory) : newId;

  // 1. Project every silence through every video-track clip of this asset.
  const cuts: TimelineCut[] = [];
  for (const track of project.timeline.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'media' || clip.assetId !== assetId) continue;
      for (const silence of silences) {
        const mapped = mapRangeThroughClip(clip, silence);
        if (mapped && mapped.endUs - mapped.startUs >= minCutUs) cuts.push(mapped);
      }
    }
  }

  // 2. Last-to-first, simulate against a scratch document.
  cuts.sort((a, b) => b.startUs - a.startUs);

  let scratch = project;
  const commands: PendingCut[] = [];
  let removedUs = 0;
  let cutCount = 0;

  for (const cut of cuts) {
    const candidate = compileOneCut(scratch, cut, makeId);
    if (!candidate) continue;
    try {
      let next = scratch;
      const applied: PendingCut[] = [];
      for (const pending of candidate) {
        next = applyCommand(next, scratchEnvelope(next, pending, makeId));
        applied.push(pending);
      }
      scratch = next;
      commands.push(...applied);
      removedUs += cut.endUs - cut.startUs;
      cutCount += 1;
    } catch {
      // Overlap/bounds edge case — skip this cut, keep the plan valid.
    }
  }

  return { commands, cutCount, removedUs };
}

function compileOneCut(
  project: Project,
  cut: TimelineCut,
  makeId: (prefix: 'clp') => string,
): PendingCut[] | null {
  // Find the video clip containing the cut midpoint in the CURRENT scratch state.
  const midUs = Math.round((cut.startUs + cut.endUs) / 2);
  for (const track of project.timeline.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'media') continue;
      const clipStart = clip.timelineInUs;
      const clipEnd = clip.timelineInUs + clip.durationUs;
      if (midUs < clipStart || midUs >= clipEnd) continue;

      const s = Math.max(cut.startUs, clipStart);
      const e = Math.min(cut.endUs, clipEnd);
      const EDGE = 40_000; // treat cuts within 40ms of a clip edge as touching it
      const atStart = s <= clipStart + EDGE;
      const atEnd = e >= clipEnd - EDGE;

      if (atStart && atEnd) {
        return [{ type: 'clip.delete', payload: { clipId: clip.id, ripple: true } }];
      }
      if (atStart) {
        const rightId = makeId('clp');
        return [
          { type: 'clip.split', payload: { clipId: clip.id, atTimelineUs: e, newClipId: rightId } },
          { type: 'clip.delete', payload: { clipId: clip.id, ripple: true } },
        ];
      }
      if (atEnd) {
        const rightId = makeId('clp');
        return [
          { type: 'clip.split', payload: { clipId: clip.id, atTimelineUs: s, newClipId: rightId } },
          { type: 'clip.delete', payload: { clipId: rightId, ripple: true } },
        ];
      }
      const middleId = makeId('clp');
      const rightId = makeId('clp');
      return [
        { type: 'clip.split', payload: { clipId: clip.id, atTimelineUs: s, newClipId: middleId } },
        { type: 'clip.split', payload: { clipId: middleId, atTimelineUs: e, newClipId: rightId } },
        { type: 'clip.delete', payload: { clipId: middleId, ripple: true } },
      ];
    }
  }
  return null;
}
