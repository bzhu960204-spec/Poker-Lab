import { useEffect, useRef, useState } from 'react';
import type { RestoreResult } from '@nutsight/core';
import { useServerUnreachable } from '../lib/data';
import { deleteLegacy, migrateLegacy, useLegacyStatus } from '../lib/legacy';

/** Server connection problems and the one-time move of old in-browser data into the database. */
export function DataBanners() {
  const unreachable = useServerUnreachable();
  const [legacy, refreshLegacy] = useLegacyStatus();
  const [moved, setMoved] = useState<RestoreResult>();
  const [error, setError] = useState<string>();
  const started = useRef(false);

  useEffect(() => {
    if (!legacy || legacy.migratedAt || started.current) return;
    started.current = true;
    migrateLegacy().then(
      (r) => {
        setMoved(r);
        refreshLegacy();
      },
      (e: Error) => {
        started.current = false;
        setError(e.message);
      },
    );
  }, [legacy, refreshLegacy]);

  return (
    <>
      {unreachable && (
        <div className="mb-4 rounded-lg border border-red-800 bg-red-950/50 p-3 text-sm text-red-200">
          Cannot reach the local Nutsight server, so the library can't be loaded or saved. Start the app with{' '}
          <code>start-dev.cmd</code> / <code>npm run dev</code> (or <code>start-prod.cmd</code>). Retrying…
        </div>
      )}
      {error && !unreachable && (
        <div className="mb-4 rounded-lg border border-red-800 bg-red-950/50 p-3 text-sm text-red-200">
          Moving the old in-browser data into the database failed: {error}. It is still in this browser; reload to retry.
        </div>
      )}
      {moved && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-100">
          <span className="mr-auto">
            Moved this browser's old library into the database: {moved.written.hands} hands, {moved.written.charts} charts
            and {moved.written.importBatches} import logs added. The browser copy is kept until you delete it.
          </span>
          <button
            type="button"
            className="rounded-md bg-slate-800 px-3 py-1.5 hover:bg-slate-700"
            onClick={() => {
              if (!confirm('Delete the old copy stored in this browser? The database keeps everything that was moved.')) return;
              void deleteLegacy().then(() => {
                setMoved(undefined);
                refreshLegacy();
              });
            }}
          >
            Delete browser copy
          </button>
          <button type="button" className="text-emerald-300 hover:underline" onClick={() => setMoved(undefined)}>
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}
