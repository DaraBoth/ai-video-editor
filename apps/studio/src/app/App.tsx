import { useEffect } from 'react';
import { EditorShell } from '../features/editor/EditorShell';
import { LauncherPage } from '../features/launcher/LauncherPage';
import { SettingsDialog } from '../features/settings/SettingsDialog';
import { initAgentBridge } from '../platform/agentBridge';
import { initJobEvents } from '../stores/jobs';
import { useSystem } from '../stores/system';
import { useUi } from '../stores/ui';

export function App() {
  const view = useUi((s) => s.view);
  const boot = useSystem((s) => s.boot);

  useEffect(() => {
    void boot();
    initJobEvents();
    initAgentBridge();
  }, [boot]);

  return (
    <>
      {view === 'launcher' ? <LauncherPage /> : <EditorShell />}
      <SettingsDialog />
    </>
  );
}
