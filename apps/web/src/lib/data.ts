import { useEffect, useSyncExternalStore } from 'react';
import { ServerUnreachableError } from '../api';

/**
 * Tiny query cache for server data. `useApi(key, fetcher, tags)` returns the cached value
 * (undefined while loading) and refetches whenever one of its tags is invalidated — after
 * a mutation, or when the window regains focus (to pick up changes from other tabs).
 */

export type DataTag = 'hands' | 'charts' | 'batches' | 'matches' | 'drills';
const ALL_TAGS: DataTag[] = ['hands', 'charts', 'batches', 'matches', 'drills'];

interface Entry {
  data?: unknown;
  error?: Error;
  fetcher: () => Promise<unknown>;
  tags: readonly DataTag[];
  inflight?: Promise<void>;
  stale: boolean;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const revisions: Record<DataTag, number> = { hands: 0, charts: 0, batches: 0, matches: 0, drills: 0 };
let unreachable: string | undefined;

const notify = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

function load(key: string, entry: Entry) {
  if (entry.inflight) return;
  entry.stale = false;
  entry.inflight = entry
    .fetcher()
    .then(
      (data) => {
        entry.data = data;
        entry.error = undefined;
        if (unreachable) unreachable = undefined;
      },
      (e: Error) => {
        entry.error = e;
        if (e instanceof ServerUnreachableError) {
          unreachable = e.message;
          // Retry until the server is back (e.g. still starting up).
          setTimeout(() => {
            entry.stale = true;
            load(key, entry);
          }, 2000);
        }
      },
    )
    .finally(() => {
      entry.inflight = undefined;
      if (entry.stale) load(key, entry);
      notify();
    });
}

function refetch(tags: readonly DataTag[]) {
  for (const [key, entry] of entries) {
    if (!entry.tags.some((t) => tags.includes(t))) continue;
    entry.stale = true;
    load(key, entry);
  }
  notify();
}

/** After a mutation: marks queries with these tags stale and refetches them (old data stays until then). */
export function invalidate(...tags: DataTag[]) {
  for (const t of tags) revisions[t]++;
  refetch(tags);
}

// Pick up changes made in other tabs without counting them as local mutations.
if (typeof window !== 'undefined') window.addEventListener('focus', () => refetch(ALL_TAGS));

/** Cached server query. Pass `null` as key to skip. Throws errors other than "server unreachable" to the console only. */
export function useApi<T>(key: string | null, fetcher: () => Promise<T>, tags: readonly DataTag[]): T | undefined {
  const value = useSyncExternalStore(subscribe, () => (key ? entries.get(key)?.data : undefined)) as T | undefined;
  useEffect(() => {
    if (!key) return;
    let entry = entries.get(key);
    if (!entry) {
      entry = { fetcher, tags, stale: true };
      entries.set(key, entry);
    }
    if (entry.data === undefined && !entry.error) load(key, entry);
    // The fetcher for a key never changes meaningfully; it is deliberately not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return value;
}

/** Error of a query, if its last fetch failed. */
export function useApiError(key: string | null): Error | undefined {
  return useSyncExternalStore(subscribe, () => (key ? entries.get(key)?.error : undefined));
}

/** Changes whenever data with one of these tags is modified. */
export function useDataRevision(tags: readonly DataTag[]): string {
  return useSyncExternalStore(subscribe, () => tags.map((t) => revisions[t]).join(':'));
}

/** Message when the server could not be reached by the last request. */
export function useServerUnreachable(): string | undefined {
  return useSyncExternalStore(subscribe, () => unreachable);
}
