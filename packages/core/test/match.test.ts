import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Hand, applySeats, buildMatches, computePositions, handNumberOf, importHandHistoryText, importPhhText, isDateUnknown, planMatches } from '../src';

// Three hands of one event, all on the same date (PHH files often have no time of day).
// Seats are not given, so the importer numbers them by position and they rotate every hand.
// Clockwise the table is Ann -> Bob -> Cat.
const EVENT = `
[1]
variant = "NT"
antes = [0, 0, 0]
blinds_or_straddles = [10, 20, 0]
min_bet = 20
starting_stacks = [1000, 1000, 1000]
actions = ["p3 f", "p1 f"]
players = ["Ann", "Bob", "Cat"]
finishing_stacks = [990, 1010, 1000]
event = "Test WSOP Event #1"
year = 2023
month = 6
day = 22
hand = 1

[2]
variant = "NT"
antes = [0, 0, 0]
blinds_or_straddles = [10, 20, 0]
min_bet = 20
starting_stacks = [1010, 1000, 990]
actions = [
  "d dh p1 4c5c", "d dh p2 KsKh", "d dh p3 AsAh",
  "p3 cbr 990", "p1 f", "p2 cc",
  "d db 2c3d7h", "d db 9s", "d db Jd",
  "p3 sm AsAh", "p2 sm KsKh",
]
players = ["Bob", "Cat", "Ann"]
finishing_stacks = [1000, 10, 1990]
event = "Test WSOP Event #1"
year = 2023
month = 6
day = 22
hand = 2

[3]
variant = "NT"
antes = [0, 0, 0]
blinds_or_straddles = [10, 20, 0]
min_bet = 20
starting_stacks = [10, 1990, 1000]
actions = [
  "d dh p1 2c7d", "d dh p2 AdAc", "d dh p3 5h6h",
  "p3 f",
  "d db Kc8s4d", "d db Qh", "d db Ts",
  "p1 sm 2c7d", "p2 sm AdAc",
]
players = ["Cat", "Ann", "Bob"]
finishing_stacks = [0, 2000, 1000]
event = "Test WSOP Event #1"
year = 2023
month = 6
day = 22
hand = 10
`;

const OTHER = `
variant = "NT"
antes = [0, 0]
blinds_or_straddles = [1, 2]
min_bet = 2
starting_stacks = [100, 100]
actions = ["p2 f"]
players = ["X", "Y"]
finishing_stacks = [101, 99]
`;

function load() {
  const { hands, failures } = importPhhText(EVENT, { importedAt: '2026-01-01T00:00:00.000Z' });
  expect(failures).toEqual([]);
  const other = importPhhText(OTHER, { importedAt: '2026-01-02T00:00:00.000Z' }).hands;
  // Shuffled on purpose: grouping must not depend on input order.
  return { hands: [hands[2]!, ...other, hands[0]!, hands[1]!], event: hands };
}

describe('matches', () => {
  it('groups an event and orders hands by hand number when dates tie', () => {
    const { hands } = load();
    const matches = buildMatches(hands);
    expect(matches).toHaveLength(2);
    const m = matches.find((x) => x.name === 'Test WSOP Event #1')!;
    expect(m.tournament).toBe(true);
    expect(m.hands.map((h) => h.handNumber)).toEqual([1, 2, 10]);
    expect(m.players).toEqual(['Ann', 'Bob', 'Cat']);
  });

  it('tracks stacks, eliminations and key hands', () => {
    const m = buildMatches(load().hands).find((x) => x.tournament)!;
    expect(m.stacks[0]).toEqual({ Ann: 1000, Bob: 1000, Cat: 1000 });
    expect(m.stacks[2]).toEqual({ Ann: 1990, Bob: 1000, Cat: 10 });
    expect(m.stacks[3]).toEqual({ Ann: 2000, Bob: 1000, Cat: 0 });
    expect(m.eliminations).toEqual([{ handIndex: 2, handId: m.hands[2]!.id, player: 'Cat', by: ['Ann'], remaining: 2 }]);
    expect(m.hands[0]!.tags).toEqual([]);
    expect(m.hands[1]!.tags).toEqual(['all-in', 'big-pot', 'showdown']);
    expect(m.hands[2]!.tags).toContain('elimination');
    expect(m.hands[1]!.sawFlop).toBe(true);
  });

  it('gives every player one seat for the whole match and keeps positions', () => {
    const { event } = load();
    const m = buildMatches(event)[0]!;
    expect(m.seats).toEqual({ Ann: 1, Bob: 2, Cat: 3 });
    expect(m.tableSize).toBe(3);

    const hand2 = event[1]!.ohh;
    const seated = applySeats(hand2, m.seats);
    const seatOf = (name: string) => seated.players.find((p) => p.name === name)!.seat;
    expect([seatOf('Ann'), seatOf('Bob'), seatOf('Cat')]).toEqual([1, 2, 3]);
    expect(seated.dealer_seat).toBe(1);
    const pos = (ohh: typeof hand2) =>
      Object.fromEntries([...computePositions(ohh)].map(([id, p]) => [ohh.players.find((x) => x.id === id)!.name, p]));
    expect(pos(seated)).toEqual(pos(hand2));
  });

  it('leaves a hand alone when the match seating contradicts its seat order', () => {
    const { event } = load();
    const hand = event[0]!.ohh;
    expect(applySeats(hand, { Ann: 1, Bob: 3, Cat: 2 })).toBe(hand);
  });

  it('does not read a PHH content hash as a hand number', () => {
    expect(handNumberOf({ game_number: '114aabda7eb802be' })).toBeUndefined();
    expect(handNumberOf({ game_number: '12-0852bb2feb92e3b7' })).toBe(12);
    expect(handNumberOf({ game_number: '2345678901' })).toBe(2345678901);
  });

  it('marks hands and matches without a real date', () => {
    const { event, hands } = load();
    const other = hands.find((h) => !event.includes(h))!;
    expect(other.ext.dateUnknown).toBe(true);
    expect(isDateUnknown(event[0]!)).toBe(false);
    // Hands stored before the flag existed carry the exact import time.
    const legacyExt = { ...other.ext };
    delete legacyExt.dateUnknown;
    expect(isDateUnknown({ ...other, ext: legacyExt })).toBe(true);
    const matches = buildMatches(hands);
    expect(matches.find((m) => m.tournament)!.dateUnknown).toBe(false);
    expect(matches.find((m) => !m.tournament)!.dateUnknown).toBe(true);
  });
});

