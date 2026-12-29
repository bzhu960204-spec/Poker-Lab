import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { type Hand, type HandAnalysis, POSITIONS, analyzeHand, comboIndex, parseCard, parseRange } from '@nutsight/core';
import { CardList } from '../components/PlayingCard';
import { formatAmount, useAmountUnit } from '../lib/amount';
import { SeverityBadge } from '../components/Deviation';
import { decisionTitle, useDeviationAnalysis } from '../lib/analysis';
import { gameLabel } from '../lib/handLabels';
import { useHands, useLibraryInfo } from '../lib/queries';

const PAGE_SIZE = 50;
const SCENARIOS = ['RFI', 'vs-limp', 'vs-RFI', 'vs-3bet', 'vs-4bet+', 'walk'];
const POT_TYPES = ['walk', 'limped', 'SRP', '3bet', '4bet+'];
/** "deviation" = error, inaccuracy or sizing; "no chart" = hero decided preflop but nothing was graded. */
const DEVIATIONS = ['deviation', 'error', 'inaccuracy', 'sizing', 'ok', 'no chart'];

interface Filters {
  site: string;
  game: '' | 'cash' | 'tournament';
  position: string;
  scenario: string;
  potType: string;
  range: string;
  result: '' | 'won' | 'lost';
  deviation: string;
}

const EMPTY: Filters = { site: '', game: '', position: '', scenario: '', potType: '', range: '', result: '', deviation: '' };

function matchesDeviation(a: HandAnalysis | undefined, filter: string): boolean {
  if (!filter) return true;
  if (!a) return false;
  if (filter === 'no chart') return a.decisions.length > 0 && !a.worst;
  if (filter === 'deviation') return !!a.worst && a.worst !== 'ok';
  return a.worst === filter;
}

