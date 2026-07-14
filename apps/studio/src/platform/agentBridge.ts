/**
 * Agent Bridge (browser side) — executes commands sent by an external agent
 * (Claude Code) through the dev-server plugin, live, while the user watches.
 * Dev-only; absent in production builds.
 *
 * Transport is plain HTTP polling (GET /_agent/pending, POST /_agent/result):
 * Vite's HMR WebSocket prunes custom-event listeners on hot updates, which
 * silently killed the command channel. A window-global guard keeps exactly
 * one poll loop per page, whatever HMR does to module instances.
 *
 * Command/response protocol documented in AGENT.md at the repo root.
 */
import { projectDurationUs } from '@ave/core-timeline';
import { useAgent } from '../stores/agent';
import { useProject, ASPECT_PRESETS, type PendingCommand } from '../stores/project';
import { useSystem } from '../stores/system';
import { useTransport } from '../stores/transport';
import { useUi } from '../stores/ui';
import { generateAllCaptions, keepOnlyRanges, removeAllSilences } from '../features/agent/actions';
import { runAutoEdit } from '../features/agent/autoEdit';
import { analyzeAsset } from '../features/analysis/analyze';
import { runExport } from '../features/export/runExport';
import { importFiles } from '../features/media/importFiles';
import { useReview } from '../features/review/reviewStore';
import { getCurrentRootHandle } from './storageRoot';
import { getWorkerFleet } from './workers';

interface AgentCommand {
  id?: string;
  cmd: string;
  [key: string]: unknown;
}

