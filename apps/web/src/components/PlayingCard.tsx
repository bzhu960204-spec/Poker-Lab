const SUIT_STYLE: Record<string, { symbol: string; className: string }> = {
  s: { symbol: '♠', className: 'bg-slate-700 text-white' },
  h: { symbol: '♥', className: 'bg-red-600 text-white' },
  d: { symbol: '♦', className: 'bg-blue-600 text-white' },
  c: { symbol: '♣', className: 'bg-emerald-700 text-white' },
};

type CardSize = 'sm' | 'md' | 'lg';
const DIMS: Record<CardSize, string> = {
  sm: 'h-6 w-5 text-[11px]',
  md: 'h-9 w-7 text-sm',
  lg: 'h-14 w-10 text-lg',
};

/** Four-color deck mini card, e.g. "Ah". */
export function PlayingCard({ card, size = 'sm' }: { card: string; size?: CardSize }) {
  const rank = card[0] === 'T' ? '10' : card[0];
  const suit = SUIT_STYLE[card[1]?.toLowerCase() ?? ''] ?? { symbol: '?', className: 'bg-slate-600' };
  return (
    <span
      className={`inline-flex ${DIMS[size]} flex-col items-center justify-center rounded font-bold leading-none shadow ${suit.className}`}
      title={card}
    >
      <span>{rank}</span>
      <span className="text-[0.8em]">{suit.symbol}</span>
    </span>
  );
}

export function CardBack({ size = 'sm' }: { size?: CardSize }) {
  return (
    <span
      className={`inline-block ${DIMS[size]} rounded border border-sky-300/40 bg-[repeating-linear-gradient(45deg,#1e3a8a_0_3px,#1d4ed8_3px_6px)] shadow`}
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
