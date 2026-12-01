import Dexie, { type EntityTable } from 'dexie';
import type { Hand, ImportFailure, RangeChart } from '@nutsight/core';

export interface ImportBatch {
  id?: number;
  importedAt: string;
  sources: { name: string; format: string; hands: number; failures: number }[];
  added: number;
  duplicates: number;
  failures: (ImportFailure & { source: string })[];
}

class NutsightDB extends Dexie {
  hands!: EntityTable<Hand, 'id'>;
  importBatches!: EntityTable<ImportBatch, 'id'>;
  charts!: EntityTable<RangeChart, 'id'>;

  constructor() {
    super('nutsight');
    this.version(1).stores({
      hands: 'id, ohh.start_date_utc, ohh.site_name, ext.heroPosition, ext.preflopScenario, ext.importedAt, *ext.tags',
      importBatches: '++id, importedAt',
    });
    this.version(2).stores({
      charts: 'id, name, library, context.heroPosition, *tags, updatedAt',
    });
  }
}

export const db = new NutsightDB();
