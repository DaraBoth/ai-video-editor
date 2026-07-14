import { describe, expect, it } from 'vitest';
import {
  detectAssetKind,
  rotationFromMatrix,
  sanitizedExtension,
  snapNominalFps,
} from './videoMeta';

describe('snapNominalFps', () => {
  it('snaps near-NTSC estimates to exact rationals', () => {
    expect(snapNominalFps(29.9699)).toEqual({ num: 30000, den: 1001 });
    expect(snapNominalFps(23.978)).toEqual({ num: 24000, den: 1001 });
    expect(snapNominalFps(59.9401)).toEqual({ num: 60000, den: 1001 });
  });

  it('snaps exact integer rates', () => {
    expect(snapNominalFps(30.001)).toEqual({ num: 30, den: 1 });
    expect(snapNominalFps(25)).toEqual({ num: 25, den: 1 });
    expect(snapNominalFps(60.1)).toEqual({ num: 60, den: 1 });
  });

  it('falls back to a millifps rational for odd rates', () => {
    expect(snapNominalFps(17.3)).toEqual({ num: 17300, den: 1000 });
  });

  it('defaults degenerate estimates to 30', () => {
    expect(snapNominalFps(0)).toEqual({ num: 30, den: 1 });
    expect(snapNominalFps(Number.NaN)).toEqual({ num: 30, den: 1 });
  });
});

describe('rotationFromMatrix', () => {
  const FP = 65536; // 16.16 fixed point unity
  it('detects the identity as 0°', () => {
    expect(rotationFromMatrix([FP, 0, 0, 0, FP, 0, 0, 0, 0x40000000])).toBe(0);
  });
  it('detects 90° (portrait phone footage)', () => {
    expect(rotationFromMatrix([0, FP, 0, -FP, 0, 0, 0, 0, 0x40000000])).toBe(90);
  });
  it('detects 180°', () => {
    expect(rotationFromMatrix([-FP, 0, 0, 0, -FP, 0, 0, 0, 0x40000000])).toBe(180);
  });
  it('detects 270°', () => {
    expect(rotationFromMatrix([0, -FP, 0, FP, 0, 0, 0, 0, 0x40000000])).toBe(270);
  });
  it('returns 0 for missing matrices', () => {
    expect(rotationFromMatrix(undefined)).toBe(0);
  });
});

describe('detectAssetKind / sanitizedExtension', () => {
  it('prefers the MIME type', () => {
    expect(detectAssetKind('video/mp4', 'x.bin')).toBe('video');
    expect(detectAssetKind('image/png', 'x.bin')).toBe('image');
  });
  it('falls back to the extension', () => {
    expect(detectAssetKind('', 'clip.MOV')).toBe('video');
    expect(detectAssetKind('', 'song.m4a')).toBe('audio');
    expect(detectAssetKind('', 'unknown.xyz')).toBeNull();
  });
  it('sanitizes weird extensions', () => {
    expect(sanitizedExtension('a.MP4', 'bin')).toBe('mp4');
    expect(sanitizedExtension('noext', 'bin')).toBe('bin');
    expect(sanitizedExtension('weird.<>!', 'bin')).toBe('bin');
  });
});
