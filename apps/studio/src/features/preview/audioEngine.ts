/**
 * AudioEngine — main-thread audio playback + the master clock (§1.3: audio is
 * the single clock authority; video slaves to it).
 *
 * MVP path: decodeAudioData of the whole source into an AudioBuffer (cached
 * per asset), clips scheduled as AudioBufferSourceNodes with gain envelopes.
 * Sources larger than the cap play silent (streamed AudioDecoder lane later).
 */
import type { Project } from '@ave/core-timeline';
import { readFileBlob } from '@ave/storage';

const MAX_DECODE_BYTES = 400 * 1024 * 1024;
const SCHEDULE_SAFETY_S = 0.06;

interface ScheduledNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private nodes: ScheduledNode[] = [];
  private epochCtxTime = 0;
  private epochPlayheadUs = 0;
  private playing = false;

  private ensureContext(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private bufferFor(assetId: string, path: string, byteSize: number): Promise<AudioBuffer | null> {
    let cached = this.buffers.get(assetId);
    if (!cached) {
      cached = (async () => {
        if (byteSize > MAX_DECODE_BYTES) {
          console.warn(`[audio] ${assetId} exceeds decode cap — playing silent`);
          return null;
        }
        const blob = await readFileBlob(path);
        if (!blob) return null;
        try {
          return await this.ensureContext().decodeAudioData(await blob.arrayBuffer());
        } catch {
          return null;
        }
      })();
      this.buffers.set(assetId, cached);
      // LRU cap: dozens of decoded clips would hold GBs of PCM.
      while (this.buffers.size > 12) {
        const oldest = this.buffers.keys().next().value;
        if (oldest === undefined) break;
        this.buffers.delete(oldest);
      }
    } else {
      // Refresh LRU position.
      this.buffers.delete(assetId);
      this.buffers.set(assetId, cached);
    }
    return cached;
  }

  /** Pre-decode audio for every asset so play() starts instantly. */
  warm(project: Project): void {
    for (const asset of Object.values(project.assets)) {
      if (asset.media.audio) void this.bufferFor(asset.id, asset.opfs.original, asset.byteSize);
    }
  }

  async play(project: Project, playheadUs: number): Promise<void> {
    const ctx = this.ensureContext();
    this.stopNodes();
    this.playing = true;

    const startCtxTime = ctx.currentTime + SCHEDULE_SAFETY_S;
    this.epochCtxTime = startCtxTime;
    this.epochPlayheadUs = playheadUs;

    for (const track of project.timeline.tracks) {
      if (track.muted || (track.kind !== 'video' && track.kind !== 'audio')) continue;
      for (const clip of track.clips) {
        if (clip.kind !== 'media' || clip.audio.muted || clip.audio.gain <= 0) continue;
        const clipEndUs = clip.timelineInUs + clip.durationUs;
        if (clipEndUs <= playheadUs) continue;
        const asset = project.assets[clip.assetId];
        if (!asset?.media.audio) continue;

        const buffer = await this.bufferFor(asset.id, asset.opfs.original, asset.byteSize);
        if (!buffer || !this.playing) continue;

        const speed = clip.speed.num / clip.speed.den;
        const skipTimelineUs = Math.max(0, playheadUs - clip.timelineInUs);
        const sourceOffsetS = (clip.sourceInUs + skipTimelineUs * speed) / 1_000_000;
        const remainingTimelineUs = clipEndUs - Math.max(playheadUs, clip.timelineInUs);
        const sourceDurationS = (remainingTimelineUs * speed) / 1_000_000;
        const when = startCtxTime + Math.max(0, clip.timelineInUs - playheadUs) / 1_000_000;

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = speed;

        const gain = ctx.createGain();
        gain.gain.value = clip.audio.gain;

        // Fade envelopes in context time.
        const fadeInEndUs = clip.timelineInUs + clip.audio.fadeInUs;
        if (clip.audio.fadeInUs > 0 && fadeInEndUs > playheadUs) {
          const fadeStart = startCtxTime + Math.max(0, clip.timelineInUs - playheadUs) / 1_000_000;
          const fadeEnd = startCtxTime + (fadeInEndUs - playheadUs) / 1_000_000;
          gain.gain.setValueAtTime(0, Math.max(fadeStart, startCtxTime));
          gain.gain.linearRampToValueAtTime(clip.audio.gain, fadeEnd);
        }
        const fadeOutStartUs = clipEndUs - clip.audio.fadeOutUs;
        if (clip.audio.fadeOutUs > 0 && fadeOutStartUs > playheadUs) {
          const fadeStart = startCtxTime + (fadeOutStartUs - playheadUs) / 1_000_000;
          const fadeEnd = startCtxTime + (clipEndUs - playheadUs) / 1_000_000;
          gain.gain.setValueAtTime(clip.audio.gain, fadeStart);
          gain.gain.linearRampToValueAtTime(0.0001, fadeEnd);
        }

        source.connect(gain).connect(ctx.destination);
        source.start(when, Math.max(0, sourceOffsetS), Math.max(0.01, sourceDurationS));
        this.nodes.push({ source, gain });
      }
    }
  }

  pause(): void {
    this.playing = false;
    this.stopNodes();
  }

  private stopNodes(): void {
    for (const { source, gain } of this.nodes) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
      gain.disconnect();
    }
    this.nodes = [];
  }

  /** Master-clock playhead (µs) — call only while playing. */
  playheadUs(): number {
    if (!this.ctx || !this.playing) return this.epochPlayheadUs;
    const elapsedS = this.ctx.currentTime - this.epochCtxTime;
    return Math.max(0, Math.round(this.epochPlayheadUs + elapsedS * 1_000_000));
  }

  get isReady(): boolean {
    return this.ctx !== null;
  }
}

export const audioEngine = new AudioEngine();
