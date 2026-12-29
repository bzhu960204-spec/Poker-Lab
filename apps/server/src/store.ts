import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  type Hand,
  type ImportBatch,
  type LibraryBackup,
  type LibraryCounts,
  type RangeChart,
  type RestoreMode,
  type RestoreResult,
  LIBRARY_BACKUP_KIND,
} from '@nutsight/core';

const SCHEMA_VERSION = 1;

/**
 * The library database: one SQLite file. Records are stored as JSON with a few
 * columns extracted for ordering and lookups. A hand's original text lives in its own
 * column so that listing hands never has to read it.
 */
export class LibraryStore {
  readonly db: DatabaseSync;

  constructor(readonly path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate() {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version > SCHEMA_VERSION)
      throw new Error(`Database ${this.path} was created by a newer Nutsight (schema ${version}).`);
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
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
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
    return { hands: count('hands'), charts: count('charts'), importBatches: count('import_batches') };
  }

  // ---- hands ----

  /** All hands, oldest first, without their original text. */
  listHands(): Hand[] {
    const rows = this.db.prepare('SELECT data FROM hands ORDER BY start_date_utc, id').all() as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as Hand);
  }

  getHand(id: string): Hand | undefined {
    const row = this.db.prepare('SELECT data, raw_text FROM hands WHERE id = ?').get(id) as
      | { data: string; raw_text: string | null }
      | undefined;
    if (!row) return undefined;
    const hand = JSON.parse(row.data) as Hand;
    if (row.raw_text != null) hand.ext.rawText = row.raw_text;
    return hand;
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
    const stmt = this.db.prepare(
      `INSERT ${overwrite ? 'OR REPLACE' : 'OR IGNORE'} INTO hands (id, start_date_utc, site_name, imported_at, data, raw_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    return this.transaction(() => {
      let written = 0;
      for (const h of hands) {
        const { rawText, ...ext } = h.ext;
        const args: SQLInputValue[] = [
          h.id,
          h.ohh.start_date_utc,
          h.ohh.site_name,
          h.ext.importedAt,
          JSON.stringify({ ...h, ext }),
          rawText ?? null,
        ];
        written += Number(stmt.run(...args).changes);
      }
      return written;
    });
  }

  /** Stores newly imported hands (duplicates skipped) and logs the batch. */
  importHands(hands: readonly Hand[], batch: Omit<ImportBatch, 'id' | 'added' | 'duplicates'>): ImportBatch {
    return this.transaction(() => {
      const added = this.putHands(hands);
      const record: ImportBatch = { ...batch, added, duplicates: hands.length - added };
      record.id = this.addBatch(record);
      return record;
    });
  }

  clearHands() {
    this.transaction(() => {
      this.db.exec('DELETE FROM hands; DELETE FROM import_batches;');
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
    };
  }

  /**
   * Loads a backup. "merge" keeps existing hands, updates charts only with newer versions
   * and skips import batches already present; "replace" empties the library first.
   */
  restore(backup: LibraryBackup, mode: RestoreMode): RestoreResult {
    return this.transaction(() => {
      if (mode === 'replace') this.db.exec('DELETE FROM hands; DELETE FROM import_batches; DELETE FROM charts;');
      const hands = this.putHands(backup.hands);
      const charts = this.putCharts(backup.charts, mode === 'merge');
      let importBatches = 0;
      for (const b of backup.importBatches) if (this.addBatch(b) !== undefined) importBatches++;
      return { mode, written: { hands, charts, importBatches } };
    });
  }

  /** Writes a consistent copy of the database to `file` (which must not exist). */
  snapshotTo(file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.db.prepare('VACUUM INTO ?').run(file);
  }
}
