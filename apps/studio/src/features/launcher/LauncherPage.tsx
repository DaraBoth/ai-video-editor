import { useSystem } from '../../stores/system';
import { useUi } from '../../stores/ui';
import { CapabilityPanel } from './CapabilityPanel';

export function LauncherPage() {
  const bootPhase = useSystem((s) => s.bootPhase);
  const blockers = useSystem((s) => s.blockers);
  const openSettings = useUi((s) => s.openSettings);
  const setView = useUi((s) => s.setView);

  return (
    <div className="launcher">
      <header className="launcher-header">
        <div>
          <h1>AVE Studio</h1>
          <p className="dim">
            Local-first AI video editor — your footage never leaves this browser tab.
          </p>
        </div>
        <button className="btn" onClick={openSettings}>
          Settings
        </button>
      </header>

      {bootPhase === 'blocked' && (
        <section className="card card-error">
          <h2>This browser can&apos;t run the editor</h2>
          <p>Missing required capabilities:</p>
          <ul>
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="dim">Use a current Chromium-based browser (Chrome or Edge).</p>
        </section>
      )}

      <section className="card">
        <div className="card-title-row">
          <h2>Projects</h2>
          <button
            className="btn btn-primary"
            disabled={bootPhase !== 'ready'}
            onClick={() => setView('editor')}
            title={bootPhase !== 'ready' ? 'Waiting for system boot…' : undefined}
          >
            New project
          </button>
        </div>
        <p className="dim">
          Project creation and video import arrive with the OPFS pipeline (Phase 3). The editor
          shell below it is already navigable.
        </p>
      </section>

      <CapabilityPanel />
    </div>
  );
}
