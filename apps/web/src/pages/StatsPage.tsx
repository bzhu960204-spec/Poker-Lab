import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  type DeviationCounts,
  type DeviationSummary,
  type Ratio,
  type StatKey,
  type StatsReport,
  type StatsSummary,
  POSITIONS,
  SEVERITIES,
  STAT_KEYS,
  STAT_LABELS,
  aggressionFactor,
  aggressionFrequency,
  bb100,
  ratio,
} from '@nutsight/core';
import { SEVERITY_STYLE, useInaccuracyThreshold } from '../lib/analysis';
import { useDataRevision } from '../lib/data';
import { useLibraryInfo, useMatchRecords } from '../lib/queries';
import type { StatsFilters, StatsWorkerRequest, StatsWorkerResponse } from '../workers/stats.worker';

const FILTER_KEYS = ['site', 'game', 'from', 'to', 'match', 'player'] as const satisfies readonly (keyof StatsFilters)[];

const pct = (r: Ratio) => {
  const v = ratio(r);
  return v === undefined ? '—' : `${(v * 100).toFixed(1)}`;
};
const signed = (x: number, d = 1) => `${x > 0 ? '+' : ''}${x.toFixed(d)}`;

/** Link to the Hands page listing a player's hands from their point of view. */
const playerHandsHref = (name: string, match?: string) =>
  `/hands?${new URLSearchParams({ as: name, all: '1', ...(match ? { match } : {}) })}`;

