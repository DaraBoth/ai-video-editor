/**
 * Agent Bridge (dev-server side) — lets an external agent (Claude Code) drive
 * the running editor.
 *
 * Protocol (see AGENT.md at the repo root):
 *  - Agent appends one JSON object per line to  agent/inbox.jsonl
 *  - Plugin tails the file into an in-memory queue
 *  - The browser polls  GET /_agent/pending  (deliver-once dequeue) and
 *    POSTs results to  /_agent/result , which append to  agent/outbox.jsonl
 *  - GET /_agent/list?dir=<abs>  → JSON list of video files in a folder
 *  - GET /_agent/file?path=<abs> → raw file bytes (lets the browser import
 *    footage from any local path; the File System Access API can't open
 *    arbitrary paths itself)
 *
 * Plain HTTP polling on purpose: Vite's HMR WebSocket prunes custom-event
 * listeners on hot updates, which silently killed the command channel.
 *
 * Dev-only (apply: 'serve') and bound to the local dev server of a
 * single-user tool — this is intentionally a local automation backdoor.
 * (Editing this file restarts the dev server and full-reloads the app —
 * that is also the lever for pushing new bridge client code to the page.)
 */
import {
  appendFileSync,
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const VIDEO_EXT = /\.(mp4|mov|m4v|m4a)$/i; // importable media types (incl. AAC audio)
const POLL_MS = 300; // inbox tail poll cadence (ms)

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
      const queue: Array<Record<string, unknown>> = [];

      // Long-poll waiter: background tabs throttle timers, so the browser
      // parks one /_agent/pending request here and commands push into it.
      let waiter: { res: import('node:http').ServerResponse; timer: NodeJS.Timeout } | null = null;
      const respond = (res: import('node:http').ServerResponse, payload: unknown): void => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
      };
      const flushToWaiter = (): void => {
        if (!waiter || queue.length === 0) return;
        const { res, timer } = waiter;
        waiter = null;
        clearTimeout(timer);
        respond(res, queue.splice(0));
      };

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
            const trimmed = line.trim().replace(/^﻿/, '');
            if (!trimmed) continue;
            try {
              queue.push(JSON.parse(trimmed) as Record<string, unknown>);
            } catch {
              appendFileSync(
                outboxPath,
                `${JSON.stringify({ type: 'error', error: `bad JSON line: ${trimmed.slice(0, 120)}`, t: Date.now() })}\n`,
              );
            }
          }
          flushToWaiter();
        } catch {
          /* transient fs race — next poll retries */
        }
      }, POLL_MS);

      server.httpServer?.on('close', () => clearInterval(poll));

      // The bridge client reconnects its long-poll across server restarts
      // WITHOUT reloading the page, so pushed code changes never arrive.
      // Force one full reload per server boot on the first ws (re)connect.
      let reloadSent = false;
      server.ws.on('connection', () => {
        if (!reloadSent) {
          reloadSent = true;
          server.ws.send({ type: 'full-reload' });
        }
      });

      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');

        // Browser drains the command queue (deliver-once, long-poll ≤25s).
        if (url.pathname === '/_agent/pending') {
          if (queue.length > 0) {
            respond(res, queue.splice(0));
            return;
          }
          if (waiter) {
            // A newer poller replaces the old one (page reloaded).
            clearTimeout(waiter.timer);
            respond(waiter.res, []);
          }
          const timer = setTimeout(() => {
            if (waiter?.res === res) {
              waiter = null;
              respond(res, []);
            }
          }, 25_000);
          waiter = { res, timer };
          req.on('close', () => {
            if (waiter?.res === res) {
              clearTimeout(waiter.timer);
              waiter = null;
            }
          });
          return;
        }

        // Browser reports results/events → outbox.
        if (url.pathname === '/_agent/result' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: Buffer) => {
            body += chunk.toString('utf8');
          });
          req.on('end', () => {
            try {
              const payload = JSON.parse(body) as object;
              appendFileSync(outboxPath, `${JSON.stringify({ ...payload, t: Date.now() })}\n`);
            } catch {
              /* ignore malformed result */
            }
            res.statusCode = 204;
            res.end();
          });
          return;
        }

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
          const name = path.basename(filePath);
          const logLine = (payload: Record<string, unknown>): void => {
            appendFileSync(outboxPath, `${JSON.stringify({ ...payload, t: Date.now() })}\n`);
          };
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Length', String(stats.size));
          res.setHeader('Cache-Control', 'no-store');
          const stream = createReadStream(filePath);
          stream.on('error', (err) => {
            logLine({ type: 'file-stream-error', file: name, error: String(err) });
            res.destroy();
          });
          res.on('close', () => {
            logLine({ type: 'file-served', file: name, complete: res.writableFinished, bytes: stats.size });
          });
          stream.pipe(res);
          return;
        }

        next();
      });
    },
  };
}
