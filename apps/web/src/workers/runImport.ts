import type { Hand } from '@nutsight/core';
import { db, type ImportBatch } from '../db';
import type { ImportRequest, ImportResponse } from './import.worker';

/** Parses sources in a worker, stores new hands (deduplicated by id) and logs the batch. */
export async function runImport(sources: ImportRequest['sources']): Promise<ImportBatch> {
  const importedAt = new Date().toISOString();
  const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
  const response = await new Promise<ImportResponse>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<ImportResponse>) => resolve(e.data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage({ sources, importedAt } satisfies ImportRequest);
  }).finally(() => worker.terminate());

  const all: Hand[] = response.results.flatMap((r) => r.hands);
  // Dedupe within the batch, then against the database.
  const unique = [...new Map(all.map((h) => [h.id, h])).values()];
  const existing = await db.hands.bulkGet(unique.map((h) => h.id));
  const fresh = unique.filter((_, i) => !existing[i]);
  await db.hands.bulkAdd(fresh);

  const batch: ImportBatch = {
    importedAt,
    sources: response.results.map((r) => ({
      name: r.name,
      format: r.format,
      hands: r.hands.length,
      failures: r.failures.length,
    })),
    added: fresh.length,
    duplicates: all.length - fresh.length,
    failures: response.results.flatMap((r) => r.failures.map((f) => ({ ...f, source: r.name }))),
  };
  batch.id = await db.importBatches.add(batch);
  return batch;
}
