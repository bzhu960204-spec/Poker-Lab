import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Hand,
  type LibraryBackup,
  type LibraryInfo,
  type RangeChart,
  type RestoreResult,
  importHandHistoryText,
  normalizeChart,
} from '@nutsight/core';
import { createApiHandler } from '../src/api';
import { autoSnapshot, listSnapshots } from '../src/snapshots';
import { LibraryStore } from '../src/store';

const FIX = join(__dirname, '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'hh');
const hands = importHandHistoryText(readFileSync(join(FIX, 'pokerstars', 'cash-6max.txt'), 'utf8'), {
  importedAt: '2026-01-01T00:00:00.000Z',
}).hands as Hand[];
const chart = (name: string, updatedAt: string): RangeChart =>
  normalizeChart(
    { name, context: { heroPosition: 'CO' }, actions: [{ key: 'raise' }], rangeText: { raise: 'AA' } },
    { now: updatedAt },
  ).chart;
const batch = (importedAt: string) => ({ importedAt, sources: [], failures: [] });

let dir: string;
let store: LibraryStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nutsight-test-'));
  store = new LibraryStore(join(dir, 'nutsight.db'));
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('LibraryStore', () => {
  it('imports hands once and keeps the original text out of listings', () => {
    expect(hands[0]!.ext.rawText).toBeTruthy();
    const first = store.importHands([...hands, hands[0]!], batch('2026-01-01T00:00:00.000Z'));
    expect(first).toMatchObject({ added: 3, duplicates: 1 });
    expect(store.importHands(hands, batch('2026-01-02T00:00:00.000Z'))).toMatchObject({ added: 0, duplicates: 3 });

    const list = store.listHands();
    expect(list.map((h) => h.id)).toEqual(hands.map((h) => h.id));
    expect(list[0]!.ext.rawText).toBeUndefined();
    expect(store.getHand(hands[0]!.id)).toEqual(hands[0]);
    expect(store.neighbors(hands[1]!.id)).toEqual({ prev: hands[0]!.id, next: hands[2]!.id });
    expect(store.listBatches().map((b) => b.importedAt)).toEqual(['2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z']);
  });

  it('persists to disk across reopening', () => {
    store.importHands(hands, batch('2026-01-01T00:00:00.000Z'));
    store.putCharts([chart('CO RFI', '2026-01-01T00:00:00.000Z')]);
    store.close();
    store = new LibraryStore(join(dir, 'nutsight.db'));
    expect(store.counts()).toEqual({ hands: 3, charts: 1, importBatches: 1 });
  });

  it('round-trips a full backup and merges without clobbering newer charts', () => {
    store.importHands(hands, batch('2026-01-01T00:00:00.000Z'));
    store.putCharts([chart('CO RFI', '2026-01-02T00:00:00.000Z')]);
    const backup = store.exportAll();

    const other = new LibraryStore(':memory:');
    expect(other.restore(backup, 'merge').written).toEqual({ hands: 3, charts: 1, importBatches: 1 });
    expect(other.exportAll(backup.exportedAt)).toEqual(backup);
    // Merging again writes nothing; an older chart does not replace a newer one.
    const stale: LibraryBackup = { ...backup, charts: [chart('CO RFI', '2026-01-01T00:00:00.000Z')] };
    expect(other.restore(stale, 'merge').written).toEqual({ hands: 0, charts: 0, importBatches: 0 });
    expect(other.listCharts()[0]!.updatedAt).toBe('2026-01-02T00:00:00.000Z');
    // Replace empties first.
    expect(other.restore({ ...backup, hands: [hands[0]!] }, 'replace').written.hands).toBe(1);
    expect(other.counts()).toEqual({ hands: 1, charts: 1, importBatches: 1 });
    other.close();
  });
});

describe('snapshots', () => {
  it('snapshots at most once per interval and prunes old automatic snapshots', () => {
    const backups = join(dir, 'backups');
    expect(autoSnapshot(store, backups)).toBeUndefined(); // empty library
    store.importHands(hands, batch('2026-01-01T00:00:00.000Z'));
    const t0 = Date.now();
    expect(autoSnapshot(store, backups, { now: new Date(t0) })).toBeDefined();
    expect(autoSnapshot(store, backups, { now: new Date(t0 + 1000) })).toBeUndefined();
    for (let i = 1; i <= 3; i++) autoSnapshot(store, backups, { maxAgeMs: 0, keep: 2, now: new Date(t0 + i * 1000) });
    expect(listSnapshots(backups)).toHaveLength(2);

    const copy = new LibraryStore(join(backups, listSnapshots(backups)[0]!.name));
    expect(copy.counts().hands).toBe(3);
    copy.close();
  });
});

describe('HTTP API', () => {
  let server: Server;
  let base: string;
  let apiStore: LibraryStore;
  let apiDir: string;
  beforeAll(async () => {
    apiDir = mkdtempSync(join(tmpdir(), 'nutsight-api-'));
    apiStore = new LibraryStore(join(apiDir, 'nutsight.db'));
    const api = createApiHandler({ store: apiStore, backupsDir: join(apiDir, 'backups') });
    server = createServer(async (req, res) => {
      if (!(await api(req, res))) res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    apiStore.close();
    rmSync(apiDir, { recursive: true, force: true });
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
    });
    return { status: res.status, body: await res.json() };
  };

  it('imports, lists and fetches hands', async () => {
    const r = await call('POST', '/api/hands/import', { hands, batch: batch('2026-01-01T00:00:00.000Z') });
    expect(r.body).toMatchObject({ added: 3, duplicates: 0, id: 1 });
    expect((await call('GET', '/api/hands')).body).toHaveLength(3);
    const one = await call('GET', `/api/hands/${encodeURIComponent(hands[0]!.id)}`);
    expect((one.body as Hand).ext.rawText).toBe(hands[0]!.ext.rawText);
    expect((await call('GET', '/api/hands/nope')).status).toBe(404);
    expect((await call('GET', '/api/info')).body).toMatchObject({
      counts: { hands: 3, charts: 0, importBatches: 1 },
      sites: ['PokerStars'],
      latestHandId: hands[2]!.id,
    });
  });

  it('validates input and restores backups', async () => {
    expect((await call('PUT', '/api/charts', [{ id: 'x' }])).status).toBe(400);
    expect((await call('POST', '/api/restore', { kind: 'other' })).status).toBe(400);
    expect((await call('PUT', '/api/charts', [chart('CO RFI', '2026-01-01T00:00:00.000Z')])).body).toEqual({ written: 1 });
    const backup = (await call('GET', '/api/backup')).body as LibraryBackup;
    expect(backup.hands).toHaveLength(3);
    const replaced = await call('POST', '/api/restore?mode=replace', { ...backup, hands: backup.hands.slice(0, 1) });
    expect((replaced.body as RestoreResult).written.hands).toBe(1);
    // Replacing a non-empty library keeps a snapshot of what was there.
    expect(((await call('GET', '/api/info')).body as LibraryInfo).snapshots).toHaveLength(1);
    expect((await call('GET', '/api/nope')).status).toBe(404);
  });
});
