import { useMemo, useState } from 'react';
import { ICM_EXACT_MAX_PLAYERS, bubbleFactorMatrix, icmEquity, icmRequiredEquity } from '@nutsight/core';
import { PushFoldSection } from '../components/PushFoldSection';

const PAYOUT_PRESETS: { label: string; value: string }[] = [
  { label: 'Winner takes all', value: '100' },
  { label: 'HU / 2 paid 65/35', value: '65, 35' },
  { label: '3 paid 50/30/20', value: '50, 30, 20' },
  { label: 'Final table (9 paid)', value: '25, 17, 13, 10, 8, 7, 6, 5, 4' },
];

interface Player {
  name: string;
  stack: number;
}

const DEFAULT_PLAYERS: Player[] = [
  { name: 'Hero', stack: 3000 },
  { name: 'P2', stack: 3000 },
  { name: 'P3', stack: 3000 },
  { name: 'P4', stack: 1000 },
];

function parsePayouts(text: string): number[] {
  return text
    .split(/[,\s/]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
}

export function NashIcmPage() {
  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold">Nash / ICM</h1>
        <p className="text-sm text-slate-400">
          Heads-up push/fold equilibrium, tournament equity (Malmuth–Harville ICM) and bubble factors.
        </p>
      </header>
      <PushFoldSection />
      <IcmCalculator />
    </div>
  );
}

function IcmCalculator() {
  const [players, setPlayers] = useState<Player[]>(DEFAULT_PLAYERS);
  const [payoutText, setPayoutText] = useState('50, 30, 20');
  const [hero, setHero] = useState(0);
  const [villain, setVillain] = useState(3);
  const [chipNeeded, setChipNeeded] = useState(33.3);

  const payouts = useMemo(() => parsePayouts(payoutText), [payoutText]);
  const stacks = useMemo(() => players.map((p) => p.stack), [players]);
  const totalChips = stacks.reduce((a, b) => a + b, 0);
  const prizePool = payouts.reduce((a, b) => a + b, 0);
  const alive = stacks.filter((s) => s > 0).length;

  const equities = useMemo(() => (payouts.length ? icmEquity(stacks, payouts) : []), [stacks, payouts]);
  const bf = useMemo(
    () => (payouts.length && stacks.length <= 12 ? bubbleFactorMatrix(stacks, payouts) : undefined),
    [stacks, payouts],
  );
  const heroBf = bf?.[hero]?.[villain];

  const update = (i: number, patch: Partial<Player>) => setPlayers((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <h2 className="font-semibold">ICM calculator</h2>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">Payouts (1st, 2nd, …) — any unit</span>
            <input value={payoutText} onChange={(e) => setPayoutText(e.target.value)} className="input w-72 font-mono" />
          </label>
          <div className="flex flex-wrap gap-1">
            {PAYOUT_PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => setPayoutText(p.value)} className="rounded bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700">
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-400">
            <tr>
              <th className="pb-2">Player</th>
              <th className="pb-2">Stack</th>
              <th className="pb-2 text-right">Chips %</th>
              <th className="pb-2 text-right">ICM $</th>
              <th className="pb-2 text-right">ICM %</th>
              <th className="pb-2 text-right">vs chip-EV</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {players.map((p, i) => {
              const chipShare = totalChips ? p.stack / totalChips : 0;
              const eq = equities[i] ?? 0;
              const diff = eq - chipShare * prizePool;
              return (
                <tr key={i} className="border-t border-slate-800">
                  <td className="py-1.5 pr-2">
                    <input value={p.name} onChange={(e) => update(i, { name: e.target.value })} className="input w-28" />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input
                      type="number"
                      min={0}
                      value={p.stack}
                      onChange={(e) => update(i, { stack: Math.max(0, Number(e.target.value)) })}
                      className="input w-28"
                    />
                  </td>
                  <td className="py-1.5 text-right tabular-nums text-slate-300">{(chipShare * 100).toFixed(2)}%</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{eq.toFixed(2)}</td>
                  <td className="py-1.5 text-right tabular-nums">{prizePool ? ((eq / prizePool) * 100).toFixed(2) : '0'}%</td>
                  <td className={`py-1.5 text-right tabular-nums ${diff >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {diff >= 0 ? '+' : ''}
                    {diff.toFixed(2)}
                  </td>
                  <td className="py-1.5 text-right">
                    {players.length > 2 && (
                      <button type="button" onClick={() => setPlayers((ps) => ps.filter((_, j) => j !== i))} className="text-slate-500 hover:text-red-400">
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex items-center gap-3 text-xs text-slate-500">
          <button
            type="button"
            onClick={() => setPlayers((ps) => [...ps, { name: `P${ps.length + 1}`, stack: 1000 }])}
            className="btn-secondary"
          >
            + Player
          </button>
          <span>
            {alive} players with chips · prize pool {prizePool} · {alive <= ICM_EXACT_MAX_PLAYERS ? 'exact' : 'Monte Carlo'} ICM
          </span>
        </div>
      </section>

      {bf && (
        <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
          <div>
            <h2 className="font-semibold">Bubble factors</h2>
            <p className="text-xs text-slate-400">
              Row player risking their stack vs column player: $ lost when losing ÷ $ won when winning. Above 1 means you
              need more equity than chip-EV pot odds suggest.
            </p>
          </div>
          <table className="w-fit text-sm">
            <thead>
              <tr>
                <th className="px-3 py-1 text-left text-xs text-slate-400">risk ↓ vs →</th>
                {players.map((p, j) => (
                  <th key={j} className="px-3 py-1 text-xs text-slate-400">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {players.map((p, i) => (
                <tr key={i}>
                  <th className="px-3 py-1 text-left text-xs text-slate-400">{p.name}</th>
                  {players.map((_, j) => {
                    const v = bf[i]![j]!;
                    const t = Number.isFinite(v) ? Math.min(1, Math.max(0, (v - 1) / 1.5)) : 0;
                    return (
                      <td
                        key={j}
                        className="px-3 py-1 text-center tabular-nums"
                        style={{ background: i === j ? 'transparent' : `rgba(244,63,94,${t * 0.7})` }}
                      >
                        {i === j || Number.isNaN(v) ? '—' : Number.isFinite(v) ? v.toFixed(2) : '∞'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex flex-wrap items-end gap-3 text-sm">
            <span className="text-slate-300">Calling an all-in:</span>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Caller</span>
              <select value={hero} onChange={(e) => setHero(Number(e.target.value))} className="input">
                {players.map((p, i) => (
                  <option key={i} value={i}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Shover</span>
              <select value={villain} onChange={(e) => setVillain(Number(e.target.value))} className="input">
                {players.map((p, i) => (
                  <option key={i} value={i}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Chip-EV equity needed</span>
              <input type="number" min={0} max={100} step={0.1} value={chipNeeded} onChange={(e) => setChipNeeded(Number(e.target.value))} className="input w-24" />
            </label>
            <span className="pb-1.5">
              →{' '}
              {heroBf !== undefined && Number.isFinite(heroBf) && hero !== villain ? (
                <>
                  ICM needs <b className="text-amber-300">{(icmRequiredEquity(chipNeeded / 100, heroBf) * 100).toFixed(1)}%</b> (BF{' '}
                  {heroBf.toFixed(2)})
                </>
              ) : (
                '—'
              )}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Simplification: assumes the all-in is for the smaller of the two stacks and ignores blinds/antes already in the pot.
          </p>
        </section>
      )}
    </div>
  );
}
