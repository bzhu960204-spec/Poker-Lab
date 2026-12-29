import { useCallback, useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

type Widen<T> = T extends boolean ? boolean : T extends number ? number : T;

/** A UI preference persisted in localStorage (JSON), shared by every component using the key. */
export function useStoredState<T extends string | number | boolean>(key: string, fallback: T): [Widen<T>, (v: Widen<T>) => void] {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(key));
  let value = fallback as Widen<T>;
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed === typeof fallback) value = parsed as Widen<T>;
    } catch {
      // Ignore malformed values and use the fallback.
    }
  }
  const set = useCallback(
    (v: Widen<T>) => {
      localStorage.setItem(key, JSON.stringify(v));
      listeners.forEach((l) => l());
    },
    [key],
  );
  return [value, set];
}
