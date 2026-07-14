import { useState } from 'react';
import { getWorkerFleet } from '../../platform/workers';
import { useSettings } from '../../stores/settings';
import { useUi } from '../../stores/ui';

export function SettingsDialog() {
  const open = useUi((s) => s.settingsOpen);
  const close = useUi((s) => s.closeSettings);
  const settings = useSettings();
  const [saved, setSaved] = useState(false);

  if (!open) return null;

  const pushKeysToWorker = () => {
    const { openrouterApiKey, falApiKey } = useSettings.getState();
    void getWorkerFleet()
      .agents.configure({ openrouterApiKey, falApiKey })
      .catch(() => false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="card-title-row">
          <h2>Settings</h2>
          <button className="btn" onClick={close}>
            Close
          </button>
        </div>

        <p className="dim">
          Keys are stored only in this browser&apos;s localStorage and sent only to their own
          provider. Cloud AI is optional — import, editing, transcription, and export are fully
          local.
        </p>

        <label className="field">
          <span>OpenRouter API key</span>
          <input
            type="password"
            value={settings.openrouterApiKey}
            placeholder="sk-or-…"
            onChange={(e) => settings.update({ openrouterApiKey: e.target.value })}
          />
        </label>

        <label className="field">
          <span>fal.ai API key (B-roll generation)</span>
          <input
            type="password"
            value={settings.falApiKey}
            placeholder="fal-…"
            onChange={(e) => settings.update({ falApiKey: e.target.value })}
          />
        </label>

        <div className="field-row">
          <label className="field">
            <span>Director model (synthesis/review)</span>
            <input
              type="text"
              value={settings.directorModel}
              onChange={(e) => settings.update({ directorModel: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Utility model (extraction)</span>
            <input
              type="text"
              value={settings.utilityModel}
              onChange={(e) => settings.update({ utilityModel: e.target.value })}
            />
          </label>
        </div>

        <label className="field">
          <span>Whisper model (local transcription)</span>
          <select
            value={settings.whisperModel}
            onChange={(e) =>
              settings.update({ whisperModel: e.target.value as 'tiny' | 'base' | 'small' })
            }
          >
            <option value="tiny">tiny — fastest, lower accuracy</option>
            <option value="base">base — balanced (recommended)</option>
            <option value="small">small — best accuracy, needs a decent GPU</option>
          </select>
        </label>

        <div className="modal-footer">
          <button className="btn btn-primary" onClick={pushKeysToWorker}>
            {saved ? 'Saved ✓' : 'Save & apply'}
          </button>
        </div>
      </div>
    </div>
  );
}
