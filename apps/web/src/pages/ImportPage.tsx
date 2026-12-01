import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { exportOhh } from '@nutsight/core';
import { db, type ImportBatch } from '../db';
import { runImport } from '../workers/runImport';

const ACCEPT = '.txt,.ohh,.json';

export function ImportPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [lastBatch, setLastBatch] = useState<ImportBatch>();
  const [paste, setPaste] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const handCount = useLiveQuery(() => db.hands.count(), []);
  const batches = useLiveQuery(() => db.importBatches.orderBy('importedAt').reverse().limit(10).toArray(), []);
  const olderBatches = batches?.filter((b) => b.id !== lastBatch?.id) ?? [];

  const doImport = async (sources: { name: string; file?: File; text?: string }[]) => {
    if (sources.length === 0) return;
    setBusy(true);
    setError(undefined);
    try {
      setLastBatch(await runImport(sources));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const importFiles = (files: FileList | null) =>
    doImport(
      [...(files ?? [])]
        .filter((f) => /\.(txt|ohh|json)$/i.test(f.name))
        .map((file) => ({ name: file.webkitRelativePath || file.name, file })),
    );

  const exportAll = async () => {
    const hands = await db.hands.orderBy('ohh.start_date_utc').toArray();
    const blob = new Blob([exportOhh(hands)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nutsight-${new Date().toISOString().slice(0, 10)}.ohh`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const clearAll = async () => {
    if (!confirm(`Delete all ${handCount} hands from this browser? This cannot be undone.`)) return;
    await db.transaction('rw', db.hands, db.importBatches, async () => {
      await db.hands.clear();
      await db.importBatches.clear();
    });
    setLastBatch(undefined);
  };

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold">Import Hand Histories</h1>
        <p className="text-sm text-slate-400">
          PokerStars and GGPoker text files, or Open Hand History (<code>.ohh</code> / JSON). Everything stays in
          this browser.
        </p>
      </header>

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
        <p className="text-slate-300">{busy ? 'Importing…' : 'Drop hand-history files here'}</p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            Choose files
          </button>
          <button
            type="button"
            disabled={busy}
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
          disabled={busy || !paste.trim()}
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
    </div>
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
