import { useMemo } from 'react';
import {
  CATEGORY_NAMES,
  type SeatState,
  type TableState,
  bestFive,
  calcEquity,
  comboIndex,
  describeHand,
  emptyRange,
  handCategory,
  parseCard,
} from '@nutsight/core';
import { CardBack, PlayingCard } from './PlayingCard';

interface PokerTableProps {
  state: TableState;
  tableSize: number;
  dealerSeat: number;
  revealAll: boolean;
  format: (amount: number) => string;
}

/** Point on an ellipse around the table center, in percent. `slot` 0 = bottom center. */
function slotPoint(slot: number, n: number, rx: number, ry: number) {
  const angle = Math.PI / 2 + (slot * 2 * Math.PI) / n;
  return { x: 50 + rx * Math.cos(angle), y: 50 + ry * Math.sin(angle) };
}

const visibleCards = (seat: SeatState, revealAll: boolean) => seat.cards ?? (revealAll ? seat.knownCards : undefined);

interface MadeHand {
  value: number;
  name: string;
  detail: string;
  /** Indices into the hole cards / board that make up the best five. */
  hole: Set<number>;
  board: Set<number>;
}

const equityCache = new Map<string, Map<number, number>>();

/**
 * All-in style equity for each live seat, when at least two live seats have visible Hold'em
 * hole cards and the board is not complete. Known folded cards are treated as dead.
 */
function liveEquity(state: TableState, revealAll: boolean): Map<number, number> | undefined {
  if (state.boards || state.board.length >= 5) return undefined;
  const live: { id: number; cards: string[] }[] = [];
  const dead: string[] = [];
  for (const seat of state.seats) {
    const cards = visibleCards(seat, revealAll);
    if (seat.sittingOut || !cards) continue;
    if (seat.folded) dead.push(...cards);
    else if (cards.length === 2) live.push({ id: seat.playerId, cards });
    else return undefined;
  }
  if (live.length < 2 || live.length !== state.seats.filter((s) => !s.folded && !s.sittingOut).length) return undefined;

  const key = `${live.map((p) => `${p.id}:${p.cards.join('')}`).join(',')}|${state.board.join('')}|${dead.join('')}`;
  const cached = equityCache.get(key);
  if (cached) return cached;
  try {
    const ranges = live.map((p) => {
      const w = emptyRange();
      w[comboIndex(parseCard(p.cards[0]!), parseCard(p.cards[1]!))] = 1;
      return w;
    });
    // Preflop exact enumeration is ~1.7M boards; a seeded Monte Carlo is fast and stable enough.
    const preflop = state.board.length === 0;
    const r = calcEquity(ranges, {
      board: state.board.map(parseCard),
      dead: dead.map(parseCard),
      ...(preflop ? { method: 'monte-carlo', maxSamples: 60_000, targetStdErr: 0.002 } : {}),
    });
    const out = new Map(live.map((p, i) => [p.id, r.players[i]!.equity]));
    if (equityCache.size > 200) equityCache.clear();
    equityCache.set(key, out);
    return out;
  } catch {
    return undefined;
  }
}

/** Best Hold'em hand per seat with visible hole cards, once there is a flop. */
function madeHands(state: TableState, revealAll: boolean): Map<number, MadeHand> {
  const out = new Map<number, MadeHand>();
  const board = state.board;
  if (state.boards || board.length < 3) return out;
  for (const seat of state.seats) {
    const hole = visibleCards(seat, revealAll);
    if (seat.folded || hole?.length !== 2) continue;
    try {
      const { value, indices } = bestFive([...hole, ...board].map(parseCard));
      out.set(seat.playerId, {
        value,
        name: CATEGORY_NAMES[handCategory(value)],
        detail: describeHand(value),
        hole: new Set(indices.filter((i) => i < 2)),
        board: new Set(indices.filter((i) => i >= 2).map((i) => i - 2)),
      });
    } catch {
      // Unparseable cards: just skip the hand label.
    }
  }
  return out;
}

