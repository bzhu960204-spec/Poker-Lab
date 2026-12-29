import type { CSSProperties } from 'react';

const SUIT_STYLE: Record<string, { symbol: string; className: string }> = {
  s: { symbol: '♠', className: 'text-slate-900' },
  h: { symbol: '♥', className: 'text-red-600' },
  d: { symbol: '♦', className: 'text-blue-600' },
  c: { symbol: '♣', className: 'text-green-700' },
};

type CardSize = 'sm' | 'md' | 'lg' | 'xl';
const DIMS: Record<CardSize, string> = {
  sm: 'h-6 w-5 text-[11px] rounded-sm',
  md: 'h-9 w-7 text-sm rounded',
  lg: 'h-14 w-10 rounded-md',
  xl: 'h-20 w-14 rounded-lg',
};
/** Large cards use a corner index plus a big center pip; small ones stack rank over suit. */
const CORNER: Partial<Record<CardSize, { rank: string; pip: string }>> = {
  lg: { rank: 'left-1 top-0.5 text-base', pip: 'text-2xl' },
  xl: { rank: 'left-1.5 top-1 text-xl', pip: 'text-4xl' },
};

interface PlayingCardProps {
  card: string;
  size?: CardSize;
  /** Part of the hand being highlighted (e.g. the winning five cards). */
  highlight?: boolean;
  /** De-emphasized (e.g. not part of the winning hand). */
  dim?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** Four-color deck card with a white face, e.g. "Ah". */
export function PlayingCard({ card, size = 'sm', highlight, dim, className = '', style }: PlayingCardProps) {
  const rank = card[0] === 'T' ? '10' : card[0];
  const suit = SUIT_STYLE[card[1]?.toLowerCase() ?? ''] ?? { symbol: '?', className: 'text-slate-500' };
  const corner = CORNER[size];
  const state = highlight
    ? 'ring-2 ring-amber-300 -translate-y-1 shadow-[0_0_12px_rgba(252,211,77,0.6)]'
    : dim
      ? 'opacity-40 saturate-50'
      : '';
  return (
    <span
      className={`relative inline-flex shrink-0 ${DIMS[size]} flex-col items-center justify-center border border-black/15 bg-gradient-to-b from-white to-slate-100 font-bold leading-none shadow-md transition duration-200 ${suit.className} ${state} ${className}`}
      title={card}
      style={style}
    >
      {corner ? (
        <>
          <span className={`absolute ${corner.rank} tracking-tighter`}>{rank}</span>
          <span className={`${corner.pip} mt-3`}>{suit.symbol}</span>
        </>
      ) : (
        <>
          <span className={rank === '10' ? 'tracking-tighter' : ''}>{rank}</span>
          <span className="text-[0.85em]">{suit.symbol}</span>
        </>
      )}
    </span>
  );
}

export function CardBack({ size = 'sm', className = '' }: { size?: CardSize; className?: string }) {
  return (
    <span
      className={`inline-block shrink-0 ${DIMS[size]} border-2 border-white/90 bg-[repeating-linear-gradient(45deg,#7f1d1d_0_4px,#991b1b_4px_8px)] shadow-md ${className}`}
    />
  );
}

export function CardList({ cards, size }: { cards?: readonly string[]; size?: CardSize }) {
  if (!cards?.length) return <span className="text-slate-600">—</span>;
  return (
    <span className="inline-flex gap-0.5">
      {cards.map((c, i) => (
        <PlayingCard key={i} card={c} size={size} />
      ))}
    </span>
  );
}
