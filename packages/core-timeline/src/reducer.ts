/**
 * The deterministic reducer — the ONLY code that mutates a Project (§3.3).
 * Pure function: integer time math, no clocks, no randomness. Immutable
 * updates (structural sharing). `reduce(snapshot, ops.log)` reproduces the
 * exact document state, always.
 */
import { CommandPayloadSchemas, type CommandEnvelope } from './commands';
import { AssetSchema, type Clip, type MediaClip, type Project, type Track } from './schema';

export class CommandError extends Error {
  constructor(
    message: string,
    readonly commandId?: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

function bump(project: Project): Project {
  return { ...project, version: project.version + 1 };
}

interface ClipLocation {
  track: Track;
  trackIndex: number;
  clip: Clip;
  clipIndex: number;
}

function findClip(project: Project, clipId: string): ClipLocation {
  for (let ti = 0; ti < project.timeline.tracks.length; ti += 1) {
    const track = project.timeline.tracks[ti]!;
    const ci = track.clips.findIndex((c) => c.id === clipId);
    if (ci !== -1) return { track, trackIndex: ti, clip: track.clips[ci]!, clipIndex: ci };
  }
  throw new CommandError(`clip not found: ${clipId}`);
}

function findTrackIndex(project: Project, trackId: string): number {
  const index = project.timeline.tracks.findIndex((t) => t.id === trackId);
  if (index === -1) throw new CommandError(`track not found: ${trackId}`);
  return index;
}

function replaceTrack(project: Project, trackIndex: number, track: Track): Project {
  const tracks = [...project.timeline.tracks];
  tracks[trackIndex] = track;
  return { ...project, timeline: { tracks } };
}

function sortClips(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.timelineInUs - b.timelineInUs);
}

function assertNoOverlap(track: Track): void {
  let end = -1;
  for (const clip of track.clips) {
    if (clip.timelineInUs < end) {
      throw new CommandError(`clips overlap on track ${track.id} at ${clip.timelineInUs}µs`);
    }
    end = clip.timelineInUs + clip.durationUs;
  }
}

function withClips(track: Track, clips: Clip[]): Track {
  const next = { ...track, clips: sortClips(clips) };
  assertNoOverlap(next);
  return next;
}

/** Shift every clip on a track that starts at/after `fromUs` by `deltaUs`. */
function rippleShift(track: Track, fromUs: number, deltaUs: number): Track {
  if (deltaUs === 0) return track;
  return withClips(
    track,
    track.clips.map((clip) =>
      clip.timelineInUs >= fromUs ? { ...clip, timelineInUs: clip.timelineInUs + deltaUs } : clip,
    ),
  );
}

/** Consumed source duration of a media clip (timeline duration × speed). */
export function sourceSpanUs(clip: MediaClip): number {
  return Math.round((clip.durationUs * clip.speed.num) / clip.speed.den);
}

export function applyCommand(project: Project, command: CommandEnvelope): Project {
  if (command.baseVersion !== project.version) {
    throw new CommandError(
      `stale command ${command.id}: baseVersion ${command.baseVersion} != project version ${project.version}`,
      command.id,
    );
  }

  switch (command.type) {
    case 'asset.register': {
      const { asset } = CommandPayloadSchemas['asset.register'].parse(command.payload);
      AssetSchema.parse(asset);
      if (project.assets[asset.id]) throw new CommandError(`asset already exists: ${asset.id}`);
      return bump({ ...project, assets: { ...project.assets, [asset.id]: asset } });
    }

    case 'asset.remove': {
      const { assetId } = CommandPayloadSchemas['asset.remove'].parse(command.payload);
      if (!project.assets[assetId]) throw new CommandError(`asset not found: ${assetId}`);
      for (const track of project.timeline.tracks) {
        for (const clip of track.clips) {
          if (clip.kind === 'media' && clip.assetId === assetId) {
            throw new CommandError(`asset ${assetId} is referenced by clip ${clip.id}`);
          }
        }
      }
      const assets = { ...project.assets };
      delete assets[assetId];
      return bump({ ...project, assets });
    }

    case 'asset.setAnalysis': {
      const { assetId, kind, status } = CommandPayloadSchemas['asset.setAnalysis'].parse(
        command.payload,
      );
      const asset = project.assets[assetId];
      if (!asset) throw new CommandError(`asset not found: ${assetId}`);
      return bump({
        ...project,
        assets: {
          ...project.assets,
          [assetId]: { ...asset, analysis: { ...asset.analysis, [kind]: status } },
        },
      });
    }

    case 'project.rename': {
      const { name } = CommandPayloadSchemas['project.rename'].parse(command.payload);
      return bump({ ...project, name });
    }

    case 'settings.update': {
      const { patch } = CommandPayloadSchemas['settings.update'].parse(command.payload);
      return bump({ ...project, settings: { ...project.settings, ...patch } });
    }

    case 'track.add': {
      const { track, index } = CommandPayloadSchemas['track.add'].parse(command.payload);
      if (project.timeline.tracks.some((t) => t.id === track.id)) {
        throw new CommandError(`track already exists: ${track.id}`);
      }
      const tracks = [...project.timeline.tracks];
      tracks.splice(Math.min(index, tracks.length), 0, {
        ...track,
        muted: false,
        locked: false,
        clips: [],
      });
      return bump({ ...project, timeline: { tracks } });
    }

    case 'track.remove': {
      const { trackId } = CommandPayloadSchemas['track.remove'].parse(command.payload);
      const index = findTrackIndex(project, trackId);
      const track = project.timeline.tracks[index]!;
      if (track.clips.length > 0) {
        throw new CommandError(`track ${trackId} is not empty (${track.clips.length} clips)`);
      }
      const tracks = project.timeline.tracks.filter((t) => t.id !== trackId);
      return bump({ ...project, timeline: { tracks } });
    }

    case 'track.reorder': {
      const { trackId, toIndex } = CommandPayloadSchemas['track.reorder'].parse(command.payload);
      const from = findTrackIndex(project, trackId);
      const tracks = [...project.timeline.tracks];
      const [moved] = tracks.splice(from, 1);
      tracks.splice(Math.min(toIndex, tracks.length), 0, moved!);
      return bump({ ...project, timeline: { tracks } });
    }

    case 'track.patch': {
      const { trackId, patch } = CommandPayloadSchemas['track.patch'].parse(command.payload);
      const index = findTrackIndex(project, trackId);
      const track = { ...project.timeline.tracks[index]!, ...patch };
      return bump(replaceTrack(project, index, track));
    }

    case 'clip.insert': {
      const { trackId, clip } = CommandPayloadSchemas['clip.insert'].parse(command.payload);
      const index = findTrackIndex(project, trackId);
      const track = project.timeline.tracks[index]!;
      if (project.timeline.tracks.some((t) => t.clips.some((c) => c.id === clip.id))) {
        throw new CommandError(`clip already exists: ${clip.id}`);
      }
      if (clip.kind === 'media' && !project.assets[clip.assetId]) {
        throw new CommandError(`clip references missing asset: ${clip.assetId}`);
      }
      return bump(replaceTrack(project, index, withClips(track, [...track.clips, clip])));
    }

    case 'clip.delete': {
      const { clipId, ripple } = CommandPayloadSchemas['clip.delete'].parse(command.payload);
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);
      let next = { ...track, clips: track.clips.filter((_, i) => i !== clipIndex) };
      if (ripple) next = rippleShift(next, clip.timelineInUs + clip.durationUs, -clip.durationUs);
      return bump(replaceTrack(project, trackIndex, next));
    }

    case 'clip.trim': {
      const { clipId, edge, deltaUs, ripple } = CommandPayloadSchemas['clip.trim'].parse(
        command.payload,
      );
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);

      let updated: Clip;
      if (edge === 'start') {
        // Moving the start edge right (+delta) trims content from the head.
        const newIn = clip.timelineInUs + deltaUs;
        const newDuration = clip.durationUs - deltaUs;
        if (newDuration <= 0) throw new CommandError('trim collapses clip to zero');
        if (newIn < 0) throw new CommandError('trim moves clip before 0');
        updated = { ...clip, timelineInUs: newIn, durationUs: newDuration };
        if (clip.kind === 'media') {
          const sourceDelta = Math.round((deltaUs * clip.speed.num) / clip.speed.den);
          const newSourceIn = clip.sourceInUs + sourceDelta;
          if (newSourceIn < 0) throw new CommandError('trim reads before source start');
          (updated as MediaClip).sourceInUs = newSourceIn;
        }
      } else {
        const newDuration = clip.durationUs + deltaUs;
        if (newDuration <= 0) throw new CommandError('trim collapses clip to zero');
        updated = { ...clip, durationUs: newDuration };
      }

      if (updated.kind === 'media') {
        const asset = project.assets[updated.assetId];
        if (asset && updated.sourceInUs + sourceSpanUs(updated) > asset.media.durationUs) {
          throw new CommandError('trim reads past end of source');
        }
      }

      const clips = [...track.clips];
      clips[clipIndex] = updated;
      let next = withClips(track, clips);
      if (ripple && edge === 'end') {
        next = rippleShift(next, clip.timelineInUs + clip.durationUs, deltaUs);
        // re-sort/validate after shift
        next = withClips(next, next.clips);
      }
      return bump(replaceTrack(project, trackIndex, next));
    }

