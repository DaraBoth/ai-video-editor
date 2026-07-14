import { useSystem } from '../../stores/system';
import { useUi } from '../../stores/ui';
import { CapabilityPanel } from './CapabilityPanel';
import { ProjectsCard } from './ProjectsCard';
import { StorageCard } from './StorageCard';

export function LauncherPage() {
  const bootPhase = useSystem((s) => s.bootPhase);
  const blockers = useSystem((s) => s.blockers);
  const openSettings = useUi((s) => s.openSettings);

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

      <StorageCard />
      <ProjectsCard />
      <CapabilityPanel />
    </div>
  );
}
