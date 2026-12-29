import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  type RangeChart,
  type RangeDrillResult,
  type RangeQuestion,
  type RangeVerdict,
  RANGE_OK_FREQUENCY,
  classStrategy,
  describeChartSpot,
  gradeRangeAnswer,
  handClassByName,
  latestDrillAnswers,
  pickRangeQuestion,
} from '@nutsight/core';
import { PlayingCard } from '../components/PlayingCard';
import { StrategyGrid } from '../components/StrategyGrid';
import { clearDrillResults, newDrillId, saveDrillResults, useCharts, useDrillResults } from '../lib/queries';

const MY_CHARTS = 'My charts';
const libraryOf = (c: RangeChart) => c.library ?? MY_CHARTS;
const pct = (x: number) => `${Math.round(x * 100)}%`;

const VERDICT: Record<RangeVerdict, { text: string; className: string }> = {
  best: { text: '✓ Best play', className: 'text-emerald-300' },
  ok: { text: '✓ Also played by the chart', className: 'text-emerald-300' },
  mistake: { text: '✗ Mistake', className: 'text-red-300' },
};

interface Answer {
  key: string;
  verdict: RangeVerdict;
  frequency: number;
}

/**
 * Preflop range trainer: a random spot and hand from your range charts; pick the action and
 * see how often the chart plays it. Hands you miss come back more often.
 */
