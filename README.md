# AVE Studio — local-first AI video editor

Personal, single-user, browser-native video editor built to replace a CapCut Pro
subscription for social-media content. All media processing (decode, transcribe,
composite, encode) runs locally in the browser tab — raw footage never leaves the
machine; only compact JSON metadata reaches cloud models, on explicit AI actions.

**Canonical architecture spec:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)

## Stack

| Layer            | Tech                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| App              | Vite · React 19 · TypeScript (strict) · Zustand                                          |
| Media            | WebCodecs (hw decode/encode) · mp4box.js demux · mp4-muxer · FFmpeg.wasm (fallback lane) |
| GPU              | WebGPU compositor (WGSL) · WebGL2 fallback                                               |
| Storage          | OPFS (binaries) · IndexedDB (catalog)                                                    |
| Local ML         | Whisper via Transformers.js (WebGPU → WASM fallback)                                     |
| Motion graphics  | HyperFrames composition format (Apache 2.0)                                              |
| Cloud (optional) | OpenRouter (agent guild) · fal.ai (B-roll generation)                                    |

## Getting started

```bash
pnpm install
pnpm dev        # http://localhost:5173 — served cross-origin-isolated
```

Scripts: `pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm build` · `pnpm preview`

API keys (optional, for cloud AI): open **Settings** in the app — stored in
localStorage only.

## Monorepo layout

```
apps/studio            the web app (features/, platform/, stores/)
packages/core-timeline schema, commands, time math (pure TS — the crown jewel)
packages/workers-rpc   typed postMessage RPC with transferable ownership
packages/media-engine  io/decode/render/export workers, codec probes
packages/gpu           WebGPU/WebGL2 probes, device acquisition, (WGSL soon)
packages/storage       OPFS layout + probes, quota, (streamed import soon)
packages/ml            ml.worker — Whisper backend probes, (pipeline soon)
packages/agents        OpenRouter client, agents.worker, (guild soon)
packages/overlays      HyperFrames overlay renderer contract
packages/ui            design tokens
```

## Build phases

| Phase | Scope                                                                      | Status                    |
| ----- | -------------------------------------------------------------------------- | ------------------------- |
| 1     | Architecture blueprint & schemas                                           | ✅ `docs/ARCHITECTURE.md` |
| 2     | Scaffolding: monorepo, COOP/COEP, workers, RPC, capability tiers, settings | ✅                        |
| 3     | OPFS import pipeline, demux, keyframe index, thumbnails/waveforms          | ⏳ next                   |
| 4     | Playback: decode pool, WebGPU compositor, audio clock                      | —                         |
| 5     | Timeline UI + command system (manual editing complete)                     | —                         |
| 6     | Local ML: Whisper, silence/scene detection                                 | —                         |
| 7     | Agent guild + AI Review screen                                             | —                         |
| 8     | Chat commands, export, fal.ai B-roll, polish                               | —                         |
