import type {
  Hand,
  ImportBatch,
  ImportTarget,
  LibraryBackup,
  LibraryInfo,
  MatchRecord,
  RangeChart,
  RestoreMode,
  RestoreResult,
  SnapshotInfo,
} from '@nutsight/core';

/** Client for the local Nutsight server (apps/server), which owns the SQLite database. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Set when the server cannot be reached at all (as opposed to an error response). */
export class ServerUnreachableError extends Error {}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
    });
  } catch (e) {
    throw new ServerUnreachableError(`Cannot reach the Nutsight server (${(e as Error).message})`);
  }
  if (res.status === 502 || res.status === 503 || res.status === 504)
    throw new ServerUnreachableError(`Nutsight server unavailable (HTTP ${res.status})`);
  const data = (await res.json().catch(() => undefined)) as T | { error?: string } | undefined;
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | undefined)?.error ?? `HTTP ${res.status}`);
  return data as T;
}

const enc = encodeURIComponent;
const orNull = async <T>(p: Promise<T>): Promise<T | null> => {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
};

export const api = {
  info: () => request<LibraryInfo>('GET', '/api/info'),

  /** All hands, oldest first, without original hand-history text. */
  hands: () => request<Hand[]>('GET', '/api/hands'),
  hand: (id: string) => orNull(request<Hand>('GET', `/api/hands/${enc(id)}`)),
  neighbors: (id: string) => request<{ prev?: string; next?: string }>('GET', `/api/hands/${enc(id)}/neighbors`),
  importHands: (hands: Hand[], batch: Omit<ImportBatch, 'id' | 'added' | 'duplicates'>, target?: ImportTarget) =>
    request<ImportBatch>('POST', '/api/hands/import', { hands, batch, ...(target ? { target } : {}) }),
  updateHand: (id: string, patch: { tags?: string[]; notes?: string }) => request<Hand>('PATCH', `/api/hands/${enc(id)}`, patch),
  deleteHands: (ids: string[]) => request<{ deleted: number }>('POST', '/api/hands/delete', { ids }),
  clearHands: () => request<{ ok: true }>('DELETE', '/api/hands'),
  importBatches: (limit?: number) => request<ImportBatch[]>('GET', `/api/import-batches${limit ? `?limit=${limit}` : ''}`),

  matches: () => request<MatchRecord[]>('GET', '/api/matches'),
  createMatch: (name: string, handIds: string[]) => request<MatchRecord>('POST', '/api/matches', { name, handIds }),
  updateMatch: (id: string, patch: { name?: string; notes?: string; payouts?: string }) =>
    request<MatchRecord>('PATCH', `/api/matches/${enc(id)}`, patch),
  deleteMatch: (id: string) => request<{ deletedHands: number }>('DELETE', `/api/matches/${enc(id)}`),
  moveHands: (matchId: string, handIds: string[]) => request<{ moved: number }>('POST', `/api/matches/${enc(matchId)}/hands`, { handIds }),
  mergeMatch: (id: string, into: string) => request<MatchRecord>('POST', `/api/matches/${enc(id)}/merge`, { into }),

  charts: () => request<RangeChart[]>('GET', '/api/charts'),
  putCharts: (charts: RangeChart[]) => request<{ written: number }>('PUT', '/api/charts', charts),
  deleteChart: (id: string) => request<{ deleted: boolean }>('DELETE', `/api/charts/${enc(id)}`),

  backupUrl: '/api/backup',
  restore: (backup: LibraryBackup, mode: RestoreMode) => request<RestoreResult>('POST', `/api/restore?mode=${mode}`, backup),
  snapshot: () => request<SnapshotInfo>('POST', '/api/snapshots'),
};
