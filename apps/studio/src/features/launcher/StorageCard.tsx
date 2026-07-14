import { useSystem } from '../../stores/system';

export function StorageCard() {
  const storage = useSystem((s) => s.storage);
  const bootPhase = useSystem((s) => s.bootPhase);
  const chooseStorageFolder = useSystem((s) => s.chooseStorageFolder);
  const reconnectStorage = useSystem((s) => s.reconnectStorage);
  const useBrowserStorage = useSystem((s) => s.useBrowserStorage);

  const ready = bootPhase === 'ready';

  return (
    <section className="card">
      <div className="card-title-row">
        <h2>Storage location</h2>
        <span className={`badge ${storage.kind === 'local' && !storage.needsReconnect ? 'badge-ok' : ''}`}>
          {storage.needsReconnect
            ? 'reconnect needed'
            : storage.kind === 'local'
              ? `📁 ${storage.folderName}`
              : 'browser storage'}
        </span>
      </div>

      {storage.needsReconnect ? (
        <>
          <p className="dim">
            Your projects live in <strong>{storage.folderName}</strong>, but the browser needs you
            to re-grant access this session.
          </p>
          <button className="btn btn-primary" disabled={!ready} onClick={() => void reconnectStorage()}>
            Reconnect “{storage.folderName}”
          </button>
        </>
      ) : storage.kind === 'local' ? (
        <>
          <p className="dim">
            Projects, footage, and exports are stored directly in{' '}
            <strong>{storage.folderName}</strong> on your drive — normal files you can back up or
            delete yourself.
          </p>
          <div className="analysis-actions">
            <button className="btn btn-small" disabled={!ready} onClick={() => void chooseStorageFolder()}>
              Change folder…
            </button>
            <button className="btn btn-small" disabled={!ready} onClick={() => void useBrowserStorage()}>
              Use browser storage
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="dim">
            Currently using browser-managed storage (lives inside the browser profile, usually on
            C:). Pick a folder on a roomy drive to keep footage there instead — recommended.
          </p>
          <button
            className="btn btn-primary"
            disabled={!ready || !storage.pickerSupported}
            title={!storage.pickerSupported ? 'Needs a Chromium browser' : undefined}
            onClick={() => void chooseStorageFolder()}
          >
            Choose folder…
          </button>
        </>
      )}
    </section>
  );
}
