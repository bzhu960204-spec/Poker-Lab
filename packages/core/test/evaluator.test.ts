import { describe, expect, it } from 'vitest';
import { HandCategory, bestFive, describeHand, evaluate, handCategory, parseCards } from '../src';

const ev = (s: string) => evaluate(parseCards(s));

describe('evaluator', () => {
  it('produces exact category counts over all 2,598,960 five-card hands', () => {
    const counts = new Array(9).fill(0);
    const hand = new Uint8Array(5);
    for (let a = 0; a < 52; a++)
      for (let b = a + 1; b < 52; b++)
        for (let c = b + 1; c < 52; c++)
          for (let d = c + 1; d < 52; d++)
            for (let e = d + 1; e < 52; e++) {
              hand[0] = a; hand[1] = b; hand[2] = c; hand[3] = d; hand[4] = e;
              counts[handCategory(evaluate(hand))]++;
            }
    expect(counts).toEqual([1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
  });

  it('orders hands correctly across and within categories', () => {
    const ordered = [
      '7c5d4h3s2d', // 7 high
      'Ac Kd Qh Js 9d', // A high
      '2c2d3h4s5d'.replace('5d', '6d'), // pair of 2s
      'AcAdKhQsJd', // pair of As
      'KcKdQhQs2d', // KK QQ
      'AcAdQhQs2d', // AA QQ
      'AcAdAhKsQd', // trips
      'Ac2d3h4s5d', // wheel
      'Tc9d8h7s6d', // T high straight
      'AcKdQhJsTd', // broadway
      '2h4h6h8hTh', // flush
      'AhKhQhJh9h', // A high flush
      '2c2d2h3s3d', // 222 33
      'AcAdAhKsKd', // AAA KK
      '2c2d2h2sAd', // quads
      'Ah2h3h4h5h', // steel wheel
      'AhKhQhJhTh', // royal
    ].map(ev);
    for (let i = 1; i < ordered.length; i++) expect(ordered[i]!).toBeGreaterThan(ordered[i - 1]!);
  });

  it('picks the best 5 from 7 cards', () => {
    expect(handCategory(ev('AhKh 2h7h9h Kd Ks'))).toBe(HandCategory.Flush);
    expect(handCategory(ev('9c9d9h 8s8d8c 2h'))).toBe(HandCategory.FullHouse);
    expect(ev('9c9d9h8s8d8c2h')).toBe(ev('9c9d9h8s8d'));
    // Three pairs: best two pairs plus the best remaining kicker (the third pair's rank counts).
    expect(ev('AcAd KcKd QcQd 2h')).toBe(ev('AcAdKcKdQh'));
    // Kicker plays
    expect(ev('AcKd QhJs 9d 3c 2h')).toBeGreaterThan(ev('AcKd QhJs 8d 3c 2h'));
    // Board plays: split
    expect(ev('2c3d AhKhQhJhTh')).toBe(ev('4c5d AhKhQhJhTh'));
    // 6-high straight beats wheel
    expect(ev('Ac2d3h4s5d6c Kh')).toBe(ev('2d3h4s5d6c'));
  });

  it('describes hands', () => {
    expect(describeHand(ev('KcKdKh7s7d'))).toBe('Full House (K over 7)');
    expect(describeHand(ev('Ac2d3h4s5d'))).toBe('Straight (5 high)');
    expect(describeHand(ev('AcAdKhQsJd'))).toBe('One Pair (A, kickers KQJ)');
  });

  it('finds the five cards that make the best hand', () => {
    const cards = parseCards('7h6h Jc3d5c4hJh');
    const best = bestFive(cards);
    expect(best.value).toBe(ev('7h6h Jc3d5c4hJh'));
    expect(best.indices.map((i) => cards[i])).toEqual(parseCards('7h6h3d5c4h'));
    // Board plays: both hole cards unused
    expect(bestFive(parseCards('2c3d AhKhQhJhTh')).indices).toEqual([2, 3, 4, 5, 6]);
    expect(bestFive(parseCards('AcKdQhJsTd')).indices).toEqual([0, 1, 2, 3, 4]);
  });
});
