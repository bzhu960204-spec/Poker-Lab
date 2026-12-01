import { useMemo, useState, type ReactNode } from 'react';
import {
  alpha,
  betToPotFraction,
  callEv,
  combosAfterRemoval,
  impliedOddsNeeded,
  mdf,
  outsProbability,
  outsRuleOfThumb,
  parseCards,
  parseRange,
  potOdds,
  riverBluffShare,
  spr,
} from '@nutsight/core';

const pct = (x: number, d = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '—');
const num = (x: number, d = 2) => (Number.isFinite(x) ? Number(x.toFixed(d)).toString() : '∞');

export function ToolsPage() {
  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold">Quick Tools</h1>
        <p className="text-sm text-slate-400">Amounts in any unit (BB or chips) — only ratios matter.</p>
      </header>
      <div className="grid gap-5 lg:grid-cols-2">
        <BetSizingCard />
        <CallingCard />
        <OutsCard />
        <SprCard />
        <CombosCard />
      </div>
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function NumberField({
  label,
  value,
  onChange,
  step = 1,
  suffix,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  suffix?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs text-slate-400">{label}</span>
      <span className="flex items-center gap-1">
        <input
          type="number"
          min={0}
          step={step}
          value={Number.isFinite(value) ? value : ''}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value)))}
          className="input w-28"
        />
        {suffix && <span className="text-xs text-slate-500">{suffix}</span>}
      </span>
    </label>
  );
}

function Stats({ rows }: { rows: [string, string, string?][] }) {
  return (
    <dl className="grid grid-cols-[auto_auto_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([k, v, hint]) => (
        <div key={k} className="contents">
          <dt className="text-slate-400">{k}</dt>
          <dd className="font-semibold tabular-nums">{v}</dd>
          <dd className="text-xs text-slate-500">{hint}</dd>
        </div>
      ))}
    </dl>
  );
}

function BetSizingCard() {
  const [pot, setPot] = useState(10);
  const [bet, setBet] = useState(7.5);
  const sizes = [0.25, 0.33, 0.5, 0.66, 0.75, 1, 1.5, 2];
  const bluff = riverBluffShare(pot, bet);
  return (
    <Card title="Bet sizing" subtitle="Pot before the bet, and the bet size">
      <div className="flex flex-wrap items-end gap-3">
        <NumberField label="Pot" value={pot} onChange={setPot} />
        <NumberField label="Bet" value={bet} onChange={setBet} step={0.5} />
        <div className="flex flex-wrap gap-1">
          {sizes.map((f) => (
            <button key={f} type="button" onClick={() => setBet(Number((pot * f).toFixed(2)))} className="rounded bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700">
              {Math.round(f * 100)}%
            </button>
          ))}
        </div>
      </div>
      <Stats
        rows={[
          ['Bet / pot', pct(betToPotFraction(pot, bet), 0)],
          ['Caller pot odds', pct(potOdds(pot + bet, bet)), `call ${num(bet)} to win ${num(pot + bet)}`],
          ['MDF', pct(mdf(pot, bet)), 'defend at least this often vs a bluff-heavy range'],
          ['Bluff break-even (α)', pct(alpha(pot, bet)), 'folds needed for a pure bluff to profit'],
          ['River bluff share', pct(bluff), `value : bluff ≈ ${num((1 - bluff) / bluff, 1)} : 1`],
        ]}
      />
    </Card>
  );
}

function CallingCard() {
  const [pot, setPot] = useState(15);
  const [call, setCall] = useState(5);
  const [equity, setEquity] = useState(30);
  const eq = equity / 100;
  const ev = callEv(pot, call, eq);
  const implied = impliedOddsNeeded(pot, call, eq);
  return (
    <Card title="Call decision" subtitle="Pot including villain's bet, amount to call, your equity">
      <div className="flex flex-wrap gap-3">
        <NumberField label="Pot (incl. bet)" value={pot} onChange={setPot} />
        <NumberField label="To call" value={call} onChange={setCall} step={0.5} />
        <NumberField label="Your equity" value={equity} onChange={(v) => setEquity(Math.min(100, v))} suffix="%" />
      </div>
      <Stats
        rows={[
          ['Required equity', pct(potOdds(pot, call)), `${num(pot / call, 2)} : 1 pot odds`],
          ['EV of calling now', `${ev >= 0 ? '+' : ''}${num(ev)}`, ev >= 0 ? 'profitable call' : 'unprofitable without future winnings'],
          ['Implied odds needed', implied === 0 ? '—' : num(implied), implied === 0 ? 'already +EV' : 'extra to win on later streets'],
        ]}
      />
    </Card>
  );
}

