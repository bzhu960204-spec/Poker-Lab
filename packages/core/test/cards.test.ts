import { describe, expect, it } from 'vitest';
import {
  HAND_CLASSES,
  NUM_COMBOS,
  cardToString,
  comboCards,
  comboIndex,
  comboToString,
  handClassByName,
  handClassOfCards,
  parseCard,
  parseCards,
} from '../src';

describe('cards', () => {
  it('parses and formats cards, including "10" and lowercase', () => {
    expect(cardToString(parseCard('Ah'))).toBe('Ah');
    expect(cardToString(parseCard('10s'))).toBe('Ts');
    expect(cardToString(parseCard('kD'))).toBe('Kd');
    expect(parseCards('[Ah Kd 2c]').map(cardToString)).toEqual(['Ah', 'Kd', '2c']);
    expect(() => parseCard('Xx')).toThrow();
  });

  it('maps all 1326 combos to unique indices', () => {
    const seen = new Set<number>();
    for (let a = 0; a < 52; a++) for (let b = 0; b < a; b++) seen.add(comboIndex(a, b));
    expect(seen.size).toBe(NUM_COMBOS);
    expect(Math.max(...seen)).toBe(NUM_COMBOS - 1);
    const i = comboIndex(parseCard('2c'), parseCard('Ah'));
    expect(comboToString(i)).toBe('Ah2c');
    expect(comboCards(i).length).toBe(2);
  });

  it('builds the 169 hand-class grid with correct combo counts', () => {
    expect(HAND_CLASSES).toHaveLength(169);
    expect(HAND_CLASSES.reduce((n, h) => n + h.combos.length, 0)).toBe(NUM_COMBOS);
    expect(HAND_CLASSES[0]!.name).toBe('AA');
    expect(HAND_CLASSES[1]!.name).toBe('AKs');
    expect(HAND_CLASSES[13]!.name).toBe('AKo');
    expect(HAND_CLASSES[168]!.name).toBe('22');
    expect(handClassByName('T9s')!.combos).toHaveLength(4);
    expect(handClassByName('T9o')!.combos).toHaveLength(12);
    expect(handClassOfCards(parseCard('9h'), parseCard('Th')).name).toBe('T9s');
  });
});
