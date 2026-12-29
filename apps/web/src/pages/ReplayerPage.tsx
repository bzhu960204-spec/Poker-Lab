import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { type ReplayStreet, type TableState, analyzeHand, buildReplay, describeEvent, streetStartIndices } from '@nutsight/core';
import { api } from '../api';
import { PokerTable } from '../components/PokerTable';
import { formatAmount, useAmountUnit } from '../lib/amount';
import { DecisionCard, SeverityBadge } from '../components/Deviation';
import { decisionTitle, useDeviationAnalysis } from '../lib/analysis';
import { useApi } from '../lib/data';
import { gameLabel } from '../lib/handLabels';
import { useHand, useLibraryInfo } from '../lib/queries';

const SPEEDS = [
  { label: '0.5×', ms: 1600 },
  { label: '1×', ms: 900 },
  { label: '2×', ms: 450 },
];
const STREETS: ReplayStreet[] = ['Start', 'Flop', 'Turn', 'River', 'Showdown', 'End'];

/** /replayer without an id opens the most recent hand. */
export function ReplayerIndexPage() {
  const info = useLibraryInfo();
  if (info?.counts.hands === 0)
    return (
      <p className="text-slate-400">
        No hands yet. <Link to="/import" className="text-emerald-400 hover:underline">Import some</Link> first.
      </p>
    );
  if (!info?.latestHandId) return <p className="text-slate-400">Loading…</p>;
  return <Navigate to={`/replayer/${encodeURIComponent(info.latestHandId)}`} replace />;
}

export function ReplayerPage() {
  const { id = '' } = useParams();
  // Keyed so that all playback state resets when switching hands.
  return <ReplayerView key={id} id={id} />;
}

