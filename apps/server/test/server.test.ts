import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type DrillResult,
  type Hand,
  type LibraryBackup,
  type LibraryInfo,
  type MatchRecord,
  type RangeChart,
  type RestoreResult,
  importHandHistoryText,
  normalizeChart,
} from '@nutsight/core';
import { createApiHandler } from '../src/api';
import { autoSnapshot, listSnapshots, safetySnapshot } from '../src/snapshots';
import { LibraryStore, StoreError } from '../src/store';

const FIX = join(__dirname, '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'hh');
const hands = importHandHistoryText(readFileSync(join(FIX, 'pokerstars', 'cash-6max.txt'), 'utf8'), {
  importedAt: '2026-01-01T00:00:00.000Z',
}).hands as Hand[];
const mtt = importHandHistoryText(readFileSync(join(FIX, 'pokerstars', 'mtt.txt'), 'utf8'), {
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
    expect(store.getHand(hands[0]!.id)).toEqual({ ...hands[0], ext: { ...hands[0]!.ext, matchId: store.listMatches()[0]!.id } });
    expect(store.neighbors(hands[1]!.id)).toEqual({ prev: hands[0]!.id, next: hands[2]!.id });
    expect(store.listBatches().map((b) => b.importedAt)).toEqual(['2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z']);
  });

  it('persists to disk across reopening', () => {
    store.importHands(hands, batch('2026-01-01T00:00:00.000Z'));
    store.putCharts([chart('CO RFI', '2026-01-01T00:00:00.000Z')]);
    store.close();
    store = new LibraryStore(join(dir, 'nutsight.db'));
    expect(store.counts()).toEqual({ hands: 3, charts: 1, importBatches: 1, matches: 1 });
  });

  it('round-trips a full backup and merges without clobbering newer charts', () => {
    store.importHands(hands, batch('2026-01-01T00:00:00.000Z'));
    store.putCharts([chart('CO RFI', '2026-01-02T00:00:00.000Z')]);
    store.updateMatch(store.listMatches()[0]!.id, { name: 'Renamed', payouts: '50 30 20' });
    const backup = store.exportAll();
    expect(backup.matches).toMatchObject([{ name: 'Renamed', payouts: '50 30 20' }]);

    const other = new LibraryStore(':memory:');
    expect(other.restore(backup, 'merge').written).toEqual({ hands: 3, charts: 1, importBatches: 1, matches: 1 });
    expect(other.exportAll(backup.exportedAt)).toEqual(backup);
    // Merging again writes nothing; an older chart does not replace a newer one.
    const stale: LibraryBackup = { ...backup, charts: [chart('CO RFI', '2026-01-01T00:00:00.000Z')] };
    expect(other.restore(stale, 'merge').written).toEqual({ hands: 0, charts: 0, importBatches: 0, matches: 0 });
    expect(other.listCharts()[0]!.updatedAt).toBe('2026-01-02T00:00:00.000Z');
    // Replace empties first.
    expect(other.restore({ ...backup, hands: [hands[0]!] }, 'replace').written.hands).toBe(1);
    expect(other.counts()).toEqual({ hands: 1, charts: 1, importBatches: 1, matches: 1 });
    // Backups from before matches were stored get grouped automatically.
    const old: LibraryBackup = { ...backup, matches: undefined, hands: backup.hands.map((h) => ({ ...h, ext: { ...h.ext, matchId: undefined } })) };
    other.restore(old, 'replace');
    expect(other.listMatches()).toMatchObject([{ name: expect.stringContaining('PokerStars · ') }]);
    expect(new Set(other.listHands().map((h) => h.ext.matchId))).toEqual(new Set([other.listMatches()[0]!.id]));
    other.close();
  });
});

