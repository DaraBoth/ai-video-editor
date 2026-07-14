import type { ProjectRegistryEntry } from '@ave/storage';
import { useEffect, useState } from 'react';
import { getWorkerFleet } from '../../platform/workers';
import { ASPECT_PRESETS, useProject } from '../../stores/project';
import { useSystem } from '../../stores/system';
import { useUi } from '../../stores/ui';

export function ProjectsCard() {
  const bootPhase = useSystem((s) => s.bootPhase);
  const setView = useUi((s) => s.setView);
  const createProject = useProject((s) => s.createProject);
  const openProject = useProject((s) => s.openProject);

  const [projects, setProjects] = useState<ProjectRegistryEntry[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [presetKey, setPresetKey] = useState(ASPECT_PRESETS[0]!.key);
  const [busy, setBusy] = useState(false);

  const storageVersion = useSystem((s) => s.storageVersion);

  useEffect(() => {
    if (bootPhase !== 'ready') return;
    void getWorkerFleet()
      .io.listProjects()
      .then(setProjects)
      .catch(() => setProjects([]));
  }, [bootPhase, storageVersion]);

  const onCreate = async () => {
    const preset = ASPECT_PRESETS.find((p) => p.key === presetKey) ?? ASPECT_PRESETS[0]!;
    setBusy(true);
    try {
      await createProject(name, preset);
      setView('editor');
    } finally {
      setBusy(false);
    }
  };

  const onOpen = async (projectId: string) => {
    setBusy(true);
    try {
      if (await openProject(projectId)) setView('editor');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <div className="card-title-row">
        <h2>Projects</h2>
        {!creating && (
          <button
            className="btn btn-primary"
            disabled={bootPhase !== 'ready' || busy}
            onClick={() => setCreating(true)}
          >
            New project
          </button>
        )}
      </div>

      {creating && (
        <div className="new-project-form">
          <input
            type="text"
            placeholder="Project name"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void onCreate();
            }}
          />
          <select value={presetKey} onChange={(e) => setPresetKey(e.target.value)}>
            {ASPECT_PRESETS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
          <button className="btn btn-primary" disabled={busy} onClick={() => void onCreate()}>
            Create
          </button>
          <button className="btn" disabled={busy} onClick={() => setCreating(false)}>
            Cancel
          </button>
        </div>
      )}

      {projects.length === 0 && !creating ? (
        <p className="dim">No projects yet — create one and drop your footage in.</p>
      ) : (
        <ul className="project-list">
          {projects.map((p) => (
            <li key={p.id}>
              <button className="project-row" disabled={busy} onClick={() => void onOpen(p.id)}>
                <span className="asset-name">{p.name}</span>
                <span className="dim">
                  {p.width}×{p.height} · {new Date(p.modifiedAt).toLocaleString()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
