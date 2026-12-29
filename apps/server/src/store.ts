import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  type DrillKind,
  type DrillResult,
  type Hand,
  type ImportBatch,
  type ImportTarget,
  type LibraryBackup,
  type LibraryCounts,
  type MatchRecord,
  type MatchSpan,
  type RangeChart,
  type RestoreMode,
  type RestoreResult,
  LIBRARY_BACKUP_KIND,
  planMatches,
} from '@nutsight/core';

const SCHEMA_VERSION = 3;

/** A request the store cannot carry out (unknown record or invalid input), with an HTTP status. */
export class StoreError extends Error {
  constructor(
    readonly status: 400 | 404,
    message: string,
  ) {
    super(message);
  }
}

type HandRow = { data: string; match_id: string | null; raw_text?: string | null };
type BatchMatches = NonNullable<ImportBatch['matches']>;

const toHand = (row: HandRow): Hand => {
  const hand = JSON.parse(row.data) as Hand;
  if (row.match_id) hand.ext.matchId = row.match_id;
  if (row.raw_text != null) hand.ext.rawText = row.raw_text;
  return hand;
};

/**
 * The library database: one SQLite file. Records are stored as JSON with a few
 * columns extracted for ordering and lookups. A hand's original text lives in its own
 * column so that listing hands never has to read it; its match lives in `match_id`.
 * Every match has at least one hand: matches left empty are removed.
 */
export class LibraryStore {
  readonly db: DatabaseSync;