export function HandsPage() {
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState<Filters>(() => ({
    ...EMPTY,
    deviation: DEVIATIONS.includes(searchParams.get('deviation') ?? '') ? searchParams.get('deviation')! : '',
  }));
  const [page, setPage] = useState(0);
  const [unit, setUnit] = useAmountUnit();
  const navigate = useNavigate();
  const { matcher, options } = useDeviationAnalysis();

  const rangeWeights = useMemo(() => {
    if (!filters.range.trim()) return undefined;
    const r = parseRange(filters.range);
    return r.errors.length ? undefined : r.weights;
  }, [filters.range]);

  const allHands = useHands();
  const loaded = useMemo(() => {
    if (!allHands) return undefined;
    const pred = (h: Hand) => {
      const { ohh, ext } = h;
      if (filters.site && ohh.site_name !== filters.site) return false;
      if (filters.game === 'cash' && ohh.tournament) return false;
      if (filters.game === 'tournament' && !ohh.tournament) return false;
      if (filters.position && ext.heroPosition !== filters.position) return false;
      if (filters.scenario && ext.preflopScenario !== filters.scenario) return false;
      if (filters.potType && ext.potType !== filters.potType) return false;
      if (filters.result === 'won' && !((ext.heroNet ?? 0) > 0)) return false;
      if (filters.result === 'lost' && !((ext.heroNet ?? 0) < 0)) return false;
      if (rangeWeights) {
        const [a, b] = ext.heroCards ?? [];
        if (!a || !b || !(rangeWeights[comboIndex(parseCard(a), parseCard(b))]! > 0)) return false;
      }
      return true;
    };
    // Newest first.
    return allHands.filter(pred).reverse();
  }, [allHands, filters.site, filters.game, filters.position, filters.scenario, filters.potType, filters.result, rangeWeights]);

  const analyses = useMemo(() => {
    const m = new Map<string, HandAnalysis>();
    if (allHands && matcher) for (const h of allHands) m.set(h.id, analyzeHand(h, matcher, options));
    return m;
  }, [allHands, matcher, options]);

  const hands = useMemo(
    () => (filters.deviation && !matcher ? undefined : loaded?.filter((h) => matchesDeviation(analyses.get(h.id), filters.deviation))),
    [loaded, analyses, matcher, filters.deviation],
  );

  const sites = useLibraryInfo()?.sites;

  const summary = useMemo(() => {
    if (!hands) return undefined;
    let netBB = 0;
    for (const h of hands) netBB += h.ext.heroNetBB ?? 0;
    return { count: hands.length, netBB, bb100: hands.length ? (netBB / hands.length) * 100 : 0 };
  }, [hands]);

  const pageCount = Math.max(1, Math.ceil((hands?.length ?? 0) / PAGE_SIZE));
  const visible = hands?.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) ?? [];
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(0);
  };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Hands</h1>
          {summary && (
            <p className="text-sm text-slate-400">
              {summary.count.toLocaleString()} hands · net{' '}
              <span className={summary.netBB >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {summary.netBB >= 0 ? '+' : ''}
                {summary.netBB.toFixed(1)} BB
              </span>{' '}
              · {summary.bb100.toFixed(1)} BB/100
            </p>
          )}
        </div>
        <div className="flex rounded-md bg-slate-800 p-0.5 text-sm">
          {(['bb', 'money'] as const).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => setUnit(u)}
              className={`rounded px-3 py-1 ${unit === u ? 'bg-slate-600 text-white' : 'text-slate-400'}`}
            >
              {u === 'bb' ? 'BB' : 'Amount'}
            </button>
          ))}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Select value={filters.site} onChange={(v) => set('site', v)} label="Site" options={(sites ?? []).map(String)} />
        <Select
          value={filters.game}
          onChange={(v) => set('game', v as Filters['game'])}
          label="Game"
          options={['cash', 'tournament']}
        />
        <Select value={filters.position} onChange={(v) => set('position', v)} label="Position" options={[...POSITIONS]} />
        <Select value={filters.scenario} onChange={(v) => set('scenario', v)} label="Scenario" options={SCENARIOS} />
        <Select value={filters.potType} onChange={(v) => set('potType', v)} label="Pot" options={POT_TYPES} />
        <Select
          value={filters.result}
          onChange={(v) => set('result', v as Filters['result'])}
          label="Result"
          options={['won', 'lost']}
        />
        <Select value={filters.deviation} onChange={(v) => set('deviation', v)} label="Preflop vs chart" options={DEVIATIONS} />
        <input
          value={filters.range}
          onChange={(e) => set('range', e.target.value)}
          placeholder="Hero hand, e.g. TT+, AKs"
          className={`w-52 rounded-md border bg-slate-900 px-3 py-1.5 focus:outline-none ${
            filters.range && !rangeWeights ? 'border-red-700' : 'border-slate-700 focus:border-emerald-500'
          }`}
        />
        {JSON.stringify(filters) !== JSON.stringify(EMPTY) && (
          <button type="button" onClick={() => setFilters(EMPTY)} className="text-slate-400 hover:text-slate-200">
            Clear
          </button>
        )}
      </div>

      {hands && hands.length === 0 ? (
        <div className="rounded-lg border border-slate-800 p-10 text-center text-slate-400">
          No hands. <Link to="/import" className="text-emerald-400 hover:underline">Import some hand histories</Link>.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Site</th>
                <th className="px-3 py-2">Game</th>
                <th className="px-3 py-2">Pos</th>
                <th className="px-3 py-2">Hand</th>
                <th className="px-3 py-2">Board</th>
                <th className="px-3 py-2">Scenario</th>
                <th className="px-3 py-2">Pot</th>
                <th className="px-3 py-2" title="Hero's preflop play vs the chart library">Chart</th>
                <th className="px-3 py-2 text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((h) => (
                <tr
                  key={h.id}
                  onClick={() => navigate(`/hands/${encodeURIComponent(h.id)}`)}
                  className="cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/50"
                >
                  <td className="whitespace-nowrap px-3 py-1.5 text-slate-400">
                    {new Date(h.ohh.start_date_utc).toLocaleString()}
                  </td>
                  <td className="px-3 py-1.5">{h.ohh.site_name}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-slate-300">{gameLabel(h)}</td>
                  <td className="px-3 py-1.5 font-medium">{h.ext.heroPosition ?? '—'}</td>
                  <td className="px-3 py-1.5">
                    <CardList cards={h.ext.heroCards} />
                  </td>
                  <td className="px-3 py-1.5">
                    <CardList cards={h.ohh.rounds.flatMap((r) => (r.street === 'Showdown' ? [] : (r.cards ?? [])))} />
                  </td>
                  <td className="px-3 py-1.5 text-slate-300">{h.ext.preflopScenario ?? '—'}</td>
                  <td className="px-3 py-1.5 text-slate-300">{h.ext.potType}</td>
                  <td className="px-3 py-1.5">
                    <DeviationCell a={analyses.get(h.id)} />
                  </td>
                  <td
                    className={`whitespace-nowrap px-3 py-1.5 text-right font-medium ${
                      (h.ext.heroNet ?? 0) > 0 ? 'text-emerald-400' : (h.ext.heroNet ?? 0) < 0 ? 'text-red-400' : 'text-slate-400'
                    }`}
                  >
                    {h.ext.heroNet !== undefined
                      ? formatAmount(h.ext.heroNet, unit, h.ohh.big_blind_amount, {
                          currency: h.ohh.currency,
                          tournament: h.ohh.tournament,
                          signed: true,
                        })
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="flex items-center gap-3 text-sm">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
            className="rounded bg-slate-800 px-3 py-1 disabled:opacity-40"
          >
            Prev
          </button>
          <span className="text-slate-400">
            Page {page + 1} / {pageCount}
          </span>
          <button
            type="button"
            disabled={page >= pageCount - 1}
            onClick={() => setPage((p) => p + 1)}
            className="rounded bg-slate-800 px-3 py-1 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

function DeviationCell({ a }: { a?: HandAnalysis }) {
  if (!a || a.decisions.length === 0) return null;
  const title = a.decisions.map(decisionTitle).join('\n');
  if (!a.worst) return <span className="text-xs text-slate-500" title={title}>no chart</span>;
  return <SeverityBadge severity={a.worst} title={title} />;
}

function Select({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: string[];
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 focus:border-emerald-500 focus:outline-none"
    >
      <option value="">{label}: all</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}
