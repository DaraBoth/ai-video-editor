/**
 * @ave/overlays — motion-graphics layer (HyperFrames composition format).
 *
 * Contract frozen in Phase 2; implementations arrive in Phase 8:
 *  - HyperFramesRenderer: @hyperframes/core seekable runtime for preview
 *  - Canvas capture path for export (linter-enforced capturable subset:
 *    Three.js / Lottie-canvas / GSAP-on-canvas — no arbitrary DOM)
 *  - Preview and export MUST share one rasterization path (WYSIWYG rule,
 *    ARCHITECTURE.md §4 overlays note).
 *
 * The kinetic-subtitle hot path does NOT go through this interface — it has a
 * dedicated Canvas2D/WebGPU text renderer (Phase 5/6).
 */
import { type Us } from '@ave/core-timeline';

export interface OverlayRenderer {
  /** Parse + mount a HyperFrames composition (HTML with data-* timing attrs). */
  load(compositionHtml: string, params: Record<string, string | number | boolean>): Promise<void>;
  /** Deterministically seek the composition clock. Clip-relative time. */
  seek(tUs: Us): Promise<void>;
  /** Rasterize the current frame for the compositor. Caller owns the bitmap. */
  renderFrame(): Promise<ImageBitmap>;
  readonly width: number;
  readonly height: number;
  dispose(): void;
}

export interface OverlayTemplate {
  /** OPFS path under projects/{id}/compositions/. */
  path: string;
  title: string;
  /** Parameters the composition exposes (substituted into data-param slots). */
  params: Array<{
    key: string;
    kind: 'string' | 'number' | 'boolean';
    default: string | number | boolean;
  }>;
}
