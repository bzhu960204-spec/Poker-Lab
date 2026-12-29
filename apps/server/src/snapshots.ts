import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SnapshotInfo } from '@nutsight/core';
import type { LibraryStore } from './store';

/** Snapshot files are full SQLite copies named "<kind>-<UTC timestamp>.db". */
const SNAPSHOT_RE = /^(auto|manual|safety)-\d{8}T\d{6}Z(?:-\d+)?\.db$/;

/** auto: daily; manual: on request (never pruned); safety: taken before deleting data. */
export type SnapshotKind = 'auto' | 'manual' | 'safety';

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

export function listSnapshots(dir: string): SnapshotInfo[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => SNAPSHOT_RE.test(name))
    .map((name) => {
      const st = statSync(join(dir, name));
      return { name, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
}

export function createSnapshot(store: LibraryStore, dir: string, kind: SnapshotKind, now = new Date()): SnapshotInfo {
  let name = `${kind}-${stamp(now)}.db`;
  for (let i = 2; existsSync(join(dir, name)); i++) name = `${kind}-${stamp(now)}-${i}.db`;
  const file = join(dir, name);
  store.snapshotTo(file);
  return { name, size: statSync(file).size, createdAt: statSync(file).mtime.toISOString() };
}

/**
 * Takes an automatic snapshot when the library has data and the newest snapshot is older
 * than `maxAgeMs`, then keeps only the newest `keep` automatic snapshots.
 */
export function autoSnapshot(
  store: LibraryStore,
  dir: string,
  opts: { maxAgeMs?: number; keep?: number; now?: Date } = {},
): SnapshotInfo | undefined {
  const { maxAgeMs = 24 * 3600_000, keep = 10, now = new Date() } = opts;
  const counts = store.counts();
  if (!counts.hands && !counts.charts) return undefined;
  const newest = listSnapshots(dir)[0];
  const created =
    !newest || now.getTime() - Date.parse(newest.createdAt) >= maxAgeMs ? createSnapshot(store, dir, 'auto', now) : undefined;
  prune(dir, 'auto', keep);
  return created;
}

function prune(dir: string, kind: SnapshotKind, keep: number) {
  for (const old of listSnapshots(dir).filter((s) => s.name.startsWith(`${kind}-`)).slice(keep))
    rmSync(join(dir, old.name), { force: true });
}

/**
 * Before an operation deletes data: takes a snapshot unless one was taken in the last
 * `minGapMs` (so a burst of deletions is covered by the copy from before the first one).
 * Keeps the newest `keep` safety snapshots.
 */
export function safetySnapshot(
  store: LibraryStore,
  dir: string,
  opts: { minGapMs?: number; keep?: number; now?: Date } = {},
): SnapshotInfo | undefined {
  const { minGapMs = 10 * 60_000, keep = 20, now = new Date() } = opts;
  if (!store.counts().hands) return undefined;
  const newest = listSnapshots(dir)[0];
  if (newest && now.getTime() - Date.parse(newest.createdAt) < minGapMs) return undefined;
  const created = createSnapshot(store, dir, 'safety', now);
  prune(dir, 'safety', keep);
  return created;
}
