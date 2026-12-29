import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { type ImportBatch, type ImportTarget, exportOhh, isLibraryBackup } from '@nutsight/core';
import { api } from '../api';
import { MatchPicker } from '../components/LibraryEditing';
import { invalidate, useApi } from '../lib/data';
import { deleteLegacy, useLegacyStatus } from '../lib/legacy';
import { NEW_MATCH, matchHref } from '../lib/match';
import { useLibraryInfo, useMatches } from '../lib/queries';
import { runImport } from '../workers/runImport';

const ACCEPT = '.txt,.ohh,.json,.phh,.phhs';

export function ImportPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [lastBatch, setLastBatch] = useState<ImportBatch>();
  const [paste, setPaste] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [dest, setDest] = useState('');
  const [newMatchName, setNewMatchName] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const info = useLibraryInfo();
  const matches = useMatches()?.matches;
  const handCount = info?.counts.hands;
  const batches = useApi('batches:10', () => api.importBatches(10), ['batches']);
  const olderBatches = batches?.filter((b) => b.id !== lastBatch?.id) ?? [];
  const target: ImportTarget | undefined = !dest ? undefined : dest === NEW_MATCH ? { newMatch: newMatchName.trim() } : { matchId: dest };
  const blocked = busy || (dest === NEW_MATCH && !newMatchName.trim());

  const doImport = async (sources: { name: string; file?: File; text?: string }[]) => {
    if (sources.length === 0 || blocked) return;
    setBusy(true);
    setError(undefined);
    try {
      setLastBatch(await runImport(sources, target));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const importFiles = (files: FileList | null) =>
    doImport(
      [...(files ?? [])]
        .filter((f) => /\.(txt|ohh|json|phhs?)$/i.test(f.name))
        .map((file) => ({ name: file.webkitRelativePath || file.name, file })),
    );

  const exportAll = async () => {
    const hands = await api.hands();
    const blob = new Blob([exportOhh(hands)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nutsight-${new Date().toISOString().slice(0, 10)}.ohh`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const clearAll = async () => {
    if (!confirm(`Delete all ${handCount} hands from the database? Range charts are kept. A snapshot of the database is saved first (see Database below).`)) return;
    await api.clearHands();
    invalidate('hands', 'batches');
    setLastBatch(undefined);
  };

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold">Import Hand Histories</h1>
        <p className="text-sm text-slate-400">
          PokerStars and GGPoker text files, Open Hand History (<code>.ohh</code> / JSON), or Poker Hand History (
          <code>.phh</code> / <code>.phhs</code>, hold&apos;em only). Everything is stored in a database file on this
          computer.
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-400">Put new hands into</span>
        <MatchPicker
          matches={matches ?? []}
          value={dest}
          onChange={setDest}
          placeholder="Matches by tournament / event / session (automatic)"
        />
        {dest === NEW_MATCH && (
          <input
            value={newMatchName}
            onChange={(e) => setNewMatchName(e.target.value)}
            placeholder="Name of the new match"
            className="input w-64 py-1.5"
          />
        )}
        <span className="text-xs text-slate-500">
          {dest === NEW_MATCH
            ? 'All hands of this import go into one new match.'
            : dest
              ? 'All hands of this import are added to that match.'
              : 'Later imports of the same tournament or event join its existing match.'}{' '}
          Hands already in the library are skipped and stay where they are.
        </span>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void importFiles(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center gap-3 rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
          dragOver ? 'border-emerald-400 bg-emerald-500/10' : 'border-slate-700 bg-slate-900/40'
        }`}
      >
        <p className="text-slate-300">
          {busy ? 'Importing…' : blocked ? 'Enter a name for the new match first' : 'Drop hand-history files here'}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={blocked}
            onClick={() => fileInput.current?.click()}
            className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            Choose files
          </button>
          <button
            type="button"
            disabled={blocked}
            onClick={() => folderInput.current?.click()}
            className="rounded-md bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            Choose folder
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            void importFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={folderInput}
          type="file"
          hidden
          webkitdirectory=""
          onChange={(e) => {
            void importFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      <details className="rounded-lg border border-slate-800 bg-slate-900/40 p-4">
        <summary className="cursor-pointer text-sm text-slate-300">Or paste hand history text</summary>
        <textarea
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          rows={8}
          spellCheck={false}
          placeholder="PokerStars Hand #..."
          className="mt-3 w-full rounded-md border border-slate-700 bg-slate-950 p-3 font-mono text-xs focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="button"
          disabled={blocked || !paste.trim()}
          onClick={() => void doImport([{ name: 'pasted text', text: paste }]).then(() => setPaste(''))}
          className="mt-2 rounded-md bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 disabled:opacity-50"
        >
          Import pasted text
        </button>
      </details>

      {error && <p className="rounded-md bg-red-950/50 p-3 text-sm text-red-300">{error}</p>}
      {lastBatch && <BatchReport batch={lastBatch} highlight />}

      <section className="flex items-center justify-between rounded-lg bg-slate-900 p-4">
        <div>
          <p className="text-sm text-slate-400">Hands in library</p>
          <p className="text-2xl font-semibold">{handCount ?? '…'}</p>
        </div>
        <div className="flex gap-2">
          <Link to="/hands" className="rounded-md bg-slate-800 px-3 py-2 text-sm hover:bg-slate-700">
            Browse hands
          </Link>
          <button
            type="button"
            disabled={!handCount}
            onClick={() => void exportAll()}
            className="rounded-md bg-slate-800 px-3 py-2 text-sm hover:bg-slate-700 disabled:opacity-40"
          >
            Export all (.ohh)
          </button>
          <button
            type="button"
            disabled={!handCount}
            onClick={() => void clearAll()}
            className="rounded-md bg-red-900/60 px-3 py-2 text-sm text-red-200 hover:bg-red-800 disabled:opacity-40"
          >
            Delete all
          </button>
        </div>
      </section>

      {olderBatches.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Recent imports</h2>
          {olderBatches.map((b) => (
            <BatchReport key={b.id} batch={b} />
          ))}
        </section>
      )}

      <DatabaseSection />
    </div>
  );
}

const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

/** Where the library lives, plus backup / restore / snapshots. */
function DatabaseSection() {
  const info = useLibraryInfo();
  const [legacy, refreshLegacy] = useLegacyStatus();
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const restoreInput = useRef<HTMLInputElement>(null);
  const restoreMode = useRef<'merge' | 'replace'>('merge');

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMessage(undefined);
    try {
      setMessage({ ok: true, text: await fn() });
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const restore = (file: File) =>
    run(async () => {
      let data: unknown;
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error(`${file.name} is not valid JSON`);
      }
      if (!isLibraryBackup(data)) throw new Error(`${file.name} is not a Nutsight backup`);
      const mode = restoreMode.current;
      if (
        mode === 'replace' &&
        !confirm(
          `Replace the whole library with ${file.name} (${data.hands.length} hands, ${data.charts.length} charts)? ` +
            'A snapshot of the current database is taken first.',
        )
      )
        return 'Restore cancelled.';
      const r = await api.restore(data, mode);
      invalidate('hands', 'charts', 'batches');
      return `Restored (${mode}): ${r.written.hands} hands, ${r.written.matches} matches, ${r.written.charts} charts, ${r.written.importBatches} import logs written.`;
    });

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-900/40 p-4 text-sm">
      <div>
        <h2 className="text-lg font-semibold">Database</h2>
        <p className="text-slate-400">
          Hands, range charts and import logs are stored in a single SQLite file on this computer — independent of the
          browser. Copy the file (while the app is stopped) or download a JSON backup to keep a copy elsewhere.
        </p>
      </div>
      {info && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-slate-400">File</dt>
          <dd className="break-all font-mono text-xs">{info.dbPath}</dd>
          <dt className="text-slate-400">Contents</dt>
          <dd>
            {info.counts.hands.toLocaleString()} hands · {info.counts.matches.toLocaleString()} matches · {info.counts.charts} charts ·{' '}
            {info.counts.importBatches} import logs
          </dd>
          <dt className="text-slate-400">Snapshots</dt>
          <dd>
            <span className="break-all font-mono text-xs">{info.backupsDir}</span>
            <span className="block text-xs text-slate-500">
              Taken automatically every day while the app runs (last 10 kept), before a restore that replaces data, and
              before deleting a match, 20 or more hands, or all hands (last 20 kept). Restore one by stopping the app and
              copying it over the database file.
              {info.snapshots[0] && ` Latest: ${new Date(info.snapshots[0].createdAt).toLocaleString()} (${fmtBytes(info.snapshots[0].size)}).`}
            </span>
          </dd>
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        <a href={api.backupUrl} download className="rounded-md bg-slate-800 px-3 py-2 hover:bg-slate-700">
          Download backup (.json)
        </a>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            restoreMode.current = 'merge';
            restoreInput.current?.click();
          }}
          className="rounded-md bg-slate-800 px-3 py-2 hover:bg-slate-700 disabled:opacity-50"
          title="Adds hands and import logs that are missing, and charts that are missing or newer"
        >
          Restore: merge…
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            restoreMode.current = 'replace';
            restoreInput.current?.click();
          }}
          className="rounded-md bg-slate-800 px-3 py-2 hover:bg-slate-700 disabled:opacity-50"
          title="Empties the library, then loads the backup"
        >
          Restore: replace…
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const s = await api.snapshot();
              invalidate('batches');
              return `Snapshot saved: ${s.name} (${fmtBytes(s.size)}).`;
            })
          }
          className="rounded-md bg-slate-800 px-3 py-2 hover:bg-slate-700 disabled:opacity-50"
        >
          Snapshot now
        </button>
        <input
          ref={restoreInput}
          type="file"
          accept=".json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void restore(f);
          }}
        />
      </div>
      {message && <p className={message.ok ? 'text-emerald-300' : 'text-red-300'}>{message.text}</p>}
      {legacy && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          This browser still holds an old copy ({legacy.hands} hands, {legacy.charts} charts) from before the database
          {legacy.migratedAt ? `, moved into the database on ${new Date(legacy.migratedAt).toLocaleString()}` : ''}.
          <button
            type="button"
            className="text-red-300 hover:underline"
            onClick={() => {
              if (!confirm('Delete the old copy stored in this browser?')) return;
              void deleteLegacy().then(refreshLegacy);
            }}
          >
            Delete browser copy
          </button>
        </p>
      )}
    </section>
  );
}

