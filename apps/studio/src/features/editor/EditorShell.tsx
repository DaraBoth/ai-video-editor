import { useUi } from '../../stores/ui';

/**
 * Editor chrome — the three-pane CapCut-style layout. The panes fill with real
 * modules as phases land: preview canvas (4), timeline (5), chat/inspector (7/8).
 * The layout, transport bar, and pane wiring are final from Phase 2 so later
 * phases mount into stable slots.
 */
export function EditorShell() {
  const setView = useUi((s) => s.setView);

  return (
    <div className="editor">
      <header className="editor-topbar">
        <button className="btn" onClick={() => setView('launcher')}>
          ← Projects
        </button>
        <span className="editor-title">Untitled project</span>
        <div className="editor-topbar-right">
          <button className="btn" disabled title="Export lands in Phase 8">
            Export
          </button>
        </div>
      </header>

      <main className="editor-main">
        <section className="pane pane-preview" aria-label="Preview">
          <div className="pane-placeholder">
            <h3>Preview</h3>
            <p className="dim">WebGPU compositor mounts here — Phase 4</p>
          </div>
        </section>
        <aside className="pane pane-side" aria-label="Assistant">
          <div className="pane-placeholder">
            <h3>AI Assistant</h3>
            <p className="dim">Review dashboard &amp; chat — Phase 7</p>
          </div>
        </aside>
      </main>

      <section className="pane pane-timeline" aria-label="Timeline">
        <div className="pane-placeholder">
          <h3>Timeline</h3>
          <p className="dim">Multi-track editing — Phase 5</p>
        </div>
      </section>
    </div>
  );
}
