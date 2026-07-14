/**
 * Offline audio mixdown for export: the exact same scheduling logic as live
 * playback (AudioEngine), rendered sample-accurately by an OfflineAudioContext.
 * Workers can't run AudioContexts — this is the one export stage that lives on
 * the main thread; the rendered PCM transfers (zero-copy) into export.worker.
 */
import { projectDurationUs, type Project } from '@ave/core-timeline';
import { readFileBlob } from '@ave/storage';

const SAMPLE_RATE = 48000;

export interface MixedAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export async function renderTimelineAudio(project: Project): Promise<MixedAudio | null> {
  const durationUs = projectDurationUs(project);
  if (durationUs === 0) return null;

  const lengthFrames = Math.ceil((durationUs / 1_000_000) * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(2, lengthFrames, SAMPLE_RATE);

  // Decode each referenced asset once.
  const buffers = new Map<string, AudioBuffer>();
  let hasAnyAudio = false;

  for (const track of project.timeline.tracks) {
    if (track.muted || (track.kind !== 'video' && track.kind !== 'audio')) continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'media' || clip.audio.muted || clip.audio.gain <= 0) continue;
      const asset = project.assets[clip.assetId];
      if (!asset?.media.audio) continue;

      let buffer = buffers.get(asset.id);
      if (!buffer) {
        const blob = await readFileBlob(asset.opfs.original);
        if (!blob) continue;
        try {
          buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
          buffers.set(asset.id, buffer);
        } catch {
          continue;
        }
      }

      const speed = clip.speed.num / clip.speed.den;
      const whenS = clip.timelineInUs / 1_000_000;
      const offsetS = clip.sourceInUs / 1_000_000;
      const sourceDurationS = (clip.durationUs * speed) / 1_000_000;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = speed;

      const gain = ctx.createGain();
      gain.gain.value = clip.audio.gain;
      if (clip.audio.fadeInUs > 0) {
        gain.gain.setValueAtTime(0, whenS);
        gain.gain.linearRampToValueAtTime(clip.audio.gain, whenS + clip.audio.fadeInUs / 1_000_000);
      }
      if (clip.audio.fadeOutUs > 0) {
        const endS = whenS + clip.durationUs / 1_000_000;
        gain.gain.setValueAtTime(clip.audio.gain, endS - clip.audio.fadeOutUs / 1_000_000);
        gain.gain.linearRampToValueAtTime(0.0001, endS);
      }

      source.connect(gain).connect(ctx.destination);
      source.start(whenS, offsetS, sourceDurationS);
      hasAnyAudio = true;
    }
  }

  if (!hasAnyAudio) return null;

  const rendered = await ctx.startRendering();
  const left = rendered.getChannelData(0).slice();
  const right = (
    rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : rendered.getChannelData(0)
  ).slice();
  return { left, right, sampleRate: SAMPLE_RATE };
}