    case 'clip.split': {
      const { clipId, atTimelineUs, newClipId } = CommandPayloadSchemas['clip.split'].parse(
        command.payload,
      );
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);
      const offset = atTimelineUs - clip.timelineInUs;
      if (offset <= 0 || offset >= clip.durationUs) {
        throw new CommandError(`split point ${atTimelineUs}µs outside clip ${clipId}`);
      }
      const left: Clip = { ...clip, durationUs: offset };
      let right: Clip = {
        ...clip,
        id: newClipId,
        timelineInUs: clip.timelineInUs + offset,
        durationUs: clip.durationUs - offset,
      };
      if (right.kind === 'media') {
        const sourceOffset = Math.round((offset * right.speed.num) / right.speed.den);
        right = { ...right, sourceInUs: right.sourceInUs + sourceOffset };
      }
      // Word timings are clip-relative: re-anchor for the right half.
      if (right.kind === 'subtitle' && right.words) {
        right = {
          ...right,
          words: right.words
            .filter((w) => w.endUs > offset)
            .map((w) => ({
              ...w,
              startUs: Math.max(0, w.startUs - offset),
              endUs: w.endUs - offset,
            })),
        };
      }
      const clips = [...track.clips];
      clips.splice(clipIndex, 1, left, right);
      return bump(replaceTrack(project, trackIndex, withClips(track, clips)));
    }

    case 'clip.move': {
      const { clipId, toTrackId, toTimelineInUs } = CommandPayloadSchemas['clip.move'].parse(
        command.payload,
      );
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);
      const toIndex = findTrackIndex(project, toTrackId);
      const moved = { ...clip, timelineInUs: toTimelineInUs };

      if (trackIndex === toIndex) {
        const clips = [...track.clips];
        clips[clipIndex] = moved;
        return bump(replaceTrack(project, trackIndex, withClips(track, clips)));
      }

      const fromTrack = { ...track, clips: track.clips.filter((_, i) => i !== clipIndex) };
      const toTrack = project.timeline.tracks[toIndex]!;
      if (toTrack.kind !== track.kind) {
        throw new CommandError(`cannot move ${track.kind} clip to ${toTrack.kind} track`);
      }
      let next = replaceTrack(project, trackIndex, fromTrack);
      next = replaceTrack(next, toIndex, withClips(toTrack, [...toTrack.clips, moved]));
      return bump(next);
    }

    case 'clip.setSpeed': {
      const { clipId, speed } = CommandPayloadSchemas['clip.setSpeed'].parse(command.payload);
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);
      if (clip.kind !== 'media') throw new CommandError('setSpeed only applies to media clips');
      const clips = [...track.clips];
      clips[clipIndex] = { ...clip, speed };
      return bump(replaceTrack(project, trackIndex, withClips(track, clips)));
    }

    case 'clip.setAudio': {
      const { clipId, patch } = CommandPayloadSchemas['clip.setAudio'].parse(command.payload);
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);
      if (clip.kind !== 'media') throw new CommandError('setAudio only applies to media clips');
      const clips = [...track.clips];
      clips[clipIndex] = { ...clip, audio: { ...clip.audio, ...patch } };
      return bump(replaceTrack(project, trackIndex, withClips(track, clips)));
    }

    case 'subtitle.setText': {
      const { clipId, text } = CommandPayloadSchemas['subtitle.setText'].parse(command.payload);
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);
      if (clip.kind !== 'subtitle') throw new CommandError('setText only applies to subtitles');
      const clips = [...track.clips];
      clips[clipIndex] = { ...clip, text };
      return bump(replaceTrack(project, trackIndex, withClips(track, clips)));
    }

    case 'subtitle.setStyle': {
      const { clipId, stylePatch } = CommandPayloadSchemas['subtitle.setStyle'].parse(
        command.payload,
      );
      const { track, trackIndex, clip, clipIndex } = findClip(project, clipId);
      if (clip.kind !== 'subtitle') throw new CommandError('setStyle only applies to subtitles');
      const clips = [...track.clips];
      clips[clipIndex] = { ...clip, style: { ...clip.style, ...stylePatch } };
      return bump(replaceTrack(project, trackIndex, withClips(track, clips)));
    }

    case 'timeline.deleteRange': {
      const { startUs, endUs } = CommandPayloadSchemas['timeline.deleteRange'].parse(
        command.payload,
      );
      const cutLenUs = endUs - startUs;

      const tracks = project.timeline.tracks.map((track) => {
        const clips: Clip[] = [];
        for (const clip of track.clips) {
          const clipStart = clip.timelineInUs;
          const clipEnd = clipStart + clip.durationUs;

          if (clipEnd <= startUs) {
            clips.push(clip); // entirely before the cut
            continue;
          }
          if (clipStart >= endUs) {
            clips.push({ ...clip, timelineInUs: clipStart - cutLenUs }); // shift left
            continue;
          }

          // Overlapping the cut: keep the left and/or right remainder.
          const leftDurUs = Math.max(0, startUs - clipStart);
          const rightDurUs = Math.max(0, clipEnd - endUs);

          if (leftDurUs > 0) {
            let left: Clip = { ...clip, durationUs: leftDurUs };
            if (left.kind === 'subtitle' && left.words) {
              left = { ...left, words: left.words.filter((w) => w.startUs < leftDurUs) };
            }
            clips.push(left);
          }
          if (rightDurUs > 0) {
            const consumedUs = endUs - clipStart; // clip-relative start of the right piece
            // Deterministic derived id — the reducer must not invent randomness.
            let right: Clip = {
              ...clip,
              id: leftDurUs > 0 ? `${clip.id}~r${startUs}` : clip.id,
              timelineInUs: startUs,
              durationUs: rightDurUs,
            };
            if (right.kind === 'media') {
              const sourceDelta = Math.round(
                (consumedUs * right.speed.num) / right.speed.den,
              );
              right = { ...right, sourceInUs: right.sourceInUs + sourceDelta };
            }
            if (right.kind === 'subtitle' && right.words) {
              right = {
                ...right,
                words: right.words
                  .filter((w) => w.endUs > consumedUs)
                  .map((w) => ({
                    ...w,
                    startUs: Math.max(0, w.startUs - consumedUs),
                    endUs: w.endUs - consumedUs,
                  })),
              };
            }
            clips.push(right);
          }
        }
        return withClips(track, clips);
      });

      return bump({ ...project, timeline: { tracks } });
    }

    case 'effect.add':
    case 'effect.remove':
    case 'effect.setParam':
    case 'effect.toggle':
    case 'transition.set':
    case 'transition.remove':
    case 'keyframe.set':
    case 'keyframe.remove':
      throw new CommandError(`command type not yet implemented: ${command.type}`, command.id);

    default: {
      const exhaustive: never = command.type;
      throw new CommandError(`unknown command type: ${String(exhaustive)}`);
    }
  }
}

export function applyCommands(project: Project, commands: CommandEnvelope[]): Project {
  return commands.reduce(applyCommand, project);
}