export function StatsPage() {
  const [params, setParams] = useSearchParams();
  const filtersKey = FILTER_KEYS.map((k) => params.get(k) ?? '').join('\u0000');
  // Rebuilt only when a filter value changes, so the worker is not asked again for nothing.
  const filters = useMemo(() => {
    const values = filtersKey.split('\u0000');
    const f = Object.fromEntries(FILTER_KEYS.map((k, i) => [k, values[i] ?? ''])) as unknown as StatsFilters;
    if (f.game !== 'cash' && f.game !== 'tournament') f.game = '';
    return f;
  }, [filtersKey]);
  const [report, setReport] = useState<StatsReport>();
  const [deviations, setDeviations] = useState<DeviationSummary>();
  const [players, setPlayers] = useState<{ name: string; hands: number }[]>([]);
  const [threshold] = useInaccuracyThreshold();
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const worker = useRef<Worker | null>(null);
  const runId = useRef(0);

  // Recompute whenever the hand or chart library changes (here, or in another tab).
  const info = useLibraryInfo();
  const matches = useMatchRecords();
  const revision = useDataRevision(['hands', 'charts']);
  const version = info ? `${revision}|${info.counts.hands}:${info.counts.importBatches}:${info.counts.charts}` : undefined;
  const sites = info?.sites;

  useEffect(() => {
    const w = new Worker(new URL('../workers/stats.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<StatsWorkerResponse>) => {
      if (e.data.id !== runId.current) return;
      setBusy(false);
      setElapsed(e.data.elapsedMs);
      if (e.data.error) setError(e.data.error);
      else {
        setError(undefined);
        setReport(e.data.report);
        setDeviations(e.data.deviations);
        setPlayers(e.data.players ?? []);
      }
    };
    worker.current = w;
    return () => w.terminate();
  }, []);

  useEffect(() => {
    if (version === undefined || !worker.current) return;
    const id = ++runId.current;
    const t = setTimeout(() => {
      setBusy(true);
      worker.current?.postMessage({ id, filters, inaccuracyThreshold: threshold } satisfies StatsWorkerRequest);
    }, 0);
    return () => clearTimeout(t);
  }, [filters, version, threshold]);

  const set = (k: keyof StatsFilters, v: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v) next.set(k, v);
        else next.delete(k);
        return next;
      },
      { replace: true },
    );
  const hero = report?.hero;
  const who = filters.player || 'Hero';

  return (
    <div className="flex max-w-7xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Stats</h1>
          <p className="text-sm text-slate-400">
            HUD statistics and results {filters.player ? `of ${filters.player}` : 'for your hands'}
            {busy ? ' · calculating…' : report ? ` · ${elapsed.toFixed(0)} ms` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select
            value={filters.player}
            onChange={(e) => set('player', e.target.value)}
            className="input max-w-56"
            title="Whose point of view: your own hands (Hero) or any player in the hands"
          >
            <option value="">Player: Hero (me)</option>
            {filters.player && !players.some((p) => p.name === filters.player) && <option value={filters.player}>{filters.player}</option>}
            {players.slice(0, 300).map((p) => (
              <option key={p.name} value={p.name}>
                {p.name} ({p.hands})
              </option>
            ))}
          </select>
          <select value={filters.match} onChange={(e) => set('match', e.target.value)} className="input max-w-56">
            <option value="">Match: all</option>
            {(matches ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <select value={filters.site} onChange={(e) => set('site', e.target.value)} className="input">
            <option value="">Site: all</option>
            {(sites ?? []).map((s) => (
              <option key={String(s)}>{String(s)}</option>
            ))}
          </select>
          <select value={filters.game} onChange={(e) => set('game', e.target.value)} className="input">
            <option value="">Game: all</option>
            <option value="cash">cash</option>
            <option value="tournament">tournament</option>
          </select>
          <input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} className="input" title="From" />
          <input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} className="input" title="To" />
        </div>
      </header>

      {error && <p className="rounded-md bg-red-950/50 p-3 text-sm text-red-300">{error}</p>}

      {hero && hero.hands === 0 && (
        <p className="rounded-lg border border-slate-800 p-4 text-slate-400">
          {filters.player
            ? `${filters.player} has no hands with these filters.`
            : report && report.players.length > 0
              ? 'None of these hands has a hero (they are records of other players). Choose a player above, or click one in the table below, to see the stats from their point of view.'
              : 'No hands match these filters.'}
        </p>
      )}

      {hero && hero.hands > 0 && report && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Hands" value={hero.hands.toLocaleString()} />
            <Metric label="Net" value={`${signed(hero.netBB)} BB`} tone={hero.netBB} />
            <Metric label="Win rate" value={`${signed(bb100(hero))} BB/100`} tone={hero.netBB} />
            <Metric
              label="All-in EV win rate"
              value={`${signed(bb100(hero, true))} BB/100`}
              tone={hero.evNetBB}
              hint={`EV net ${signed(hero.evNetBB)} BB · luck ${signed(hero.netBB - hero.evNetBB)} BB`}
            />
          </div>

          <ResultsGraph graph={report.graph} />

          <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
            <div className="mb-3 flex items-center gap-3">
              <h2 className="font-semibold">{who}</h2>
              {filters.player && (
                <Link to={playerHandsHref(filters.player, filters.match)} className="text-sm text-emerald-400 hover:underline">
                  Browse {filters.player}&apos;s hands →
                </Link>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
              {STAT_KEYS.map((k) => (
                <StatTile key={k} label={STAT_LABELS[k]} r={hero.stats[k]} />
              ))}
              <Tile label="AF" value={fmtNum(aggressionFactor(hero))} sub="postflop" hint="(bets + raises) / calls, postflop" />
              <Tile label="AFq" value={fmtPct(aggressionFrequency(hero))} sub="postflop" hint="(bets + raises) / (bets + raises + calls + folds), postflop" />
            </div>
          </section>

          <PositionTable report={report} />
          {deviations && <DeviationSection s={deviations} player={filters.player} />}
        </>
      )}
      {report && report.players.length > 0 && <OpponentsTable report={report} perspective={filters.player} onPick={(name) => set('player', name)} />}
    </div>
  );
}

const fmtNum = (v: number | undefined) => (v === undefined ? '—' : v.toFixed(2));
const fmtPct = (v: number | undefined) => (v === undefined ? '—' : `${(v * 100).toFixed(1)}`);

function Metric({ label, value, tone, hint }: { label: string; value: string; tone?: number; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4" title={hint}>
      <p className="text-xs text-slate-400">{label}</p>
      <p className={`text-2xl font-semibold ${tone === undefined ? '' : tone >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function StatTile({ label, r }: { label: string; r: Ratio }) {
  return <Tile label={label} value={pct(r)} sub={`${r.n}/${r.d}`} hint={`${r.n} taken / ${r.d} opportunities`} />;
}

function Tile({ label, value, sub, hint }: { label: string; value: string; sub: string; hint: string }) {
  return (
    <div className="rounded-lg bg-slate-800/60 px-3 py-2" title={hint}>
      <p className="text-[11px] uppercase tracking-wide text-slate-400">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      <p className="text-[10px] text-slate-500">{sub}</p>
    </div>
  );
}

function ResultsGraph({ graph }: { graph: StatsReport['graph'] }) {
  const W = 900;
  const H = 220;
  const pad = 30;
  const { pathNet, pathEv, zeroY, min, max } = useMemo(() => {
    const vals = graph.flatMap((g) => [g.netBB, g.evNetBB]);
    const min = Math.min(0, ...vals);
    const max = Math.max(0, ...vals);
    const span = max - min || 1;
    const x = (i: number) => pad + (i / Math.max(1, graph.length)) * (W - 2 * pad);
    const y = (v: number) => H - pad - ((v - min) / span) * (H - 2 * pad);
    // Point 0 is the origin (before the first hand); hand i is plotted at i + 1.
    const path = (key: 'netBB' | 'evNetBB') =>
      `M ${x(0)} ${y(0)} ` + graph.map((g, i) => `L ${x(i + 1).toFixed(1)} ${y(g[key]).toFixed(1)}`).join(' ');
    return { pathNet: path('netBB'), pathEv: path('evNetBB'), zeroY: y(0), min, max };
  }, [graph]);
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
      <div className="mb-2 flex items-center gap-4 text-sm">
        <h2 className="font-semibold">Results (BB)</h2>
        <span className="flex items-center gap-1 text-xs text-slate-400">
          <span className="h-0.5 w-4 bg-emerald-400" /> net won
        </span>
        <span className="flex items-center gap-1 text-xs text-slate-400">
          <span className="h-0.5 w-4 border-t-2 border-dashed border-amber-400" /> all-in EV adjusted
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-56 w-full">
        <line x1={pad} x2={W - pad} y1={zeroY} y2={zeroY} stroke="#334155" />
        <text x={4} y={pad} className="fill-slate-500 text-[10px]">
          {max.toFixed(0)}
        </text>
        <text x={4} y={H - pad} className="fill-slate-500 text-[10px]">
          {min.toFixed(0)}
        </text>
        <path d={pathEv} fill="none" stroke="#fbbf24" strokeWidth={1.5} strokeDasharray="5 4" />
        <path d={pathNet} fill="none" stroke="#34d399" strokeWidth={2} />
        <text x={W - pad} y={H - 8} textAnchor="end" className="fill-slate-500 text-[10px]">
          {graph.length} hands
        </text>
      </svg>
    </section>
  );
}

const POS_COLUMNS: { key: StatKey; label: string }[] = [
  { key: 'vpip', label: 'VPIP' },
  { key: 'pfr', label: 'PFR' },
  { key: 'rfi', label: 'RFI' },
  { key: 'threeBet', label: '3Bet' },
  { key: 'foldTo3Bet', label: 'F3B' },
  { key: 'cbet', label: 'CB' },
  { key: 'wtsd', label: 'WTSD' },
  { key: 'wsd', label: 'W$SD' },
];

function PositionTable({ report }: { report: StatsReport }) {
  const rows = POSITIONS.filter((p) => report.byPosition[p]).map((p) => [p, report.byPosition[p]!] as const);
  return (
    <section className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50 p-4">
      <h2 className="mb-3 font-semibold">By position</h2>
      <table className="w-full text-sm tabular-nums">
        <thead className="text-left text-xs uppercase text-slate-400">
          <tr>
            <th className="pb-2">Pos</th>
            <th className="pb-2 text-right">Hands</th>
            {POS_COLUMNS.map((c) => (
              <th key={c.key} className="pb-2 text-right">
                {c.label}
              </th>
            ))}
            <th className="pb-2 text-right">Net BB</th>
            <th className="pb-2 text-right">BB/100</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([pos, s]) => (
            <SummaryRow key={pos} label={pos} s={s} />
          ))}
          <SummaryRow label="Total" s={report.hero} bold />
        </tbody>
      </table>
    </section>
  );
}

function SummaryRow({ label, s, bold }: { label: string; s: StatsSummary; bold?: boolean }) {
  return (
    <tr className={`border-t border-slate-800 ${bold ? 'font-semibold' : ''}`}>
      <td className="py-1.5">{label}</td>
      <td className="py-1.5 text-right">{s.hands}</td>
      {POS_COLUMNS.map((c) => (
        <td key={c.key} className="py-1.5 text-right" title={`${s.stats[c.key].n}/${s.stats[c.key].d}`}>
          {pct(s.stats[c.key])}
        </td>
      ))}
      <td className={`py-1.5 text-right ${s.netBB >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{signed(s.netBB)}</td>
      <td className={`py-1.5 text-right ${s.netBB >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{signed(bb100(s))}</td>
    </tr>
  );
}

const SCENARIO_ORDER = ['RFI', 'vs-limp', 'vs-RFI', 'vs-3bet', 'vs-4bet+'] as const;
const share = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—');

function DeviationSection({ s, player }: { s: DeviationSummary; player: string }) {
  const [threshold, setThreshold] = useInaccuracyThreshold();
  const deviating = s.counts.error + s.counts.inaccuracy + s.counts.sizing;
  const handsHref = (deviation: string) =>
    `/hands?${new URLSearchParams({ deviation, ...(player ? { as: player, all: '1' } : {}) })}`;
  return (
    <section className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">Preflop vs charts</h2>
        <span className="text-xs text-slate-500">
          {s.graded} of {s.decisions} hero decisions matched a chart ({share(s.graded, s.decisions)})
        </span>
        <label className="ml-auto flex items-center gap-1 text-xs text-slate-400" title="Actions the chart plays less often than this are inaccuracies">
          Inaccuracy below
          <input
            type="number"
            min={0}
            max={100}
            step={1}
            value={Math.round(threshold * 100)}
            onChange={(e) => setThreshold(Number(e.target.value) / 100)}
            className="input w-16"
          />
          %
        </label>
      </div>
      {s.graded === 0 ? (
        <p className="text-sm text-slate-400">
          No decisions matched a chart. <Link to="/ranges" className="text-emerald-400 hover:underline">Import or create range charts</Link>{' '}
          whose position, preflop line and stack depth fit your hands.
        </p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Link to={handsHref('deviation')} className="rounded-lg bg-slate-800/60 px-3 py-2 hover:bg-slate-800">
              <p className="text-[11px] uppercase tracking-wide text-slate-400">Deviation rate</p>
              <p className="text-lg font-semibold tabular-nums">{share(deviating, s.graded)}</p>
              <p className="text-[10px] text-slate-500">{deviating}/{s.graded} graded</p>
            </Link>
            {SEVERITIES.map((k) => (
              <Link key={k} to={handsHref(k)} className="rounded-lg bg-slate-800/60 px-3 py-2 hover:bg-slate-800">
                <p className="text-[11px] uppercase tracking-wide text-slate-400">{SEVERITY_STYLE[k].label}</p>
                <p className="text-lg font-semibold tabular-nums">{share(s.counts[k], s.graded)}</p>
                <p className="text-[10px] text-slate-500">{s.counts[k]} decisions</p>
              </Link>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <DeviationTable title="Scenario" rows={SCENARIO_ORDER.filter((k) => s.byScenario[k]).map((k) => [k, s.byScenario[k]!])} />
            <DeviationTable title="Position" rows={POSITIONS.filter((k) => s.byPosition[k]).map((k) => [k, s.byPosition[k]!])} />
          </div>
        </>
      )}
    </section>
  );
}

function DeviationTable({ title, rows }: { title: string; rows: (readonly [string, DeviationCounts])[] }) {
  return (
    <table className="w-full text-sm tabular-nums">
      <thead className="text-left text-xs uppercase text-slate-400">
        <tr>
          <th className="pb-2">{title}</th>
          <th className="pb-2 text-right">Decisions</th>
          <th className="pb-2 text-right">Graded</th>
          {SEVERITIES.map((k) => (
            <th key={k} className="pb-2 text-right">
              {SEVERITY_STYLE[k].label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, c]) => (
          <tr key={label} className="border-t border-slate-800">
            <td className="py-1.5">{label}</td>
            <td className="py-1.5 text-right">{c.decisions}</td>
            <td className="py-1.5 text-right">{c.graded}</td>
            {SEVERITIES.map((k) => (
              <td key={k} className="py-1.5 text-right" title={`${c.counts[k]}/${c.graded}`}>
                {share(c.counts[k], c.graded)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type OppSort = 'hands' | 'vpip' | 'pfr' | 'threeBet' | 'af' | 'wtsd' | 'net';

function OpponentsTable({ report, perspective, onPick }: { report: StatsReport; perspective: string; onPick: (name: string) => void }) {
  const [minHands, setMinHands] = useState(1);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<OppSort>('hands');
  const value = (s: StatsSummary, k: OppSort): number => {
    switch (k) {
      case 'hands':
        return s.hands;
      case 'net':
        return s.netBB;
      case 'af':
        return aggressionFactor(s) ?? -1;
      default:
        return ratio(s.stats[k]) ?? -1;
    }
  };
  const rows = report.players
    .filter((p) => p.summary.hands >= minHands && (!query || p.name.toLowerCase().includes(query.toLowerCase())))
    .sort((a, b) => value(b.summary, sort) - value(a.summary, sort))
    .slice(0, 200);
  const th = (k: OppSort, label: string) => (
    <th key={k} className="pb-2 text-right">
      <button type="button" onClick={() => setSort(k)} className={sort === k ? 'text-emerald-300' : 'hover:text-slate-200'}>
        {label}
        {sort === k ? ' ↓' : ''}
      </button>
    </th>
  );
  return (
    <section className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">{report.hero.hands ? 'Opponents' : 'Players'}</h2>
        <span className="text-xs text-slate-500">
          {report.players.length} players · click one to see the stats from their point of view
          {perspective ? ` instead of ${perspective}'s` : ''}
        </span>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name…" className="input ml-auto w-44 text-sm" />
        <label className="flex items-center gap-1 text-xs text-slate-400">
          min hands
          <input type="number" min={1} value={minHands} onChange={(e) => setMinHands(Math.max(1, Number(e.target.value)))} className="input w-16" />
        </label>
      </div>
      <table className="w-full text-sm tabular-nums">
        <thead className="text-left text-xs uppercase text-slate-400">
          <tr>
            <th className="pb-2">Player</th>
            <th className="pb-2">Site</th>
            {th('hands', 'Hands')}
            {th('vpip', 'VPIP')}
            {th('pfr', 'PFR')}
            {th('threeBet', '3Bet')}
            {th('af', 'AF')}
            {th('wtsd', 'WTSD')}
            {th('net', 'Net BB')}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr
              key={p.key}
              onClick={() => onPick(p.name)}
              title={`View the stats from ${p.name}'s point of view`}
              className="cursor-pointer border-t border-slate-800 hover:bg-slate-800/50"
            >
              <td className="max-w-48 truncate py-1.5">{p.name}</td>
              <td className="py-1.5 text-slate-400">{p.site}</td>
              <td className="py-1.5 text-right">{p.summary.hands}</td>
              <td className="py-1.5 text-right">{pct(p.summary.stats.vpip)}</td>
              <td className="py-1.5 text-right">{pct(p.summary.stats.pfr)}</td>
              <td className="py-1.5 text-right">{pct(p.summary.stats.threeBet)}</td>
              <td className="py-1.5 text-right">{fmtNum(aggressionFactor(p.summary))}</td>
              <td className="py-1.5 text-right">{pct(p.summary.stats.wtsd)}</td>
              <td className={`py-1.5 text-right ${p.summary.netBB >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{signed(p.summary.netBB)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">
        Small samples are noisy — opponent stats become meaningful after a few hundred hands. GGPoker names are
        anonymized per session. Players are matched by name across sites.
      </p>
    </section>
  );
}
