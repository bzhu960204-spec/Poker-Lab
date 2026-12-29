import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  type NashThresholds,
  type PushFoldSolution,
  HAND_CLASSES,
  pushFoldCharts,
  thresholdsFromSolutions,
} from '@nutsight/core';
import { saveCharts } from '../lib/queries';
import { StrategyGrid } from './StrategyGrid';
import type { NashWorkerRequest, NashWorkerResponse } from '../workers/nash.worker';

const PUSH_ACTION = [{ key: 'allin', label: 'Push', color: '#e5484d' }];
const CALL_ACTION = [{ key: 'call', label: 'Call', color: '#30a46c' }];
const LIBRARY_STACKS = Array.from({ length: 38 }, (_, i) => 1.5 + i * 0.5); // 1.5 .. 20

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

function useNashWorker() {
  const worker = useRef<Worker | null>(null);
  const handlers = useRef(new Map<number, (msg: NashWorkerResponse) => void>());
  const nextId = useRef(0);
  useEffect(() => {
    const w = new Worker(new URL('../workers/nash.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<NashWorkerResponse>) => handlers.current.get(e.data.id)?.(e.data);
    worker.current = w;
    return () => w.terminate();
  }, []);
  return (req: WithoutId<NashWorkerRequest>, onMessage: (msg: NashWorkerResponse) => void) => {
    const id = ++nextId.current;
    handlers.current.set(id, onMessage);
    worker.current?.postMessage({ ...req, id } as NashWorkerRequest);
    return id;
  };
}

export function PushFoldSection() {
  const send = useNashWorker();
  const navigate = useNavigate();
  const [stack, setStack] = useState(10);
  const [ante, setAnte] = useState(0);
  const [solution, setSolution] = useState<PushFoldSolution>();
  const [saved, setSaved] = useState<string>();
  const [batch, setBatch] = useState<{ done: number; total: number }>();
  const [thresholds, setThresholds] = useState<{ t: NashThresholds; ante: number }>();
  const [view, setView] = useState<'push' | 'call'>('push');
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      latest.current = send({ type: 'solve', stackBB: stack, anteBB: ante }, (msg) => {
        if (msg.type === 'solved' && msg.id === latest.current) setSolution(msg.solution);
      });
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stack, ante]);

  const saveCurrent = async () => {
    if (!solution) return;
    const charts = pushFoldCharts(solution);
    await saveCharts(charts);
    setSaved(`Saved "${charts[0].name}" and "${charts[1].name}" to Ranges.`);
  };

  const runBatch = (saveToLibrary: boolean) => {
    const anteAtStart = ante;
    setBatch({ done: 0, total: LIBRARY_STACKS.length });
    send({ type: 'batch', stacks: LIBRARY_STACKS, anteBB: anteAtStart }, async (msg) => {
      if (msg.type === 'progress') setBatch({ done: msg.done, total: msg.total });
      if (msg.type === 'batch') {
        setThresholds({ t: thresholdsFromSolutions(msg.solutions), ante: anteAtStart });
        if (saveToLibrary) {
          await saveCharts(msg.solutions.flatMap((s) => pushFoldCharts(s)));
          setSaved(`Saved ${msg.solutions.length * 2} charts (1.5–20bb${anteAtStart ? `, ante ${anteAtStart}` : ''}) to Ranges → "Nash HU push/fold".`);
        }
        setBatch(undefined);
      }
    });
  };

  const fmtThreshold = (v: number) => (v === Infinity ? '20+' : v === 0 ? '' : Number(v.toFixed(1)).toString());

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
      <div>
        <h2 className="font-semibold">Heads-up push/fold Nash</h2>
        <p className="text-xs text-slate-400">
          SB shoves or folds, BB calls or folds; chip-EV equilibrium computed from the preflop equity matrix.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-slate-400">Effective stack: {stack} BB</span>
          <input type="range" min={1.5} max={25} step={0.5} value={stack} onChange={(e) => setStack(Number(e.target.value))} className="w-64 accent-emerald-500" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-slate-400">Ante per player (BB)</span>
          <span className="flex gap-1">
            <input type="number" min={0} step={0.025} value={ante} onChange={(e) => setAnte(Math.max(0, Number(e.target.value)))} className="input w-20" />
            {[0, 0.1, 0.125].map((a) => (
              <button key={a} type="button" onClick={() => setAnte(a)} className="rounded bg-slate-800 px-2 text-xs hover:bg-slate-700">
                {a}
              </button>
            ))}
          </span>
        </label>
        <button type="button" onClick={() => void saveCurrent()} disabled={!solution} className="btn-secondary">
          Save to Ranges
        </button>
        <button type="button" onClick={() => runBatch(true)} disabled={!!batch} className="btn-secondary">
          Save 1.5–20bb library
        </button>
        <button type="button" onClick={() => runBatch(false)} disabled={!!batch} className="btn-secondary">
          Nash chart (thresholds)
        </button>
        {batch && (
          <span className="text-xs text-slate-400">
            Solving {batch.done}/{batch.total}…
          </span>
        )}
      </div>
      {saved && (
        <p className="text-xs text-emerald-300">
          {saved}{' '}
          <button type="button" onClick={() => navigate('/ranges')} className="underline">
            Open Ranges
          </button>
        </p>
      )}

      {solution && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">
              SB push <span className="text-slate-400">— {solution.pushPct.toFixed(1)}% of hands</span>
            </h3>
            <StrategyGrid actions={PUSH_ACTION} strategyOf={(i) => ({ allin: solution.push[i]! })} />
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">
              BB call <span className="text-slate-400">— {solution.callPct.toFixed(1)}% of hands</span>
            </h3>
            <StrategyGrid actions={CALL_ACTION} strategyOf={(i) => ({ call: solution.call[i]! })} />
          </div>
          <p className="text-xs text-slate-500 lg:col-span-2">
            SB EV {solution.sbEv >= 0 ? '+' : ''}
            {solution.sbEv.toFixed(3)} BB per hand · exploitability {solution.exploitability.toFixed(4)} BB · mixed cells
            are hands at the indifference threshold.
          </p>
        </div>
      )}

      {thresholds && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-medium">
              Nash {view === 'push' ? 'push' : 'call'} chart{thresholds.ante ? ` (ante ${thresholds.ante})` : ''} — largest stack (BB)
              at which each hand {view === 'push' ? 'shoves' : 'calls'}
            </h3>
            <div className="flex rounded-md bg-slate-800 p-0.5 text-xs">
              {(['push', 'call'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setView(v)} className={`rounded px-2 py-0.5 ${view === v ? 'bg-slate-600' : 'text-slate-400'}`}>
                  {v === 'push' ? 'SB push' : 'BB call'}
                </button>
              ))}
            </div>
          </div>
          <div className="grid aspect-square w-full max-w-[620px] grid-cols-13 gap-px rounded-lg bg-slate-800 p-px">
            {HAND_CLASSES.map((h) => {
              const v = thresholds.t[view][h.index]!;
              const t = v === Infinity ? 1 : v / 20;
              const color = view === 'push' ? `rgba(229,72,77,${0.15 + t * 0.85})` : `rgba(48,164,108,${0.15 + t * 0.85})`;
              return (
                <div
                  key={h.index}
                  title={`${h.name}: ${v === 0 ? 'never (≥1.5bb)' : v === Infinity ? 'at 20bb and below' : `up to ${v}bb`}`}
                  className="flex flex-col items-center justify-center bg-slate-900 text-[clamp(7px,1.1vw,11px)] leading-tight"
                  style={v ? { backgroundImage: `linear-gradient(${color}, ${color})` } : undefined}
                >
                  <span className="text-slate-300">{h.name}</span>
                  <span className="font-semibold text-white">{fmtThreshold(v)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