const STREETS = [
  { label: 'Flop → Turn', cards: 1 as const, unseen: 47 },
  { label: 'Flop → River', cards: 2 as const, unseen: 47 },
  { label: 'Turn → River', cards: 1 as const, unseen: 46 },
];

function OutsCard() {
  const [outs, setOuts] = useState(9);
  const [street, setStreet] = useState(1);
  const s = STREETS[street]!;
  const p = outsProbability(outs, s.cards, s.unseen);
  return (
    <Card title="Outs" subtitle="Exact probability to hit at least one out (heads-up, from your view)">
      <div className="flex flex-wrap items-end gap-3">
        <NumberField label="Outs" value={outs} onChange={(v) => setOuts(Math.min(s.unseen, Math.round(v)))} />
        <div className="flex gap-1">
          {STREETS.map((x, i) => (
            <button
              key={x.label}
              type="button"
              onClick={() => setStreet(i)}
              className={`rounded px-2 py-1 text-xs ${i === street ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 hover:bg-slate-700'}`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>
      <Stats
        rows={[
          ['Hit probability', pct(p), `odds against ${num((1 - p) / p, 2)} : 1`],
          ['Rule of 2 & 4', pct(outsRuleOfThumb(outs, s.cards), 0), 'quick approximation'],
        ]}
      />
      <p className="text-xs text-slate-500">Common: flush draw 9 · OESD 8 · gutshot 4 · two overcards 6 · set → full house/quads (turn) 7.</p>
    </Card>
  );
}

function SprCard() {
  const [stack, setStack] = useState(97);
  const [pot, setPot] = useState(6.5);
  const value = spr(stack, pot);
  const zone =
    value <= 3
      ? 'Low — top pair+ is usually happy to get all-in'
      : value <= 7
        ? 'Medium — overpairs / top pair want pot control; two pair+ to stack off'
        : 'High — stacking off needs very strong hands; implied odds matter';
  return (
    <Card title="SPR" subtitle="Effective stack behind ÷ pot at the start of the flop">
      <div className="flex flex-wrap gap-3">
        <NumberField label="Effective stack" value={stack} onChange={setStack} />
        <NumberField label="Pot" value={pot} onChange={setPot} step={0.5} />
      </div>
      <Stats rows={[['SPR', num(value, 2), zone]]} />
      <p className="text-xs text-slate-500">Zones are common rules of thumb, not solver output.</p>
    </Card>
  );
}

function CombosCard() {
  const [range, setRange] = useState('TT+, AKs, AKo, KQs');
  const [known, setKnown] = useState('Ah Kd 7c');
  const result = useMemo(() => {
    const r = parseRange(range);
    let cards: number[] = [];
    let cardError: string | undefined;
    try {
      cards = known.trim() ? parseCards(known) : [];
    } catch (e) {
      cardError = (e as Error).message;
    }
    return { errors: r.errors, cardError, removal: combosAfterRemoval(r.weights, cards) };
  }, [range, known]);
  const changed = result.removal.byClass.filter((c) => c.after !== c.before);
  return (
    <Card title="Combos & blockers" subtitle="How many combos of a range remain given known cards">
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="text-xs text-slate-400">Range</span>
          <input value={range} onChange={(e) => setRange(e.target.value)} className={`input font-mono ${result.errors.length ? 'border-red-700' : ''}`} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-slate-400">Known cards (board, your hand)</span>
          <input value={known} onChange={(e) => setKnown(e.target.value)} className={`input w-48 font-mono ${result.cardError ? 'border-red-700' : ''}`} />
        </label>
      </div>
      <Stats
        rows={[
          ['Combos', `${num(result.removal.after, 1)} / ${num(result.removal.before, 1)}`, `${num(result.removal.before - result.removal.after, 1)} blocked`],
        ]}
      />
      {changed.length > 0 && (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {changed.map((c) => (
            <span key={c.name} className="rounded bg-slate-800 px-2 py-0.5">
              {c.name} <span className="text-slate-400">{num(c.before, 1)}→</span>
              <span className="font-semibold">{num(c.after, 1)}</span>
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}
