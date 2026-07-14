# AI Video Editor — System Architecture (Phase 1 Blueprint)

> Status: **Approved-pending** · Version 1.1 · 2026-07-14
> Local-first, zero-upload, AI-assisted video editor running entirely in a browser tab.
> Raw media never leaves the machine. Only compact JSON (metadata, transcripts, timeline structures) reaches cloud models.
>
> **Scope (v1.1): personal single-user tool.** This replaces the owner's CapCut Pro subscription for
> social-media content (TikTok / Reels / Shorts / YouTube). No accounts, no auth, no billing, no
> multi-user or telemetry infrastructure — ever. API keys (OpenRouter, fal.ai) are entered in a local
> settings panel and stored locally. All engineering effort goes to editing efficiency and output quality.

---

## 0. Product Scope — CapCut-Parity Feature Matrix

The features that justify cancelling CapCut Pro, in build priority:

| Priority | Feature | CapCut equivalent | Our implementation |
|---|---|---|---|
| **P0** | Auto captions, word-accurate, styled presets | Auto captions (Pro) | Local Whisper (WebGPU) → subtitle track; canvas text renderer with karaoke/kinetic presets |
| **P0** | One-click silence & filler-word removal | "Remove pauses" | Local VAD/silence detection + transcript filler match → batched ripple-delete commands (undoable) |
| **P0** | Multi-track manual editing (trim/split/drag/ripple) | Core timeline | Command-driven timeline, §3 |
| **P0** | 9:16 / 1:1 / 16:9 project canvas + manual reframe | Aspect ratio + reframe | Project settings + clip transform (position/scale/crop keyframes) |
| **P0** | Platform export presets, no watermark, 1080p/4K | Export (Pro removes watermark) | Hardware `VideoEncoder` presets: TikTok/Reels/Shorts (9:16 1080×1920), YouTube (16:9), bitrate/fps tuned per platform |
| **P0** | Transitions & filters/LUTs | Effects library | WGSL shader library; port `@hyperframes/shader-transitions` (Apache 2.0) to WGSL |
| **P1** | AI review: hook strength, pacing, "best 30s" highlight cuts | (no CapCut equivalent — our edge) | Agent guild → suggestion pipeline, §3.4 |
| **P1** | Kinetic caption templates (word pop, highlight color, emoji) | Text templates | HyperFrames-style template gallery + canvas renderer |
| **P1** | Beat-synced cuts | Beat sync | Local onset/beat detection on music track → snap markers + auto-cut suggestion |
| **P1** | Speed ramps / curves | Speed curve | Rational `speed` per clip + keyframeable speed envelope |
| **P2** | AI B-roll / image generation | (CapCut stock library) | fal.ai lane → generated assets land in OPFS |
| **P2** | Auto-reframe with subject tracking | Auto reframe (Pro) | Face/subject detection (ONNX WebGPU) driving crop keyframes |
| **P2** | Background removal | BG remove (Pro) | Video matting model (RVM) via ONNX WebGPU — stretch goal |
| **P2** | Thumbnail suggestions | Cover editor | Agent picks candidate frames + fal.ai variants |

Running cost target: **≈ $0/month fixed**. Local compute does everything heavy; OpenRouter/fal.ai are
pay-per-use pennies, invoked only on explicit AI actions.

---

## 1. Web Pipeline Architecture (Threading Model)

### 1.1 Golden rule

**The main thread renders UI. Nothing else.** Every byte of media, every decoded frame, every ML inference, and every LLM orchestration step lives in a dedicated Web Worker. Pixels flow worker→worker via transferable `VideoFrame`s and `MessageChannel`s and are painted through an `OffscreenCanvas` — they never touch the main thread.

### 1.2 Worker topology