export function DrillPage() {
  const charts = useCharts();
  const results = useDrillResults('range');
  const [params, setParams] = useSearchParams();
  const library = params.get('lib') ?? '';
  const chartId = params.get('chart') ?? '';

  const libraries = useMemo(() => [...new Set((charts ?? []).map(libraryOf))].sort(), [charts]);
  const pool = useMemo(
    () => (charts ?? []).filter((c) => (chartId ? c.id === chartId : !library || libraryOf(c) === library)),
    [charts, library, chartId],
  );
  const poolIds = useMemo(() => new Set(pool.map((c) => c.id)), [pool]);
  const latest = useMemo(() => latestDrillAnswers((results ?? []).filter((r) => poolIds.has(r.chartId))), [results, poolIds]);
  const missed = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const r of latest) if (r.verdict === 'mistake') m.set(r.chartId, (m.get(r.chartId) ?? new Set()).add(r.hand));
    return m;
  }, [latest]);

  const poolKey = pool.map((c) => c.id).join('|');
  const [state, setState] = useState<{ poolKey: string; question?: RangeQuestion; answer?: Answer }>({ poolKey: '' });
  // A new set of charts starts a new question.
  if (state.poolKey !== poolKey) setState({ poolKey, question: pickRangeQuestion(pool, Math.random, missed) });
  const { question, answer } = state;
  const [session, setSession] = useState({ answered: 0, correct: 0 });

  const choose = (key: string) => {
    if (!question || answer) return;
    const g = gradeRangeAnswer(question, key);
    setState((s) => ({ ...s, answer: { key, verdict: g.verdict, frequency: g.frequency } }));
    setSession((s) => ({ answered: s.answered + 1, correct: s.correct + (g.verdict === 'mistake' ? 0 : 1) }));
    const result: RangeDrillResult = {
      id: newDrillId(),
      kind: 'range',
      createdAt: new Date().toISOString(),
      chartId: question.chart.id,
      chartName: question.chart.name,
      hand: question.className,
      combo: question.comboText,
      chosen: key,
      frequency: g.frequency,
      verdict: g.verdict,
    };
    saveDrillResults([result]).catch((e: Error) => console.error('Could not save the answer', e));
  };
  const next = () => setState({ poolKey, question: pickRangeQuestion(pool, Math.random, missed) });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (!question) return;
      if (!answer && /^[1-9]$/.test(e.key)) {
        const o = question.options[Number(e.key) - 1];
        if (o) choose(o.key);
      } else if (answer && (e.key === 'Enter' || e.key === ' ' || e.key === 'n')) next();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const setScope = (lib: string, chart: string) =>
    setParams(
      () => {
        const p = new URLSearchParams();
        if (lib) p.set('lib', lib);
        if (chart) p.set('chart', chart);
        return p;
      },
      { replace: true },
    );

  if (!charts) return <p className="text-slate-400">Loading…</p>;
  if (!charts.length)
    return (
      <div className="flex max-w-3xl flex-col gap-3">
        <h1 className="text-2xl font-semibold">Range Trainer</h1>
        <p className="rounded-lg border border-slate-800 p-6 text-slate-400">
          The trainer asks questions from your range charts, and there are none yet.{' '}
          <Link to="/nash" className="text-emerald-400 hover:underline">
            Generate the heads-up push/fold charts
          </Link>{' '}
          (one click on the Nash page), or{' '}
          <Link to="/ranges" className="text-emerald-400 hover:underline">
            import or create charts
          </Link>
          .
        </p>
      </div>
    );

  const overallRight = latest.filter((r) => r.verdict !== 'mistake').length;
  const classIndex = question ? handClassByName(question.className)?.index : undefined;

  return (
    <div className="flex max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Range Trainer</h1>
          <p className="text-sm text-slate-400">
            Pick the action for a random hand from your range charts. Any action the chart plays at least{' '}
            {pct(RANGE_OK_FREQUENCY)} of the time counts as right; hands you miss come back more often.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select value={library} onChange={(e) => setScope(e.target.value, '')} className="input max-w-56 py-1.5">
            <option value="">All libraries ({charts.length} charts)</option>
            {libraries.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <select value={chartId} onChange={(e) => setScope(library, e.target.value)} className="input max-w-64 py-1.5">
            <option value="">All charts{library ? ' in this library' : ''}</option>
            {charts
              .filter((c) => !library || libraryOf(c) === library)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </div>
      </header>

      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-400">
        <span>
          This session: {session.answered ? `${session.correct}/${session.answered} (${pct(session.correct / session.answered)})` : 'no answers yet'}
        </span>
        <span>
          These charts, latest answer per hand: {latest.length ? `${overallRight}/${latest.length} (${pct(overallRight / latest.length)})` : '—'}
        </span>
      </div>

      {question && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-500">{question.chart.name}</p>
              <p className="text-lg font-medium text-slate-100">{describeChartSpot(question.chart)}</p>
            </div>
            <div className="flex gap-2">
              <PlayingCard card={question.comboText.slice(0, 2)} size="xl" />
              <PlayingCard card={question.comboText.slice(2, 4)} size="xl" />
              <span className="self-end text-sm text-slate-500">{question.className}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {question.options.map((o, i) => {
                const chosen = answer?.key === o.key;
                return (
                  <button
                    key={o.key}
                    type="button"
                    disabled={!!answer}
                    onClick={() => choose(o.key)}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium ${
                      chosen ? 'border-amber-300 bg-slate-700' : 'border-slate-700 bg-slate-800 hover:bg-slate-700'
                    } disabled:cursor-default`}
                  >
                    <span className="h-3 w-3 rounded-sm" style={{ background: o.color }} />
                    {o.label}
                    {answer && <span className="tabular-nums text-slate-400">{pct(o.frequency)}</span>}
                    {!answer && <kbd className="text-[10px] text-slate-500">{i + 1}</kbd>}
                  </button>
                );
              })}
            </div>
            {answer ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className={VERDICT[answer.verdict].className}>
                  {VERDICT[answer.verdict].text}
                  <span className="text-slate-400"> — the chart plays your choice {pct(answer.frequency)} of the time.</span>
                </p>
                <button type="button" onClick={next} className="btn-primary ml-auto">
                  Next hand <kbd className="ml-1 text-[10px] opacity-70">Enter</kbd>
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Keys: 1–{question.options.length} to answer, Enter for the next hand.</p>
            )}
          </section>
          <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
            {answer ? (
              <>
                <p className="mb-2 text-sm text-slate-400">
                  <Link to={`/ranges/${encodeURIComponent(question.chart.id)}`} className="hover:text-slate-200 hover:underline">
                    {question.chart.name}
                  </Link>{' '}
                  — {question.className} highlighted
                </p>
                <StrategyGrid actions={question.chart.actions} strategyOf={(i) => classStrategy(question.chart, i)} highlight={classIndex} />
              </>
            ) : (
              <p className="flex h-full items-center justify-center text-sm text-slate-500">The chart is shown after you answer.</p>
            )}
          </section>
        </div>
      )}

      <ChartProgress charts={pool} latest={latest} />
    </div>
  );
}

/** Accuracy per chart (latest answer per hand) and the hands most often missed. */
function ChartProgress({ charts, latest }: { charts: RangeChart[]; latest: RangeDrillResult[] }) {
  const rows = charts
    .map((c) => {
      const answers = latest.filter((r) => r.chartId === c.id);
      return { chart: c, answers, right: answers.filter((r) => r.verdict !== 'mistake').length, missed: answers.filter((r) => r.verdict === 'mistake').map((r) => r.hand) };
    })
    .filter((r) => r.answers.length)
    .sort((a, b) => a.right / a.answers.length - b.right / b.answers.length);
  if (!rows.length) return null;
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-sm">
      <div className="mb-2 flex items-center gap-3">
        <h2 className="font-semibold">Progress by chart</h2>
        <button
          type="button"
          onClick={() => {
            if (confirm('Delete all range trainer answers? Hands-on training in the replayer is kept.')) void clearDrillResults('range');
          }}
          className="ml-auto text-xs text-slate-500 hover:text-red-300"
        >
          Reset trainer history
        </button>
      </div>
      <table className="w-full">
        <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="py-1">Chart</th>
            <th className="py-1 text-right">Hands answered</th>
            <th className="py-1 text-right">Right</th>
            <th className="py-1 pl-4">Still missing</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.chart.id} className="border-t border-slate-800/70">
              <td className="py-1">{r.chart.name}</td>
              <td className="py-1 text-right tabular-nums">{r.answers.length}</td>
              <td className="py-1 text-right tabular-nums">{pct(r.right / r.answers.length)}</td>
              <td className="py-1 pl-4 text-red-300">{r.missed.slice(0, 12).join(', ') || <span className="text-slate-500">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
