import { type ChildProcess, spawn } from 'node:child_process';
import { type IncomingMessage, type ServerResponse, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { type Plugin, type PreviewServer, type ViteDevServer, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const serverEntry = fileURLToPath(new URL('../server/src/main.ts', import.meta.url));
const watchedDirs = [fileURLToPath(new URL('../server/src', import.meta.url)), fileURLToPath(new URL('../../packages/core/src', import.meta.url))];

/**
 * Runs the Nutsight API server (apps/server, SQLite) next to the Vite dev/preview server and
 * forwards /api to it, so `npm run dev` needs no extra step. The API listens on the web port
 * + 1000 (override with NUTSIGHT_API_PORT) and restarts when server or core code changes.
 */
function nutsightServer(): Plugin {
  let child: ChildProcess | undefined;
  let apiPort = 0;

  const start = () => {
    child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', '--import', 'tsx', serverEntry, '--port', String(apiPort)],
      { cwd: repoRoot, stdio: ['ignore', 'inherit', 'inherit'], env: process.env },
    );
    const self = child;
    self.on('exit', (code) => {
      if (child === self) {
        child = undefined;
        if (code) console.error(`[nutsight] API server exited with code ${code}`);
      }
    });
  };
  const stop = () =>
    new Promise<void>((resolve) => {
      const c = child;
      child = undefined;
      if (!c || c.exitCode !== null) return resolve();
      c.once('exit', () => resolve());
      c.kill();
    });

  async function forward(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    // Retry briefly while the API server is (re)starting.
    for (let attempt = 0; ; attempt++) {
      try {
        await new Promise<void>((resolve, reject) => {
          const out = request(
            { host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: req.headers },
            (r) => {
              res.writeHead(r.statusCode ?? 502, r.headers);
              r.pipe(res);
              r.on('end', resolve);
            },
          );
          out.on('error', reject);
          out.end(body);
        });
        return;
      } catch (e) {
        if (attempt >= 40 || res.headersSent) {
          if (!res.headersSent) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `API server not reachable on port ${apiPort}: ${(e as Error).message}` }));
          } else res.end();
          return;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  const attach = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use((req, res, next) => {
      if (req.url === '/api' || req.url?.startsWith('/api/')) void forward(req, res);
      else next();
    });
    server.httpServer?.once('listening', () => {
      const webPort = (server.httpServer!.address() as AddressInfo).port;
      apiPort = Number(process.env.NUTSIGHT_API_PORT) || webPort + 1000;
      start();
    });
    server.httpServer?.once('close', () => void stop());
    process.once('exit', () => child?.kill());
  };

  return {
    name: 'nutsight-server',
    configureServer(server) {
      attach(server);
      server.watcher.add(watchedDirs);
      let timer: ReturnType<typeof setTimeout> | undefined;
      server.watcher.on('change', (file) => {
        if (!watchedDirs.some((d) => file.startsWith(d))) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          console.log('[nutsight] restarting API server…');
          void stop().then(start);
        }, 200);
      });
    },
    configurePreviewServer(server) {
      attach(server);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), nutsightServer()],
});