```
┌─────────────────────────── MAIN THREAD ────────────────────────────┐
│ React UI · Timeline canvas (virtualized) · Playback transport ctrl │
│ AudioContext + AudioWorklet (audio output — master clock)          │
└──────┬──────────────┬───────────────┬──────────────┬───────────────┘
       │ typed RPC    │ OffscreenCanvas│              │
┌──────▼─────┐ ┌──────▼──────┐ ┌──────▼──────┐ ┌─────▼──────┐
│ io.worker  │ │ render.     │ │ ml.worker   │ │ agents.    │
│ OPFS sync  │ │ worker      │ │ Whisper     │ │ worker     │
│ handles,   │ │ WebGPU      │ │ (Transform- │ │ agent      │
│ demux      │ │ compositor, │ │ ers.js,     │ │ guild,     │
│ (mp4box),  │ │ effects,    │ │ WebGPU      │ │ OpenRouter │
│ thumbnails,│ │ transitions │ │ backend),   │ │ + fal.ai   │
│ waveforms  │ │ (WGSL)      │ │ scene/     │ │ clients    │
└──────┬─────┘ └──────▲──────┘ │ silence det.│ └────────────┘
       │              │ frames │             │
┌──────▼─────┐        │(Message└─────────────┘
│ decode.    │────────┘ Channel,
│ worker ×N  │  transferable VideoFrames
│ WebCodecs  │
│ Video/Audio│  ┌──────────────┐  ┌──────────────┐
│ Decoder    │  │ ffmpeg.worker│  │ export.worker│
└────────────┘  │ wasm mux/    │  │ VideoEncoder │
                │ demux/remux  │  │ + mp4-muxer  │
                │ fallback only│  │ (offline     │
                └──────────────┘  │  render)     │
                                  └──────────────┘
```

| Worker | Responsibility | Key APIs |
|---|---|---|
| `io.worker` | OPFS reads/writes via `createSyncAccessHandle` (worker-only API), container demux via **mp4box.js**, sample-table/keyframe index extraction, thumbnail filmstrips, audio waveform peaks | OPFS, mp4box.js |
| `decode.worker` (pool, 1 per active video layer) | Chunk feeding → `VideoDecoder`/`AudioDecoder`, GOP-aware seeking, frame ring buffer | WebCodecs |
| `render.worker` | WebGPU compositor: layer stack → compute/fragment shaders (color grade, LUTs, transitions, transforms) → `OffscreenCanvas`. Owns the playback scheduler. | WebGPU, OffscreenCanvas |
| `ffmpeg.worker` | **Fallback lane only**: exotic container demux, remux of non-MSE-friendly sources, AAC encode fallback. Single-threaded build by default (no SAB dependency); MT build enabled when cross-origin isolated. | FFmpeg.wasm |
| `ml.worker` | Whisper transcription (Transformers.js, WebGPU backend → WASM fallback), silence detection (RMS/VAD over decoded PCM), scene-change detection (frame-difference compute shader, run in render.worker on request) | Transformers.js / ONNX Runtime Web |
| `agents.worker` | Agent-guild orchestration (custom lightweight orchestrator — HyperFrames is a composition format, not an orchestration framework), OpenRouter structured-output calls, fal.ai generation jobs, suggestion compilation → timeline commands | fetch |
| `export.worker` | Deterministic offline render loop: composite frame N → `VideoEncoder` (hardware) with `encodeQueueSize` backpressure → **mp4-muxer** (pure JS, no SAB). Audio mixdown → `AudioEncoder` (AAC) or ffmpeg fallback. | WebCodecs, mp4-muxer |

### 1.3 Inter-worker communication

- A thin **typed RPC layer** (`packages/workers-rpc`) — Comlink-style proxies generated from TypeScript interfaces, with explicit transferable lists. No stringly-typed `postMessage` anywhere.
- **Hot path (pixels):** `decode.worker → render.worker` over a dedicated `MessageChannel`; `VideoFrame` objects are transferred (zero-copy where the UA allows).
- **Audio:** decoded `AudioData` → PCM ring buffer. When cross-origin isolated, the ring buffer is a `SharedArrayBuffer` read by an `AudioWorkletProcessor` (glitch-free). Fallback: transferred `Float32Array` chunks with a slightly deeper buffer.
- **Clock:** `AudioContext.currentTime` is the master clock. Video slaves to audio. The render scheduler receives the clock via a tiny SAB (`Float64Array[1]`) or 60 Hz postMessage fallback.

### 1.4 Playback engine (pull-based)

