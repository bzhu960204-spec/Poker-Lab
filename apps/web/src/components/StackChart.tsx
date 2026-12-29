import { useMemo, useState } from 'react';
import type { Match } from '@nutsight/core';
import { handLabel } from '../lib/match';

const COLORS = ['#34d399', '#60a5fa', '#f472b6', '#fbbf24', '#a78bfa', '#f87171', '#22d3ee', '#a3e635', '#fb923c', '#e879f9'];
const W = 1000;
const H = 260;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

interface Point {
  x: number;
  y: number;
}

/** Each player's stack over the hands of a match, with elimination markers. Click a hand to open it. */
export function StackChart({ match, onSelect }: { match: Match; onSelect: (handIndex: number) => void }) {
  const [hover, setHover] = useState<number>();
  const [focus, setFocus] = useState<string>();
  const n = match.hands.length;

  const { lines, maxY } = useMemo(() => {
    const bust = new Map(match.eliminations.map((e) => [e.player, e.handIndex]));
    let maxY = 1;
    for (const s of match.stacks) for (const v of Object.values(s)) if (v > maxY) maxY = v;
    const lines = match.players.map((name, i) => {
      const segments: Point[][] = [];
      let seg: Point[] = [];
      for (let x = 0; x <= n; x++) {
        const v = match.stacks[x]?.[name];
        if (v === undefined) {
          if (bust.get(name) === x - 1) seg.push({ x, y: 0 });
          if (seg.length) segments.push(seg);
          seg = [];
          continue;
        }
        seg.push({ x, y: v });
      }
      if (seg.length) segments.push(seg);
      return { name, color: COLORS[i % COLORS.length]!, segments };
    });
    return { lines, maxY };
  }, [match, n]);

  const sx = (x: number) => (n ? (x / n) * W : 0);
  const sy = (y: number) => H - (y / maxY) * (H - 8);
  const at = hover !== undefined ? match.stacks[hover] : undefined;
  const hoverHand = hover !== undefined ? match.hands[Math.min(hover, n - 1)] : undefined;

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-64 w-full cursor-crosshair rounded bg-slate-950/60"
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n))));
          }}
          onMouseLeave={() => setHover(undefined)}
          onClick={() => hover !== undefined && onSelect(hover)}
        >
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1={0} x2={W} y1={sy(maxY * f)} y2={sy(maxY * f)} stroke="#1e293b" vectorEffect="non-scaling-stroke" />
          ))}
          {hover !== undefined && (
            <rect x={sx(hover)} width={Math.max(1, W / n)} y={0} height={H} fill="rgba(148,163,184,0.12)" />
          )}
          {lines.map((l) =>
            l.segments.map((seg, i) => (
              <polyline
                key={`${l.name}-${i}`}
                points={seg.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')}
                fill="none"
                stroke={l.color}
                strokeWidth={focus === l.name ? 3.5 : 2}
                strokeOpacity={focus && focus !== l.name ? 0.15 : 0.95}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            )),
          )}
        </svg>
        <span className="pointer-events-none absolute left-1 top-1 text-[10px] text-slate-500">{compact.format(maxY)}</span>
        {match.eliminations.map((e) => (
          <span
            key={`${e.player}-${e.handIndex}`}
            className="pointer-events-none absolute bottom-0 -translate-x-1/2 text-xs text-red-400"
            style={{ left: `${(sx(e.handIndex + 1) / W) * 100}%` }}
            title={`${e.player} eliminated`}
          >
            ✕
          </span>
        ))}
      </div>

      <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {hoverHand && (
          <span className="font-medium text-slate-300">
            Hand {handLabel(hoverHand)} ({hoverHand.index + 1}/{n}) · click to replay
          </span>
        )}
        {lines.map((l) => {
          const v = at?.[l.name];
          if (hover !== undefined && v === undefined) return null;
          return (
            <button
              key={l.name}
              type="button"
              onMouseEnter={() => setFocus(l.name)}
              onMouseLeave={() => setFocus(undefined)}
              className="flex items-center gap-1 text-slate-300"
            >
              <span className="inline-block h-2 w-3 rounded-sm" style={{ background: l.color }} />
              {l.name}
              {v !== undefined && <span className="tabular-nums text-slate-400">{compact.format(v)}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