describe('stored matches', () => {
  const withMatch = (h: Hand, matchId: string): Hand => ({ ...h, ext: { ...h.ext, matchId } });
  const record = (id: string, name: string) => ({ id, name, keys: [], createdAt: '', updatedAt: '' });

  it('groups by stored match, using its name and notes, and auto-groups the rest', () => {
    const { hands, event } = load();
    const other = hands.find((h) => !event.includes(h))!;
    // The event and the unrelated hand were merged into one renamed match; one event hand was left unassigned.
    const stored = [withMatch(event[0]!, 'm1'), withMatch(event[1]!, 'm1'), withMatch(other, 'm1'), event[2]!];
    const matches = buildMatches(stored, [{ ...record('m1', 'Final table'), notes: 'Day 3' }]);
    expect(matches).toHaveLength(2);
    const m1 = matches.find((m) => m.id === 'm1')!;
    expect(m1).toMatchObject({ name: 'Final table', notes: 'Day 3' });
    // Event hands are dated 2023; the other hand has no date and gets its import time (2026).
    expect(m1.hands.map((h) => h.id)).toEqual([event[0]!.id, event[1]!.id, other.id]);
    expect(matches.find((m) => m.id !== 'm1')!.hands.map((h) => h.id)).toEqual([event[2]!.id]);
    // A match id without a record falls back to automatic grouping.
    expect(buildMatches([withMatch(event[0]!, 'gone')], [])[0]!.name).toBe('Test WSOP Event #1');
  });

  it('places imported hands into the existing match with the same key, else a new one', () => {
    const { event, hands } = load();
    const other = hands.find((h) => !event.includes(h))!;
    const existing = [{ id: 'm1', keys: ['PHH|E|Test WSOP Event #1'], start: '2023-06-22T00:00:00Z', end: '2023-06-22T00:00:00Z' }];
    const plan = planMatches([event[2]!, other], existing);
    expect(plan.find((p) => p.matchId === 'm1')!.hands).toEqual([event[2]]);
    expect(plan.find((p) => !p.matchId)).toMatchObject({ key: 'PHH|B|2026-01-02T00:00:00.000Z', hands: [other] });
  });

  it('joins a cash session only when the hands are within the session gap', () => {
    const FIX = join(__dirname, 'fixtures', 'hh', 'pokerstars', 'cash-6max.txt');
    const cash = importHandHistoryText(readFileSync(FIX, 'utf8')).hands;
    const key = `${cash[0]!.ohh.site_name}|C|${cash[0]!.ohh.table_name}`;
    const at = (ms: number) => new Date(Date.parse(cash[0]!.ohh.start_date_utc) + ms).toISOString();
    const near = { id: 'near', keys: [key], start: at(-3600_000), end: at(-10 * 60_000) };
    const far = { id: 'far', keys: [key], start: at(-5 * 3600_000), end: at(-4 * 3600_000) };
    expect(planMatches(cash, [far, near]).map((p) => p.matchId)).toEqual(['near']);
    expect(planMatches(cash, [far]).map((p) => p.matchId)).toEqual([undefined]);
  });
});
