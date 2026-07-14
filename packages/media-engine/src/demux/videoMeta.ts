/**
 * Pure helpers for interpreting container metadata — unit-testable without a
 * browser or a real file.
 */
import type { Rational } from '@ave/core-timeline';

/** Common broadcast/web rates; estimates within 0.75% snap to the exact rational. */
const NOMINAL_RATES: Array<{ value: number; rational: Rational }> = [
  { value: 12, rational: { num: 12, den: 1 } },
  { value: 15, rational: { num: 15, den: 1 } },
  { value: 24000 / 1001, rational: { num: 24000, den: 1001 } },
  { value: 24, rational: { num: 24, den: 1 } },
  { value: 25, rational: { num: 25, den: 1 } },
  { value: 30000 / 1001, rational: { num: 30000, den: 1001 } },
  { value: 30, rational: { num: 30, den: 1 } },
  { value: 48, rational: { num: 48, den: 1 } },
  { value: 50, rational: { num: 50, den: 1 } },
  { value: 60000 / 1001, rational: { num: 60000, den: 1001 } },
  { value: 60, rational: { num: 60, den: 1 } },
  { value: 90, rational: { num: 90, den: 1 } },
  { value: 120, rational: { num: 120, den: 1 } },
];

export function snapNominalFps(estimate: number): Rational {
  if (!Number.isFinite(estimate) || estimate <= 0) return { num: 30, den: 1 };
  // Nearest candidate within tolerance — 29.97 and 30 are only 0.1% apart,
  // so first-match ordering would misclassify true-30 sources as NTSC.
  let best: { rational: Rational; distance: number } | null = null;
  for (const { value, rational } of NOMINAL_RATES) {
    const distance = Math.abs(estimate - value) / value;
    if (distance < 0.0075 && (best === null || distance < best.distance)) {
      best = { rational, distance };
    }
  }
  if (best) return best.rational;
  return { num: Math.round(estimate * 1000), den: 1000 };
}

/**
 * Rotation from the tkhd transformation matrix (16.16 fixed point).
 * [a b u; c d v; x y w] — rotation angle = atan2(b, a).
 */
export function rotationFromMatrix(matrix: ArrayLike<number> | undefined): 0 | 90 | 180 | 270 {
  if (!matrix || matrix.length < 5) return 0;
  const a = matrix[0]! / 65536;
  const b = matrix[1]! / 65536;
  const degrees = (Math.atan2(b, a) * 180) / Math.PI;
  const normalized = (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;
  return normalized as 0 | 90 | 180 | 270;
}

/** File extension → asset kind fallback when the browser gives no MIME type. */
export function detectAssetKind(
  mimeType: string,
  fileName: string,
): 'video' | 'audio' | 'image' | null {
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType.startsWith('image/')) return 'image';
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (['mp4', 'mov', 'm4v'].includes(ext)) return 'video';
  if (['m4a', 'aac'].includes(ext)) return 'audio';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image';
  return null;
}

export function sanitizedExtension(fileName: string, fallback: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return fallback; // no extension (or dotfile)
  const ext = fileName.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : fallback;
}
