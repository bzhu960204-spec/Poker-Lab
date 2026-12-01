import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSearchParams } from 'react-router';
import {
  type EquityResult,
  HAND_CLASSES,
  actionRangeText,
  cardToString,
  comboCount,
  parseCards,
  parseRange,
  preflopEquity,
  preflopMatrixInfo,
} from '@nutsight/core';
import { db } from '../db';
import { PlayingCard } from '../components/PlayingCard';
import type { EquityWorkerRequest, EquityWorkerResponse } from '../workers/equity.worker';

const COLORS = ['#10b981', '#f43f5e', '#3b82f6', '#f59e0b', '#a855f7', '#06b6d4'];
const RANKS = 'AKQJT98765432';
const SUITS = ['s', 'h', 'd', 'c'] as const;

export function EquityPage() {
  const [params, setParams] = useSearchParams();
  const [players, setPlayers] = useState<string[]>(() => {
    const p = params.getAll('p');
    return p.length >= 2 ? p : ['AhKh', 'QQ+, AKo'];
  });
  const [board, setBoard] = useState(params.get('board') ?? '');
  const [dead, setDead] = useState(params.get('dead') ?? '');
  const [result, setResult] = useState<EquityResult>();
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState(false);
  const worker = useRef<Worker | null>(null);
  const runId = useRef(0);

  useEffect(() => {
    const w = new Worker(new URL('../workers/equity.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<EquityWorkerResponse>) => {
      const msg = e.data;
      if (msg.id !== runId.current) return;
      if (msg.type === 'error') {
        setError(msg.message);
        setRunning(false);
      } else {
        setResult(msg.result);
        if (msg.type === 'done') setRunning(false);
      }
    };
    worker.current = w;
    return () => w.terminate();
  }, []);

  const run = () => {
    const id = ++runId.current;
    setError(undefined);
    setResult(undefined);
    setRunning(true);
    worker.current?.postMessage({ type: 'start', id, ranges: players, board, dead } satisfies EquityWorkerRequest);
    const next = new URLSearchParams();
    players.forEach((p) => next.append('p', p));
    if (board) next.set('board', board);
    if (dead) next.set('dead', dead);
    setParams(next, { replace: true });
  };
  const cancel = () => {
    worker.current?.postMessage({ type: 'cancel', id: runId.current } satisfies EquityWorkerRequest);
    setRunning(false);
  };

  const boardCards = useMemo(() => safeCards(board), [board]);
  const toggleBoardCard = (card: string) => {
    const has = boardCards.includes(card);
    if (!has && boardCards.length >= 5) return;
    setBoard((has ? boardCards.filter((c) => c !== card) : [...boardCards, card]).join(' '));
  };

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold">Equity Calculator</h1>
        <p className="text-sm text-slate-400">
          Hands or ranges for 2–6 players. Exact enumeration when feasible, otherwise Monte Carlo until ±0.05%.
        </p>
      </header>

      <div className="flex flex-col gap-6 xl:flex-row">
        <div className="flex flex-1 flex-col gap-4">
          <section className="flex flex-col gap-2">
            {players.map((p, i) => (
              <PlayerRow
                key={i}
                index={i}
                value={p}
                color={COLORS[i]!}
                onChange={(v) => setPlayers((ps) => ps.map((x, j) => (j === i ? v : x)))}
                onRemove={players.length > 2 ? () => setPlayers((ps) => ps.filter((_, j) => j !== i)) : undefined}
                onEnter={run}
              />
            ))}
            {players.length < 6 && (
              <button type="button" onClick={() => setPlayers((ps) => [...ps, 'any'])} className="btn-secondary self-start">
                + Player
              </button>
            )}
          </section>

          <section className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-slate-400">Board (0, 3, 4 or 5 cards)</span>
              <input value={board} onChange={(e) => setBoard(e.target.value)} placeholder="e.g. Qh 7h 2c" className="input w-56 font-mono" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-slate-400">Dead cards</span>
              <input value={dead} onChange={(e) => setDead(e.target.value)} placeholder="optional" className="input w-40 font-mono" />
            </label>
            {running ? (
              <button type="button" onClick={cancel} className="btn-secondary">
                Cancel
              </button>
            ) : (
              <button type="button" onClick={run} className="btn-primary px-6">
                Calculate
              </button>
            )}
          </section>

          <div className="grid w-fit grid-cols-13 gap-0.5">
            {SUITS.flatMap((s) =>
              [...RANKS].map((r) => {
                const card = r + s;
                const on = boardCards.includes(card);
                return (
                  <button
                    key={card}
                    type="button"
                    onClick={() => toggleBoardCard(card)}
                    className={`rounded transition ${on ? 'ring-2 ring-amber-300' : 'opacity-50 hover:opacity-100'}`}
                    title={`Toggle ${card} on the board`}
                  >
                    <PlayingCard card={card} />
                  </button>
                );
              }),
            )}
          </div>

          {error && <p className="rounded-md bg-red-950/50 p-3 text-sm text-red-300">{error}</p>}
          {result && <ResultTable result={result} players={players} running={running} />}
        </div>

        <MatrixPanel />
      </div>
    </div>
  );
}

function safeCards(text: string): string[] {
  try {
    return text.trim() ? parseCards(text).map(cardToString) : [];
  } catch {
    return [];
  }
}

