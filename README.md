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
| Storage          | User-picked local folder (File System Access API) or OPFS · IndexedDB (config)          |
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

## Agent-driven editing

The editor is built to be driven by an external agent (Claude Code) while you
watch: with `pnpm dev` running, an agent appends JSON commands to
`agent/inbox.jsonl` (import a folder, auto-edit, cut to highlights, export) and
reads results from `agent/outbox.jsonl`. The in-app **Video editor agent** card
runs the same pipeline manually. Protocol: [AGENT.md](AGENT.md).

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
| 3     | OPFS import pipeline, mp4box demux, keyframe index, thumbnails             | ✅                        |
| 4     | Playback: WebCodecs decode, compositor, audio master clock, transport      | ✅                        |
| 5     | Timeline UI + full command reducer (trim/split/move/ripple/undo)           | ✅                        |
| 6     | Local ML: Whisper transcription, silence detection, auto-captions          | ✅                        |
| 7     | Agent guild + AI Review (offline heuristics + cloud enrichment)            | ✅                        |
| 8     | Export (VideoEncoder + AAC + mp4-muxer, caption burn-in), chat commands    | ✅                        |

### Post-MVP upgrades (tracked, not yet built)

- WebGPU effect graph (grades/LUTs/transitions in WGSL) — the compositor currently draws the
  universally-compatible 2D path; its module interface is WebGPU-ready.
- HyperFrames overlay lane (title cards / motion graphics) — contract frozen in `@ave/overlays`.
- fal.ai B-roll generation (P2 in the feature matrix).
- Streamed audio decode for very large sources (current cap: 400 MB per asset for playback
  audio; silent above that).
- Waveform strips + filmstrip thumbnails rendered on timeline clips.
