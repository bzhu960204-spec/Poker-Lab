import { Link } from 'react-router';
import { type DecisionAnalysis, type Severity, FOLD_COLOR } from '@nutsight/core';
import { SEVERITY_STYLE, heroActionLabel, pct } from '../lib/analysis';

export function SeverityBadge({ severity, title }: { severity: Severity; title?: string }) {
  const s = SEVERITY_STYLE[severity];
  return (
    <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium ${s.className}`} title={title}>
      {s.label}
    </span>
  );
}

/** Explains one hero preflop decision: spot, matched chart, chart strategy for hero's hand, verdict. */
export function DecisionCard({ d, active }: { d: DecisionAnalysis; active?: boolean }) {
  const { spot } = d;
  const facing = spot.line.length ? spot.line.join(' → ') : 'first in';
  const strategy = d.strategy ?? {};
  const actions = d.chart?.actions ?? [];
  const played = actions.reduce((t, a) => t + (strategy[a.key] ?? 0), 0);
  return (
    <div className={`rounded-md border p-2.5 ${active ? 'border-emerald-600 bg-emerald-950/20' : 'border-slate-800'}`}>
      <div className="flex items-center gap-2">
        <span className="font-medium">
          {spot.heroPosition} · {spot.scenario}
        </span>
        {d.severity && <SeverityBadge severity={d.severity} />}
      </div>
      <p className="text-xs text-slate-400">
        {facing} · {spot.effectiveStackBB}bb
      </p>
      <p className="mt-1">
        Hero: <span className="font-medium">{heroActionLabel(spot.action)}</span>
        {d.frequency !== undefined && <span className="text-slate-400"> · chart {pct(d.frequency)}</span>}
      </p>
      {d.severity === 'sizing' && d.expectedKeys && (
        <p className="text-xs text-sky-300">Chart sizes: {d.expectedKeys.join(', ')}</p>
      )}
      {d.chart ? (
        <>
          {d.strategy && (
            <div className="mt-1.5 flex h-2.5 overflow-hidden rounded" title="Chart strategy for hero's hand">
              {actions.map((a) =>
                strategy[a.key] ? (
                  <div key={a.key} style={{ width: pct(strategy[a.key]!), background: a.color }} title={`${a.label} ${pct(strategy[a.key]!)}`} />
                ) : null,
              )}
              {played < 1 - 1e-6 && (
                <div style={{ width: pct(1 - played), background: FOLD_COLOR }} title={`Fold ${pct(1 - played)}`} />
              )}
            </div>
          )}
          {d.strategy && (
            <p className="mt-1 text-xs text-slate-400">
              {[...actions.filter((a) => strategy[a.key]).map((a) => `${a.label} ${pct(strategy[a.key]!)}`), ...(played < 1 - 1e-6 ? [`Fold ${pct(1 - played)}`] : [])].join(' · ')}
            </p>
          )}
          <Link to={`/ranges/${encodeURIComponent(d.chart.id)}`} className="mt-1 block truncate text-xs text-emerald-400 hover:underline">
            {d.chart.name} ↗
          </Link>
        </>
      ) : (
        <p className="mt-1 text-xs text-slate-500">
          No matching chart.{' '}
          <Link to="/ranges" className="text-emerald-400 hover:underline">
            Add one
          </Link>{' '}
          for {spot.headsUp ? 'heads-up ' : ''}
          {spot.heroPosition} with preflop line [{spot.line.join(', ')}].
        </p>
      )}
    </div>
  );
}
