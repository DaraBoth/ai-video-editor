/**
 * Auto-captions: transcript words → caption groups → subtitle clips on the
 * captions track, mapped through each timeline clip that uses the asset
 * (asset time → timeline time, speed-aware). One dispatch batch = one undo.
 */
import {
  newId,
  type Clip,
  type MediaClip,
  type Project,
  type SubtitleClip,
} from '@ave/core-timeline';
import { groupWordsIntoCaptions, type TimedWord } from '@ave/ml';
import { useProject, type PendingCommand } from '../../stores/project';
import { loadTranscript } from '../analysis/analyze';

export const CAPTION_STYLE = {
  fontFamily: 'Inter',
  fontSizePx: 54,
  fill: '#ffffff',
  stroke: '#000000',
  strokeWidthPx: 5,
  position: 'bottom' as const,
  offsetYPx: 0,
  animation: 'karaoke',
};

function assetRangeToTimeline(
  clip: MediaClip,
  startUs: number,
  endUs: number,
): { startUs: number; endUs: number } | null {
  const speed = clip.speed.num / clip.speed.den;
  const sourceEndUs = clip.sourceInUs + Math.round(clip.durationUs * speed);
  const overlapStart = Math.max(startUs, clip.sourceInUs);
  const overlapEnd = Math.min(endUs, sourceEndUs);
  if (overlapEnd <= overlapStart) return null;
  return {
    startUs: clip.timelineInUs + Math.round((overlapStart - clip.sourceInUs) / speed),
    endUs: clip.timelineInUs + Math.round((overlapEnd - clip.sourceInUs) / speed),
  };
}

/**
 * Whisper emits sound annotations — "[inaudible]", "[Music]", "(wind
 * howling)", "(speaking in foreign language)" — as word tokens, sometimes
 * split across several ("(speaking", "in", "foreign", "language)"). Captions
 * should carry speech only.
 */
function stripAnnotations(words: TimedWord[]): TimedWord[] {
  const spoken: TimedWord[] = [];
  let insideTag = false;
  for (const word of words) {
    const text = word.text.trim();
    if (!insideTag && /^[[(]/.test(text)) {
      insideTag = !/[\])]$/.test(text); // single-token tag closes immediately
      continue;
    }
    if (insideTag) {
      if (/[\])]$/.test(text)) insideTag = false;
      continue;
    }
    spoken.push(word);
  }
  return spoken;
}

export async function generateCaptionsForAsset(assetId: string): Promise<number> {
  const project = useProject.getState().project;
  if (!project) return 0;

  const transcript = await loadTranscript(project.id, assetId);
  if (!transcript || transcript.words.length === 0) return 0;

  const subtitleTrack = project.timeline.tracks.find((t) => t.kind === 'subtitle');
  if (!subtitleTrack) return 0;

  const spokenWords = stripAnnotations(transcript.words as TimedWord[]);
  if (spokenWords.length === 0) return 0;
  const groups = groupWordsIntoCaptions(spokenWords);
  const mediaClips = project.timeline.tracks
    .filter((t) => t.kind === 'video')
    .flatMap((t) => t.clips)
    .filter((c): c is MediaClip => c.kind === 'media' && c.assetId === assetId);

  const newClips: SubtitleClip[] = [];
  for (const clip of mediaClips) {
    for (const group of groups) {
      const range = assetRangeToTimeline(clip, group.startUs, group.endUs);
      if (!range) continue;
      newClips.push({
        id: newId('clp'),
        kind: 'subtitle',
        timelineInUs: range.startUs,
        durationUs: Math.max(200_000, range.endUs - range.startUs),
        text: group.text,
        words: group.words.map((w) => ({ text: w.text, startUs: w.startUs, endUs: w.endUs })),
        style: { ...CAPTION_STYLE },
      });
    }
  }
  if (newClips.length === 0) return 0;

  // Avoid overlaps with existing subtitle clips AND among the new ones.
  const occupied: Array<{ start: number; end: number }> = subtitleTrack.clips.map((c) => ({
    start: c.timelineInUs,
    end: c.timelineInUs + c.durationUs,
  }));
  const insertable: Clip[] = [];
  for (const clip of newClips.sort((a, b) => a.timelineInUs - b.timelineInUs)) {
    const end = clip.timelineInUs + clip.durationUs;
    const collides = occupied.some((o) => clip.timelineInUs < o.end && end > o.start);
    if (collides) continue;
    occupied.push({ start: clip.timelineInUs, end });
    insertable.push(clip);
  }

  const commands: PendingCommand[] = insertable.map((clip) => ({
    type: 'clip.insert',
    payload: { trackId: subtitleTrack.id, clip },
  }));
  if (commands.length === 0) return 0;

  const ok = await useProject.getState().dispatch(`Auto captions (${commands.length})`, commands);
  return ok ? commands.length : 0;
}

export function projectHasAssetOnTimeline(project: Project, assetId: string): boolean {
  return project.timeline.tracks.some((t) =>
    t.clips.some((c) => c.kind === 'media' && c.assetId === assetId),
  );
}
