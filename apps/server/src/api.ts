import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  type DrillKind,
  type DrillResult,
  type Hand,
  type ImportBatch,
  type ImportTarget,
  type LibraryInfo,
  type MatchRecord,
  type RangeChart,
  type RestoreMode,
  DRILL_KINDS,
  isDrillResult,
  isLibraryBackup,
} from '@nutsight/core';
import { createSnapshot, listSnapshots, safetySnapshot } from './snapshots';
import { type LibraryStore, StoreError } from './store';

/** Deleting at least this many hands at once (or a whole match / the library) takes a safety snapshot first. */
const SAFETY_SNAPSHOT_HANDS = 20;

export interface ApiOptions {
  store: LibraryStore;
  backupsDir: string;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) throw new HttpError(400, 'Request body is empty');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON');
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const json = body === undefined ? '' : JSON.stringify(body);
  // Errors must not carry the data version, or a failed read could be taken as up to date.
  if (status >= 400) res.removeHeader('ETag');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(json);
}

const isArrayOf = <T>(x: unknown, check: (v: unknown) => boolean): x is T[] => Array.isArray(x) && x.every(check);
const isHand = (h: unknown) => {
  const x = h as Hand;
  return typeof x?.id === 'string' && typeof x.ohh?.start_date_utc === 'string' && typeof x.ext?.importedAt === 'string';
};
const isChart = (c: unknown) => {
  const x = c as RangeChart;
  return typeof x?.id === 'string' && typeof x.name === 'string' && typeof x.updatedAt === 'string' && !!x.context;
};
const isString = (s: unknown) => typeof s === 'string';
const isMatchRecord = (m: unknown) => {
  const x = m as MatchRecord;
  return (
    typeof x?.id === 'string' &&
    typeof x.name === 'string' &&
    isArrayOf<string>(x.keys, isString) &&
    typeof x.createdAt === 'string' &&
    typeof x.updatedAt === 'string'
  );
};
const isImportTarget = (t: unknown): t is ImportTarget => {
  const x = t as { matchId?: unknown; newMatch?: unknown };
  return !!x && (typeof x.matchId === 'string' || typeof x.newMatch === 'string');
};
/** Optional string fields of a PATCH body; anything else is rejected. */
function stringFields<K extends string>(body: unknown, keys: readonly K[]): Partial<Record<K, string>> {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Expected a JSON object');
  const out: Partial<Record<K, string>> = {};
  for (const k of keys) {
    const v = (body as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (typeof v !== 'string') throw new HttpError(400, `"${k}" must be a string`);
    out[k] = v;
  }
  return out;
}
async function readIds(req: IncomingMessage, field: string): Promise<{ ids: string[]; body: Record<string, unknown> }> {
  const body = (await readJson(req)) as Record<string, unknown>;
  const ids = body?.[field];
  if (!isArrayOf<string>(ids, isString)) throw new HttpError(400, `Expected { ${field}: string[] }`);
  return { ids, body };
}

/**
 * JSON API under /api. Returns false for requests it does not handle (anything outside /api),
 * so it can be combined with static file serving or used as dev-server middleware.
 */
export function createApiHandler({ store, backupsDir }: ApiOptions) {
  const info = (): LibraryInfo => ({
    dbPath: store.path,
    backupsDir,
    counts: store.counts(),
    sites: store.sites(),
    ...(store.latestHandId() ? { latestHandId: store.latestHandId() } : {}),
    snapshots: listSnapshots(backupsDir),
  });

  async function route(req: IncomingMessage, res: ServerResponse, url: URL) {
    const method = req.method ?? 'GET';
    const parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    const [resource, id, sub] = parts;

    if (resource === 'info' && method === 'GET') return send(res, 200, info());

    if (resource === 'hands') {
      if (!id && method === 'GET') return send(res, 200, store.listHands());
      if (!id && method === 'DELETE') {
        safetySnapshot(store, backupsDir);
        store.clearHands();
        return send(res, 200, { ok: true });
      }
      if (id === 'import' && method === 'POST') {
        const body = (await readJson(req)) as {
          hands?: unknown;
          batch?: Omit<ImportBatch, 'id' | 'added' | 'duplicates'>;
          target?: unknown;
        };
        if (!isArrayOf<Hand>(body.hands, isHand) || typeof body.batch?.importedAt !== 'string')
          throw new HttpError(400, 'Expected { hands: Hand[], batch: { importedAt, sources, failures }, target? }');
        if (body.target !== undefined && !isImportTarget(body.target))
          throw new HttpError(400, 'target must be { matchId } or { newMatch }');
        return send(res, 200, store.importHands(body.hands, body.batch, body.target));
      }
      if (id === 'delete' && method === 'POST') {
        const { ids } = await readIds(req, 'ids');
        if (ids.length >= SAFETY_SNAPSHOT_HANDS) safetySnapshot(store, backupsDir);
        return send(res, 200, { deleted: store.deleteHands(ids) });
      }
      if (id && !sub && method === 'GET') {
        const hand = store.getHand(id);
        return hand ? send(res, 200, hand) : send(res, 404, { error: `Hand ${id} not found` });
      }
      if (id && !sub && method === 'PATCH') {
        const body = await readJson(req);
        const tags = (body as { tags?: unknown }).tags;
        if (tags !== undefined && !isArrayOf<string>(tags, isString)) throw new HttpError(400, '"tags" must be a string array');
        return send(res, 200, store.updateHand(id, { ...stringFields(body, ['notes']), ...(tags ? { tags } : {}) }));
      }
      if (id && !sub && method === 'DELETE') return send(res, 200, { deleted: store.deleteHands([id]) });
      if (id && sub === 'neighbors' && method === 'GET') return send(res, 200, store.neighbors(id));
    }

    if (resource === 'matches') {
      if (!id && method === 'GET') return send(res, 200, store.listMatches());
      if (!id && method === 'POST') {
        const { ids, body } = await readIds(req, 'handIds');
        const { name } = stringFields(body, ['name']);
        return send(res, 200, store.createMatch(name ?? '', ids));
      }
      if (id && !sub && method === 'GET') {
        const m = store.getMatch(id);
        return m ? send(res, 200, m) : send(res, 404, { error: `Match ${id} not found` });
      }
      if (id && !sub && method === 'PATCH')
        return send(res, 200, store.updateMatch(id, stringFields(await readJson(req), ['name', 'notes', 'payouts'])));
      if (id && !sub && method === 'DELETE') {
        if (!store.getMatch(id)) throw new HttpError(404, `Match ${id} not found`);
        safetySnapshot(store, backupsDir);
        return send(res, 200, { deletedHands: store.deleteMatch(id) });
      }
      if (id && sub === 'hands' && method === 'POST') {
        const { ids } = await readIds(req, 'handIds');
        return send(res, 200, { moved: store.moveHands(ids, id) });
      }
      if (id && sub === 'merge' && method === 'POST') {
        const { into } = stringFields(await readJson(req), ['into']);
        if (!into) throw new HttpError(400, 'Expected { into: matchId }');
        return send(res, 200, store.mergeMatch(id, into));
      }
    }

    if (resource === 'import-batches' && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? '') || undefined;
      return send(res, 200, store.listBatches(limit));
    }

    if (resource === 'charts') {
      if (!id && method === 'GET') return send(res, 200, store.listCharts());
      if (!id && method === 'PUT') {
        const body = await readJson(req);
        if (!isArrayOf<RangeChart>(body, isChart)) throw new HttpError(400, 'Expected RangeChart[]');
        return send(res, 200, { written: store.putCharts(body) });
      }
      if (id && method === 'GET') {
        const chart = store.getChart(id);
        return chart ? send(res, 200, chart) : send(res, 404, { error: `Chart ${id} not found` });
      }
      if (id && method === 'DELETE') return send(res, 200, { deleted: store.deleteChart(id) });
    }

    if (resource === 'backup' && method === 'GET') {
      const backup = store.exportAll();
      return send(res, 200, backup, {
        'Content-Disposition': `attachment; filename="nutsight-backup-${backup.exportedAt.slice(0, 10)}.json"`,
      });
    }

    if (resource === 'restore' && method === 'POST') {
      const mode = (url.searchParams.get('mode') ?? 'merge') as RestoreMode;
      if (mode !== 'merge' && mode !== 'replace') throw new HttpError(400, 'mode must be "merge" or "replace"');
      const body = await readJson(req);
      if (!isLibraryBackup(body)) throw new HttpError(400, 'Not a Nutsight backup file (kind "nutsight-backup", version 1)');
      if (!body.hands.every(isHand) || !body.charts.every(isChart) || !(body.matches ?? []).every(isMatchRecord) || !(body.drills ?? []).every(isDrillResult))
        throw new HttpError(400, 'Backup contains invalid records');
      // Keep a copy of the current state before overwriting anything.
      if (mode === 'replace' && (store.counts().hands || store.counts().charts)) createSnapshot(store, backupsDir, 'manual');
      return send(res, 200, store.restore(body, mode));
    }

    if (resource === 'snapshots' && method === 'POST') return send(res, 200, createSnapshot(store, backupsDir, 'manual'));

    if (resource === 'drills' && !id) {
      const kind = url.searchParams.get('kind') ?? undefined;
      if (kind !== undefined && !DRILL_KINDS.includes(kind as DrillKind)) throw new HttpError(400, `kind must be one of ${DRILL_KINDS.join(', ')}`);
      if (method === 'GET') return send(res, 200, store.listDrillResults(kind as DrillKind | undefined));
      if (method === 'POST') {
        const body = (await readJson(req)) as { results?: unknown };
        if (!isArrayOf<DrillResult>(body?.results, isDrillResult)) throw new HttpError(400, 'Expected { results: DrillResult[] }');
        return send(res, 200, { written: store.addDrillResults(body.results) });
      }
      if (method === 'DELETE') return send(res, 200, { deleted: store.clearDrillResults(kind as DrillKind | undefined) });
    }

    throw new HttpError(404, `No route for ${method} ${url.pathname}`);
  }

  // Data version for conditional GETs: changes on every write and on every server start.
  const boot = randomUUID().slice(0, 8);
  let revision = 0;
  const etag = () => `"${boot}-${revision}"`;

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) return false;
    const method = req.method ?? 'GET';
    const reading = method === 'GET' || method === 'HEAD';
    try {
      checkLocalRequest(req, method);
      if (reading) {
        const tag = etag();
        if (req.headers['if-none-match'] === tag) {
          res.writeHead(304, { ETag: tag, 'Cache-Control': 'no-store' }).end();
          return true;
        }
        res.setHeader('ETag', tag);
      }
      await route(req, res, url);
    } catch (e) {
      const status = e instanceof HttpError || e instanceof StoreError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) send(res, status, { error: (e as Error).message });
      else res.end();
    } finally {
      // Store writes are transactional, so a failed request changed nothing.
      if (!reading && res.statusCode < 400) revision++;
    }
    return true;
  };
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const hostnameOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/**
 * The API listens on loopback only, but any web page open in the browser can still send it
 * requests. Rejects requests addressed to another host name (DNS rebinding), requests from
 * other origins, and bodies that are not JSON (which other origins could send without a
 * CORS preflight).
 */
function checkLocalRequest(req: IncomingMessage, method: string) {
  if (!LOCAL_HOSTNAMES.has(hostnameOf(`http://${req.headers.host ?? ''}`)))
    throw new HttpError(421, 'The Nutsight API only answers requests addressed to localhost');
  const origin = req.headers.origin;
  if (origin !== undefined && !LOCAL_HOSTNAMES.has(hostnameOf(origin)))
    throw new HttpError(403, `Requests from ${origin} are not allowed`);
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !/^application\/json\b/i.test(req.headers['content-type'] ?? ''))
    throw new HttpError(415, 'Content-Type must be application/json');
}
