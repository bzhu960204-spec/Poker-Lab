import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  type ActionDrillResult,
  type Guess,
  type GuessGrade,
  type GuessSpot,
  type ReplayStreet,
  type TableState,
  analyzeHand,
  applySeats,
  asPlayer,
  buildReplay,
  dealtPlayers,
  describeEvent,
  gradeGuess,
  guessSpots,
  latestDrillAnswers,
  streetStartIndices,
} from '@nutsight/core';
import { api } from '../api';
import { PokerTable } from '../components/PokerTable';
import { TrainingPanel } from '../components/TrainingPanel';
import { formatAmount, useAmountUnit } from '../lib/amount';
import { DecisionCard, SeverityBadge } from '../components/Deviation';
import { decisionTitle, useDeviationAnalysis } from '../lib/analysis';
import { useApi } from '../lib/data';
import { gameLabel, handDateLabel } from '../lib/handLabels';
import { type MatchFilter, blindsLabel, handLabel, matchHref, matchNeighbors, matchReplayHref } from '../lib/match';
import { newDrillId, saveDrillResults, useDrillResults, useHand, useLibraryInfo, useMatches } from '../lib/queries';
import { useStoredState } from '../lib/storage';
import { trainingScore } from '../lib/training';
import { FilterSelect } from '../components/FilterSelect';
import { AllInList } from '../components/AllInReview';
import { ActionLog, DecisionPanel, PanelSection } from '../components/ReplayPanels';
import { reviewMatchHand, useMatchPayouts } from '../lib/allin';

const SPEEDS = [
  { label: '0.5×', ms: 1600 },
  { label: '1×', ms: 900 },
  { label: '2×', ms: 450 },
];
const STREETS: ReplayStreet[] = ['Start', 'Flop', 'Turn', 'River', 'Showdown', 'End'];

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
  );
}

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
  const [params] = useSearchParams();
  const matchId = params.get('m') ?? undefined;
  const initialStep = Number(params.get('step')) || 0;
  const train = params.get('train') || undefined;
  const actionParam = params.get('action');
  // Keyed so that all playback state resets when switching hands.
  return (
    <ReplayerView
      key={`${id}|${matchId ?? ''}|${train ?? ''}`}
      id={id}
      matchId={matchId}
      autoplay={params.get('autoplay') === '1'}
      initialStep={initialStep}
      initialAction={actionParam !== null && actionParam !== '' ? Number(actionParam) : undefined}
      train={train}
    />
  );
}

