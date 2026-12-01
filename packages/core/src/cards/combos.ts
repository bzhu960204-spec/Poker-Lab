import { type Card, RANKS, makeCard, rankOf, suitOf, cardToString, parseCards } from './card';

/** Index of an unordered two-card combo, 0..1325. */
export type ComboIndex = number;
export const NUM_COMBOS = 1326;

/** 13x13 grid index (row * 13 + col), 0..168. Row/col 0 = Ace. */
export type HandClassIndex = number;
export const NUM_HAND_CLASSES = 169;

export const comboIndex = (a: Card, b: Card): ComboIndex => {
  const hi = a > b ? a : b;
  const lo = a > b ? b : a;
  return (hi * (hi - 1)) / 2 + lo;
};

/** COMBO_CARDS[2*i] = higher card, COMBO_CARDS[2*i+1] = lower card. */
export const COMBO_CARDS = new Uint8Array(NUM_COMBOS * 2);
for (let hi = 1; hi < 52; hi++) {
  for (let lo = 0; lo < hi; lo++) {
    const i = comboIndex(hi, lo);
    COMBO_CARDS[2 * i] = hi;
    COMBO_CARDS[2 * i + 1] = lo;
  }
}

export const comboCards = (i: ComboIndex): [Card, Card] => [COMBO_CARDS[2 * i]!, COMBO_CARDS[2 * i + 1]!];

/** Formats a combo with the higher-ranked card first, e.g. "AhKd". */
export function comboToString(i: ComboIndex): string {
  const [a, b] = comboCards(i);
  const [x, y] = rankOf(a) >= rankOf(b) ? [a, b] : [b, a];
  return cardToString(x) + cardToString(y);
}

export function parseCombo(text: string): ComboIndex {
  const cards = parseCards(text);
  if (cards.length !== 2 || cards[0] === cards[1]) throw new Error(`Invalid combo: "${text}"`);
  return comboIndex(cards[0]!, cards[1]!);
}

// ---- Hand classes (169) ----

export type HandClassKind = 'pair' | 'suited' | 'offsuit';

export interface HandClassInfo {
  index: HandClassIndex;
  name: string; // "AA", "AKs", "AKo"
  kind: HandClassKind;
  highRank: number;
  lowRank: number;
  row: number;
  col: number;
  combos: ComboIndex[];
}

const gridRank = (rowOrCol: number) => 12 - rowOrCol;

/** Grid index for a hand class given its ranks and kind. */
export function handClassIndexOf(highRank: number, lowRank: number, kind: HandClassKind): number {
  const hiPos = 12 - highRank;
  const loPos = 12 - lowRank;
  if (kind === 'pair') return hiPos * 13 + hiPos;
  return kind === 'suited' ? hiPos * 13 + loPos : loPos * 13 + hiPos;
}

export const HAND_CLASSES: HandClassInfo[] = [];
for (let row = 0; row < 13; row++) {
  for (let col = 0; col < 13; col++) {
    const kind: HandClassKind = row === col ? 'pair' : row < col ? 'suited' : 'offsuit';
    const highRank = gridRank(Math.min(row, col));
    const lowRank = gridRank(Math.max(row, col));
    const combos: ComboIndex[] = [];
    for (let s1 = 0; s1 < 4; s1++) {
      for (let s2 = 0; s2 < 4; s2++) {
        if (kind === 'pair' ? s2 <= s1 : kind === 'suited' ? s1 !== s2 : s1 === s2) continue;
        combos.push(comboIndex(makeCard(highRank, s1), makeCard(lowRank, s2)));
      }
    }
    HAND_CLASSES.push({
      index: row * 13 + col,
      name: RANKS[highRank]! + RANKS[lowRank]! + (kind === 'pair' ? '' : kind === 'suited' ? 's' : 'o'),
      kind,
      highRank,
      lowRank,
      row,
      col,
      combos,
    });
  }
}

const CLASS_BY_NAME = new Map(HAND_CLASSES.map((h) => [h.name, h]));

export const COMBO_TO_CLASS = new Uint8Array(NUM_COMBOS);
for (const h of HAND_CLASSES) for (const c of h.combos) COMBO_TO_CLASS[c] = h.index;

export function handClassByName(name: string): HandClassInfo | undefined {
  return CLASS_BY_NAME.get(name);
}

export function handClassOfCards(a: Card, b: Card): HandClassInfo {
  return HAND_CLASSES[COMBO_TO_CLASS[comboIndex(a, b)]!]!;
}

export const isSuited = (a: Card, b: Card) => suitOf(a) === suitOf(b);
