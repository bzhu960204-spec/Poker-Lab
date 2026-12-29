import type { RangeChart } from '../chart/types';
import type { DrillResult } from '../drill/types';
import type { Hand } from '../hh/types';
import type { ImportFailure } from '../hh/importer';
import type { MatchRecord } from '../match/match';

/** Record of one import run (shown on the Import page). */
export interface ImportBatch {
  id?: number;
  importedAt: string;
  sources: { name: string; format: string; hands: number; failures: number }[];
  added: number;
  duplicates: number;
  failures: (ImportFailure & { source: string })[];
  /** Matches the added hands went into. */
  matches?: { id: string; name: string; hands: number; created: boolean }[];
}

/** Tag on `HandExt.tags` marking a starred hand. */
export const STARRED_TAG = 'starred';

export const LIBRARY_BACKUP_KIND = 'nutsight-backup';

/** Full library export: everything needed to rebuild the database. */
export interface LibraryBackup {
  kind: typeof LIBRARY_BACKUP_KIND;
  version: 1;
  exportedAt: string;
  hands: Hand[];
  charts: RangeChart[];
  importBatches: ImportBatch[];
  /** Missing in backups from before matches were stored; hands are then grouped automatically. */
  matches?: MatchRecord[];
  /** Training answers (replayer "guess the action", range trainer). */
  drills?: DrillResult[];
}

export interface LibraryCounts {
  hands: number;
  charts: number;
  importBatches: number;
  matches: number;
}

export interface SnapshotInfo {
  name: string;
  size: number;
  createdAt: string;
}

/** Status of the local database, as reported by the server. */
export interface LibraryInfo {
  dbPath: string;
  backupsDir: string;
  counts: LibraryCounts;
  sites: string[];
  latestHandId?: string;
  snapshots: SnapshotInfo[];
}

export type RestoreMode = 'merge' | 'replace';

export interface RestoreResult {
  mode: RestoreMode;
  /** Records written (new or updated) per table. */
  written: LibraryCounts;
}

export function isLibraryBackup(x: unknown): x is LibraryBackup {
  const b = x as Partial<LibraryBackup> | null;
  return (
    !!b &&
    b.kind === LIBRARY_BACKUP_KIND &&
    b.version === 1 &&
    Array.isArray(b.hands) &&
    Array.isArray(b.charts) &&
    Array.isArray(b.importBatches) &&
    (b.matches === undefined || Array.isArray(b.matches)) &&
    (b.drills === undefined || Array.isArray(b.drills))
  );
}
