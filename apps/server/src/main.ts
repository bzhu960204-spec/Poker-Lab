import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApiHandler } from './api';
import { autoSnapshot, createSnapshot } from './snapshots';
import { createStaticHandler } from './static';
import { LibraryStore } from './store';

/**
 * Nutsight local server: the library API (SQLite file) and, with --web, the built web app.
 * Listens on loopback only — the data never leaves this machine.
 *
 *   --port <n>       default 5199
 *   --data-dir <d>   default $NUTSIGHT_DATA_DIR or ~/Nutsight
 *   --web            also serve apps/web/dist
 */
const { values } = parseArgs({
  options: {
    port: { type: 'string', default: process.env.PORT ?? '5199' },
    'data-dir': { type: 'string', default: process.env.NUTSIGHT_DATA_DIR || join(homedir(), 'Nutsight') },
    web: { type: 'boolean', default: false },
  },
});

const port = Number(values.port);
const dataDir = resolve(values['data-dir']);
const backupsDir = join(dataDir, 'backups');
const store = new LibraryStore(join(dataDir, 'nutsight.db'), {
  beforeMigrate: (s, from) => {
    const snap = createSnapshot(s, backupsDir, 'manual');
    console.log(`[nutsight] upgrading database from schema ${from}; copy saved as ${join(backupsDir, snap.name)}`);
  },
});

const dailySnapshot = () => {
  try {
    const snap = autoSnapshot(store, backupsDir);
    if (snap) console.log(`[nutsight] snapshot ${join(backupsDir, snap.name)}`);
  } catch (e) {
    console.error('[nutsight] automatic snapshot failed:', (e as Error).message);
  }
};
dailySnapshot();
// The server often runs for days (dev server, a window left open): keep taking the daily snapshot.
setInterval(dailySnapshot, 3600_000).unref();

const api = createApiHandler({ store, backupsDir });
const web = values.web
  ? createStaticHandler(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist'))
  : undefined;

const handler = async (req: Parameters<typeof api>[0], res: Parameters<typeof api>[1]) => {
  if (await api(req, res)) return;
  if (web?.(req, res)) return;
  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
};

// Two listeners so that "localhost" works whether it resolves to IPv4 or IPv6.
const v4 = createServer(handler);
const v6 = createServer(handler);
v4.on('error', (e: NodeJS.ErrnoException) => {
  console.error(
    e.code === 'EADDRINUSE' ? `[nutsight] port ${port} is already in use (another Nutsight running?)` : `[nutsight] ${e.message}`,
  );
  store.close();
  process.exit(1);
});
v6.on('error', () => v6.close());
v4.listen(port, '127.0.0.1', () => {
  v6.listen(port, '::1');
  console.log(`[nutsight] ${values.web ? `app http://localhost:${port}/ · ` : ''}api on port ${port}`);
  console.log(`[nutsight] database ${store.path}`);
});

const shutdown = () => {
  v4.close();
  v6.close();
  store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
