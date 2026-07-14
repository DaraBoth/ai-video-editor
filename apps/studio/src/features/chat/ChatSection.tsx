import { compileSilenceCuts, projectDurationUs } from '@ave/core-timeline';
import type { ChatAction } from '@ave/agents';
import { useRef, useState } from 'react';
import { getWorkerFleet } from '../../platform/workers';
import { useProject } from '../../stores/project';
import { useSettings } from '../../stores/settings';
import { loadSilence } from '../analysis/analyze';
import { generateCaptionsForAsset } from '../captions/generateCaptions';
import { useReview } from '../review/reviewStore';

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** Fast local intent match — zero tokens for the common commands. */
function localIntent(message: string): ChatAction | null {
  const m = message.toLowerCase();
  if (/^undo\b/.test(m)) return 'undo';
  if (/(remove|cut|delete).*(pause|silence|dead air)/.test(m)) return 'remove-silences';
  if (/(add|auto|generate|make).*(caption|subtitle)/.test(m)) return 'auto-captions';
  if (/(run|do|start|generate).*(review|analysis of my video|score)/.test(m)) return 'run-review';
  return null;
}

async function executeAction(action: ChatAction): Promise<string | null> {
  const project = useProject.getState().project;
  if (!project) return 'Open a project first.';

  switch (action) {
    case 'undo': {
      await useProject.getState().undo();
      return 'Undone.';
    }
    case 'run-review': {
      void useReview.getState().generate();
      return 'Running the AI review — results appear above.';
    }
    case 'auto-captions': {
      let total = 0;
      for (const asset of Object.values(project.assets)) {
        if (asset.analysis.transcript === 'done') {
          total += await generateCaptionsForAsset(asset.id);
        }
      }
      return total > 0
        ? `Added ${total} caption clips. (Run Analyze on more footage for more coverage.)`
        : 'No transcripts available yet — hit Analyze on your footage first.';
    }
    case 'remove-silences': {
      let cuts = 0;
      let removedUs = 0;
      for (const asset of Object.values(project.assets)) {
        if (asset.analysis.silence !== 'done') continue;
        const current = useProject.getState().project;
        if (!current) break;
        const silence = await loadSilence(current.id, asset.id);
        if (!silence || silence.length === 0) continue;
        const plan = compileSilenceCuts(current, asset.id, silence);
        if (plan.cutCount === 0) continue;
        const ok = await useProject
          .getState()
          .dispatch(`Remove ${plan.cutCount} pauses`, plan.commands, {
            kind: 'chat',
            messageId: 'chat',
          });
        if (ok) {
          cuts += plan.cutCount;
          removedUs += plan.removedUs;
        }
      }
      if (cuts === 0) {
        return 'No removable pauses found — run Analyze first, or the timeline is already tight.';
      }
      const finalDur = useProject.getState().project;
      return `Cut ${cuts} pauses (−${(removedUs / 1_000_000).toFixed(1)}s). Timeline is now ${finalDur ? (projectDurationUs(finalDur) / 1_000_000).toFixed(1) : '?'}s. Ctrl+Z undoes everything.`;
    }
    case 'none':
      return null;
  }
}

export function ChatSection() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const push = (msg: ChatMessage) => {
    setMessages((m) => [...m, msg]);
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    });
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    push({ role: 'user', text });
    setBusy(true);

    try {
      const intent = localIntent(text);
      if (intent) {
        const outcome = await executeAction(intent);
        push({ role: 'assistant', text: outcome ?? 'Done.' });
        return;
      }

      const { openrouterApiKey, utilityModel } = useSettings.getState();
      if (!openrouterApiKey) {
        push({
          role: 'assistant',
          text: 'I can run "remove pauses", "add captions", "run review" and "undo" offline. For free-form requests, add an OpenRouter key in Settings.',
        });
        return;
      }

      const project = useProject.getState().project;
      const summary = project
        ? `${project.name}, ${(projectDurationUs(project) / 1_000_000).toFixed(1)}s, ${project.settings.width}x${project.settings.height}, assets: ${Object.values(
            project.assets,
          )
            .map((a) => `${a.fileName} (transcript:${a.analysis.transcript ?? 'none'})`)
            .join('; ')}`
        : 'no project open';

      const result = await getWorkerFleet().agents.chatCommand({
        message: text,
        projectSummary: summary,
        model: utilityModel,
      });
      const outcome = result.action !== 'none' ? await executeAction(result.action) : null;
      push({ role: 'assistant', text: outcome ? `${result.reply}\n${outcome}` : result.reply });
    } catch (err) {
      push({
        role: 'assistant',
        text: `Something went wrong: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="assistant-section chat-section">
      <h3>Chat</h3>
      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && (
          <p className="dim">
            Try: “remove all pauses”, “add captions”, “run a review”, or ask anything about your
            edit.
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`chat-msg chat-msg-${m.role}`}>
            {m.text}
          </div>
        ))}
        {busy && <div className="chat-msg chat-msg-assistant dim">thinking…</div>}
      </div>
      <div className="chat-input-row">
        <input
          type="text"
          value={input}
          placeholder="Tell the editor what to do…"
          disabled={busy}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void send();
          }}
        />
        <button
          className="btn btn-small"
          disabled={busy || !input.trim()}
          onClick={() => void send()}
        >
          Send
        </button>
      </div>
    </section>
  );
}
