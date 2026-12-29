import { useCallback, useEffect, useState } from 'react';
import Dexie from 'dexie';
import { type LibraryBackup, type RestoreResult, LIBRARY_BACKUP_KIND } from '@nutsight/core';
import { api } from '../api';
import { invalidate } from './data';

/**
 * Before the local server existed, the library lived in this browser's IndexedDB
 * ("nutsight"). This reads that old copy so it can be merged into the database once.
 */

const LEGACY_DB = 'nutsight';
const MIGRATED_KEY = 'nutsight.legacyMigratedAt';
const CHANGED_EVENT = 'nutsight-legacy-changed';

export interface LegacyStatus {
  hands: number;
  charts: number;
  migratedAt?: string;
}

async function legacyExists(): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || !indexedDB.databases) return false;
  return (await indexedDB.databases()).some((d) => d.name === LEGACY_DB);
}

/** Opens the old database without declaring a schema (Dexie reads the existing one). */
async function withLegacy<T>(fn: (db: Dexie) => Promise<T>): Promise<T | undefined> {
  if (!(await legacyExists())) return undefined;
  const db = new Dexie(LEGACY_DB);
  try {
    await db.open();
    return await fn(db);
  } finally {
    db.close();
  }
}

const tableArray = async (db: Dexie, name: string) =>
  db.tables.some((t) => t.name === name) ? db.table(name).toArray() : [];
const tableCount = async (db: Dexie, name: string) =>
  db.tables.some((t) => t.name === name) ? db.table(name).count() : 0;

export async function readLegacyStatus(): Promise<LegacyStatus | undefined> {
  const counts = await withLegacy(async (db) => ({
    hands: await tableCount(db, 'hands'),
    charts: await tableCount(db, 'charts'),
  }));
  if (!counts || (!counts.hands && !counts.charts)) return undefined;
  const migratedAt = localStorage.getItem(MIGRATED_KEY) ?? undefined;
  return { ...counts, ...(migratedAt ? { migratedAt } : {}) };
}

/** Merges the old browser copy into the server database (existing records win). */
export async function migrateLegacy(): Promise<RestoreResult | undefined> {
  const backup = await withLegacy(
    async (db): Promise<LibraryBackup> => ({
      kind: LIBRARY_BACKUP_KIND,
      version: 1,
      exportedAt: new Date().toISOString(),
      hands: await tableArray(db, 'hands'),
      charts: await tableArray(db, 'charts'),
      importBatches: await tableArray(db, 'importBatches'),
    }),
  );
  if (!backup) return undefined;
  const result = await api.restore(backup, 'merge');
  localStorage.setItem(MIGRATED_KEY, new Date().toISOString());
  invalidate('hands', 'charts', 'batches');
  window.dispatchEvent(new Event(CHANGED_EVENT));
  return result;
}

export async function deleteLegacy() {
  await Dexie.delete(LEGACY_DB);
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

/** Status of the old browser copy (shared across components), plus a refresh function. */
export function useLegacyStatus(): [LegacyStatus | undefined, () => void] {
  const [status, setStatus] = useState<LegacyStatus>();
  const refresh = useCallback(() => {
    readLegacyStatus().then(setStatus, () => setStatus(undefined));
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener(CHANGED_EVENT, refresh);
    return () => window.removeEventListener(CHANGED_EVENT, refresh);
  }, [refresh]);
  return [status, refresh];
}
