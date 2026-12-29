import type { ReactNode, RefObject } from 'react';
import { Link } from 'react-router';
import type { TableState } from '@nutsight/core';
import { CardList } from './PlayingCard';
import { useStoredState } from '../lib/storage';

type Fmt = (amount: number) => string;

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** Side-panel card whose open/closed state is remembered per section. */
export function PanelSection({ id, title, extra, children }: { id: string; title: string; extra?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useStoredState(`nutsight.replayer.section.${id}`, true);
  return (
    <section className="rounded-lg bg-slate-900 p-3 text-sm">
      <div className={`flex items-center gap-2 ${open ? 'mb-2' : ''}`}>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-slate-300 hover:text-slate-100"
        >
          <span className={`text-[10px] text-slate-500 transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          {title}
        </button>
        {open && extra}
      </div>
      {open && children}
    </section>
  );
}

function PosTag({ position }: { position?: string }) {
  if (!position) return null;
  return <span className="shrink-0 rounded bg-slate-800 px-1 text-[10px] font-semibold leading-4 text-slate-400">{position}</span>;
}

function Metric({ label, value, hint, title }: { label: string; value: string; hint?: string; title: string }) {
  return (
    <div className="rounded-md bg-slate-950/60 px-2 py-1.5" title={title}>
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="font-semibold tabular-nums text-slate-100">{value}</div>
      {hint && <div className="text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

/** The upcoming betting decision: who acts, what they face and the key numbers for it. */
export function DecisionPanel({ state, fmt, equityHref }: { state: TableState; fmt: Fmt; equityHref: string }) {
  const next = state.next;
  const seat = next ? state.seats.find((s) => s.playerId === next.playerId) : undefined;
  return (
    <PanelSection
      id="decision"
      title="Next decision"
      extra={
        next && (
          <Link to={equityHref} className="text-xs text-emerald-400 hover:underline" title="Open this spot in the equity calculator">
            Equity ↗
          </Link>
        )
      }
    >
      {!next || !seat ? (
        <p className="text-slate-500">No betting decision next.</p>
      ) : (
        <>
          <p className="mb-2 flex min-w-0 items-center gap-1.5">
            <PosTag position={seat.position} />
            <span className="truncate font-medium text-slate-100">{seat.name}</span>
            <span className="shrink-0 text-slate-400">
              {next.toCall > 0 ? (
                <>
                  faces <span className="text-amber-200">{fmt(next.toCall)}</span>
                </>
              ) : (
                'can check'
              )}
            </span>
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            <Metric label="Pot" value={fmt(next.pot)} title="Pot including all bets on this street, before the decision" />
            <Metric label="To call" value={next.toCall > 0 ? fmt(next.toCall) : '—'} title="Chips needed to continue" />
            <Metric
              label="Eff. stack"
              value={fmt(effectiveStack(state, seat.playerId))}
              title="Chips behind the player that an opponent still in the hand can match"
            />
            <Metric
              label="Pot odds"
              value={next.toCall > 0 ? pct(next.potOdds) : '—'}
              hint={next.toCall > 0 ? `${(next.pot / next.toCall).toFixed(1)} : 1` : undefined}
              title="Equity needed to break even on a call: to call / (pot + to call). Below: pot-to-call ratio"
            />
            <Metric
              label="MDF"
              value={next.toCall > 0 ? pct(1 - next.toCall / next.pot) : '—'}
              title="Minimum defense frequency: how often to continue so a bluff cannot profit automatically"
            />
            <Metric label="SPR" value={next.spr.toFixed(2)} title="Stack-to-pot ratio: chips behind / pot" />
          </div>
        </>
      )}
    </PanelSection>
  );
}

function effectiveStack(state: TableState, playerId: number): number {
  const me = state.seats.find((s) => s.playerId === playerId)!;
  const reach = Math.max(
    0,
    ...state.seats
      .filter((s) => s.playerId !== playerId && !s.folded && !s.sittingOut)
      .map((s) => s.stack + s.committed - me.committed),
  );
  return Math.min(me.stack, reach);
}

const VERB_COLOR: Record<string, string> = {
  Fold: 'text-slate-500',
  Check: 'text-sky-300',
  Call: 'text-sky-300',
  Bet: 'text-red-300',
  Raise: 'text-red-300',
};

/** Bet as a share of the pot, raise as a multiple of the bet faced. */
function sizing(step: TableState, prev: TableState | undefined): string | undefined {
  if (!prev || step.event.kind !== 'action' || !step.event.amount) return undefined;
  if (step.actionType === 'Bet' && prev.totalPot > 0) return `${Math.round((step.event.amount / prev.totalPot) * 100)}% pot`;
  if (step.actionType === 'Raise') {
    const faced = Math.max(...prev.seats.map((s) => s.committed));
    if (faced > 0) return `${(step.event.amount / faced).toFixed(1)}×`;
  }
  return undefined;
}

interface ActionLogProps {
  steps: TableState[];
  step: number;
  go: (index: number) => void;
  fmt: Fmt;
  listRef: RefObject<HTMLOListElement | null>;
  /** Extra content at the end of a row (e.g. a chart deviation badge). */
  badge?: (s: TableState) => ReactNode;
  /** Spoiler-free: only list steps up to the current one. */
  hideFuture: boolean;
  setHideFuture: (v: boolean) => void;
}

/** Hand history grouped by street, with color-coded actions and bet sizing. */
export function ActionLog({ steps, step, go, fmt, listRef, badge, hideFuture, setHideFuture }: ActionLogProps) {
  const shown = hideFuture ? steps.slice(0, step + 1) : steps;
  const remaining = steps.length - shown.length;
  return (
    <PanelSection
      id="log"
      title="Action log"
      extra={
        <label className="flex items-center gap-1.5 text-xs text-slate-400" title="Hide actions that have not been played yet, to guess them first">
          <input type="checkbox" checked={hideFuture} onChange={(e) => setHideFuture(e.target.checked)} className="accent-emerald-500" />
          Spoiler-free
        </label>
      }
    >
      <ol ref={listRef} className="scroll-thin max-h-[50vh] overflow-y-auto pr-1">
        {shown.map((s, i) => {
          const current = s.index === step;
          const future = s.index > step;
          const e = s.event;
          const base = `flex w-full items-center gap-1.5 rounded px-2 text-left transition-opacity ${current ? 'bg-emerald-500/20' : 'hover:bg-slate-800'} ${future ? 'opacity-45' : ''}`;

          if (e.kind === 'start' || e.kind === 'street') {
            const label = e.kind === 'start' ? 'Preflop' : e.street;
            return (
              <li key={s.index} className={i > 0 ? 'mt-2 border-t border-slate-800 pt-2' : ''}>
                <button type="button" data-current={current} onClick={() => go(s.index)} className={`${base} py-1`}>
                  <span className={`text-xs font-semibold uppercase tracking-wider ${current ? 'text-emerald-300' : 'text-amber-200/90'}`}>{label}</span>
                  {e.kind === 'street' && e.cards.length > 0 && <CardList cards={e.cards} size="sm" />}
                  {s.totalPot > 0 && <span className="ml-auto text-xs tabular-nums text-slate-500">Pot {fmt(s.totalPot)}</span>}
                </button>
              </li>
            );
          }

          const seat = s.actorId !== undefined ? s.seats.find((x) => x.playerId === s.actorId) : undefined;
          let body: ReactNode;
          let amount: ReactNode = null;
          if (e.kind === 'action') {
            const posting = !(s.actionType && s.actionType in VERB_COLOR);
            const size = sizing(s, steps[i - 1]);
            body = (
              <>
                <PosTag position={seat?.position} />
                <span className={`min-w-0 truncate ${posting ? 'text-slate-400' : 'text-slate-200'}`}>{e.playerName}</span>
                <span className={`shrink-0 ${posting ? 'text-slate-500' : VERB_COLOR[s.actionType!]} ${e.allIn ? 'font-semibold' : ''}`}>{e.verb}</span>
                {e.allIn && <span className="shrink-0 rounded bg-red-600/80 px-1 text-[10px] font-bold leading-4 text-white">ALL-IN</span>}
              </>
            );
            if (e.amount)
              amount = (
                <span className="ml-auto shrink-0 text-right tabular-nums">
                  {size && <span className="mr-1.5 text-[11px] text-slate-500">{size}</span>}
                  <span className={posting ? 'text-slate-400' : 'text-slate-200'}>{fmt(e.amount)}</span>
                </span>
              );
          } else if (e.kind === 'show') {
            body = (
              <>
                <PosTag position={seat?.position} />
                <span className="min-w-0 truncate text-slate-200">{e.playerName}</span>
                <span className="shrink-0 text-violet-300">{e.verb}</span>
                {e.cards && <span className="ml-auto"><CardList cards={e.cards} size="sm" /></span>}
              </>
            );
          } else if (e.kind === 'return') {
            body = <span className="truncate text-xs italic text-slate-500">Uncalled bet returned to {e.playerName}</span>;
            amount = <span className="ml-auto shrink-0 text-xs tabular-nums text-slate-500">{fmt(e.amount)}</span>;
          } else {
            body = (
              <span className="min-w-0 text-amber-200">
                {e.winners.length ? e.winners.map((w) => `${w.playerName} wins ${fmt(w.amount)}`).join(', ') : 'Hand over'}
              </span>
            );
          }
          const extra = badge?.(s);

          return (
            <li key={s.index} className={e.kind === 'end' ? 'mt-2 border-t border-slate-800 pt-2' : ''}>
              <button
                type="button"
                data-current={current}
                onClick={() => go(s.index)}
                className={`${base} min-h-7 py-0.5 ${current ? 'ring-1 ring-inset ring-emerald-500/40' : ''}`}
              >
                {body}
                {amount}
                {extra && <span className={amount || e.kind === 'show' ? '' : 'ml-auto'}>{extra}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      {remaining > 0 && (
        <button type="button" onClick={() => go(step + 1)} className="mt-1 w-full rounded px-2 py-1 text-left text-xs text-slate-500 hover:bg-slate-800 hover:text-slate-300">
          {remaining} more step{remaining > 1 ? 's' : ''} hidden — what happens next? (→)
        </button>
      )}
    </PanelSection>
  );
}
