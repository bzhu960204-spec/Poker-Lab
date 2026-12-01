import type { SeatState, TableState } from '@nutsight/core';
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

export function PokerTable({ state, tableSize, dealerSeat, revealAll, format }: PokerTableProps) {
  const n = Math.max(tableSize, state.seats.length, 2);
  const heroSeat = state.seats.find((s) => s.isHero)?.seat ?? 1;
  const slotOf = (seat: number) => (((seat - heroSeat) % n) + n) % n;

  return (
    <div className="relative mx-auto aspect-[16/10] w-full max-w-4xl select-none">
      <div className="absolute inset-[13%_9%] rounded-[50%] border-[10px] border-amber-950 bg-[radial-gradient(ellipse_at_center,#15803d_0%,#14532d_70%,#052e16_100%)] shadow-[inset_0_0_40px_rgba(0,0,0,0.6),0_10px_30px_rgba(0,0,0,0.5)]" />

      {/* Board and pot */}
      <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2">
        {state.boards ? (
          state.boards.map((b, i) => (
            <div key={i} className="flex items-center gap-1">
              <span className="w-12 text-right text-[10px] uppercase text-emerald-200/70">Run {i + 1}</span>
              {b.map((c) => (
                <PlayingCard key={c} card={c} size="md" />
              ))}
            </div>
          ))
        ) : (
          <div className="flex h-14 gap-1">
            {state.board.map((c) => (
              <PlayingCard key={c} card={c} size="lg" />
            ))}
          </div>
        )}
        {state.totalPot > 0 && (
          <span className="rounded-full bg-black/40 px-3 py-0.5 text-sm font-semibold text-amber-200">
            Pot {format(state.totalPot)}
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
            <Seat seat={seat} active={seat.playerId === state.actorId} revealAll={revealAll} format={format} x={p.x} y={p.y} />
            {seat.committed > 0 && (
              <span
                className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-amber-400/90 px-2 py-0.5 text-xs font-bold text-slate-900 shadow"
                style={{ left: `${bet.x}%`, top: `${bet.y}%` }}
              >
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

function Seat({
  seat,
  active,
  revealAll,
  format,
  x,
  y,
}: {
  seat: SeatState;
  active: boolean;
  revealAll: boolean;
  format: (n: number) => string;
  x: number;
  y: number;
}) {
  const cards = seat.cards ?? (revealAll ? seat.knownCards : undefined);
  const dealt = !seat.sittingOut;
  return (
    <div
      className={`absolute flex w-32 -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-opacity ${
        seat.folded || seat.sittingOut ? 'opacity-40' : ''
      }`}
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <div className="relative z-0 -mb-2 flex h-9 gap-0.5">
        {dealt && !seat.folded && (cards ? cards.map((c) => <PlayingCard key={c} card={c} size="md" />) : [0, 1].map((i) => <CardBack key={i} size="md" />))}
        {dealt && seat.folded && cards && cards.map((c) => <PlayingCard key={c} card={c} size="md" />)}
      </div>
      <div
        className={`relative z-10 w-full rounded-lg border px-2 py-1 text-center shadow-lg ${
          active ? 'border-amber-300 bg-slate-800 ring-2 ring-amber-300' : seat.isHero ? 'border-emerald-500/70 bg-slate-900' : 'border-slate-700 bg-slate-900'
        }`}
      >
        <div className="flex items-center justify-center gap-1 text-xs">
          {seat.position && <span className="rounded bg-slate-700 px-1 text-[10px] font-semibold text-slate-200">{seat.position}</span>}
          <span className={`truncate ${seat.isHero ? 'font-semibold text-emerald-300' : 'text-slate-200'}`}>{seat.name}</span>
        </div>
        <div className="text-sm font-semibold text-slate-100">{seat.allIn && seat.stack <= 0 ? 'All-in' : format(seat.stack)}</div>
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