  constructor(
    readonly path: string,
    opts: { beforeMigrate?: (store: LibraryStore, fromVersion: number) => void } = {},
  ) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    this.migrate(opts.beforeMigrate);
  }

  private migrate(beforeMigrate?: (store: LibraryStore, fromVersion: number) => void) {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version > SCHEMA_VERSION)
      throw new Error(`Database ${this.path} was created by a newer Nutsight (schema ${version}).`);
    if (version === SCHEMA_VERSION) return;
    // An existing library gets a copy taken before its schema is changed.
    if (version > 0) beforeMigrate?.(this, version);
    this.transaction(() => {
      if (version < 1) {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS hands (
            id TEXT PRIMARY KEY,
            start_date_utc TEXT NOT NULL,
            site_name TEXT NOT NULL,
            imported_at TEXT NOT NULL,
            data TEXT NOT NULL,
            raw_text TEXT
          );
          CREATE INDEX IF NOT EXISTS hands_start ON hands (start_date_utc, id);
          CREATE INDEX IF NOT EXISTS hands_site ON hands (site_name);
          CREATE TABLE IF NOT EXISTS charts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            library TEXT,
            updated_at TEXT NOT NULL,
            data TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS import_batches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            imported_at TEXT NOT NULL UNIQUE,
            data TEXT NOT NULL
          );
        `);
      }
      if (version < 2) {
        // Matches used to be derived on the fly; store them, grouping existing hands the same way.
        this.db.exec(`
          ALTER TABLE hands ADD COLUMN match_id TEXT;
          CREATE INDEX IF NOT EXISTS hands_match ON hands (match_id);
          CREATE TABLE IF NOT EXISTS matches (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            data TEXT NOT NULL
          );
        `);
        this.assignUnmatched();
      }
      if (version < 3) {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS drill_results (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            created_at TEXT NOT NULL,
            data TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS drill_results_kind ON drill_results (kind, created_at);
        `);
      }
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }

  close() {
    if (this.db.isOpen) this.db.close();
  }

  private txDepth = 0;

  /** Runs `fn` in a transaction (nested calls join the outer one), rolling back on error. */
  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) return fn();
    this.db.exec('BEGIN');
    this.txDepth++;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.txDepth--;
    }
  }

  counts(): LibraryCounts {
    const count = (table: string) => (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return { hands: count('hands'), charts: count('charts'), importBatches: count('import_batches'), matches: count('matches') };
  }

  // ---- hands ----

  /** All hands, oldest first, without their original text. */
  listHands(): Hand[] {
    const rows = this.db.prepare('SELECT data, match_id FROM hands ORDER BY start_date_utc, id').all() as HandRow[];
    return rows.map(toHand);
  }

  getHand(id: string): Hand | undefined {
    const row = this.db.prepare('SELECT data, match_id, raw_text FROM hands WHERE id = ?').get(id) as HandRow | undefined;
    return row ? toHand(row) : undefined;
  }

  /** Previous / next hand in time order. */
  neighbors(id: string): { prev?: string; next?: string } {
    const cur = this.db.prepare('SELECT start_date_utc AS t FROM hands WHERE id = ?').get(id) as { t: string } | undefined;
    if (!cur) return {};
    const prev = this.db
      .prepare('SELECT id FROM hands WHERE (start_date_utc, id) < (?, ?) ORDER BY start_date_utc DESC, id DESC LIMIT 1')
      .get(cur.t, id) as { id: string } | undefined;
    const next = this.db
      .prepare('SELECT id FROM hands WHERE (start_date_utc, id) > (?, ?) ORDER BY start_date_utc, id LIMIT 1')
      .get(cur.t, id) as { id: string } | undefined;
    return { ...(prev ? { prev: prev.id } : {}), ...(next ? { next: next.id } : {}) };
  }

  sites(): string[] {
    return (this.db.prepare('SELECT DISTINCT site_name AS s FROM hands ORDER BY s').all() as { s: string }[]).map((r) => r.s);
  }

  latestHandId(): string | undefined {
    const row = this.db.prepare('SELECT id FROM hands ORDER BY start_date_utc DESC, id DESC LIMIT 1').get() as
      | { id: string }
      | undefined;
    return row?.id;
  }

  /** Writes hands; existing ids are kept unless `overwrite`. Returns how many were written. */
  putHands(hands: readonly Hand[], overwrite = false): number {
    return this.writeHands(hands, overwrite).length;
  }

  /** Writes hands (match from `ext.matchId`) and returns the ids written. */
  private writeHands(hands: readonly Hand[], overwrite = false): string[] {
    const stmt = this.db.prepare(
      `INSERT ${overwrite ? 'OR REPLACE' : 'OR IGNORE'} INTO hands (id, start_date_utc, site_name, imported_at, data, raw_text, match_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    return this.transaction(() => {
      const written: string[] = [];
      for (const h of hands) {
        const { rawText, matchId, ...ext } = h.ext;
        const args: SQLInputValue[] = [
          h.id,
          h.ohh.start_date_utc,
          h.ohh.site_name,
          h.ext.importedAt,
          JSON.stringify({ ...h, ext }),
          rawText ?? null,
          matchId ?? null,
        ];
        if (stmt.run(...args).changes) written.push(h.id);
      }
      return written;
    });
  }

  /**
   * Stores newly imported hands (duplicates skipped, they keep their match) and logs the batch.
   * New hands go to `target`, or are grouped into matches automatically.
   */
  importHands(
    hands: readonly Hand[],
    batch: Omit<ImportBatch, 'id' | 'added' | 'duplicates' | 'matches'>,
    target?: ImportTarget,
    now = new Date().toISOString(),
  ): ImportBatch {
    return this.transaction(() => {
      const existing = target && 'matchId' in target ? this.requireMatch(target.matchId) : undefined;
      const newName = target && 'newMatch' in target ? target.newMatch.trim() : undefined;
      if (newName === '') throw new StoreError(400, 'Match name is empty');
      const added = this.writeHands(hands.map((h) => ({ ...h, ext: { ...h.ext, matchId: existing?.id } })));

      let matches: BatchMatches = [];
      if (added.length && existing) matches = [{ id: existing.id, name: existing.name, hands: added.length, created: false }];
      else if (added.length && newName !== undefined) {
        const record = this.insertMatch({ name: newName, keys: [] }, now);
        this.setMatchOf(added, record.id);
        matches = [{ id: record.id, name: record.name, hands: added.length, created: true }];
      } else if (added.length) matches = this.assignUnmatched(now);

      const record: ImportBatch = { ...batch, added: added.length, duplicates: hands.length - added.length, matches };
      record.id = this.addBatch(record);
      return record;
    });
  }

  /** Deletes hands; matches left empty are removed. Returns how many hands were deleted. */
  deleteHands(ids: readonly string[]): number {
    const stmt = this.db.prepare('DELETE FROM hands WHERE id = ?');
    return this.transaction(() => {
      let deleted = 0;
      for (const id of ids) deleted += Number(stmt.run(id).changes);
      this.pruneMatches();
      return deleted;
    });
  }

  /** Updates a hand's user fields (tags, notes). */
  updateHand(id: string, patch: { tags?: string[]; notes?: string }): Hand {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT data FROM hands WHERE id = ?').get(id) as { data: string } | undefined;
      if (!row) throw new StoreError(404, `Hand ${id} not found`);
      const hand = JSON.parse(row.data) as Hand;
      if (patch.tags) hand.ext.tags = [...new Set(patch.tags)];
      if (patch.notes !== undefined) {
        if (patch.notes.trim()) hand.ext.notes = patch.notes;
        else delete hand.ext.notes;
      }
      this.db.prepare('UPDATE hands SET data = ? WHERE id = ?').run(JSON.stringify(hand), id);
      return this.getHand(id)!;
    });
  }

  clearHands() {
    this.transaction(() => {
      this.db.exec('DELETE FROM hands; DELETE FROM import_batches; DELETE FROM matches;');
    });
  }

  // ---- matches ----

  listMatches(): MatchRecord[] {
    const rows = this.db.prepare('SELECT data FROM matches ORDER BY id').all() as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as MatchRecord);
  }

  getMatch(id: string): MatchRecord | undefined {
    const row = this.db.prepare('SELECT data FROM matches WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as MatchRecord) : undefined;
  }

  private requireMatch(id: string): MatchRecord {
    const m = this.getMatch(id);
    if (!m) throw new StoreError(404, `Match ${id} not found`);
    return m;
  }

  private writeMatch(m: MatchRecord, ifMissing = false): boolean {
    return (
      this.db
        .prepare(`INSERT OR ${ifMissing ? 'IGNORE' : 'REPLACE'} INTO matches (id, name, updated_at, data) VALUES (?, ?, ?, ?)`)
        .run(m.id, m.name, m.updatedAt, JSON.stringify(m)).changes > 0
    );
  }

  private insertMatch(fields: Pick<MatchRecord, 'name' | 'keys'>, now: string): MatchRecord {
    let id: string;
    do id = randomUUID().replace(/-/g, '').slice(0, 12);
    while (this.getMatch(id));
    const record: MatchRecord = { id, ...fields, createdAt: now, updatedAt: now };
    this.writeMatch(record);
    return record;
  }

  private setMatchOf(handIds: readonly string[], matchId: string): number {
    const stmt = this.db.prepare('UPDATE hands SET match_id = ? WHERE id = ?');
    let moved = 0;
    for (const id of handIds) moved += Number(stmt.run(matchId, id).changes);
    return moved;
  }

  /** Removes matches without hands. */
  private pruneMatches(): number {
    return Number(
      this.db.prepare('DELETE FROM matches WHERE id NOT IN (SELECT match_id FROM hands WHERE match_id IS NOT NULL)').run().changes,
    );
  }

  /** Puts hands that have no (existing) match into matches by automatic grouping. */
  private assignUnmatched(now = new Date().toISOString()): BatchMatches {
    const rows = this.db
      .prepare('SELECT data, match_id FROM hands WHERE match_id IS NULL OR match_id NOT IN (SELECT id FROM matches)')
      .all() as HandRow[];
    if (!rows.length) return [];
    const spans = (
      this.db
        .prepare(
          `SELECT m.id, m.data, MIN(h.start_date_utc) AS start, MAX(h.start_date_utc) AS end
           FROM matches m JOIN hands h ON h.match_id = m.id GROUP BY m.id`,
        )
        .all() as { id: string; data: string; start: string; end: string }[]
    ).map((r): MatchSpan => ({ id: r.id, keys: (JSON.parse(r.data) as MatchRecord).keys, start: r.start, end: r.end }));

    const result: BatchMatches = [];
    for (const p of planMatches(rows.map(toHand), spans)) {
      const record = p.matchId ? this.getMatch(p.matchId)! : this.insertMatch({ name: p.name, keys: [p.key] }, now);
      this.setMatchOf(
        p.hands.map((h) => h.id),
        record.id,
      );
      result.push({ id: record.id, name: record.name, hands: p.hands.length, created: !p.matchId });
    }
    return result;
  }

  /** Creates a match from hands (moved out of their current matches). */
  createMatch(name: string, handIds: readonly string[], now = new Date().toISOString()): MatchRecord {
    if (!name.trim()) throw new StoreError(400, 'Match name is empty');
    if (!handIds.length) throw new StoreError(400, 'A match needs at least one hand');
    return this.transaction(() => {
      const record = this.insertMatch({ name: name.trim(), keys: [] }, now);
      if (!this.setMatchOf(handIds, record.id)) throw new StoreError(404, 'None of the hands exist');
      this.pruneMatches();
      return record;
    });
  }

  /** Renames a match or changes its notes / payouts (empty strings clear them). */
  updateMatch(id: string, patch: { name?: string; notes?: string; payouts?: string }, now = new Date().toISOString()): MatchRecord {
    return this.transaction(() => {
      const m = { ...this.requireMatch(id), updatedAt: now };
      if (patch.name !== undefined) {
        if (!patch.name.trim()) throw new StoreError(400, 'Match name is empty');
        m.name = patch.name.trim();
      }
      for (const field of ['notes', 'payouts'] as const) {
        const v = patch[field];
        if (v === undefined) continue;
        if (v.trim()) m[field] = v;
        else delete m[field];
      }
      this.writeMatch(m);
      return m;
    });
  }

  /** Deletes a match together with its hands. Returns how many hands were deleted. */
  deleteMatch(id: string): number {
    return this.transaction(() => {
      this.requireMatch(id);
      const hands = Number(this.db.prepare('DELETE FROM hands WHERE match_id = ?').run(id).changes);
      this.db.prepare('DELETE FROM matches WHERE id = ?').run(id);
      return hands;
    });
  }

  /** Moves hands into a match; matches left empty are removed. Returns how many hands moved. */
  moveHands(handIds: readonly string[], matchId: string): number {
    return this.transaction(() => {
      this.requireMatch(matchId);
      const moved = this.setMatchOf(handIds, matchId);
      this.pruneMatches();
      return moved;
    });
  }

  /**
   * Moves all hands of `sourceId` into `targetId` and removes the source. The target keeps its
   * name and gains the source's grouping keys (later imports of either go to the target).
   */
  mergeMatch(sourceId: string, targetId: string, now = new Date().toISOString()): MatchRecord {
    if (sourceId === targetId) throw new StoreError(400, 'Cannot merge a match into itself');
    return this.transaction(() => {
      const source = this.requireMatch(sourceId);
      const target = this.requireMatch(targetId);
      this.db.prepare('UPDATE hands SET match_id = ? WHERE match_id = ?').run(targetId, sourceId);
      this.db.prepare('DELETE FROM matches WHERE id = ?').run(sourceId);
      const merged: MatchRecord = {
        ...target,
        keys: [...new Set([...target.keys, ...source.keys])],
        updatedAt: now,
      };
      if (!merged.notes && source.notes) merged.notes = source.notes;
      if (!merged.payouts && source.payouts) merged.payouts = source.payouts;
      this.writeMatch(merged);
      return merged;
    });
  }

  // ---- import batches ----

  listBatches(limit = 1_000_000): ImportBatch[] {
    const rows = this.db.prepare('SELECT id, data FROM import_batches ORDER BY imported_at DESC LIMIT ?').all(limit) as {
      id: number;
      data: string;
    }[];
    return rows.map((r) => ({ ...(JSON.parse(r.data) as ImportBatch), id: r.id }));
  }

  /** Adds a batch, or returns undefined if one with the same timestamp already exists. */
  private addBatch(batch: ImportBatch): number | undefined {
    const record = { ...batch };
    delete record.id;
    const result = this.db
      .prepare('INSERT OR IGNORE INTO import_batches (imported_at, data) VALUES (?, ?)')
      .run(batch.importedAt, JSON.stringify(record));
    return result.changes ? Number(result.lastInsertRowid) : undefined;
  }

  // ---- drill results ----

  /** Training answers, oldest first. */
  listDrillResults(kind?: DrillKind): DrillResult[] {
    const rows = (
      kind
        ? this.db.prepare('SELECT data FROM drill_results WHERE kind = ? ORDER BY created_at, id').all(kind)
        : this.db.prepare('SELECT data FROM drill_results ORDER BY created_at, id').all()
    ) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as DrillResult);
  }

  /** Stores answers; ids already present are skipped. Returns how many were written. */
  addDrillResults(results: readonly DrillResult[]): number {
    const stmt = this.db.prepare('INSERT OR IGNORE INTO drill_results (id, kind, created_at, data) VALUES (?, ?, ?, ?)');
    return this.transaction(() => {
      let written = 0;
      for (const r of results) written += Number(stmt.run(r.id, r.kind, r.createdAt, JSON.stringify(r)).changes);
      return written;
    });
  }

  /** Deletes training answers (of one kind). Returns how many were deleted. */
  clearDrillResults(kind?: DrillKind): number {
    return Number(
      (kind
        ? this.db.prepare('DELETE FROM drill_results WHERE kind = ?').run(kind)
        : this.db.prepare('DELETE FROM drill_results').run()
      ).changes,
    );
  }

  // ---- charts ----

  listCharts(): RangeChart[] {
    const rows = this.db.prepare('SELECT data FROM charts ORDER BY name, id').all() as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as RangeChart);
  }

  getChart(id: string): RangeChart | undefined {
    const row = this.db.prepare('SELECT data FROM charts WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as RangeChart) : undefined;
  }

  /**
   * Upserts charts. With `onlyNewer`, an existing chart is replaced only when the incoming
   * one has a later `updatedAt` (used when merging backups).
   */
  putCharts(charts: readonly RangeChart[], onlyNewer = false): number {
    const stmt = this.db.prepare(
      `INSERT INTO charts (id, name, library, updated_at, data) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, library = excluded.library,
         updated_at = excluded.updated_at, data = excluded.data
       ${onlyNewer ? 'WHERE excluded.updated_at > charts.updated_at' : ''}`,
    );
    return this.transaction(() => {
      let written = 0;
      for (const c of charts)
        written += Number(stmt.run(c.id, c.name, c.library ?? null, c.updatedAt, JSON.stringify(c)).changes);
      return written;
    });
  }

  deleteChart(id: string): boolean {
    return this.db.prepare('DELETE FROM charts WHERE id = ?').run(id).changes > 0;
  }

  // ---- backup / restore ----

  exportAll(now = new Date().toISOString()): LibraryBackup {
    const rows = this.db.prepare('SELECT id FROM hands ORDER BY start_date_utc, id').all() as { id: string }[];
    return {
      kind: LIBRARY_BACKUP_KIND,
      version: 1,
      exportedAt: now,
      hands: rows.map((r) => this.getHand(r.id)!),
      charts: this.listCharts(),
      importBatches: this.listBatches().reverse(),
      matches: this.listMatches(),
      drills: this.listDrillResults(),
    };
  }

  /**
   * Loads a backup. "merge" keeps existing hands (and their matches), updates charts only with
   * newer versions and skips import batches and matches already present; "replace" empties
   * the library first. Hands without a match in the backup are grouped automatically.
   */
  restore(backup: LibraryBackup, mode: RestoreMode): RestoreResult {
    return this.transaction(() => {
      if (mode === 'replace')
        this.db.exec(
          'DELETE FROM hands; DELETE FROM import_batches; DELETE FROM charts; DELETE FROM matches; DELETE FROM drill_results;',
        );
      const matchesBefore = this.counts().matches;
      for (const m of backup.matches ?? []) this.writeMatch(m, true);
      const hands = this.putHands(backup.hands);
      this.assignUnmatched();
      this.pruneMatches();
      this.addDrillResults(backup.drills ?? []);
      const charts = this.putCharts(backup.charts, mode === 'merge');
      let importBatches = 0;
      for (const b of backup.importBatches) if (this.addBatch(b) !== undefined) importBatches++;
      return { mode, written: { hands, charts, importBatches, matches: this.counts().matches - matchesBefore } };
    });
  }

  /** Writes a consistent copy of the database to `file` (which must not exist). */
  snapshotTo(file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.db.prepare('VACUUM INTO ?').run(file);
  }
}
