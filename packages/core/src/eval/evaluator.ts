import { type Card, RANKS } from '../cards/card';

/**
 * Hand strength encoding (higher is better), fits in a positive int32:
 *   category << 26 | primary << 13 | secondary
 * primary/secondary are 13-bit rank masks. Masks with the same number of set bits
 * compare lexicographically by rank, which gives correct kicker ordering for free.
 */
export type HandValue = number;

export const HandCategory = {
  HighCard: 0,
  OnePair: 1,
  TwoPair: 2,
  Trips: 3,
  Straight: 4,
  Flush: 5,
  FullHouse: 6,
  Quads: 7,
  StraightFlush: 8,
} as const;
export type HandCategory = (typeof HandCategory)[keyof typeof HandCategory];

export const CATEGORY_NAMES = [
  'High Card',
  'One Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush',
] as const;

const SIZE = 1 << 13;
/** STRAIGHT[mask] = bit of the straight's top rank, or 0. */
const STRAIGHT = new Uint16Array(SIZE);
/** TOP[n][mask] = mask keeping only the n highest set bits. */
const TOP = [0, 1, 2, 3, 4, 5].map(() => new Uint16Array(SIZE));
const HIGH_BIT = new Uint16Array(SIZE);

(function initTables() {
  const WHEEL = 0b1000000001111; // A,5,4,3,2
  for (let m = 0; m < SIZE; m++) {
    for (let top = 12; top >= 4; top--) {
      const run = 0b11111 << (top - 4);
      if ((m & run) === run) {
        STRAIGHT[m] = 1 << top;
        break;
      }
    }
    if (!STRAIGHT[m] && (m & WHEEL) === WHEEL) STRAIGHT[m] = 1 << 3;

    let kept = 0;
    let n = 0;
    for (let b = 12; b >= 0; b--) {
      if (m & (1 << b)) {
        if (n === 0) HIGH_BIT[m] = 1 << b;
        kept |= 1 << b;
        n++;
        if (n <= 5) TOP[n]![m] = kept;
      }
    }
    for (let k = n + 1; k <= 5; k++) TOP[k]![m] = kept;
  }
})();

const [, TOP1, TOP2, TOP3, , TOP5] = TOP as [
  Uint16Array,
  Uint16Array,
  Uint16Array,
  Uint16Array,
  Uint16Array,
  Uint16Array,
];

const val = (cat: number, a: number, b = 0): HandValue => (cat << 26) | (a << 13) | b;

/** Evaluates the best 5-card hand from 5..7 cards. */
export function evaluate(cards: ArrayLike<Card>, count = cards.length): HandValue {
  let c = 0,
    d = 0,
    h = 0,
    s = 0;
  let m1 = 0,
    m2 = 0,
    m3 = 0,
    m4 = 0;
  for (let i = 0; i < count; i++) {
    const card = cards[i]!;
    const bit = 1 << (card >> 2);
    switch (card & 3) {
      case 0: c |= bit; break;
      case 1: d |= bit; break;
      case 2: h |= bit; break;
      default: s |= bit;
    }
    if (m3 & bit) m4 |= bit;
    else if (m2 & bit) m3 |= bit;
    else if (m1 & bit) m2 |= bit;
    else m1 |= bit;
  }
  return evaluateMasks(c, d, h, s, m1, m2, m3, m4);
}

function popcount13(x: number): number {
  x = x - ((x >> 1) & 0x5555);
  x = (x & 0x3333) + ((x >> 2) & 0x3333);
  x = (x + (x >> 4)) & 0x0f0f;
  return (x + (x >> 8)) & 0x1f;
}

function evaluateMasks(
  c: number, d: number, h: number, s: number,
  m1: number, m2: number, m3: number, m4: number,
): HandValue {
  // With <= 7 cards a flush excludes quads / full house, so check it first.
  const flushMask =
    popcount13(c) >= 5 ? c : popcount13(d) >= 5 ? d : popcount13(h) >= 5 ? h : popcount13(s) >= 5 ? s : 0;
  if (flushMask) {
    const sf = STRAIGHT[flushMask]!;
    return sf ? val(HandCategory.StraightFlush, sf) : val(HandCategory.Flush, TOP5[flushMask]!);
  }
  if (m4) return val(HandCategory.Quads, HIGH_BIT[m4]!, TOP1[m1 & ~m4]!);
  if (m3) {
    const t = HIGH_BIT[m3]!;
    const pairPart = (m3 & ~t) | m2 & ~m3;
    if (pairPart) return val(HandCategory.FullHouse, t, HIGH_BIT[pairPart]!);
  }
  const straight = STRAIGHT[m1]!;
  if (straight) return val(HandCategory.Straight, straight);
  if (m3) return val(HandCategory.Trips, m3, TOP2[m1 & ~m3]!);
  if (m2) {
    if (popcount13(m2) >= 2) {
      const pairs = TOP2[m2]!;
      return val(HandCategory.TwoPair, pairs, TOP1[m1 & ~pairs]!);
    }
    return val(HandCategory.OnePair, m2, TOP3[m1 & ~m2]!);
  }
  return val(HandCategory.HighCard, TOP5[m1]!);
}

export const handCategory = (v: HandValue): HandCategory => (v >>> 26) as HandCategory;

/** Best 5-card hand from 5..7 cards, plus the indices (into `cards`) of the five cards used. */
export function bestFive(cards: readonly Card[]): { value: HandValue; indices: number[] } {
  const n = cards.length;
  if (n < 5 || n > 7) throw new Error(`bestFive needs 5..7 cards, got ${n}`);
  const hand = new Array<Card>(5);
  let best: { value: HandValue; indices: number[] } = { value: -1, indices: [] };
  const idx = [0, 1, 2, 3, 4];
  for (;;) {
    for (let i = 0; i < 5; i++) hand[i] = cards[idx[i]!]!;
    const value = evaluate(hand, 5);
    if (value > best.value) best = { value, indices: idx.slice() };
    // Advance to the next 5-combination of n indices in lexicographic order.
    let i = 4;
    while (i >= 0 && idx[i] === n - 5 + i) i--;
    if (i < 0) return best;
    idx[i]!++;
    for (let j = i + 1; j < 5; j++) idx[j] = idx[j - 1]! + 1;
  }
}

const maskRanks = (m: number): string => {
  let out = '';
  for (let b = 12; b >= 0; b--) if (m & (1 << b)) out += RANKS[b];
  return out;
};

/** Human readable description, e.g. "Full House (K over 7)". */
export function describeHand(v: HandValue): string {
  const cat = handCategory(v);
  const a = maskRanks((v >> 13) & 0x1fff);
  const b = maskRanks(v & 0x1fff);
  const name = CATEGORY_NAMES[cat];
  switch (cat) {
    case HandCategory.FullHouse:
      return `${name} (${a} over ${b})`;
    case HandCategory.Straight:
    case HandCategory.StraightFlush:
      return `${name} (${a} high)`;
    default:
      return b ? `${name} (${a}, kickers ${b})` : `${name} (${a})`;
  }
}