1. UI issues `play(atUs)` → render.worker scheduler.
2. Scheduler computes the **active clip set** for the play cursor, instructs each decode worker: "keep me fed N frames ahead of time T" (N ≈ 6–12, adaptive).
3. Decode workers seek to nearest keyframe ≤ target (binary search over the stored keyframe index), decode-and-discard up to T, then stream frames.
4. Compositor picks, per vsync (`requestAnimationFrame` inside the worker via `OffscreenCanvas`), the newest frame with `timestamp ≤ clock` per layer, runs the effect graph, presents, and **closes consumed frames immediately**.
5. Seek = cancel in-flight, `decoder.flush()`, re-prime. Scrubbing uses the 720p **proxy** stream + keyframe-only decode for instant response.

### 1.5 Why FFmpeg.wasm is a fallback, not the engine

WebCodecs gives hardware decode/encode at native speed with zero wasm-heap pressure. FFmpeg.wasm lives inside a ≤4 GB wasm memory and burns CPU. So: **WebCodecs does all decode/encode; mp4box.js does MP4/MOV demux; mp4-muxer does MP4 mux. FFmpeg.wasm is invoked only for**: exotic containers (MKV, AVI, MPEG-TS), remuxing unsupported codec/container combos into an MP4 proxy lane, and audio codec edge cases. It processes in **streamed chunks mounted from OPFS — never a whole file in wasm memory**.

---

## 2. Storage & I/O Blueprint (OPFS or user-picked local folder)

> **v1.2 (2026-07-14):** the storage root is configurable. Default is OPFS; via the
> File System Access API (`showDirectoryPicker`, readwrite) the user can point the app at a
> real folder on any drive — every path below then resolves inside it, as plain files they can
> back up. Rationale: OPFS lives inside the browser profile (typically C:), which is hostile to
> multi-GB footage on a small system drive. The picked handle persists in IndexedDB and is
> re-permissioned per session; it is pushed to every worker (handles are structured-cloneable).
> The sync-access fast lane applies only to OPFS; local folders use writable streams. Writers
> retry partial writes and FAIL on zero progress + verify copied byte counts — a full disk
> aborts an import instead of corrupting it.

### 2.1 Layout

```
OPFS root/
├── projects/{projectId}/
│   ├── project.json            # snapshot: full Project state @ version V
│   ├── ops.log                 # append-only JSONL command log since snapshot
│   ├── media/{assetId}/
│   │   ├── original.<ext>      # raw imported bytes (streamed copy)
│   │   ├── proxy-720.mp4       # background-transcoded editing proxy (4K+ sources)
│   │   ├── audio-16k.pcm       # mono 16 kHz PCM for Whisper + waveform
│   │   ├── waveform.bin        # min/max peak pairs, ~2 KB/min
│   │   ├── index.json          # sample table: keyframe timestamps, chunk offsets
│   │   └── thumbs/{sec}.webp   # filmstrip thumbnails (160px, keyframe-aligned)
│   └── analysis/{assetId}/
│       ├── transcript.json     # word-level timings
│       ├── silence.json
│       ├── scenes.json
│       └── motion.json
├── cache/                      # evictable tier (LRU): render caches, ML model shards
└── registry.json               # project list + asset catalog (mirrored to IndexedDB)
```

- **Binaries → OPFS** (only place in the web platform with sync, native-speed file I/O).
- **Queryable metadata → IndexedDB** (project list, asset catalog, suggestion history) so the launcher UI never touches OPFS.

### 2.2 Multi-gigabyte import path

1. Drop → `File`/`FileSystemFileHandle` on main thread → handle transferred to `io.worker`.
2. Worker opens `createSyncAccessHandle()` on the destination and **streams 16 MB chunks** (`file.slice().arrayBuffer()` → `handle.write()`); constant memory regardless of file size, ~disk-speed throughput.
3. Content fingerprint = SHA-256 of (first 1 MB + last 1 MB + byteLength) → dedupe re-imports.
4. Immediately after copy: demux pass → `index.json` (keyframe map), probe codec support via `VideoDecoder.isConfigSupported()`. Unsupported → schedule remux/proxy job.
5. Background (idle-priority queue): waveform, thumbnails, 16 kHz PCM extraction, proxy transcode, then transcription.

### 2.3 Quota & durability

- On first project creation: `navigator.storage.persist()` + `estimate()`; a quota meter is a first-class UI element.
- Two storage tiers: **precious** (originals, project state — never auto-evicted) and **cache** (proxies, thumbs, model shards — LRU-evicted under pressure and rebuildable).
- Every command is `fsync`-appended to `ops.log` before the UI confirms it → tab crash loses at most the in-flight command. Snapshot compaction (rewrite `project.json`, truncate log) every 500 commands or on idle.