function ReplayerView({ id }: { id: string }) {
  const navigate = useNavigate();
  const hand = useHand(id);
  const [unit, setUnit] = useAmountUnit();
  const [step, setStep] = useState(0);
  const [playRequested, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [revealAll, setRevealAll] = useState(false);
  const logRef = useRef<HTMLOListElement>(null);

  const steps = useMemo(() => (hand ? buildReplay(hand.ohh, { boards: hand.ext.boards }) : []), [hand]);
  const streetIdx = useMemo(() => streetStartIndices(steps), [steps]);
  const last = Math.max(0, steps.length - 1);
  const playing = playRequested && step < last;
  const { matcher, options } = useDeviationAnalysis();
  const analysis = useMemo(() => (hand && matcher ? analyzeHand(hand, matcher, options) : undefined), [hand, matcher, options]);
  const decisionByAction = useMemo(
    () => new Map((analysis?.decisions ?? []).map((d) => [d.spot.actionNumber, d])),
    [analysis],
  );

  const neighbors = useApi(`neighbors:${id}`, () => api.neighbors(id), ['hands']);

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => setStep((s) => Math.min(s + 1, last)), SPEEDS[speed]!.ms);
    return () => clearTimeout(t);
  }, [playing, step, last, speed]);

  const go = useCallback((s: number) => setStep(Math.max(0, Math.min(last, s))), [last]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowRight') go(step + 1);
      else if (e.key === 'ArrowLeft') go(step - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(last);
      else if (e.key === ' ') {
        if (step >= last) go(0);
        setPlaying(!playing);
      }
      else if (e.key === 'PageDown' && neighbors?.next) navigate(`/replayer/${encodeURIComponent(neighbors.next)}`);
      else if (e.key === 'PageUp' && neighbors?.prev) navigate(`/replayer/${encodeURIComponent(neighbors.prev)}`);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, step, last, neighbors, navigate, playing]);

  useEffect(() => {
    logRef.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [step]);

  if (hand === undefined) return <p className="text-slate-400">Loading…</p>;
  if (!hand) return <p className="text-slate-400">Hand not found.</p>;

  const { ohh } = hand;
  const state = steps[Math.min(step, last)]!;
  const fmt = (n: number) =>
    formatAmount(n, unit, ohh.big_blind_amount, { currency: ohh.currency, tournament: ohh.tournament });
  const nextName = state.next ? state.seats.find((s) => s.playerId === state.next!.playerId)?.name : undefined;
  // The decision just made on this step, otherwise the one about to be made.
  const activeDecision =
    decisionByAction.get(state.actionNumber ?? -1) ?? decisionByAction.get(steps[step + 1]?.actionNumber ?? -1);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold">Replayer</h1>
          <p className="text-sm text-slate-400">
            <Link to={`/hands/${encodeURIComponent(hand.id)}`} className="hover:text-slate-200 hover:underline">
              {ohh.site_name} #{ohh.game_number}
            </Link>{' '}
            · {gameLabel(hand)} · {new Date(ohh.start_date_utc).toLocaleString()}
          </p>
        </div>
        <NavButton to={neighbors?.prev} label="← Prev hand" />
        <NavButton to={neighbors?.next} label="Next hand →" />
        <Link to={equityLink(state, revealAll)} className="btn-secondary" title="Open the current spot in the equity calculator">
          Equity ↗
        </Link>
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

      <div className="flex flex-col gap-4 2xl:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <PokerTable state={state} tableSize={ohh.table_size} dealerSeat={ohh.dealer_seat} revealAll={revealAll} format={fmt} />

          <p className="text-center text-sm text-slate-300">{describeEvent(state.event, fmt)}</p>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <CtrlButton onClick={() => go(0)} label="⏮" title="Start (Home)" />
            <CtrlButton onClick={() => go(step - 1)} label="◀" title="Previous (←)" />
            <button
              type="button"
              onClick={() => {
                if (step >= last) go(0);
                setPlaying(!playing);
              }}
              className="w-24 rounded-md bg-emerald-500 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              title="Play / pause (Space)"
            >
              {playing ? '❚❚ Pause' : step >= last ? '↻ Replay' : '▶ Play'}
            </button>
            <CtrlButton onClick={() => go(step + 1)} label="▶" title="Next (→)" />
            <CtrlButton onClick={() => go(last)} label="⏭" title="End (End)" />
            <select
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm"
            >
              {SPEEDS.map((s, i) => (
                <option key={s.label} value={i}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <input
            type="range"
            min={0}
            max={last}
            value={step}
            onChange={(e) => go(Number(e.target.value))}
            className="mx-auto w-full max-w-3xl accent-emerald-500"
          />

          <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm">
            {STREETS.map((s) =>
              streetIdx[s] !== undefined ? (
                <button
                  key={s}
                  type="button"
                  onClick={() => go(streetIdx[s]!)}
                  className={`rounded px-3 py-1 ${state.street === s ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                >
                  {s === 'Start' ? 'Preflop' : s === 'End' ? 'Result' : s}
                </button>
              ) : null,
            )}
            <label className="ml-3 flex items-center gap-1.5 text-slate-400">
              <input type="checkbox" checked={revealAll} onChange={(e) => setRevealAll(e.target.checked)} className="accent-emerald-500" />
              Reveal known cards
            </label>
          </div>
        </div>

        <aside className="flex w-full flex-col gap-3 2xl:w-80">
          <section className="rounded-lg bg-slate-900 p-3 text-sm">
            <h2 className="mb-2 font-medium text-slate-300">Next decision</h2>
            {state.next ? (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                <dt className="text-slate-400">Player</dt>
                <dd className="truncate">{nextName}</dd>
                <dt className="text-slate-400">Pot</dt>
                <dd>{fmt(state.next.pot)}</dd>
                <dt className="text-slate-400">To call</dt>
                <dd>{state.next.toCall ? fmt(state.next.toCall) : '—'}</dd>
                <dt className="text-slate-400">Pot odds</dt>
                <dd>{state.next.toCall ? `${(state.next.potOdds * 100).toFixed(1)}%` : '—'}</dd>
                <dt className="text-slate-400">MDF</dt>
                <dd>
                  {state.next.toCall
                    ? `${((1 - state.next.toCall / state.next.pot) * 100).toFixed(1)}%`
                    : '—'}
                </dd>
                <dt className="text-slate-400">SPR</dt>
                <dd>{state.next.spr.toFixed(2)}</dd>
              </dl>
            ) : (
              <p className="text-slate-500">No betting decision next.</p>
            )}
          </section>

          {analysis && analysis.decisions.length > 0 && (
            <section className="rounded-lg bg-slate-900 p-3 text-sm">
              <h2 className="mb-2 font-medium text-slate-300">Preflop vs chart</h2>
              <div className="flex flex-col gap-2">
                {analysis.decisions.map((d) => (
                  <DecisionCard key={d.spot.actionNumber} d={d} active={d === activeDecision} />
                ))}
              </div>
            </section>
          )}

          <section className="rounded-lg bg-slate-900 p-3 text-sm">
            <h2 className="mb-2 font-medium text-slate-300">Action log</h2>
            <ol ref={logRef} className="max-h-80 space-y-0.5 overflow-y-auto pr-1">
              {steps.map((s) => {
                const d = s.actionNumber !== undefined ? decisionByAction.get(s.actionNumber) : undefined;
                return (
                  <li key={s.index}>
                    <button
                      type="button"
                      data-current={s.index === step}
                      onClick={() => go(s.index)}
                      className={`flex w-full items-center gap-2 rounded px-2 py-0.5 text-left ${
                        s.index === step ? 'bg-emerald-500/20 text-emerald-200' : s.actorId === undefined ? 'text-amber-200/80 hover:bg-slate-800' : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <span className="min-w-0 flex-1">{describeEvent(s.event, fmt)}</span>
                      {d?.severity && <SeverityBadge severity={d.severity} title={decisionTitle(d)} />}
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
          <p className="text-xs text-slate-500">Keys: ← → step · Space play · Home/End · PgUp/PgDn change hand</p>
        </aside>
      </div>
    </div>
  );
}

/** Equity calculator link for the active players at this step (unknown hands become "any"). */
function equityLink(state: TableState, revealAll: boolean): string {
  const active = state.seats
    .filter((s) => !s.folded && !s.sittingOut)
    .sort((a, b) => Number(b.isHero) - Number(a.isHero));
  const params = new URLSearchParams();
  for (const s of active) {
    const cards = s.cards ?? (revealAll ? s.knownCards : undefined);
    params.append('p', cards ? cards.join('') : 'any');
  }
  if (state.board.length) params.set('board', state.board.join(' '));
  return `/equity?${params}`;
}

function CtrlButton({ onClick, label, title }: { onClick: () => void; label: string; title: string }) {
  return (
    <button type="button" onClick={onClick} title={title} className="rounded-md bg-slate-800 px-3 py-2 text-sm hover:bg-slate-700">
      {label}
    </button>
  );
}

function NavButton({ to, label }: { to?: string; label: string }) {
  if (!to) return <span className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-slate-600">{label}</span>;
  return (
    <Link to={`/replayer/${encodeURIComponent(to)}`} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">
      {label}
    </Link>
  );
}
