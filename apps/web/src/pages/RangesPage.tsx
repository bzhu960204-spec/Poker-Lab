import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import {
  type ChartScenario,
  type RangeChart,
  POSITIONS,
  chartScenario,
  exportChartLibrary,
  importStudyJson,
  normalizeChart,
  stackLabel,
} from '@nutsight/core';
import sampleLibrary from '../../../../docs/import-formats/chart-library.example.json?raw';
import { deleteChart, saveCharts, useCharts } from '../lib/queries';
import { ChartCompare } from '../components/ChartCompare';
import { ChartEditor } from '../components/ChartEditor';

const SCENARIO_ORDER: ChartScenario[] = ['RFI', 'vs-limp', 'vs-RFI', 'vs-3bet', 'vs-4bet+'];
const MY_CHARTS = 'My charts';

interface ImportReport {
  name: string;
  added: number;
  warnings: string[];
  errors: string[];
}

function download(filename: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

const fileSafe = (s: string) => s.replace(/[^\w.-]+/g, '_');

export function RangesPage() {
  const { id } = useParams();
  const selectedId = id ? decodeURIComponent(id) : undefined;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const charts = useCharts();
  const selected = useMemo(
    () => (selectedId && charts ? (charts.find((c) => c.id === selectedId) ?? null) : undefined),
    [charts, selectedId],
  );
  const vs = params.get('vs');
  const compareTo = vs && vs !== selectedId ? charts?.find((c) => c.id === vs) : undefined;
  const [query, setQuery] = useState('');
  const [reports, setReports] = useState<ImportReport[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const tree = useMemo(() => buildTree(charts ?? [], query), [charts, query]);
  const open = (chartId: string) => navigate(`/ranges/${encodeURIComponent(chartId)}`);

  const importTexts = async (sources: { name: string; text: string }[]) => {
    const out: ImportReport[] = [];
    for (const src of sources) {
      const r = importStudyJson(src.text);
      if (r.charts.length) await saveCharts(r.charts);
      out.push({ name: r.libraryName ?? src.name, added: r.charts.length, warnings: r.warnings, errors: r.errors });
    }
    setReports(out);
  };

  const createChart = async () => {
    const { chart } = normalizeChart({
      name: 'New chart',
      context: { heroPosition: 'BTN' },
      actions: [{ key: 'raise' }],
    });
    chart.id = `user:${Date.now().toString(36)}`;
    await saveCharts([chart]);
    open(chart.id);
  };

  const exportLibrary = (library: string, list: RangeChart[]) =>
    download(`${fileSafe(library)}.json`, exportChartLibrary(library, list, list[0]?.source));

  return (
    <div className="flex h-full gap-6">
      <aside className="flex w-72 shrink-0 flex-col gap-3">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Range Charts</h1>
          <span className="text-xs text-slate-500">{charts?.length ?? 0}</span>
        </div>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => void createChart()} className="btn-primary flex-1">
            + New
          </button>
          <button type="button" onClick={() => fileInput.current?.click()} className="btn-secondary flex-1">
            Import JSON
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json"
            multiple
            hidden
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              await importTexts(await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))));
            }}
          />
        </div>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search charts…" className="input" />

        {reports.length > 0 && (
          <div className="rounded-lg border border-slate-700 bg-slate-900 p-2 text-xs">
            {reports.map((r, i) => (
              <div key={i} className="mb-1">
                <p className={r.errors.length ? 'text-red-300' : 'text-emerald-300'}>
                  {r.name}: {r.errors.length ? 'failed' : `${r.added} charts imported`}
                </p>
                {[...r.errors, ...r.warnings].slice(0, 12).map((m, j) => (
                  <p key={j} className={r.errors.length ? 'text-red-300/80' : 'text-amber-300/80'}>
                    • {m}
                  </p>
                ))}
              </div>
            ))}
            <button type="button" onClick={() => setReports([])} className="text-slate-500 hover:text-slate-300">
              Dismiss
            </button>
          </div>
        )}

        <nav className="-mr-2 flex-1 overflow-y-auto pr-2 text-sm">
          {tree.map((lib) => (
            <details key={lib.name} open className="mb-2">
              <summary className="flex cursor-pointer items-center gap-2 py-1 font-medium text-slate-200">
                <span className="truncate">{lib.name}</span>
                <span className="text-xs text-slate-500">{lib.count}</span>
                <button
                  type="button"
                  title="Export library as JSON"
                  onClick={(e) => {
                    e.preventDefault();
                    exportLibrary(lib.name, lib.charts);
                  }}
                  className="ml-auto text-xs text-slate-500 hover:text-slate-200"
                >
                  ⤓
                </button>
              </summary>
              {lib.groups.map((g) => (
                <div key={g.name} className="mb-1 ml-2">
                  <p className="py-0.5 text-xs uppercase tracking-wide text-slate-500">{g.name}</p>
                  {g.charts.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => open(c.id)}
                      title={c.name}
                      className={`block w-full truncate rounded px-2 py-1 text-left ${
                        c.id === selectedId ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <span className="mr-1.5 inline-block w-14 text-xs text-slate-500">{chartScenario(c.context)}</span>
                      {c.context.heroPosition}
                      {c.context.villainPosition ? ` vs ${c.context.villainPosition}` : ''}
                    </button>
                  ))}
                </div>
              ))}
            </details>
          ))}
          {charts && charts.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-700 p-3 text-slate-400">
              <p>No charts yet. Create one, import a JSON library, or load the sample.</p>
              <button
                type="button"
                onClick={() => void importTexts([{ name: 'sample', text: sampleLibrary }])}
                className="btn-secondary mt-2 w-full"
              >
                Load sample library
              </button>
            </div>
          )}
        </nav>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col gap-4">
        {selected ? (
          <>
            <ChartEditor
              key={`${selected.id}@${selected.updatedAt}`}
              chart={selected}
              onSave={async (c) => {
                await saveCharts([{ ...c, updatedAt: new Date().toISOString() }]);
              }}
              onDelete={async () => {
                await deleteChart(selected.id);
                navigate('/ranges');
              }}
              onDuplicate={async (c) => {
                const copy = { ...c, id: `user:${Date.now().toString(36)}`, name: `${c.name} (copy)`, library: undefined, updatedAt: new Date().toISOString() };
                await saveCharts([copy]);
                open(copy.id);
              }}
              onExport={(c) => download(`${fileSafe(c.name)}.json`, exportChartLibrary(c.library ?? MY_CHARTS, [c], c.source))}
            />
            <div className="flex items-center gap-2 text-sm">
              <span className="text-slate-400">Compare with</span>
              <select
                value={compareTo?.id ?? ''}
                onChange={(e) =>
                  setParams(e.target.value ? { vs: e.target.value } : {}, { replace: true })
                }
                className="input max-w-md py-1.5"
              >
                <option value="">— choose a chart —</option>
                {(charts ?? [])
                  .filter((c) => c.id !== selected.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.library ? `${c.library} · ` : ''}
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            {compareTo && <ChartCompare a={selected} b={compareTo} />}
          </>
        ) : selected === null ? (
          <p className="text-slate-400">Chart not found.</p>
        ) : (
          <EmptyState />
        )}
      </main>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="max-w-xl rounded-xl border border-slate-800 bg-slate-900/40 p-6 text-sm text-slate-300">
      <h2 className="mb-2 text-lg font-semibold text-slate-100">Preflop range charts</h2>
      <p className="mb-2">
        Each cell holds a mixed strategy (e.g. 3-bet 40% / call 60%). Select a chart on the left, or create one and paint
        it with the brush.
      </p>
      <p className="mb-2">
        To bring in charts from a book or course, convert them with an AI using the JSON Schema, example and prompt in{' '}
        <code>docs/import-formats</code>, then use <b>Import JSON</b>.
      </p>
      <p className="text-slate-500">Imported book content stays in this browser — please keep it for personal study.</p>
    </div>
  );
}

interface TreeLib {
  name: string;
  count: number;
  charts: RangeChart[];
  groups: { name: string; charts: RangeChart[] }[];
}

function buildTree(charts: RangeChart[], query: string): TreeLib[] {
  const q = query.trim().toLowerCase();
  const match = (c: RangeChart) =>
    !q ||
    [c.name, c.library, c.context.heroPosition, c.context.villainPosition, chartScenario(c.context), ...c.tags]
      .filter(Boolean)
      .some((s) => s!.toLowerCase().includes(q));
  const libs = new Map<string, RangeChart[]>();
  for (const c of charts.filter(match)) {
    const key = c.library ?? MY_CHARTS;
    libs.set(key, [...(libs.get(key) ?? []), c]);
  }
  const posIdx = (p?: string) => (p ? POSITIONS.indexOf(p as (typeof POSITIONS)[number]) : -1);
  return [...libs]
    .sort(([a], [b]) => (a === MY_CHARTS ? -1 : b === MY_CHARTS ? 1 : a.localeCompare(b)))
    .map(([name, list]) => {
      const groups = new Map<string, RangeChart[]>();
      for (const c of list) {
        const g = `${c.context.gameType} · ${c.context.tableSize}-max · ${stackLabel(c.context)}`;
        groups.set(g, [...(groups.get(g) ?? []), c]);
      }
      return {
        name,
        count: list.length,
        charts: list,
        groups: [...groups]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([g, cs]) => ({
            name: g,
            charts: cs.sort(
              (x, y) =>
                SCENARIO_ORDER.indexOf(chartScenario(x.context)) - SCENARIO_ORDER.indexOf(chartScenario(y.context)) ||
                posIdx(x.context.heroPosition) - posIdx(y.context.heroPosition) ||
                posIdx(x.context.villainPosition) - posIdx(y.context.villainPosition),
            ),
          })),
      };
    });
}