---

## 3. State Management & State Machine

### 3.1 Principles

1. **Single source of truth:** one immutable `Project` document in a Zustand store.
2. **Commands are the only mutation path.** Manual edits, AI suggestions, and chat commands all compile to the same primitives — an applied AI suggestion is indistinguishable from a hand edit and equally undoable.
3. **Deterministic reducer:** pure function, integer time math only, no `Date.now()`/randomness inside. `reduce(snapshot, ops.log)` reproduces the exact state, always — this is the 100% reproducibility guarantee, the crash-recovery mechanism, and the undo system, all in one.
4. **Time is integer microseconds** (`Us`), matching WebCodecs timestamps. Frame rates are rationals `{num, den}` (29.97 = 30000/1001). No floats in the document.

### 3.2 Timeline document schema

```jsonc
// Project (top-level document)
{
  "schemaVersion": 1,
  "id": "prj_01J...",
  "name": "Podcast Ep. 12",
  "version": 4213,                       // monotonic, = applied command count
  "settings": {
    "width": 1920, "height": 1080,
    "fps": { "num": 30000, "den": 1001 },
    "sampleRate": 48000,
    "background": "#000000"
  },
  "assets": {
    "ast_01J...": {
      "id": "ast_01J...",
      "kind": "video",                   // video | audio | image | generated
      "fileName": "interview.mp4",
      "byteSize": 4294967296,
      "hash": "sha256:...",
      "opfs": { "original": "media/ast_01J/original.mp4", "proxy": "media/ast_01J/proxy-720.mp4" },
      "media": {
        "durationUs": 1845000000,
        "video": { "codec": "hvc1.1.6.L120", "width": 3840, "height": 2160, "fps": { "num": 30, "den": 1 }, "rotation": 0 },
        "audio": { "codec": "mp4a.40.2", "sampleRate": 48000, "channels": 2 }
      },
      "analysis": { "transcript": "done", "silence": "done", "scenes": "running", "motion": "queued" }
    }
  },
  "timeline": {
    "tracks": [                          // ordered top → bottom for compositing
      {
        "id": "trk_ovl1", "kind": "overlay", "name": "Titles",
        "muted": false, "locked": false,
        "clips": [ /* sorted by timelineInUs, non-overlapping (invariant) */ ]
      },
      { "id": "trk_sub1", "kind": "subtitle", "name": "Captions", "clips": [] },
      { "id": "trk_v1",  "kind": "video",   "name": "V1", "clips": [
        {
          "id": "clp_01J...",
          "assetId": "ast_01J...",
          "timelineInUs": 0,             // position on timeline
          "durationUs": 12500000,        // timeline duration (post-speed)
          "sourceInUs": 3200000,         // in-point within the asset
          "speed": { "num": 1, "den": 1 },
          "transform": {
            "x": { "static": 0 }, "y": { "static": 0 },
            "scale": { "keyframes": [
              { "tUs": 0, "value": 1.0, "easing": "easeOutCubic" },
              { "tUs": 12500000, "value": 1.08, "easing": "linear" }
            ]},
            "rotation": { "static": 0 }, "opacity": { "static": 1 },
            "crop": { "static": { "l": 0, "t": 0, "r": 0, "b": 0 } }
          },
          "effects": [
            { "id": "fx_1", "type": "colorGrade", "enabled": true,
              "params": { "exposure": { "static": 0.15 }, "contrast": { "static": 1.05 },
                          "saturation": { "static": 1.1 }, "temperature": { "static": 0 } } }
          ],
          "transitionIn": { "type": "crossDissolve", "durationUs": 500000, "params": {} },
          "audio": { "gain": 1.0, "fadeInUs": 0, "fadeOutUs": 250000, "muted": false }
        }
      ]},
      { "id": "trk_a1", "kind": "audio", "name": "Music", "clips": [] }
    ]
  }
}
```

**Subtitle clips** are clips on a `subtitle` track with `text`, `style` (font, size, fill, stroke, position preset) and optional `words: [{ text, startUs, endUs }]` for karaoke/kinetic typography — rendered by our own Canvas2D/WebGPU text renderer (per-frame hot path; DOM is too slow and not export-capturable). Richer motion graphics (title cards, lower-thirds, intros) are **HyperFrames compositions** referenced by overlay clips. **Generated assets** (fal.ai B-roll) become normal assets with `kind: "generated"` plus a `provenance` block (model, prompt, seed) once the bytes land in OPFS.

