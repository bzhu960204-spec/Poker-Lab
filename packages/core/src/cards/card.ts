/**
 * Card encoding: card = rank * 4 + suit
 *   rank 0..12 => 2,3,4,5,6,7,8,9,T,J,Q,K,A
 *   suit 0..3  => c,d,h,s
 */
export type Card = number;

export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';
export const NUM_CARDS = 52;

export const rankOf = (card: Card): number => card >> 2;
export const suitOf = (card: Card): number => card & 3;
export const makeCard = (rank: number, suit: number): Card => rank * 4 + suit;

export function parseRank(ch: string): number {
  const r = RANKS.indexOf(ch.toUpperCase());
  if (r < 0) throw new Error(`Invalid rank: "${ch}"`);
  return r;
}

export function parseSuit(ch: string): number {
  const s = SUITS.indexOf(ch.toLowerCase());
  if (s < 0) throw new Error(`Invalid suit: "${ch}"`);
  return s;
}

/** Parses a single card like "Ah", "td", "10s". */
export function parseCard(text: string): Card {
  const t = text.trim().replace(/^10/, 'T');
  if (t.length !== 2) throw new Error(`Invalid card: "${text}"`);
  return makeCard(parseRank(t[0]!), parseSuit(t[1]!));
}

/** Parses concatenated or separated cards: "AhKd", "Ah Kd", "[Ah Kd 2c]". */
export function parseCards(text: string): Card[] {
  const cleaned = text.replace(/[[\],\s]/g, '').replace(/10/g, 'T');
  if (cleaned.length % 2 !== 0) throw new Error(`Invalid card list: "${text}"`);
  const cards: Card[] = [];
  for (let i = 0; i < cleaned.length; i += 2) cards.push(parseCard(cleaned.slice(i, i + 2)));
  return cards;
}

export const cardToString = (card: Card): string => RANKS[rankOf(card)]! + SUITS[suitOf(card)]!;

export const cardsToString = (cards: readonly Card[], sep = ''): string =>
  cards.map(cardToString).join(sep);

export const hasDuplicates = (cards: readonly Card[]): boolean =>
  new Set(cards).size !== cards.length;
