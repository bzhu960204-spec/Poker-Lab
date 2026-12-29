import { useMemo, useState } from 'react';
import { ACTION_GROUPS, type ActionGroup, HAND_CLASSES, type RangeChart, compareCharts } from '@nutsight/core';

const GROUP_LABEL: Record<ActionGroup, string> = { fold: 'Fold', call: 'Call / check', raise: 'Raise / all-in' };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const signedPct = (x: number) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}`;

/**
 * Difference heat map of two charts: each cell is colored by how much more (green) or less
 * (red) chart B plays the chosen action group than chart A.
 */
export function ChartCompare({ a, b }: { a: RangeChart; b: RangeChart }) {
  const cmp = useMemo(() => compareCharts(a, b), [a, b]);
  const [group, setGroup] = useState<Exclude<ActionGroup, 'fold'> | 'played'>('played');
  const [hover, setHover] = useState<number | null>(null);
  const value = (s: { fold: number; call: number; raise: number }) => (group === 'played' ? 1 - s.fold : s[group]);
  const h = hover !== null ? HAND_CLASSES[hover] : undefined;
  const hc = hover !== null ? cmp.classes[hover] : undefined;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">
          <span className="text-slate-300">A</span> {a.name} <span className="text-slate-500">vs</span>{' '}
          <span className="text-slate-300">B</span> {b.name}
        </h2>
        <span className="rounded bg-slate-800 px-2 py-0.5 text-xs" title="Share of all 1326 combos played the same way in both charts">
          {pct(cmp.agreement)} of combos played the same
        </span>
        <div className="ml-auto flex rounded-md bg-slate-800 p-0.5 text-xs">
          {(['played', 'raise', 'call'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGroup(g)}
              className={`rounded px-2 py-1 ${group === g ? 'bg-slate-600 text-white' : 'text-slate-400'}`}
            >
              {g === 'played' ? 'Played (not fold)' : GROUP_LABEL[g]}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-4 2xl:flex-row">
        <div
          className="grid aspect-square w-full max-w-[620px] shrink-0 select-none grid-cols-13 gap-px rounded-lg bg-slate-800 p-px"
          style={{ gridTemplateRows: 'repeat(13, minmax(0, 1fr))' }}
          onPointerLeave={() => setHover(null)}
        >
          {HAND_CLASSES.map((hc2) => {
            const c = cmp.classes[hc2.index]!;
            const d = value(c.b) - value(c.a);
            const color = d > 0 ? `rgba(16,185,129,${Math.min(1, Math.abs(d)) * 0.9})` : d < 0 ? `rgba(239,68,68,${Math.min(1, Math.abs(d)) * 0.9})` : '#0f172a';
            return (
              <div
                key={hc2.index}
                onPointerEnter={() => setHover(hc2.index)}
                className={`flex min-h-0 flex-col items-center justify-center overflow-hidden text-[clamp(7px,1.1vw,11px)] leading-tight text-white ${hover === hc2.index ? 'outline outline-2 outline-amber-300' : ''}`}
                style={{ background: color }}
                title={`${hc2.name}: A ${pct(value(c.a))} · B ${pct(value(c.b))}`}
              >
                <span className={d === 0 ? 'text-slate-500' : 'font-semibold'}>{hc2.name}</span>
                {Math.abs(d) >= 0.005 && <span className="text-[0.85em] opacity-90">{signedPct(d)}</span>}
              </div>
            );
          })}
        </div>

        <div className="flex min-w-64 max-w-xl flex-1 flex-col gap-3">
          <p className="text-xs text-slate-400">
            Green: B plays it more than A · red: less. Numbers are percentage points. Actions are grouped, so different sizes of the
            same action count as the same.
          </p>
          <table className="w-full tabular-nums">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-1">Combos</th>
                <th className="py-1 text-right">A</th>
                <th className="py-1 text-right">B</th>
                <th className="py-1 text-right">B − A</th>
              </tr>
            </thead>
            <tbody>
              {ACTION_GROUPS.map((g) => (
                <tr key={g} className="border-t border-slate-800/70">
                  <td className="py-1">{GROUP_LABEL[g]}</td>
                  <td className="py-1 text-right">{cmp.combos.a[g].toFixed(0)}</td>
                  <td className="py-1 text-right">{cmp.combos.b[g].toFixed(0)}</td>
                  <td className="py-1 text-right">{(cmp.combos.b[g] - cmp.combos.a[g]).toFixed(0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {h && hc ? (
            <div className="rounded-lg bg-slate-800/60 p-3">
              <p className="mb-1 font-medium">{h.name}</p>
              {ACTION_GROUPS.map((g) => (
                <p key={g} className="flex justify-between text-slate-300">
                  <span>{GROUP_LABEL[g]}</span>
                  <span className="tabular-nums">
                    A {pct(hc.a[g])} · B {pct(hc.b[g])}
                  </span>
                </p>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">Hover a hand for both strategies.</p>
          )}
        </div>
      </div>
    </section>
  );
}