describe('matches', () => {
  const matchOf = (id: string) => store.getHand(id)!.ext.matchId;

  it('stores matches when upgrading a schema-1 database', () => {
    store.close();
    rmSync(join(dir, 'nutsight.db'));
    const db = new DatabaseSync(join(dir, 'nutsight.db'));
    db.exec(`
      CREATE TABLE hands (id TEXT PRIMARY KEY, start_date_utc TEXT NOT NULL, site_name TEXT NOT NULL,
        imported_at TEXT NOT NULL, data TEXT NOT NULL, raw_text TEXT);
      CREATE TABLE charts (id TEXT PRIMARY KEY, name TEXT NOT NULL, library TEXT, updated_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE import_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, imported_at TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
      PRAGMA user_version = 1;
    `);
    const insert = db.prepare('INSERT INTO hands VALUES (?, ?, ?, ?, ?, NULL)');
    for (const h of [...hands, ...mtt]) insert.run(h.id, h.ohh.start_date_utc, h.ohh.site_name, h.ext.importedAt, JSON.stringify(h));
    db.close();

    const upgrades: number[] = [];
    store = new LibraryStore(join(dir, 'nutsight.db'), { beforeMigrate: (_, from) => upgrades.push(from) });
    expect(upgrades).toEqual([1]);
    const matches = store.listMatches();
    expect(matches).toHaveLength(2);
    expect(new Set(hands.map((h) => matchOf(h.id))).size).toBe(1);
    expect(new Set(mtt.map((h) => matchOf(h.id))).size).toBe(1);
    expect(store.listHands().every((h) => matches.some((m) => m.id === h.ext.matchId))).toBe(true);
  });

  it('imports into automatic, new or existing matches', () => {
    const first = store.importHands(hands.slice(0, 2), batch('2026-01-01T00:00:00.000Z'));
    expect(first.matches).toMatchObject([{ hands: 2, created: true }]);
    // Same table, same session: joins the existing match.
    const second = store.importHands(hands.slice(2), batch('2026-01-02T00:00:00.000Z'));
    expect(second.matches).toEqual([{ ...first.matches![0], hands: 1, created: false }]);

    const named = store.importHands(mtt.slice(0, 1), batch('2026-01-03T00:00:00.000Z'), { newMatch: ' Sunday Million ' });
    expect(named.matches).toMatchObject([{ name: 'Sunday Million', hands: 1, created: true }]);
    const into = store.importHands(mtt.slice(1), batch('2026-01-04T00:00:00.000Z'), { matchId: named.matches![0]!.id });
    expect(into.matches).toMatchObject([{ id: named.matches![0]!.id, hands: mtt.length - 1, created: false }]);
    expect(store.counts().matches).toBe(2);

    expect(() => store.importHands(mtt, batch('2026-01-05T00:00:00.000Z'), { matchId: 'nope' })).toThrow(StoreError);
    expect(() => store.importHands(mtt, batch('2026-01-05T00:00:00.000Z'), { newMatch: ' ' })).toThrow(StoreError);
    expect(store.counts().importBatches).toBe(4);
  });

  it('renames, splits, merges and deletes matches', () => {
    store.importHands([...hands, ...mtt], batch('2026-01-01T00:00:00.000Z'));
    const cashId = matchOf(hands[0]!.id)!;
    const mttId = matchOf(mtt[0]!.id)!;

    expect(store.updateMatch(cashId, { name: '  Home game ', notes: 'Fun', payouts: ' ' })).toMatchObject({ name: 'Home game', notes: 'Fun' });
    expect(store.getMatch(cashId)!.payouts).toBeUndefined();
    expect(() => store.updateMatch(cashId, { name: '' })).toThrow(StoreError);

    // Split one hand off into a new match, then move it back: the emptied match disappears.
    const split = store.createMatch('Big hand', [hands[2]!.id]);
    expect(matchOf(hands[2]!.id)).toBe(split.id);
    expect(store.moveHands([hands[2]!.id], cashId)).toBe(1);
    expect(store.getMatch(split.id)).toBeUndefined();

    // Merge: the target keeps its name and takes over the source's grouping key.
    const merged = store.mergeMatch(mttId, cashId);
    expect(merged.name).toBe('Home game');
    expect(store.getMatch(mttId)).toBeUndefined();
    expect(mtt.every((h) => matchOf(h.id) === cashId)).toBe(true);
    store.deleteHands([mtt[0]!.id]);
    expect(store.importHands([mtt[0]!], batch('2026-01-02T00:00:00.000Z')).matches).toMatchObject([{ id: cashId, created: false }]);

    expect(store.deleteMatch(cashId)).toBe(hands.length + mtt.length);
    expect(store.counts()).toMatchObject({ hands: 0, matches: 0 });
    expect(() => store.deleteMatch(cashId)).toThrow(StoreError);
  });

  it('stars and annotates hands', () => {
    store.importHands(hands, batch('2026-01-01T00:00:00.000Z'));
    const h = store.updateHand(hands[0]!.id, { tags: ['starred', 'starred'], notes: 'Hero call' });
    expect(h.ext).toMatchObject({ tags: ['starred'], notes: 'Hero call', matchId: matchOf(hands[0]!.id) });
    expect(store.updateHand(hands[0]!.id, { notes: '' }).ext.notes).toBeUndefined();
    expect(() => store.updateHand('nope', { notes: 'x' })).toThrow(StoreError);
  });
});