export function PokerTable({ state, tableSize, dealerSeat, revealAll, format }: PokerTableProps) {
  const n = Math.max(tableSize, state.seats.length, 2);
  const heroSeat = state.seats.find((s) => s.isHero)?.seat ?? 1;
  const slotOf = (seat: number) => (((seat - heroSeat) % n) + n) % n;

  const hands = useMemo(() => madeHands(state, revealAll), [state, revealAll]);
  const equity = useMemo(() => liveEquity(state, revealAll), [state, revealAll]);
  // On a full-board result step, spotlight the best hand among the winners who showed down.
  const spotlight = useMemo(() => {
    if (state.board.length !== 5) return undefined;
    let best: { playerId: number; hand: MadeHand } | undefined;
    for (const seat of state.seats) {
      const hand = hands.get(seat.playerId);
      if (seat.won && hand && (!best || hand.value > best.hand.value)) best = { playerId: seat.playerId, hand };
    }
    return best;
  }, [state, hands]);

  return (
    <div className="relative mx-auto my-8 aspect-[16/10] w-full max-w-4xl select-none">
      <div className="absolute inset-[13%_9%] rounded-[50%] bg-[linear-gradient(180deg,#6b3416_0%,#3b1a0a_55%,#1f0d05_100%)] p-[12px] shadow-[0_14px_40px_rgba(0,0,0,0.6)]">
        <div className="h-full w-full rounded-[50%] bg-[radial-gradient(ellipse_at_center,#16a34a_0%,#15803d_35%,#14532d_75%,#052e16_100%)] shadow-[inset_0_0_50px_rgba(0,0,0,0.65)] ring-1 ring-amber-300/25" />
      </div>

      {/* Board and pot */}
      <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2">
        {state.boards ? (
          state.boards.map((b, i) => (
            <div key={i} className="flex items-center gap-1">
              <span className="w-12 text-right text-[10px] uppercase text-emerald-200/70">Run {i + 1}</span>
              {b.map((c) => (
                <PlayingCard key={c} card={c} size="lg" className="motion-safe:animate-deal" />
              ))}
            </div>
          ))
        ) : (
          <div className="flex h-20 items-end gap-1">
            {state.board.map((c, i) => (
              <PlayingCard
                key={c}
                card={c}
                size="xl"
                highlight={spotlight?.hand.board.has(i)}
                dim={spotlight !== undefined && !spotlight.hand.board.has(i)}
                className={`motion-safe:animate-deal ${i >= 3 ? 'ml-2' : ''}`}
                style={{ animationDelay: i < 3 ? `${i * 90}ms` : undefined }}
              />
            ))}
          </div>
        )}
        {state.totalPot > 0 && (
          <span className="flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-1 text-sm font-semibold text-amber-200 shadow">
            <ChipIcon />
            Pot {format(state.totalPot)}
          </span>
        )}
        {spotlight && (
          <span className="rounded bg-amber-300 px-2 py-0.5 text-xs font-bold text-slate-950 shadow" title={spotlight.hand.detail}>
            {spotlight.hand.name}
          </span>
        )}
      </div>

      {state.seats.map((seat) => {
        const slot = slotOf(seat.seat);
        const p = slotPoint(slot, n, 44, 42);
        const bet = slotPoint(slot, n, 27, 25);
        const btn = slotPoint(slot + 0.32, n, 33, 31);
        return (
          <div key={seat.playerId}>
            <Seat
              seat={seat}
              active={seat.playerId === state.actorId}
              revealAll={revealAll}
              hand={hands.get(seat.playerId)}
              equity={equity?.get(seat.playerId)}
              spotlight={spotlight && { isWinner: spotlight.playerId === seat.playerId, hole: spotlight.hand.hole }}
              format={format}
              x={p.x}
              y={p.y}
            />
            {seat.committed > 0 && (
              <span
                className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-slate-950/75 py-0.5 pl-0.5 pr-2 text-xs font-bold text-amber-100 shadow"
                style={{ left: `${bet.x}%`, top: `${bet.y}%` }}
              >
                <ChipIcon />
                {format(seat.committed)}
              </span>
            )}
            {seat.seat === dealerSeat && (
              <span
                className="absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-slate-300 bg-white text-[11px] font-black text-slate-900 shadow"
                style={{ left: `${btn.x}%`, top: `${btn.y}%` }}
              >
                D
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ChipIcon() {
  return <span className="inline-block h-4 w-4 shrink-0 rounded-full border-[3px] border-dashed border-white/85 bg-amber-500 shadow-sm" />;
}

function Seat({
  seat,
  active,
  revealAll,
  hand,
  equity,
  spotlight,
  format,
  x,
  y,
}: {
  seat: SeatState;
  active: boolean;
  revealAll: boolean;
  hand?: MadeHand;
  equity?: number;
  spotlight?: { isWinner: boolean; hole: Set<number> };
  format: (n: number) => string;
  x: number;
  y: number;
}) {
  const cards = visibleCards(seat, revealAll);
  const dealt = !seat.sittingOut;
  const shown = dealt && (seat.folded ? cards : (cards ?? [undefined, undefined]));
  const tilt = (i: number, count: number) => `rotate(${(i - (count - 1) / 2) * 5}deg)`;
  return (
    <div
      className={`absolute flex w-36 -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-opacity ${seat.sittingOut ? 'opacity-40' : ''}`}
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <div className={`relative z-0 -mb-1.5 flex h-14 items-end ${seat.folded ? 'opacity-35 grayscale' : ''}`}>
        {shown &&
          shown.map((c, i) => (
            <span key={c ?? `back${i}`} className={i > 0 ? '-ml-1.5' : ''} style={{ transform: tilt(i, shown.length) }}>
              {c ? (
                <PlayingCard
                  card={c}
                  size="lg"
                  highlight={spotlight?.isWinner && spotlight.hole.has(i)}
                  dim={spotlight !== undefined && !(spotlight.isWinner && spotlight.hole.has(i))}
                  className="motion-safe:animate-deal"
                />
              ) : (
                <CardBack size="lg" />
              )}
            </span>
          ))}
      </div>
      <div
        className={`relative z-10 w-full rounded-lg border px-2 py-1 text-center shadow-lg transition-opacity ${
          active
            ? 'border-amber-300 bg-slate-800 ring-2 ring-amber-300 motion-safe:animate-seat-glow'
            : spotlight?.isWinner
              ? 'border-emerald-400 bg-slate-900 ring-2 ring-emerald-400'
              : seat.isHero
                ? 'border-emerald-500/70 bg-slate-900'
                : 'border-slate-700 bg-slate-900'
        } ${seat.folded ? 'opacity-60' : ''}`}
      >
        <div className="flex items-center justify-center gap-1 text-xs">
          {seat.position && <span className="rounded bg-slate-700 px-1 text-[10px] font-semibold text-slate-200">{seat.position}</span>}
          <span className={`truncate ${seat.isHero ? 'font-semibold text-emerald-300' : 'text-slate-200'}`}>{seat.name}</span>
        </div>
        <div className="text-sm font-semibold text-slate-100">{seat.allIn && seat.stack <= 0 ? 'All-in' : format(seat.stack)}</div>
        {(hand || equity !== undefined) && (
          <div className="flex items-center justify-center gap-1.5 text-[10px] font-medium">
            {hand && (
              <span className={`truncate ${spotlight?.isWinner ? 'text-amber-300' : 'text-emerald-300/80'}`} title={hand.detail}>
                {hand.name}
              </span>
            )}
            {equity !== undefined && (
              <span className="rounded bg-sky-500/20 px-1 font-semibold tabular-nums text-sky-200" title="Equity if all cards were dealt out now">
                {(equity * 100).toFixed(1)}%
              </span>
            )}
          </div>
        )}
      </div>
      <div className="mt-1 h-5">
        {seat.won ? (
          <span className="rounded bg-emerald-500 px-2 py-0.5 text-xs font-bold text-slate-950">+{format(seat.won)}</span>
        ) : seat.lastAction ? (
          <span className={`rounded px-2 py-0.5 text-xs font-medium ${actionColor(seat.lastAction.verb)}`}>
            {seat.lastAction.verb}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function actionColor(verb: string): string {
  switch (verb) {
    case 'Fold':
      return 'bg-slate-700 text-slate-300';
    case 'Check':
    case 'Call':
      return 'bg-sky-700 text-sky-100';
    case 'Bet':
    case 'Raise':
      return 'bg-red-700 text-red-100';
    case 'Show':
      return 'bg-violet-700 text-violet-100';
    default:
      return 'bg-slate-800 text-slate-300';
  }
}