`KeyframeableValue = { static: v } | { keyframes: [{ tUs, value, easing }] }` — every effect/transform parameter is keyframeable with one uniform representation; `tUs` is clip-relative.

### 3.3 Command envelope & undo/redo

```jsonc
{
  "id": "cmd_01J...",
  "type": "clip.trim",                   // clip.split | clip.move | clip.trim | clip.delete(ripple?)
                                         // track.add/remove/reorder | effect.set | keyframe.set
                                         // subtitle.setText | asset.register | settings.update ...
  "payload": { "clipId": "clp_01J", "edge": "end", "deltaUs": -1400000, "ripple": true },
  "origin": { "kind": "user" },          // or { "kind": "agent", "agent": "editor", "suggestionId": "sug_..." }
                                         // or { "kind": "chat", "messageId": "msg_..." }
  "baseVersion": 4212,                   // optimistic concurrency: reducer rejects stale commands
  "ts": 1752480000000                    // audit only — NEVER read by the reducer
}
```

- The reducer runs through **Immer**, capturing `patches` + `inversePatches` per command. Undo/redo = apply inverse/forward patches — O(patch), no re-reduction, and works uniformly for a 1-clip trim or a 40-command AI batch (batches are grouped into a single **transaction** = one undo step).
- `ops.log` stores the commands (not the patches) — patches are an in-memory acceleration; the log alone is sufficient to rebuild everything.
- Invariants enforced post-reduce in dev builds: clips sorted & non-overlapping per track, all `Us` values integer ≥ 0, `sourceInUs + duration·speed ≤ asset.durationUs`, dangling-ID check.

### 3.4 AI suggestion schema (the human-approval contract)

```jsonc
{
  "id": "sug_01J...",
  "agent": "editor",                     // director | editor | storyteller | social
  "category": "cut-silence",             // hook | pacing | broll | subtitle | reframe | music | thumbnail
  "title": "Remove 14 dead-air pauses (−38 s)",
  "reasoning": "Between 02:14–02:31 the speaker pauses 3.8 s after 'and that's why…'. Aggregate dead air is 38 s across 14 gaps > 1.2 s, hurting pacing in the mid-section where retention typically dips.",
  "confidence": 92,                      // 0–100
  "impact": { "metric": "retention", "estimate": "+6–9% avg. watch-through", "basis": "silence density vs. pacing benchmark" },
  "evidence": [
    { "assetId": "ast_01J", "rangeUs": [134000000, 151000000], "kind": "silence" },
    { "assetId": "ast_01J", "rangeUs": [134000000, 137800000], "kind": "transcript", "quote": "…and that's why [3.8s pause]" }
  ],
  "commands": [ /* pre-compiled, schema-validated TimelineCommands */ ],
  "baseVersion": 4210,                   // staleness anchor
  "status": "proposed",                  // proposed | applied | ignored | stale
  "dependsOn": []
}
```

- **[Apply]** dispatches `commands` as one transaction with `origin.suggestionId` set. **[Ignore]** records status (fed back to the Director as preference signal). **[Explain]** opens `reasoning` + `evidence` with click-to-seek timeline markers.
- If the timeline diverges past `baseVersion` on any touched clip, the suggestion is marked **stale**; the agents.worker attempts an automatic **rebase** (recompile commands against current state) and only surfaces it again if recompilation succeeds.
- The AI Review Screen consumes an `EditPlan`: `{ overallScore, dimensions: { hook, pacing, clarity, visualVariety, audioQuality }, narrative summary, suggestions[] }` — pure data, rendered by dumb components.

### 3.5 Analysis matrix (unified annotations)

All local analyses emit one shape into `analysis/{assetId}/*`:

```jsonc
{ "type": "silence" | "scene" | "speech" | "motion" | "hookWindow",
  "startUs": 0, "endUs": 0, "confidence": 0.97, "data": { /* type-specific */ } }
```

The agents.worker projects these + word-level transcript into a **compact, quantized context pack** (timestamps to 100 ms, capped ~100 KB) — this JSON, never pixels, is what OpenRouter sees. Cost ceiling per full analysis: a few cents.

