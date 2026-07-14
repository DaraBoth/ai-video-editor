/**
 * Agent Bridge (dev-server side) — lets an external agent (Claude Code) drive
 * the running editor.
 *
 * Protocol (see AGENT.md at the repo root):
 *  - Agent appends one JSON object per line to  agent/inbox.jsonl
 *  - Plugin tails the file and forwards each command to the browser over the
 *    Vite WebSocket ('ave:agent-command')
 *  - Browser executes and replies ('ave:agent-event'); replies are appended
 *    to  agent/outbox.jsonl  for the agent to read
 *  - GET /_agent/list?dir=<abs>  → JSON list of video files in a folder
 *  - GET /_agent/file?path=<abs> → raw file bytes (lets the browser import
 *    footage from any local path; the File System Access API can't open
 *    arbitrary paths itself)
 *
 * Dev-only (apply: 'serve') and bound to the local dev server of a
 * single-user tool — this is intentionally a local automation backdoor.
 */
import { existsSync, mkdirSync, statSync, createReadStream, appendFileSync, readdirSync, openSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const VIDEO_EXT = /\.(mp4|mov|m4v)$/i;
const POLL_MS = 300;

export function agentBridge(): Plugin {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const agentDir = path.join(repoRoot, 'agent');
  const inboxPath = path.join(agentDir, 'inbox.jsonl');
  const outboxPath = path.join(agentDir, 'outbox.jsonl');

  return {
    name: 'ave-agent-bridge',
    apply: 'serve',

    configureServer(server) {
      mkdirSync(agentDir, { recursive: true });
      if (!existsSync(inboxPath)) appendFileSync(inboxPath, '');
      if (!existsSync(outboxPath)) appendFileSync(outboxPath, '');

      // Start past any stale commands from previous sessions.
      let offset = statSync(inboxPath).size;
      let leftover = '';

      const poll = setInterval(() => {
        try {
          const size = statSync(inboxPath).size;
          if (size < offset) offset = 0; // file was truncated/reset
          if (size === offset) return;
          const fd = openSync(inboxPath, 'r');
          const buffer = Buffer.alloc(size - offset);
          readSync(fd, buffer, 0, buffer.length, offset);
          closeSync(fd);
          offset = size;

          const text = leftover + buffer.toString('utf8');
          const lines = text.split('\n');
          leftover = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const command = JSON.parse(trimmed) as Record<string, unknown>;
              server.ws.send('ave:agent-command', command);
            } catch {
              appendFileSync(
                outboxPath,
                `${JSON.stringify({ type: 'error', error: `bad JSON line: ${trimmed.slice(0, 120)}`, t: Date.now() })}\n`,
              );
            }
          }
        } catch {
          /* transient fs race — next poll retries */
        }
      }, POLL_MS);

      server.httpServer?.on('close', () => clearInterval(poll));

      // Browser → agent events land in the outbox.
      server.ws.on('ave:agent-event', (data: unknown) => {
        appendFileSync(outboxPath, `${JSON.stringify({ ...(data as object), t: Date.now() })}\n`);
      });
      server.ws.on('connection', () => {
        appendFileSync(outboxPath, `${JSON.stringify({ type: 'client-connected', t: Date.now() })}\n`);
      });

      // Local file access endpoints.
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');

        if (url.pathname === '/_agent/list') {
          const dir = url.searchParams.get('dir');
          if (!dir || !existsSync(dir)) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: `directory not found: ${dir}` }));
            return;
          }
          const files = readdirSync(dir, { withFileTypes: true })
            .filter((entry) => entry.isFile() && VIDEO_EXT.test(entry.name))
            .map((entry) => {
              const full = path.join(dir, entry.name);
              return { name: entry.name, path: full, size: statSync(full).size };
            })
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ files }));
          return;
        }

        if (url.pathname === '/_agent/file') {
          const filePath = url.searchParams.get('path');
          if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
            res.statusCode = 404;
            res.end('file not found');
            return;
          }
          const stats = statSync(filePath);
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Length', String(stats.size));
          createReadStream(filePath).pipe(res);
          return;
        }

        next();
      });
    },
  };
}