function ReplayerView({
  id,
  matchId,
  autoplay,
  initialStep,
  initialAction,
  train,
}: {
  id: string;
  matchId?: string;
  autoplay: boolean;
  initialStep: number;
  /** Open at the decision before this OHH action number (links to training mistakes). */
  initialAction?: number;
  /** Player whose decisions are guessed ("Train as"). */
  train?: string;
}) {
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const storedHand = useHand(id);
  // Training as a player shows the hand from their seat: their cards, their chart check.
  const hand = useMemo(() => (storedHand && train ? (asPlayer(storedHand, train) ?? storedHand) : storedHand), [storedHand, train]);
  const trainee = useMemo(
    () => (train && hand ? dealtPlayers(hand.ohh).find((p) => p.name === train)?.id : undefined),
    [hand, train],
  );
  const training = trainee !== undefined;
  const [unit, setUnit] = useAmountUnit();
  const [stepState, setStep] = useState<number | undefined>(initialAction === undefined ? initialStep : undefined);
  const [playRequested, setPlaying] = useState(autoplay);
  const [speed, setSpeed] = useStoredState('nutsight.replayer.speed', 1);
  const speedMs = (SPEEDS[speed] ?? SPEEDS[1]!).ms;
  // Public records (no hero) are for studying others' play, so known cards are shown by default.
  const [revealOwn, setRevealOwn] = useStoredState('nutsight.replayer.reveal', false);
  const [revealPublic, setRevealPublic] = useStoredState('nutsight.replayer.revealPublic', true);
  const noHero = hand ? hand.ohh.hero_player_id == null : false;
  // While training, other players' cards stay hidden until they are shown down.
  const revealAll = !training && (noHero ? revealPublic : revealOwn);
  const setRevealAll = noHero ? setRevealPublic : setRevealOwn;
  const logRef = useRef<HTMLOListElement>(null);
  // Wide screens dock the side panel (collapsible, remembered); narrow screens show it as an overlay drawer.
  const wide = useMediaQuery('(min-width: 1024px)');
  const [panelDocked, setPanelDocked] = useStoredState('nutsight.replayer.panel', true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [spoilerFree, setHideFuture] = useStoredState('nutsight.replayer.spoilerFree', false);
  const hideFuture = spoilerFree || training;
  const panelOpen = wide ? panelDocked : drawerOpen;
  const togglePanel = useCallback(() => (wide ? setPanelDocked(!panelDocked) : setDrawerOpen((o) => !o)), [wide, panelDocked, setPanelDocked]);

  const matchIndex = useMatches();
  const drillResults = useDrillResults('action');
  const match = matchId ? matchIndex?.byId.get(matchId) : undefined;
  const matchPos = match ? match.hands.findIndex((h) => h.id === id) : -1;
  const inMatch = match !== undefined && matchPos >= 0 ? match : undefined;
  const parentMatch = matchIndex?.byHand.get(id);
  const [filter, setFilter] = useStoredState<MatchFilter>('nutsight.match.filter', 'all');
  const [autoAdvance, setAutoAdvance] = useStoredState('nutsight.match.autoAdvance', true);
  const matchNav = useMemo(
    () => (inMatch ? matchNeighbors(inMatch, matchPos, filter) : undefined),
    [inMatch, matchPos, filter],
  );

  // Within a match every player keeps one seat, so the table does not reshuffle between hands.
  const seats = inMatch?.seats;
  const ohh = useMemo(() => (hand ? applySeats(hand.ohh, seats) : undefined), [hand, seats]);
  const steps = useMemo(() => (hand && ohh ? buildReplay(ohh, { boards: hand.ext.boards }) : []), [hand, ohh]);
  const streetIdx = useMemo(() => streetStartIndices(steps), [steps]);
  const last = Math.max(0, steps.length - 1);
  // A link to a decision (?action=) opens on the step just before it, once the hand is loaded.
  const step = stepState ?? Math.max(0, steps.findIndex((s) => s.actionNumber === initialAction) - 1);

  const spots = useMemo(
    () => (trainee !== undefined && ohh ? guessSpots(steps, trainee, ohh.big_blind_amount) : []),
    [steps, trainee, ohh],
  );
  const [answers, setAnswers] = useState<ReadonlyMap<number, { guess: Guess; grade: GuessGrade }>>(new Map());
  const pending = spots.find((s) => s.stepIndex === step && !answers.has(s.stepIndex));
  const playing = playRequested && step < last && !pending;
  const { matcher, options } = useDeviationAnalysis();
  const analysis = useMemo(() => (hand && matcher ? analyzeHand(hand, matcher, options) : undefined), [hand, matcher, options]);
  const decisionByAction = useMemo(
    () => new Map((analysis?.decisions ?? []).map((d) => [d.spot.actionNumber, d])),
    [analysis],
  );

  const neighbors = useApi(matchId ? null : `neighbors:${id}`, () => api.neighbors(id), ['hands']);
  const payouts = useMatchPayouts(inMatch);
  const allIns = useMemo(() => (hand ? reviewMatchHand(inMatch, hand, payouts) : []), [hand, inMatch, payouts]);
  // Training carries over to the next / previous hand.
  const withTrain = (href: string | undefined) =>
    href && train ? `${href}${href.includes('?') ? '&' : '?'}${new URLSearchParams({ train })}` : href;
  const prevHref = withTrain(
    inMatch
      ? matchNav?.prev && matchReplayHref(inMatch.id, matchNav.prev.id)
      : neighbors?.prev && `/replayer/${encodeURIComponent(neighbors.prev)}`,
  );
  const nextHref = withTrain(
    inMatch
      ? matchNav?.next && matchReplayHref(inMatch.id, matchNav.next.id)
      : neighbors?.next && `/replayer/${encodeURIComponent(neighbors.next)}`,
  );
  const advancing = Boolean(playRequested && steps.length && step >= last && autoAdvance && inMatch && matchNav?.next);

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => setStep(Math.min(step + 1, last)), speedMs);
    return () => clearTimeout(t);
  }, [playing, step, last, speedMs]);

  // Match mode: when the hand has played out, continue with the next hand.
  useEffect(() => {
    if (!advancing || !inMatch || !matchNav?.next) return;
    const t = setTimeout(() => navigate(withTrain(matchReplayHref(inMatch.id, matchNav.next!.id, true))!), speedMs * 2);
    return () => clearTimeout(t);
    // withTrain only depends on `train`, which is fixed for this view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advancing, inMatch, matchNav?.next, navigate, speedMs]);

  // While training, moving forward stops at the next decision that has not been answered.
  const go = useCallback(
    (s: number) => {
      const target = Math.max(0, Math.min(last, s));
      const block = target > step ? spots.find((sp) => sp.stepIndex >= step && sp.stepIndex < target && !answers.has(sp.stepIndex)) : undefined;
      setStep(block ? block.stepIndex : target);
    },
    [last, step, spots, answers],
  );
  const togglePlay = useCallback(() => {
    if (advancing) return setPlaying(false);
    if (step >= last) {
      go(0);
      return setPlaying(true);
    }
    setPlaying(!playRequested);
  }, [advancing, step, last, go, playRequested]);

  const answer = (spot: GuessSpot, guess: Guess) => {
    const grade = gradeGuess(spot, guess);
    setAnswers((m) => new Map(m).set(spot.stepIndex, { guess, grade }));
    const size = (i: number | undefined) => (i === undefined ? undefined : spot.sizes[i]?.label);
    const result: ActionDrillResult = {
      id: newDrillId(),
      kind: 'action',
      createdAt: new Date().toISOString(),
      handId: id,
      ...(inMatch ? { matchId: inMatch.id } : {}),
      player: train!,
      actionNumber: spot.actionNumber,
      street: spot.street,
      guess: guess.category,
      ...(guess.category === 'aggressive' && size(guess.sizeIndex) ? { guessSize: size(guess.sizeIndex) } : {}),
      actual: spot.actual.category,
      ...(size(spot.actual.sizeIndex) ? { actualSize: size(spot.actual.sizeIndex) } : {}),
      correct: grade.correct,
      ...(grade.sizing !== undefined ? { sizing: grade.sizing } : {}),
    };
    saveDrillResults([result]).catch((e: Error) => console.error('Could not save the training answer', e));
  };
  const setTrain = (name: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (name) next.set('train', name);
        else next.delete('train');
        next.delete('action');
        return next;
      },
      { replace: true },
    );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowRight') go(step + 1);
      else if (e.key === 'ArrowLeft') go(step - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(last);
      else if (e.key === ' ') togglePlay();
      else if (e.key === 'PageDown' && nextHref) navigate(nextHref);
      else if (e.key === 'PageUp' && prevHref) navigate(prevHref);
      else if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey) togglePanel();
      else if (e.key === 'Escape' && !wide && drawerOpen) setDrawerOpen(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, step, last, prevHref, nextHref, navigate, togglePlay, togglePanel, wide, drawerOpen]);

  useEffect(() => {
    // Scroll only the log container; scrollIntoView would also scroll the page and pull the table out of view.
    const list = logRef.current;
    const item = list?.querySelector<HTMLElement>('[data-current="true"]');
    if (!list || !item) return;
    const top = item.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const bottom = top + item.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [step]);

  if (hand === undefined) return <p className="text-slate-400">Loading…</p>;
  if (!hand || !ohh) return <p className="text-slate-400">Hand not found.</p>;

  const state = steps[Math.min(step, last)]!;
  const fmt = (n: number) =>
    formatAmount(n, unit, ohh.big_blind_amount, { currency: ohh.currency, tournament: ohh.tournament });
  const nextName = state.next ? state.seats.find((s) => s.playerId === state.next!.playerId)?.name : undefined;
  // The decision just made on this step, otherwise the one about to be made.
  const activeDecision =
    decisionByAction.get(state.actionNumber ?? -1) ?? decisionByAction.get(steps[step + 1]?.actionNumber ?? -1);
  const matchHand = inMatch?.hands[matchPos];
  // Spoiler-free hides review results for actions that have not been played yet.
  const visibleAllIns = hideFuture ? allIns.filter((s) => s.stepIndex <= step) : allIns;
  const stepOfAction = (n: number) => steps.find((s) => s.actionNumber === n)?.index ?? Infinity;
  const visibleDecisions = (analysis?.decisions ?? []).filter((d) => !hideFuture || stepOfAction(d.spot.actionNumber) <= step);
  const trainablePlayers = inMatch ? inMatch.players : dealtPlayers(storedHand?.ohh ?? ohh).map((p) => p.name);
  const lastAnswered = spots.filter((s) => s.stepIndex <= step && answers.has(s.stepIndex)).at(-1);
  const trainedResults = (drillResults ?? []).filter((r) => r.player === train && (!inMatch || r.matchId === inMatch.id));

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold">Replayer</h1>
          <p className="text-sm text-slate-400">
            <Link to={`/hands/${encodeURIComponent(hand.id)}`} className="hover:text-slate-200 hover:underline">
              {ohh.site_name} #{ohh.game_number}
            </Link>{' '}
            · {gameLabel(hand)} · {handDateLabel(hand)}
          </p>
        </div>
        {!inMatch && parentMatch && parentMatch.hands.length > 1 && (
          <Link to={withTrain(matchReplayHref(parentMatch.id, hand.id))!} className="btn-secondary" title={`Step through ${parentMatch.name} hand by hand`}>
            Watch as match ({parentMatch.hands.length} hands)
          </Link>
        )}
        <select
          value={train ?? ''}
          onChange={(e) => setTrain(e.target.value)}
          className={`rounded-md border px-2 py-1.5 text-sm ${train ? 'border-violet-700 bg-violet-950/40 text-violet-200' : 'border-slate-700 bg-slate-900'}`}
          title="Guess what a player does before each of their decisions is shown"
        >
          <option value="">Train: off</option>
          {train && !trainablePlayers.includes(train) && <option value={train}>Train as {train}</option>}
          {trainablePlayers.map((name) => (
            <option key={name} value={name}>
              Train as {name}
            </option>
          ))}
        </select>
        <NavButton to={prevHref} label="← Prev hand" />
        <NavButton to={nextHref} label="Next hand →" />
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
        <button
          type="button"
          onClick={togglePanel}
          aria-pressed={panelOpen}
          className={`rounded-md px-3 py-1.5 text-sm ${panelOpen ? 'bg-slate-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
          title="Show / hide the analysis panel (P)"
        >
          {panelOpen ? 'Hide panel' : 'Show panel'}
        </button>
      </header>

      {inMatch && matchHand && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-emerald-900/60 bg-emerald-950/30 px-3 py-2 text-sm">
          <Link to={matchHref(inMatch.id)} className="max-w-md truncate font-medium text-emerald-300 hover:underline" title={inMatch.name}>
            {inMatch.name}
          </Link>
          <span className="tabular-nums text-slate-300">
            Hand {handLabel(matchHand)} · {matchPos + 1} / {inMatch.hands.length}
          </span>
          <span className="tabular-nums text-slate-400">Blinds {blindsLabel(matchHand)}</span>
          <span className="text-slate-400">{matchHand.playersDealt} players</span>
          <div className="ml-auto flex items-center gap-3">
            <FilterSelect value={filter} onChange={setFilter} />
            <label className="flex items-center gap-1.5 text-slate-400" title="When a hand finishes playing, continue with the next one">
              <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} className="accent-emerald-500" />
              Auto-advance
            </label>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <PokerTable state={state} tableSize={ohh.table_size} dealerSeat={ohh.dealer_seat} revealAll={revealAll} format={fmt} />

          <p className="text-center text-sm text-slate-300">{describeEvent(state.event, fmt)}</p>
          {train && (
            <TrainingPanel
              player={train}
              spot={pending}
              feedback={lastAnswered && { spot: lastAnswered, ...answers.get(lastAnswered.stepIndex)! }}
              fmt={fmt}
              onAnswer={answer}
              hand={trainingScore([...answers.values()].map((a) => a.grade))}
              overall={{ label: inMatch ? 'This match' : 'All hands', score: trainingScore(latestDrillAnswers(trainedResults)) }}
              absent={!training}
            />
          )}
          {!(wide && panelOpen) && state.next && (
            <p className="-mt-2 text-center text-xs tabular-nums text-slate-400">
              <span className="text-slate-200">{nextName}</span> to act · pot {fmt(state.next.pot)}
              {state.next.toCall > 0 && (
                <>
                  {' '}· to call {fmt(state.next.toCall)} · odds {(state.next.potOdds * 100).toFixed(1)}% · MDF{' '}
                  {((1 - state.next.toCall / state.next.pot) * 100).toFixed(1)}%
                </>
              )}{' '}
              · SPR {state.next.spr.toFixed(2)}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2">
            <CtrlButton onClick={() => go(0)} label="⏮" title="Start (Home)" />
            <CtrlButton onClick={() => go(step - 1)} label="◀" title="Previous (←)" />
            <button
              type="button"
              onClick={togglePlay}
              className="w-28 rounded-md bg-emerald-500 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              title="Play / pause (Space)"
            >
              {advancing ? '❚❚ Next hand…' : playRequested && step < last ? '❚❚ Pause' : step >= last ? '↻ Replay' : '▶ Play'}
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
            <label className="ml-3 flex items-center gap-1.5 text-slate-400" title={training ? 'Hidden while training' : undefined}>
              <input
                type="checkbox"
                checked={revealAll}
                disabled={training}
                onChange={(e) => setRevealAll(e.target.checked)}
                className="accent-emerald-500"
              />
              Reveal known cards
            </label>
          </div>
        </div>

        {!wide && drawerOpen && (
          <div className="fixed inset-0 z-30 bg-black/50" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
        )}
        <aside
          className={
            !panelOpen
              ? 'hidden'
              : wide
                ? 'scroll-thin sticky top-0 flex max-h-[calc(100vh-4rem)] w-80 shrink-0 flex-col gap-3 overflow-y-auto'
                : 'fixed inset-y-0 right-0 z-40 flex w-80 max-w-[90vw] flex-col gap-3 overflow-y-auto border-l border-slate-800 bg-slate-950 p-3 shadow-2xl'
          }
        >
          {!wide && (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="self-end rounded px-2 py-1 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              title="Close (Esc)"
            >
              ✕ Close
            </button>
          )}
          <DecisionPanel state={state} fmt={fmt} equityHref={equityLink(state, revealAll)} />

          {allIns.length > 0 && (
            <PanelSection id="allin" title="All-in check">
              {visibleAllIns.length ? (
                <AllInList
                  spots={visibleAllIns}
                  activeStep={visibleAllIns.find((s) => s.stepIndex === step || s.stepIndex === step + 1)?.stepIndex}
                  onSelect={go}
                  fmtBB={(chips) => `${Number((chips / ohh.big_blind_amount).toFixed(1))} BB`}
                />
              ) : (
                <p className="text-slate-500">Hidden until the all-in is played.</p>
              )}
            </PanelSection>
          )}

          {analysis && analysis.decisions.length > 0 && (
            <PanelSection id="chart" title="Preflop vs chart">
              {visibleDecisions.length ? (
                <div className="flex flex-col gap-2">
                  {visibleDecisions.map((d) => (
                    <DecisionCard key={d.spot.actionNumber} d={d} active={d === activeDecision} />
                  ))}
                </div>
              ) : (
                <p className="text-slate-500">Hidden until the first decision is played.</p>
              )}
            </PanelSection>
          )}

          <ActionLog
            steps={steps}
            step={step}
            go={go}
            fmt={fmt}
            listRef={logRef}
            hideFuture={hideFuture}
            setHideFuture={setHideFuture}
            badge={(s) => {
              const d = s.actionNumber !== undefined ? decisionByAction.get(s.actionNumber) : undefined;
              return d?.severity ? <SeverityBadge severity={d.severity} title={decisionTitle(d)} /> : null;
            }}
          />
          <p className="text-xs text-slate-500">Keys: ← → step · Space play · Home/End · PgUp/PgDn change hand · P panel</p>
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
    <Link to={to} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">
      {label}
    </Link>
  );
}