---

## 4. Project Directory Structure

**Vite + React 19 + TypeScript, pnpm workspaces.** (Not Next.js: this is a pure client app that needs total control over COOP/COEP headers, worker bundling, and wasm assets; SSR buys nothing and complicates worker/wasm dev loops. Vite has first-class `?worker` + wasm support.)

```
ai-video-editor/
├── pnpm-workspace.yaml
├── turbo.json                        # task graph: build, test, typecheck, lint
├── apps/
│   └── studio/                       # the shipped web app (Vite)
│       ├── vite.config.ts            # COOP/COEP headers, worker chunking, wasm assets
│       ├── public/                   # model shard manifests, fonts
│       └── src/
│           ├── app/                  # routes: launcher, editor, review, export
│           ├── features/
│           │   ├── import/           # drop zone, quota UI, import progress
│           │   ├── timeline/         # virtualized multi-track timeline canvas
│           │   ├── preview/          # OffscreenCanvas host, transport controls
│           │   ├── review/           # AI Review dashboard (score, checklist, Apply/Ignore/Explain)
│           │   ├── chat/             # NL command sidebar
│           │   ├── inspector/        # clip/effect/keyframe property panels
│           │   └── export/           # render settings, progress, download
│           ├── stores/               # Zustand: project (command-gated), ui, jobs
│           └── platform/             # capability detection, worker bootstrapping
├── packages/
│   ├── core-timeline/                # ★ pure TS, zero DOM/worker deps: schema (zod),
│   │                                 #   commands, reducer, invariants, undo, time math
│   ├── storage/                      # OPFS adapters, streamed import, quota, IndexedDB catalog
│   ├── media-engine/                 # io/decode/export workers, demux (mp4box), playback scheduler
│   ├── gpu/                          # WebGPU compositor, WGSL shaders (grade/LUT/transitions),
│   │                                 #   WebGL2 fallback compositor
│   ├── ml/                           # whisper pipeline, VAD/silence, scene detection
│   ├── agents/                       # agent guild (custom lightweight worker-based orchestrator),
│   │                                 #   agent prompts, suggestion compiler, OpenRouter + fal.ai
│   │                                 #   clients, context-pack builder
│   ├── overlays/                     # HyperFrames composition layer (Apache 2.0): HTML+data-attr
│   │                                 #   format, @hyperframes/core seekable runtime for preview,
│   │                                 #   OUR canvas capture path for export (linter-enforced
│   │                                 #   canvas-backed subset: Three.js/Lottie/GSAP-on-canvas) —
│   │                                 #   preview & export share one rasterization path (WYSIWYG)
│   ├── workers-rpc/                  # typed RPC + transferable protocol, worker lifecycle
│   └── ui/                           # design system: tokens, primitives, timeline widgets
├── config/                           # shared tsconfig, eslint, vitest presets
└── docs/                             # this file, ADRs, schema reference
```

Dependency direction (enforced by lint rule): `apps/studio → features → packages`; `core-timeline` depends on nothing; `media-engine`/`gpu`/`ml`/`agents` depend only on `core-timeline` + `workers-rpc` + `storage`. Every worker package exposes a typed client interface consumed on the main thread — swapping WebGPU→WebGL2 or cloud→local LLM is a provider swap, not a rewrite.

---

