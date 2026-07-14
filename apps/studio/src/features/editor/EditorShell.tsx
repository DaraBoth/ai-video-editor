import { useEffect, useState } from 'react';
import { AssistantPanel } from '../assistant/AssistantPanel';
import { ExportDialog } from '../export/ExportDialog';
import { MediaPanel } from '../media/MediaPanel';
import { PreviewPane } from '../preview/PreviewPane';
import { TimelinePanel } from '../timeline/TimelinePanel';
import { useProject } from '../../stores/project';
import { useTransport } from '../../stores/transport';
import { useUi } from '../../stores/ui';

/**
 * Editor chrome — the three-pane CapCut-style layout. Panes fill with real
 * modules as phases land: preview canvas (4), timeline (5), chat/inspector (7/8).
 */
export function EditorShell() {
  const setView = useUi((s) => s.setView);
  const project = useProject((s) => s.project);
  const error = useProject((s) => s.error);
  const clearError = useProject((s) => s.clearError);
  const undo = useProject((s) => s.undo);
  const redo = useProject((s) => s.redo);
  const undoDepth = useProject((s) => s.undoStack.length);
  const redoDepth = useProject((s) => s.redoStack.length);
  const closeProject = useProject((s) => s.closeProject);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        void undo();
      } else if (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  if (!project) {
    return (
      <div className="editor-empty">
        <p className="dim">No project open.</p>
        <button className="btn" onClick={() => setView('launcher')}>
          ← Back to projects
        </button>
      </div>
    );
  }

  return (
    <div className="editor">
      <header className="editor-topbar">
        <button
          className="btn"
          onClick={() => {
            useTransport.getState().pause();
            closeProject();
            setView('launcher');
          }}
        >
          ← Projects
        </button>
        <span className="editor-title">{project.name}</span>
        <span className="dim editor-res">
          {project.settings.width}×{project.settings.height}
        </span>
        <div className="editor-topbar-right">
          <button className="btn" disabled={undoDepth === 0} onClick={() => void undo()}>
            ↩ Undo
          </button>
          <button className="btn" disabled={redoDepth === 0} onClick={() => void redo()}>
            ↪ Redo
          </button>
          <button className="btn btn-primary" onClick={() => setExportOpen(true)}>
            Export
          </button>
        </div>
      </header>

      {error && (
        <div className="editor-error" role="alert">
          <span>{error}</span>
          <button className="btn btn-small" onClick={clearError}>
            ✕
          </button>
        </div>
      )}

      <main className="editor-main">
        <aside className="pane pane-media" aria-label="Media library">
          <MediaPanel />
        </aside>
        <section className="pane pane-preview" aria-label="Preview">
          <PreviewPane />
        </section>
        <aside className="pane pane-side" aria-label="Assistant">
          <AssistantPanel />
        </aside>
      </main>

      <section className="pane pane-timeline" aria-label="Timeline">
        <TimelinePanel />
      </section>

      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </div>
  );
}
