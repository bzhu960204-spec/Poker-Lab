import { useRef } from 'react';
import { type CellStrategy, type ChartAction, FOLD_COLOR, HAND_CLASSES } from '@nutsight/core';

interface StrategyGridProps {
  actions: ChartAction[];
  /** Strategy per class index (169). */
  strategyOf: (classIndex: number) => CellStrategy;
  /** Called while painting; `erase` is true when the stroke removes the brush action. */
  onPaint?: (classIndex: number, erase: boolean) => void;
  /** Used to decide whether a stroke adds or erases: true if the cell already has the brush applied. */
  isPainted?: (classIndex: number) => boolean;
  onHover?: (classIndex: number | null) => void;
  highlight?: number | null;
}

/** 13x13 grid where each cell shows stacked action frequencies (left to right, remainder = fold). */
export function StrategyGrid({ actions, strategyOf, onPaint, isPainted, onHover, highlight }: StrategyGridProps) {
  const stroke = useRef<boolean | null>(null); // erase flag for the current drag

  return (
    <div
      className="grid aspect-square w-full max-w-[620px] select-none grid-cols-13 gap-px rounded-lg bg-slate-800 p-px"
      onPointerUp={() => (stroke.current = null)}
      onPointerLeave={() => {
        stroke.current = null;
        onHover?.(null);
      }}
    >
      {HAND_CLASSES.map((h) => {
        const s = strategyOf(h.index);
        let acc = 0;
        const stops: string[] = [];
        for (const a of actions) {
          const f = s[a.key] ?? 0;
          if (f <= 0) continue;
          stops.push(`${a.color} ${acc * 100}% ${(acc + f) * 100}%`);
          acc += f;
        }
        stops.push(`${FOLD_COLOR} ${acc * 100}% 100%`);
        return (
          <button
            key={h.index}
            type="button"
            onPointerDown={(e) => {
              (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
              if (!onPaint) return;
              stroke.current = isPainted?.(h.index) ?? false;
              onPaint(h.index, stroke.current);
            }}
            onPointerEnter={() => {
              onHover?.(h.index);
              if (onPaint && stroke.current !== null) onPaint(h.index, stroke.current);
            }}
            className={`relative flex items-center justify-center text-[clamp(8px,1.3vw,12px)] font-semibold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.8)] ${
              highlight === h.index ? 'outline outline-2 outline-amber-300' : ''
            } ${acc === 0 ? 'text-slate-400' : ''}`}
            style={{ background: `linear-gradient(to right, ${stops.join(', ')})` }}
          >
            {h.name}
          </button>
        );
      })}
    </div>
  );
}
