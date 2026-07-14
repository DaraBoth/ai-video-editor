/**
 * Canvas compositor (render.worker). Draws the timeline's layer stack for a
 * given playhead: tracks bottom-up, media frames with transform (contain-fit ×
 * user scale/offset/rotation/opacity), then subtitles on top.
 *
 * Phase 4 ships the universally-compatible 2D path; the WebGPU effect graph
 * (WGSL grades/LUTs/transitions) upgrades this module without changing its
 * interface. Interpolation: linear between keyframes (easing curves later).
 */
import type { Clip, Project, SubtitleClip, Track } from '@ave/core-timeline';

type Keyframeable =
  { static: number } | { keyframes: Array<{ tUs: number; value: number; easing: string }> };

export function keyframeableValue(value: Keyframeable, clipTUs: number): number {
  if ('static' in value) return value.static;
  const frames = value.keyframes;
  if (frames.length === 0) return 0;
  if (clipTUs <= frames[0]!.tUs) return frames[0]!.value;
  const last = frames[frames.length - 1]!;
  if (clipTUs >= last.tUs) return last.value;
  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = frames[i]!;
    const b = frames[i + 1]!;
    if (clipTUs >= a.tUs && clipTUs <= b.tUs) {
      const span = b.tUs - a.tUs;
      const t = span === 0 ? 0 : (clipTUs - a.tUs) / span;
      return a.value + (b.value - a.value) * t;
    }
  }
  return last.value;
}

export function activeClipAt(track: Track, playheadUs: number): Clip | null {
  // Clips are sorted + non-overlapping (schema invariant): binary search.
  let lo = 0;
  let hi = track.clips.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const clip = track.clips[mid]!;
    if (playheadUs < clip.timelineInUs) hi = mid - 1;
    else if (playheadUs >= clip.timelineInUs + clip.durationUs) lo = mid + 1;
    else return clip;
  }
  return null;
}

export interface DrawableFrame {
  source: CanvasImageSource;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
}

export function drawMediaLayer(
  ctx: OffscreenCanvasRenderingContext2D,
  canvas: { width: number; height: number },
  frame: DrawableFrame,
  clip: Extract<Clip, { kind: 'media' | 'overlay' }>,
  playheadUs: number,
): void {
  const tUs = playheadUs - clip.timelineInUs;
  const transform = clip.transform;
  const opacity = keyframeableValue(transform.opacity as Keyframeable, tUs);
  if (opacity <= 0) return;

  const userScale = keyframeableValue(transform.scale as Keyframeable, tUs);
  const x = keyframeableValue(transform.x as Keyframeable, tUs);
  const y = keyframeableValue(transform.y as Keyframeable, tUs);
  const rotation = keyframeableValue(transform.rotation as Keyframeable, tUs);

  const rotated = frame.rotation === 90 || frame.rotation === 270;
  const naturalW = rotated ? frame.height : frame.width;
  const naturalH = rotated ? frame.width : frame.height;

  // Contain-fit into the project canvas, then apply the user transform.
  const fit = Math.min(canvas.width / naturalW, canvas.height / naturalH);
  const drawW = naturalW * fit * userScale;
  const drawH = naturalH * fit * userScale;

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, opacity));
  ctx.translate(canvas.width / 2 + x, canvas.height / 2 + y);
  ctx.rotate(((rotation + frame.rotation) * Math.PI) / 180);
  const srcRotated = frame.rotation === 90 || frame.rotation === 270;
  const w = srcRotated ? drawH : drawW;
  const h = srcRotated ? drawW : drawH;
  ctx.drawImage(frame.source, -w / 2, -h / 2, w, h);
  ctx.restore();
}

export function drawSubtitle(
  ctx: OffscreenCanvasRenderingContext2D,
  canvas: { width: number; height: number },
  clip: SubtitleClip,
  playheadUs: number,
): void {
  const style = clip.style;
  const scale = canvas.width / 1080; // styles are authored against 1080p width
  const fontSize = style.fontSizePx * scale;
  ctx.save();
  ctx.font = `600 ${fontSize}px ${style.fontFamily}, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const yBase =
    style.position === 'bottom'
      ? canvas.height - fontSize * 1.6
      : style.position === 'top'
        ? fontSize * 1.6
        : canvas.height / 2;
  const yPos = yBase + style.offsetYPx * scale;

  // Karaoke: highlight the active word when word timings exist.
  const tUs = playheadUs - clip.timelineInUs;
  const activeWord = clip.words?.find((w) => tUs >= w.startUs && tUs < w.endUs);

  const text = clip.text;
  const maxWidth = canvas.width * 0.9;

  const lines = wrapText(ctx, text, maxWidth);
  const lineHeight = fontSize * 1.25;
  const firstLineY = yPos - ((lines.length - 1) * lineHeight) / (style.position === 'top' ? 1 : 2);

  lines.forEach((line, i) => {
    const ly = firstLineY + i * lineHeight;
    if (style.stroke && (style.strokeWidthPx ?? 0) > 0) {
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = (style.strokeWidthPx ?? 2) * scale;
      ctx.lineJoin = 'round';
      ctx.strokeText(line, canvas.width / 2, ly, maxWidth);
    }
    ctx.fillStyle = style.fill;
    ctx.fillText(line, canvas.width / 2, ly, maxWidth);

    // Simple karaoke accent: re-fill the active word in accent color.
    if (activeWord && line.includes(activeWord.text)) {
      const before = line.slice(0, line.indexOf(activeWord.text));
      const lineWidth = ctx.measureText(line).width;
      const beforeWidth = ctx.measureText(before).width;
      const wordWidth = ctx.measureText(activeWord.text).width;
      const startX = canvas.width / 2 - lineWidth / 2 + beforeWidth + wordWidth / 2;
      ctx.fillStyle = '#ffd54a';
      ctx.fillText(activeWord.text, startX, ly);
    }
  });
  ctx.restore();
}

function wrapText(
  ctx: OffscreenCanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [''];
}

export function drawBackground(
  ctx: OffscreenCanvasRenderingContext2D,
  canvas: { width: number; height: number },
  project: Project,
): void {
  ctx.fillStyle = project.settings.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