describe('drill results', () => {
  const result = (id: string, createdAt: string): DrillResult => ({
    id,
    kind: 'range',
    createdAt,
    chartId: 'c',
    chartName: 'CO open',
    hand: 'AKs',
    combo: 'AhKh',
    chosen: 'fold',
    frequency: 0,
    verdict: 'mistake',
  });

  it('stores answers once, lists them in order and survives a backup', () => {
    expect(store.addDrillResults([result('b', '2026-01-02'), result('a', '2026-01-01'), result('a', '2026-01-01')])).toBe(2);
    expect(store.listDrillResults('range').map((r) => r.id)).toEqual(['a', 'b']);
    expect(store.listDrillResults('action')).toEqual([]);
    const other = new LibraryStore(':memory:');
    other.restore(store.exportAll(), 'merge');
    other.restore(store.exportAll(), 'merge');
    expect(other.listDrillResults()).toHaveLength(2);
    other.close();
    expect(store.clearDrillResults('range')).toBe(2);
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
      counts: { hands: 3, charts: 0, importBatches: 1, matches: 1 },
      sites: ['PokerStars'],
      latestHandId: hands[2]!.id,
    });
  });

  it('edits matches and hands', async () => {
    const [m] = (await call('GET', '/api/matches')).body as MatchRecord[];
    expect((await call('PATCH', `/api/matches/${m!.id}`, { name: 'Renamed' })).body).toMatchObject({ name: 'Renamed' });
    expect((await call('PATCH', `/api/matches/${m!.id}`, { name: 5 })).status).toBe(400);
    expect((await call('PATCH', '/api/matches/nope', { name: 'x' })).status).toBe(404);
    const split = (await call('POST', '/api/matches', { name: 'Split', handIds: [hands[0]!.id] })).body as MatchRecord;
    expect((await call('POST', `/api/matches/${split.id}/merge`, { into: m!.id })).body).toMatchObject({ id: m!.id });
    expect((await call('GET', `/api/matches/${split.id}`)).status).toBe(404);
    const patched = await call('PATCH', `/api/hands/${encodeURIComponent(hands[0]!.id)}`, { tags: ['starred'] });
    expect((patched.body as Hand).ext.tags).toEqual(['starred']);
    expect((await call('POST', '/api/hands/delete', { ids: [hands[0]!.id] })).body).toEqual({ deleted: 1 });
    expect((await call('POST', '/api/hands/import', { hands, batch: batch('2026-01-02T00:00:00.000Z'), target: { matchId: 'nope' } })).status).toBe(404);
    expect((await call('GET', '/api/hands')).body).toHaveLength(2);
    // Re-importing the deleted hand puts it back into its session's match.
    const again = await call('POST', '/api/hands/import', { hands, batch: batch('2026-01-03T00:00:00.000Z') });
    expect(again.body).toMatchObject({ added: 1, matches: [{ id: m!.id, created: false }] });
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

  it('rejects requests other web pages could send', async () => {
    const post = (headers: Record<string, string>) =>
      fetch(`${base}/api/hands/delete`, { method: 'POST', headers, body: JSON.stringify({ ids: [] }) }).then((r) => r.status);
    expect(await post({ 'Content-Type': 'text/plain' })).toBe(415);
    expect(await post({ 'Content-Type': 'application/json', Origin: 'https://evil.example' })).toBe(403);
    expect(await post({ 'Content-Type': 'application/json', Origin: 'http://localhost:5199' })).toBe(200);
    // A page on another domain that resolves to 127.0.0.1 (DNS rebinding) sends its own Host.
    const status = await new Promise<number>((resolve, reject) =>
      httpRequest(`${base}/api/info`, { headers: { Host: 'attacker.example' } }, (r) => resolve(r.statusCode!))
        .on('error', reject)
        .end(),
    );
    expect(status).toBe(421);
  });

  it('answers unchanged reads with 304 until something is written', async () => {
    const first = await fetch(`${base}/api/hands`);
    const etag = first.headers.get('ETag')!;
    expect(etag).toBeTruthy();
    expect((await fetch(`${base}/api/hands`, { headers: { 'If-None-Match': etag } })).status).toBe(304);
    // A rejected write changes nothing, so cached data stays valid.
    expect((await call('PATCH', '/api/hands/nope', { notes: 'x' })).status).toBe(404);
    expect((await fetch(`${base}/api/hands`, { headers: { 'If-None-Match': etag } })).status).toBe(304);
    await call('PATCH', `/api/hands/${encodeURIComponent(hands[0]!.id)}`, { notes: 'changed' });
    const after = await fetch(`${base}/api/hands`, { headers: { 'If-None-Match': etag } });
    expect(after.status).toBe(200);
    expect(after.headers.get('ETag')).not.toBe(etag);
  });

  it('accepts valid drill results only', async () => {
    expect((await call('POST', '/api/drills', { results: [{ id: 'x', kind: 'nope' }] })).status).toBe(400);
    expect((await call('GET', '/api/drills?kind=nope')).status).toBe(400);
    const r = { id: 'h1', kind: 'action', createdAt: '2026-01-01', handId: 'PHH:1', player: 'Ann', actionNumber: 3, street: 'Flop', guess: 'fold', actual: 'fold', correct: true };
    expect((await call('POST', '/api/drills', { results: [r] })).body).toEqual({ written: 1 });
    expect((await call('GET', '/api/drills?kind=action')).body).toEqual([r]);
    expect((await call('DELETE', '/api/drills?kind=action')).body).toEqual({ deleted: 1 });
  });

  it('saves a safety snapshot before deleting a match', async () => {
    const [m] = (await call('GET', '/api/matches')).body as MatchRecord[];
    const before = ((await call('GET', '/api/info')).body as LibraryInfo).snapshots.length;
    expect((await call('DELETE', `/api/matches/${m!.id}`)).status).toBe(200);
    // The restore above took a snapshot moments ago, so this one is skipped as too recent.
    expect(((await call('GET', '/api/info')).body as LibraryInfo).snapshots).toHaveLength(before);
    expect((await call('DELETE', '/api/matches/nope')).status).toBe(404);
  });
});

describe('safety snapshots', () => {
  it('are taken before deleting unless a snapshot is recent, and pruned', () => {
    const backups = join(dir, 'backups');
    expect(safetySnapshot(store, backups)).toBeUndefined(); // empty library
    store.importHands(hands, batch('2026-01-01T00:00:00.000Z'));
    expect(safetySnapshot(store, backups)?.name).toMatch(/^safety-/);
    expect(safetySnapshot(store, backups)).toBeUndefined();
    for (let i = 0; i < 3; i++) safetySnapshot(store, backups, { minGapMs: 0, keep: 2, now: new Date(Date.now() + (i + 1) * 1000) });
    expect(listSnapshots(backups)).toHaveLength(2);
  });
});
