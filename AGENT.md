# Agent Bridge — driving AVE Studio from Claude Code

AVE Studio is designed to be **edited by an agent while the user watches**. The
dev server exposes a file-based command bridge; any external agent (normally
Claude Code) appends JSON commands to a file and reads results from another.
The browser executes every command live — imports appear in the media panel,
cuts happen on the visible timeline, and everything stays undoable (Ctrl+Z).

## Transport

With `pnpm dev` running and the app open in the browser:

| Channel | Path | Direction |
|---|---|---|
| Commands | `agent/inbox.jsonl` | agent → app (append one JSON object per line) |
| Results/events | `agent/outbox.jsonl` | app → agent (append-only; `id` echoes the command) |
| Folder listing | `GET http://localhost:5173/_agent/list?dir=<abs path>` | agent/app |
| File bytes | `GET http://localhost:5173/_agent/file?path=<abs path>` | app (imports local footage) |

Every command may carry an `id` (echoed in the result line). Wait for
`{"type":"result","id":...,"ok":true|false}` in the outbox before dependent
commands. On page load the app writes `{"type":"hello"}` — confirmation the
bridge is live. The bridge is dev-only and never part of a production build.

## Commands

```jsonc
{"id":"1","cmd":"ping"}                                  // → "pong"
{"id":"2","cmd":"status"}                                // project, assets+analysis, tracks, duration
{"id":"3","cmd":"list-projects"}
{"id":"4","cmd":"create-project","name":"My vlog","preset":"vertical"}   // vertical | landscape | square
{"id":"5","cmd":"open-project","projectId":"prj_..."}
{"id":"6","cmd":"import-folder","dir":"D:\\Footage\\trip"}               // imports every mp4/mov/m4v
{"id":"7","cmd":"auto-edit"}                             // full pipeline on imported clips
{"id":"8","cmd":"auto-edit","dir":"D:\\Footage\\trip"}   // import folder THEN full pipeline
{"id":"9","cmd":"remove-silences"}
{"id":"10","cmd":"auto-captions"}
{"id":"11","cmd":"keep-ranges","label":"Best 30s","ranges":[{"startS":12.5,"endS":31.0},{"startS":48.2,"endS":60.0}]}
{"id":"12","cmd":"run-review"}                           // → scores + suggestion list
{"id":"13","cmd":"apply-suggestion","suggestionId":"sug_..."}
{"id":"14","cmd":"undo"}
{"id":"15","cmd":"seek","s":42.5}
{"id":"16","cmd":"play"}   {"cmd":"pause"}
{"id":"17","cmd":"export","bitrate":10000000}            // → {path, byteSize, durationS}
```

`auto-edit` = import (optional) → transcribe + silence-detect every clip
(local Whisper) → order clips → assemble timeline → cut pauses → captions →
review. It is long-running (transcription dominates); poll `status` — the
`agent.step` field shows live progress.

## The editorial loop (how Claude Code should think)

When storage is set to a **local folder** (Storage card in the launcher), all
artifacts are plain files the agent can read directly:

```
<storage>/projects/<prj>/project.json                    // full timeline document
<storage>/projects/<prj>/analysis/<ast>/transcript.json  // word-level timings (µs)
<storage>/projects/<prj>/analysis/<ast>/silence.json
<storage>/projects/<prj>/exports/*.mp4
```

So the high-quality workflow is:

1. `create-project` → `auto-edit` with the footage folder.
2. Read the transcripts + `project.json` from disk, decide the story: which
   ranges carry it, what to reorder, what a 30s teaser keeps. Timeline
   positions of each clip are in `project.json` (µs; divide by 1e6 for `keep-ranges`).
3. Push decisions as `keep-ranges` (timeline seconds) — the app compiles them
   into validated timeline commands; nothing can corrupt the document.
4. `run-review` for the scorecard, `seek`/`play` to cue the user to moments,
   `export` when the user approves.

The user sees every step and can undo any of it — never fight their manual
edits; call `status` and re-read `project.json` after any pause.
