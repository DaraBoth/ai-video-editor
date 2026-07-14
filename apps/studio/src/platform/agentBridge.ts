/**
 * Agent Bridge (browser side) — executes commands sent by an external agent
 * (Claude Code) through the dev-server plugin, live, while the user watches.
 * Dev-only: rides Vite's HMR WebSocket; absent in production builds.
 *
 * Command/response protocol documented in AGENT.md at the repo root.
 */
import { projectDurationUs } from '@ave/core-timeline';
import { useAgent } from '../stores/agent';
import { useProject, ASPECT_PRESETS } from '../stores/project';
import { useTransport } from '../stores/transport';
import { useUi } from '../stores/ui';
import { generateAllCaptions, keepOnlyRanges, removeAllSilences } from '../features/agent/actions';
import { runAutoEdit } from '../features/agent/autoEdit';
import { runExport } from '../features/export/runExport';
import { importFiles } from '../features/media/importFiles';
import { useReview } from '../features/review/reviewStore';
import { getWorkerFleet } from './workers';

interface AgentCommand {
  id?: string;
  cmd: string;
  [key: string]: unknown;
}

function send(payload: Record<string, unknown>): void {
  import.meta.hot?.send('ave:agent-event', payload);
}

async function fetchFolderFiles(dir: string): Promise<File[]> {
  const listResponse = await fetch(`/_agent/list?dir=${encodeURIComponent(dir)}`);
  if (!listResponse.ok) throw new Error(`cannot list folder: ${dir}`);
  const { files } = (await listResponse.json()) as {
    files: Array<{ name: string; path: string; size: number }>;
  };
  const out: File[] = [];
  for (const entry of files) {
    const response = await fetch(`/_agent/file?path=${encodeURIComponent(entry.path)}`);
    if (!response.ok) continue;
    out.push(new File([await response.blob()], entry.name, { type: 'video/mp4' }));
  }
  return out;
}

function statusSnapshot(): Record<string, unknown> {
  const project = useProject.getState().project;
  if (!project) return { projectOpen: false };
  return {
    projectOpen: true,
    projectId: project.id,
    name: project.name,
    version: project.version,
    durationS: projectDurationUs(project) / 1_000_000,
    canvas: `${project.settings.width}x${project.settings.height}`,
    agent: {
      running: useAgent.getState().running,
      step: useAgent.getState().step,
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

    case 'import-folder': {
      const files = await fetchFolderFiles(command.dir as string);
      if (files.length === 0) throw new Error('no video files found in folder');
      useAgent.getState().note(`Claude Code: importing ${files.length} files…`);
      const imported = await importFiles(files, {
        onEach: (done, total, name) =>
          useAgent.getState().progress(`importing ${name}`, done, total),
      });
      return { imported: imported.length, of: files.length };
    }

    case 'auto-edit': {
      const dir = command.dir as string | undefined;
      const files = dir ? await fetchFolderFiles(dir) : undefined;
      await runAutoEdit(files ? { files } : {});
      const error = useAgent.getState().error;
      if (error) throw new Error(error);
      return statusSnapshot();
    }

    case 'remove-silences':
      return removeAllSilences();

    case 'auto-captions':
      return generateAllCaptions();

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

let initialized = false;

export function initAgentBridge(): void {
  if (!import.meta.hot) return; // production build — bridge is dev-only
  if (initialized) return; // StrictMode double-mounts effects; one listener only
  initialized = true;

  import.meta.hot.on('ave:agent-command', (raw: unknown) => {
    const command = raw as AgentCommand;
    useAgent.getState().note(`▶ Claude Code: ${command.cmd}`);
    void execute(command)
      .then((data) => send({ type: 'result', id: command.id, cmd: command.cmd, ok: true, data }))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        useAgent.getState().note(`⚠ ${command.cmd}: ${message}`);
        send({ type: 'result', id: command.id, cmd: command.cmd, ok: false, error: message });
      });
  });

  send({ type: 'hello', message: 'AVE Studio connected to agent bridge' });
}
