import { useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { type Hand, type HandAnalysis, POSITIONS, analyzeHand, comboIndex, parseCard, parseRange } from '@nutsight/core';
import { StarButton } from '../components/LibraryEditing';
import { CardList } from '../components/PlayingCard';
import { formatAmount, useAmountUnit } from '../lib/amount';
import { SeverityBadge } from '../components/Deviation';
import { decisionTitle, useDeviationAnalysis } from '../lib/analysis';
import { gameLabel } from '../lib/handLabels';
import { matchHref } from '../lib/match';
import { isStarred, useHands, useLibraryInfo, useMatches } from '../lib/queries';

const PAGE_SIZE = 50;
const SCENARIOS = ['RFI', 'vs-limp', 'vs-RFI', 'vs-3bet', 'vs-4bet+', 'walk'];
const POT_TYPES = ['walk', 'limped', 'SRP', '3bet', '4bet+'];
/** "deviation" = error, inaccuracy or sizing; "no chart" = hero decided preflop but nothing was graded. */
const DEVIATIONS = ['deviation', 'error', 'inaccuracy', 'sizing', 'ok', 'no chart'];

/** Filters live in the URL so they survive opening a hand and coming back, and can be linked to. */
const FILTER_KEYS = ['site', 'game', 'position', 'scenario', 'potType', 'result', 'deviation', 'range', 'q', 'match', 'starred', 'all'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const hasHero = (h: Hand) => h.ohh.hero_player_id != null;

function matchesDeviation(a: HandAnalysis | undefined, filter: string): boolean {
  if (!filter) return true;
  if (!a) return false;
  if (filter === 'no chart') return a.decisions.length > 0 && !a.worst;
  if (filter === 'deviation') return !!a.worst && a.worst !== 'ok';
  return a.worst === filter;
}

export function HandsPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: FilterKey) => params.get(k) ?? '';
  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, get(k)])) as Record<FilterKey, string>;
  if (!DEVIATIONS.includes(filters.deviation)) filters.deviation = '';
  const includeNoHero = filters.all === '1';
  const page = Math.max(0, (Number(params.get('page')) || 1) - 1);
  const [unit, setUnit] = useAmountUnit();
  const navigate = useNavigate();
  const { matcher, options } = useDeviationAnalysis();
  const matchIndex = useMatches();

  const rangeWeights = useMemo(() => {
    if (!filters.range.trim()) return undefined;
    const r = parseRange(filters.range);
    return r.errors.length ? undefined : r.weights;
  }, [filters.range]);

  const allHands = useHands();
  /** Hands the page is about: the user's own hands, or every hand when "all" is on. */
  const pool = useMemo(() => (includeNoHero ? allHands : allHands?.filter(hasHero)), [allHands, includeNoHero]);
  const noHeroCount = (allHands?.length ?? 0) - (allHands?.filter(hasHero).length ?? 0);

  const loaded = useMemo(() => {
    if (!pool) return undefined;
    const q = filters.q.trim().toLowerCase().replace(/^#/, '');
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
      if (filters.starred && !isStarred(ext.tags)) return false;
      if (filters.match && matchIndex?.byHand.get(h.id)?.id !== filters.match) return false;
      if (rangeWeights) {
        const [a, b] = ext.heroCards ?? [];
        if (!a || !b || !(rangeWeights[comboIndex(parseCard(a), parseCard(b))]! > 0)) return false;
      }
      if (q) {
        const text = [
          ohh.game_number,
          ohh.table_name ?? '',
          ohh.tournament_info?.name ?? '',
          matchIndex?.byHand.get(h.id)?.name ?? '',
          ext.notes ?? '',
          ...ohh.players.map((p) => p.name),
        ];
        if (!text.some((s) => s.toLowerCase().includes(q))) return false;
      }
      return true;
    };
    // Newest first.
    return pool.filter(pred).reverse();
  }, [
    pool,
    matchIndex,
    rangeWeights,
    filters.site,
    filters.game,
    filters.position,
    filters.scenario,
    filters.potType,
    filters.result,
    filters.starred,
    filters.match,
    filters.q,
  ]);

  const analyses = useMemo(() => {
    const m = new Map<string, HandAnalysis>();
    if (pool && matcher) for (const h of pool) m.set(h.id, analyzeHand(h, matcher, options));
    return m;
  }, [pool, matcher, options]);

  const hands = useMemo(
    () => (filters.deviation && !matcher ? undefined : loaded?.filter((h) => matchesDeviation(analyses.get(h.id), filters.deviation))),
    [loaded, analyses, matcher, filters.deviation],
  );

  const sites = useLibraryInfo()?.sites;
  /** Matches that have hands in the pool, for the match filter. */
  const matchOptions = useMemo(() => {
    if (!matchIndex || !pool) return [];
    const ids = new Set(pool.map((h) => matchIndex.byHand.get(h.id)?.id));
    return matchIndex.matches.filter((m) => ids.has(m.id));
  }, [matchIndex, pool]);

  const summary = useMemo(() => {
    if (!hands) return undefined;
    let netBB = 0;
    let withHero = 0;
    for (const h of hands) {
      netBB += h.ext.heroNetBB ?? 0;
      if (hasHero(h)) withHero++;
    }
    return { count: hands.length, netBB, bb100: withHero ? (netBB / withHero) * 100 : 0, withHero };
  }, [hands]);

  const pageCount = Math.max(1, Math.ceil((hands?.length ?? 0) / PAGE_SIZE));
  const visible = hands?.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) ?? [];
  const update = (fn: (p: URLSearchParams) => void) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        fn(next);
        return next;
      },
      { replace: true },
    );
  const set = (k: FilterKey, v: string) =>
    update((p) => {
      if (v) p.set(k, v);
      else p.delete(k);
      p.delete('page');
    });
  const setPage = (n: number) =>
    update((p) => {
      if (n > 0) p.set('page', String(n + 1));
      else p.delete('page');
    });
  const anyFilter = FILTER_KEYS.some((k) => k !== 'all' && filters[k]);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Hands</h1>
          {summary && (
            <p className="text-sm text-slate-400">
              {summary.count.toLocaleString()} hands
              {summary.withHero > 0 && (
                <>
                  {' '}
                  · net{' '}
                  <span className={summary.netBB >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                    {summary.netBB >= 0 ? '+' : ''}
                    {summary.netBB.toFixed(1)} BB
                  </span>{' '}
                  · {summary.bb100.toFixed(1)} BB/100
                </>
              )}
              {!includeNoHero && noHeroCount > 0 && (
                <>
                  {' '}
                  · {noHeroCount.toLocaleString()} hands without a hero (other players' matches) are hidden —{' '}
                  <Link to="/matches" className="text-emerald-400 hover:underline">
                    browse them in Matches
                  </Link>
                </>
              )}
            </p>
          )}
        </div>
        <div className="flex items-center gap-4">
          <label
            className="flex items-center gap-1.5 text-sm text-slate-400"
            title="Hands without a hero are records of other players (e.g. PHH files of televised events)"
          >
            <input
              type="checkbox"
              checked={!includeNoHero}
              onChange={(e) => set('all', e.target.checked ? '' : '1')}
              className="accent-emerald-500"
            />
            Only my hands
          </label>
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
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          value={filters.q}
          onChange={(e) => set('q', e.target.value)}
          placeholder="Search player, hand #, table, match, notes"
          className="w-72 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 focus:border-emerald-500 focus:outline-none"
        />
        <Select value={filters.site} onChange={(v) => set('site', v)} label="Site" options={(sites ?? []).map(String)} />
        <Select value={filters.game} onChange={(v) => set('game', v)} label="Game" options={['cash', 'tournament']} />
        <select
          value={filters.match}
          onChange={(e) => set('match', e.target.value)}
          className="max-w-56 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 focus:border-emerald-500 focus:outline-none"
        >
          <option value="">Match: all</option>
          {matchOptions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <Select value={filters.position} onChange={(v) => set('position', v)} label="Position" options={[...POSITIONS]} />
        <Select value={filters.scenario} onChange={(v) => set('scenario', v)} label="Scenario" options={SCENARIOS} />
        <Select value={filters.potType} onChange={(v) => set('potType', v)} label="Pot" options={POT_TYPES} />
        <Select value={filters.result} onChange={(v) => set('result', v)} label="Result" options={['won', 'lost']} />
        <Select value={filters.deviation} onChange={(v) => set('deviation', v)} label="Preflop vs chart" options={DEVIATIONS} />
        <input
          value={filters.range}
          onChange={(e) => set('range', e.target.value)}
          placeholder="Hero hand, e.g. TT+, AKs"
          className={`w-52 rounded-md border bg-slate-900 px-3 py-1.5 focus:outline-none ${
            filters.range && !rangeWeights ? 'border-red-700' : 'border-slate-700 focus:border-emerald-500'
          }`}
        />
        <label className="flex items-center gap-1.5 text-slate-400">
          <input
            type="checkbox"
            checked={!!filters.starred}
            onChange={(e) => set('starred', e.target.checked ? '1' : '')}
            className="accent-amber-400"
          />
          <span className="text-amber-300">★</span> Starred
        </label>
        {anyFilter && (
          <button
            type="button"
            onClick={() =>
              update((p) => {
                for (const k of FILTER_KEYS) if (k !== 'all') p.delete(k);
                p.delete('page');
              })
            }
            className="text-slate-400 hover:text-slate-200"
          >
            Clear
          </button>
        )}
      </div>

      {hands && hands.length === 0 ? (
        <div className="rounded-lg border border-slate-800 p-10 text-center text-slate-400">
          {anyFilter ? (
            'No hands match the filters.'
          ) : !includeNoHero && noHeroCount > 0 ? (
            <>
              None of the hands have a hero (they are other players' matches).{' '}
              <Link to="/matches" className="text-emerald-400 hover:underline">
                Browse them in Matches
              </Link>{' '}
              or untick "Only my hands".
            </>
          ) : (
            <>
              No hands. <Link to="/import" className="text-emerald-400 hover:underline">Import some hand histories</Link>.
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="w-6 py-2 pl-3" aria-label="Starred" />
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Site</th>
                <th className="px-3 py-2">Game</th>
                <th className="px-3 py-2">Match</th>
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
              {visible.map((h) => {
                const match = matchIndex?.byHand.get(h.id);
                return (
                  <tr
                    key={h.id}
                    onClick={() => navigate(`/hands/${encodeURIComponent(h.id)}`)}
                    className="cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/50"
                  >
                    <td className="py-1.5 pl-3">
                      <StarButton handId={h.id} tags={h.ext.tags} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-slate-400">
                      {new Date(h.ohh.start_date_utc).toLocaleString()}
                    </td>
                    <td className="px-3 py-1.5">{h.ohh.site_name}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-slate-300">{gameLabel(h)}</td>
                    <td className="max-w-[14rem] truncate px-3 py-1.5 text-slate-300" title={match?.name}>
                      {match && match.hands.length > 1 ? (
                        <Link
                          to={matchHref(match.id)}
                          onClick={(e) => e.stopPropagation()}
                          className="hover:text-emerald-300 hover:underline"
                        >
                          {match.name}
                        </Link>
                      ) : (
                        <span className="text-slate-500">{match?.name ?? '—'}</span>
                      )}
                    </td>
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
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="flex items-center gap-3 text-sm">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
            className="rounded bg-slate-800 px-3 py-1 disabled:opacity-40"
          >
            Prev
          </button>
          <span className="text-slate-400">
            Page {Math.min(page + 1, pageCount)} / {pageCount}
          </span>
          <button
            type="button"
            disabled={page >= pageCount - 1}
            onClick={() => setPage(page + 1)}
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