## 5. Critical Browser Risks & Mitigations

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| 1 | **Cross-origin isolation (COOP/COEP)** required for `SharedArrayBuffer` (ffmpeg-MT, audio ring buffer) blocks non-CORP cross-origin subresources | Third-party assets blocked | Single-user tool, no auth flows → we can run fully isolated (`COOP: same-origin` + `COEP: require-corp`) without breakage; host all wasm/model assets same-origin; **architecture still works without SAB** (single-thread ffmpeg build, transferable audio chunks) as a boot-time fallback |
| 2 | **`VideoFrame` leaks** — undisposed frames pin GPU/decoder memory; a dozen leaked 4K frames stall the decoder pipeline | Playback freezes, tab OOM | Strict single-owner protocol in the RPC layer (transfer = ownership move); `close()` in `finally` everywhere; dev-mode frame ledger asserting live-frame count ≤ budget; ring buffers with hard caps |
| 3 | **WebGPU availability** (Firefox partial, older Safari absent) | App unusable for a browser segment | Boot-time capability tiers: **T1** WebGPU · **T2** WebGL2 compositor (same effect graph, GLSL ports of core shaders) · **T3** reduced mode (2D canvas, no realtime grading). Whisper: WebGPU → WASM-SIMD backend fallback (slower, still local). Tier surfaced honestly in UI |
| 4 | **Codec variance** — HEVC decode inconsistent, AV1 not universal, Safari quirks | Imports "fail" mysteriously | Probe every asset with `isConfigSupported()` at import; unsupported → automatic background remux/proxy via ffmpeg lane; editing proxy is always H.264, universally decodable |
| 5 | **wasm 4 GB heap ceiling** vs. multi-GB files | ffmpeg OOM crash | Never load whole files into wasm: chunked OPFS-mounted streaming; ffmpeg restricted to mux/remux (frame work stays in WebCodecs) |
| 6 | **OPFS quota exhaustion / eviction** | Data loss, failed imports | `storage.persist()` on first save; pre-import quota check with clear UI; precious-vs-cache tiering with LRU eviction of rebuildable artifacts |
| 7 | **Main-thread jank** from timeline UI at 1000+ clips | Sluggish editing | Canvas-virtualized timeline (only visible clip range drawn), all layout math in integers, React kept out of the 60 fps path (imperative canvas + subscription), waveform/thumb tiles pre-baked in io.worker |
| 8 | **A/V desync** over long playback | Lips out of sync | Audio is the single master clock; video selects frames by timestamp against it (no independent video timer); drift self-corrects by frame drop/hold |
| 9 | **Export throughput & encoder backpressure** | 10× realtime export or stalls | Hardware `VideoEncoder`; respect `encodeQueueSize` (pause compositing when > threshold); export in a dedicated worker so the editor stays usable; chunked mux flushes to OPFS (constant memory) |
| 10 | **Tab crash / accidental close mid-edit** | Lost work | Append-only `ops.log` fsync'd per command + periodic snapshots → worst case loses one command; `beforeunload` flush |
| 11 | **iOS Safari memory limits (~1.5 GB practical)** | Mobile crashes | Mobile detected → proxy-only editing mode, 720p pipeline, reduced frame lookahead; export gated with a warning |
| 12 | **LLM cost/latency creep** | Margin erosion | Hard context-pack budget (~100 KB), quantized timestamps, response schemas via structured outputs (no re-asks), OpenRouter model-tier routing (cheap model for extraction, strong model for Director synthesis), suggestion cache keyed by analysis hash |

---

## 6. Phase Roadmap — ALL PHASES SHIPPED (2026-07-14)

1. ✅ **Phase 1** — this document
2. ✅ **Phase 2** — monorepo, COOP/COEP isolation, worker fleet, typed RPC, capability tiers, settings
3. ✅ **Phase 3** — OPFS streamed import, mp4box demux + keyframe index, WebCodecs thumbnails, project registry
4. ✅ **Phase 4** — playback: VideoSource decode management, compositor, audio-master clock, transport
5. ✅ **Phase 5** — timeline UI + full command reducer (trim/split/move/ripple/undo/redo)
6. ✅ **Phase 6** — Whisper (Transformers.js, WebGPU→WASM), silence detection, auto-captions
7. ✅ **Phase 7** — agent guild (OpenRouter) + AI Review screen; deterministic silence-cut compiler
8. ✅ **Phase 8** — export.worker (H.264 + AAC → mp4-muxer → OPFS, caption burn-in), NL chat commands

**Known MVP deviations from this blueprint** (deliberate, interface-compatible):
- Compositor renders via Canvas2D (tier-3 path) in preview AND export — WYSIWYG holds; the WGSL
  effect graph upgrades `playback/compositor.ts` without touching callers.
- Decode runs inside render/export workers (one lane each) instead of a separate decode-worker
  pool — revisit if multi-layer 4K playback stutters.
- Playback audio uses whole-file `decodeAudioData` with a 400 MB cap; export audio mixes via
  OfflineAudioContext (exact). Streamed AudioDecoder lane is the upgrade path.
- HyperFrames overlays, fal.ai B-roll, proxy transcode, and waveforms are tracked post-MVP.
