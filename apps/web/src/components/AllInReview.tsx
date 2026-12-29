import type { AllInHindsight, AllInSpot, AllInVerdict } from '@nutsight/core';
import { allInKindLabel, spotSummary } from '../lib/allin';
import { CardList } from './PlayingCard';

const VERDICT: Record<AllInVerdict, { label: string; className: string }> = {
  good: { label: 'Good', className: 'bg-emerald-500/20 text-emerald-300' },
  close: { label: 'Close', className: 'bg-amber-500/20 text-amber-300' },
  mistake: { label: 'Mistake', className: 'bg-red-500/20 text-red-300' },
};

const HINDSIGHT: Record<AllInHindsight, { label: string; className: string; title: string }> = {
  right: { label: 'Right', className: 'text-emerald-300', title: 'The call / fold was the profitable choice against the hands actually held' },
  close: { label: 'Close', className: 'text-amber-300', title: 'About break-even against the hands actually held' },
  wrong: { label: 'Wrong', className: 'text-red-300', title: 'The other choice would have made more against the hands actually held' },
};

export function VerdictBadge({ verdict }: { verdict?: AllInVerdict }) {
  if (!verdict) return <span className="text-slate-600">—</span>;
  const v = VERDICT[verdict];
  return (
    <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${v.className}`} title="Compared with heads-up Nash push/fold">
      {v.label}
    </span>
  );
}

export function HindsightBadge({ hindsight }: { hindsight?: AllInHindsight }) {
  if (!hindsight) return <span className="text-slate-600">—</span>;
  const h = HINDSIGHT[hindsight];
  return (
    <span className={`text-xs font-semibold ${h.className}`} title={h.title}>
      {h.label}
    </span>
  );
}

/** Compact list of a hand's all-in decisions for the replayer sidebar. */
export function AllInList({
  spots,
  activeStep,
  onSelect,
  fmtBB,
}: {
  spots: AllInSpot[];
  activeStep?: number;
  onSelect: (stepIndex: number) => void;
  fmtBB: (chips: number) => string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {spots.map((s) => (
        <button
          key={s.actionNumber}
          type="button"
          onClick={() => onSelect(s.stepIndex)}
          className={`flex flex-col gap-0.5 rounded border px-2 py-1.5 text-left ${
            s.stepIndex === activeStep ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-slate-800 hover:bg-slate-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {s.verdict && <VerdictBadge verdict={s.verdict} />}
            <span className="font-medium text-slate-200">
              {s.player} · {allInKindLabel(s)}
            </span>
            {s.cards && <CardList cards={s.cards} />}
            <HindsightBadge hindsight={s.hindsight} />
            <span className="ml-auto text-xs text-slate-500">{s.effStackBB} BB</span>
          </span>
          <span className="text-xs text-slate-400">{spotSummary(s, fmtBB)}</span>
        </button>
      ))}
    </div>
  );
}