function PlayerRow({
  index,
  value,
  color,
  onChange,
  onRemove,
  onEnter,
}: {
  index: number;
  value: string;
  color: string;
  onChange: (v: string) => void;
  onRemove?: () => void;
  onEnter: () => void;
}) {
  const parsed = useMemo(() => parseRange(value), [value]);
  const charts = useLiveQuery(() => db.charts.orderBy('name').toArray(), []);
  return (
    <div className="flex items-center gap-2">
      <span className="h-8 w-1.5 rounded" style={{ background: color }} />
      <span className="w-16 text-sm text-slate-400">Player {index + 1}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onEnter()}
        spellCheck={false}
        className={`input flex-1 font-mono text-sm ${parsed.errors.length ? 'border-red-700' : ''}`}
        placeholder="AhKh, or a range: TT+, AKs, A5s-A2s:0.5"
      />
      <span className="w-24 text-right text-xs text-slate-500">
        {parsed.errors.length ? 'invalid' : `${comboCount(parsed.weights).toFixed(0)} combos`}
      </span>
      {charts && charts.length > 0 && (
        <select
          value=""
          onChange={(e) => {
            const [id, key] = e.target.value.split('|');
            const chart = charts.find((c) => c.id === id);
            if (chart && key) onChange(actionRangeText(chart, key) || 'any');
          }}
          className="input w-32 text-xs"
          title="Fill from a range chart"
        >
          <option value="">From chart…</option>
          {charts.map((c) => (
            <optgroup key={c.id} label={c.name}>
              {c.actions.map((a) => (
                <option key={a.key} value={`${c.id}|${a.key}`}>
                  {a.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
      {onRemove ? (
        <button type="button" onClick={onRemove} className="w-6 text-slate-500 hover:text-red-400" title="Remove player">
          ✕
        </button>
      ) : (
        <span className="w-6" />
      )}
    </div>
  );
}

function ResultTable({ result, players, running }: { result: EquityResult; players: string[]; running: boolean }) {
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  return (
    <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-slate-400">
          <tr>
            <th className="pb-2">Player</th>
            <th className="pb-2">Equity</th>
            <th className="pb-2 text-right">Win</th>
            <th className="pb-2 text-right">Tie</th>
            <th className="pb-2 text-right">Combos</th>
          </tr>
        </thead>
        <tbody>
          {result.players.map((p, i) => (
            <tr key={i} className="border-t border-slate-800">
              <td className="max-w-56 truncate py-2 pr-3 font-mono text-xs" title={players[i]}>
                <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i] }} />
                {players[i]}
              </td>
              <td className="w-1/2 py-2 pr-4">
                <div className="flex items-center gap-2">
                  <div className="h-3 flex-1 overflow-hidden rounded bg-slate-800">
                    <div className="h-full rounded" style={{ width: `${p.equity * 100}%`, background: COLORS[i] }} />
                  </div>
                  <span className="w-16 text-right font-semibold">{pct(p.equity)}</span>
                </div>
              </td>
              <td className="py-2 text-right text-slate-300">{pct(p.win)}</td>
              <td className="py-2 text-right text-slate-300">{pct(p.tie)}</td>
              <td className="py-2 text-right text-slate-400">{p.combos.toFixed(p.combos % 1 ? 1 : 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-slate-500">
        {result.method === 'exact' ? 'Exact enumeration' : 'Monte Carlo'} · {result.samples.toLocaleString()}{' '}
        {result.method === 'exact' ? 'outcomes' : 'samples'}
        {result.method === 'monte-carlo' && ` · ±${(result.stdErr * 100).toFixed(2)}% (1σ)`} ·{' '}
        {(result.elapsedMs / 1000).toFixed(2)}s{running && ` · ${Math.round(result.progress * 100)}%…`}
      </p>
    </section>
  );
}

/** Heatmap of one hand class's all-in equity against every other class (preflop matrix). */
function MatrixPanel() {
  const [hero, setHero] = useState(0);
  if (!preflopMatrixInfo.samplesPerPair) return null;
  const heroName = HAND_CLASSES[hero]!.name;
  return (
    <aside className="flex w-full flex-col gap-2 xl:w-[380px]">
      <h2 className="font-medium">Preflop matrix</h2>
      <p className="text-xs text-slate-400">
        All-in equity of <b className="text-slate-200">{heroName}</b> vs each hand class. Click a cell to change the hero
        hand.
      </p>
      <div className="grid aspect-square grid-cols-13 gap-px rounded bg-slate-800 p-px">
        {HAND_CLASSES.map((h) => {
          const eq = preflopEquity(hero, h.index);
          // red (losing) -> slate (even) -> green (winning)
          const t = Math.max(-1, Math.min(1, (eq - 0.5) * 2.5));
          const bg = t >= 0 ? `rgba(16,185,129,${t})` : `rgba(244,63,94,${-t})`;
          return (
            <button
              key={h.index}
              type="button"
              onClick={() => setHero(h.index)}
              title={`${heroName} vs ${h.name}: ${(eq * 100).toFixed(1)}%`}
              className={`flex flex-col items-center justify-center bg-slate-900 text-[9px] leading-tight ${h.index === hero ? 'outline outline-2 outline-amber-300' : ''}`}
              style={{ backgroundImage: `linear-gradient(${bg}, ${bg})` }}
            >
              <span className="text-slate-300">{h.name}</span>
              <span className="font-semibold text-white">{Math.round(eq * 100)}</span>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-slate-500">
        Monte Carlo, {preflopMatrixInfo.samplesPerPair.toLocaleString()} samples per pair (±~0.1%).
      </p>
    </aside>
  );
}