function BatchReport({ batch, highlight }: { batch: ImportBatch; highlight?: boolean }) {
  return (
    <div
      className={`rounded-lg border p-4 text-sm ${highlight ? 'border-emerald-700 bg-emerald-950/30' : 'border-slate-800 bg-slate-900/40'}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-slate-400">{new Date(batch.importedAt).toLocaleString()}</span>
        <span className="text-emerald-300">{batch.added} added</span>
        {batch.duplicates > 0 && <span className="text-slate-400">{batch.duplicates} duplicates skipped</span>}
        {batch.failures.length > 0 && <span className="text-red-300">{batch.failures.length} failed</span>}
      </div>
      <ul className="mt-2 text-xs text-slate-400">
        {batch.sources.map((s, i) => (
          <li key={i}>
            {s.name} — {s.format}, {s.hands} hands{s.failures ? `, ${s.failures} failed` : ''}
          </li>
        ))}
      </ul>
      {batch.matches && batch.matches.length > 0 && (
        <ul className="mt-2 flex flex-col gap-0.5 text-xs">
          {batch.matches.map((m) => (
            <li key={m.id} className="text-slate-400">
              {m.hands} → {m.created ? 'new match ' : ''}
              <Link to={matchHref(m.id)} className="text-emerald-400 hover:underline">
                {m.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {batch.failures.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-red-300">Show failures</summary>
          <ul className="mt-1 space-y-1 font-mono text-xs text-red-200">
            {batch.failures.slice(0, 50).map((f, i) => (
              <li key={i}>
                [{f.source}
                {f.gameNumber ? ` #${f.gameNumber}` : ''}] {f.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