function send(payload: Record<string, unknown>): void {
  void fetch('/_agent/result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
}

async function fetchFileWithRetry(entry: { name: string; path: string }): Promise<ArrayBuffer> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(`/_agent/file?path=${encodeURIComponent(entry.path)}`, {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`file fetch failed (${response.status})`);
      // arrayBuffer, not blob: Blob storage spills large payloads to the
      // system drive, which may be full; the JS heap doesn't.
      return await response.arrayBuffer();
    } catch (err) {
      lastError = err;
      // Diagnose: did ALL fetching break, or just this URL?
      const probe = await fetch('/_agent/pending', { method: 'HEAD', cache: 'no-store' })
        .then((r) => `probe=${r.status}`)
        .catch((probeErr: unknown) =>
          `probe-dead: ${probeErr instanceof Error ? probeErr.message : String(probeErr)}`,
        );
      const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      send({
        type: 'fetch-diagnostic',
        file: entry.name,
        attempt,
        error: detail,
        probe,
        online: navigator.onLine,
      });
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Fetch + import one clip at a time. Never holds more than one file in
 * memory — 620 MB of buffered blobs spills to the (possibly full) system
 * drive and kills the fetches. Idempotent: files already imported (by name)
 * are skipped, so a re-run only picks up the stragglers.
 */
async function importFolderSequential(
  dir: string,
): Promise<{ imported: number; skipped: number; of: number; failures: string[] }> {
  const listResponse = await fetch(`/_agent/list?dir=${encodeURIComponent(dir)}`);
  if (!listResponse.ok) throw new Error(`cannot list folder: ${dir}`);
  const { files } = (await listResponse.json()) as {
    files: Array<{ name: string; path: string; size: number }>;
  };
  if (files.length === 0) throw new Error(`no video files found in ${dir}`);

  const existing = new Set(
    Object.values(useProject.getState().project?.assets ?? {}).map((a) => a.fileName),
  );

  let imported = 0;
  let skipped = 0;
  const failures: string[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const entry = files[i]!;
    if (existing.has(entry.name)) {
      skipped += 1;
      continue;
    }
    useAgent.getState().progress(`importing ${entry.name}`, i + 1, files.length);
    try {
      const buffer = await fetchFileWithRetry(entry);
      const mime = /\.m4a$/i.test(entry.name) ? 'audio/mp4' : 'video/mp4';
      const file = new File([buffer], entry.name, { type: mime });
      const ids = await importFiles([file]);
      if (ids.length === 1) {
        imported += 1;
      } else {
        failures.push(`${entry.name}: import rejected (see jobs)`);
      }
    } catch (err) {
      failures.push(`${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // Leave the agent state idle so the auto-edit pipeline can start cleanly.
  useAgent.getState().finish(`Imported ${imported}/${files.length} clips (${skipped} already in).`);
  return { imported, skipped, of: files.length, failures };
}

function statusSnapshot(): Record<string, unknown> {
  const root = getCurrentRootHandle();
  const storage = root ? `local-folder:${root.name}` : 'opfs';
  const sys = useSystem.getState();
  const boot = {
    phase: sys.bootPhase,
    blockers: sys.blockers,
    workers: sys.workerStatus,
    pickerSupported: sys.storage.pickerSupported,
    storageCard: sys.storage,
  };
  const project = useProject.getState().project;
  if (!project) return { projectOpen: false, storage, boot };
  return {
    projectOpen: true,
    storage,
    projectId: project.id,
    name: project.name,
    version: project.version,
    durationS: projectDurationUs(project) / 1_000_000,
    canvas: `${project.settings.width}x${project.settings.height}`,
    agent: {
      running: useAgent.getState().running,
      step: useAgent.getState().step,
      log: useAgent.getState().log.slice(-8).map((entry) => entry.message),
    },
    assets: Object.values(project.assets).map((a) => ({
      assetId: a.id,
      fileName: a.fileName,
      durationS: a.media.durationUs / 1_000_000,
      video: a.media.video
        ? { width: a.media.video.width, height: a.media.video.height, rotation: a.media.video.rotation, codec: a.media.video.codec }
        : null,
      analysis: a.analysis,
    })),
    tracks: project.timeline.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      clips: t.clips.length,
    })),
  };
}

async function execute(command: AgentCommand): Promise<unknown> {
  switch (command.cmd) {
    case 'ping':
      return 'pong';

    case 'status':
      return statusSnapshot();

    case 'jobs': {
      const { useJobs } = await import('../stores/jobs');
      return Object.values(useJobs.getState().jobs);
    }

    case 'list-projects':
      return getWorkerFleet().io.listProjects();

    case 'create-project': {
      const presetKey = (command.preset as string) ?? 'vertical';
      const preset = ASPECT_PRESETS.find((p) => p.key === presetKey) ?? ASPECT_PRESETS[0]!;
      const project = await useProject
        .getState()
        .createProject((command.name as string) ?? 'Agent project', preset);
      useUi.getState().setView('editor');
      return { projectId: project.id };
    }

    case 'open-project': {
      const ok = await useProject.getState().openProject(command.projectId as string);
      if (ok) useUi.getState().setView('editor');
      return { opened: ok };
    }

    case 'import-folder':
      return importFolderSequential(command.dir as string);

    case 'auto-edit': {
      const dir = command.dir as string | undefined;
      let importReport: Awaited<ReturnType<typeof importFolderSequential>> | null = null;
      if (dir) {
        importReport = await importFolderSequential(dir);
        if (importReport.imported === 0 && importReport.skipped === 0) {
          throw new Error(`no clips imported: ${importReport.failures.slice(0, 3).join('; ')}`);
        }
      }
      await runAutoEdit();
      const error = useAgent.getState().error;
      if (error) throw new Error(error);
      return { import: importReport, ...statusSnapshot() };
    }

    case 'analyze': {
      const project = useProject.getState().project;
      const asset = project?.assets[command.assetId as string];
      if (!asset) throw new Error(`unknown assetId: ${String(command.assetId)}`);
      await analyzeAsset(asset, (stage) => useAgent.getState().progress(stage, 0, 0));
      return statusSnapshot();
    }

    case 'remove-silences':
      return removeAllSilences();

    case 'auto-captions':
      return generateAllCaptions();

    case 'clear-captions': {
      const project = useProject.getState().project;
      if (!project) throw new Error('no project open');
      const subtitleTrack = project.timeline.tracks.find((t) => t.kind === 'subtitle');
      const clipIds = subtitleTrack?.clips.map((c) => c.id) ?? [];
      if (clipIds.length === 0) return { removed: 0 };
      const ok = await useProject.getState().dispatch(
        `Clear ${clipIds.length} captions`,
        clipIds.map((clipId) => ({
          type: 'clip.delete' as const,
          payload: { clipId, ripple: false },
        })),
      );
      if (!ok) throw new Error(useProject.getState().error ?? 'clear failed');
      return { removed: clipIds.length };
    }

    // Generic escape hatch: raw timeline commands, reducer-validated and
    // undoable like everything else. Lets the external agent compose edits
    // (mutes, music placement, moves) without a bespoke bridge verb each.
    case 'dispatch': {
      const commands = command.commands as PendingCommand[];
      if (!Array.isArray(commands) || commands.length === 0) {
        throw new Error('dispatch needs a non-empty commands array');
      }
      const ok = await useProject
        .getState()
        .dispatch((command.label as string) ?? 'Agent edit', commands, {
          kind: 'agent',
          agent: 'director',
          suggestionId: 'bridge-dispatch',
        });
      if (!ok) throw new Error(useProject.getState().error ?? 'dispatch rejected');
      return statusSnapshot();
    }

    case 'keep-ranges':
      return keepOnlyRanges(
        command.ranges as Array<{ startS: number; endS: number }>,
        (command.label as string) ?? 'Agent cut',
      );

    case 'run-review': {
      await useReview.getState().generate();
      const plan = useReview.getState().plan;
      return plan
        ? {
            overallScore: plan.overallScore,
            dimensions: plan.dimensions,
            summary: plan.summary,
            suggestions: plan.suggestions.map((s) => ({
              id: s.id,
              title: s.title,
              category: s.category,
              confidence: s.confidence,
              applicable: s.commands !== null,
            })),
          }
        : null;
    }

    case 'apply-suggestion': {
      await useReview.getState().apply(command.suggestionId as string);
      return statusSnapshot();
    }

    case 'undo':
      await useProject.getState().undo();
      return statusSnapshot();

    case 'seek':
      useTransport.getState().seek(Math.round(((command.s as number) ?? 0) * 1_000_000));
      return true;

    case 'play':
      await useTransport.getState().play();
      return true;

    case 'pause':
      useTransport.getState().pause();
      return true;

    case 'export': {
      const result = await runExport({
        videoBitrate: (command.bitrate as number) ?? 10_000_000,
        onProgress: (pct, message) => useAgent.getState().progress(`export: ${message}`, pct, 100),
      });
      return result;
    }

    default:
      throw new Error(`unknown command: ${command.cmd}`);
  }
}

function dispatch(command: AgentCommand): void {
  useAgent.getState().note(`▶ Claude Code: ${command.cmd}`);
  // Fire-and-forget: a long command (auto-edit) must not block status polls.
  void execute(command)
    .then((data) => send({ type: 'result', id: command.id, cmd: command.cmd, ok: true, data }))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      useAgent.getState().note(`⚠ ${command.cmd}: ${message}`);
      send({ type: 'result', id: command.id, cmd: command.cmd, ok: false, error: message });
    });
}

export function initAgentBridge(): void {
  if (!import.meta.env.DEV) return; // bridge is dev-only
  const w = window as unknown as { __aveAgentBridge?: boolean };
  if (w.__aveAgentBridge) return; // one loop per page, whatever HMR/StrictMode do
  w.__aveAgentBridge = true;

  // Chained long-poll (not setInterval): background tabs throttle timers,
  // but an in-flight fetch keeps running and re-issues on resolve.
  const loop = async (): Promise<void> => {
    for (;;) {
      try {
        const res = await fetch('/_agent/pending');
        if (!res.ok) throw new Error(String(res.status));
        const commands = (await res.json()) as AgentCommand[];
        for (const command of commands) dispatch(command);
      } catch {
        // Server restarting — back off, then resume.
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  };
  void loop();

  send({ type: 'hello', message: 'AVE Studio connected to agent bridge (long-poll)' });
}
