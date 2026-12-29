import { computeLedger, dealtPlayers, money } from '../hh/derive';
import { type Hand, type OhhHand, isDateUnknown } from '../hh/types';

/**
 * A "match" groups hands that belong together — one tournament, one televised table / day,
 * or one cash session — so they can be watched in order. Which match a hand belongs to is
 * stored (`MatchRecord` + `HandExt.matchId`) so matches can be renamed, merged and split;
 * the statistics of a match (`Match`) are always derived from its hands.
 */

export type KeyHandTag = 'elimination' | 'all-in' | 'big-pot' | 'showdown';

/** Stored part of a match: identity and user-editable fields. */
export interface MatchRecord {
  id: string;
  name: string;
  notes?: string;
  /** Prize list for ICM as entered by the user (see `parsePayouts`). */
  payouts?: string;
  /** Automatic grouping keys: later imports of hands with one of these keys join this match. */
  keys: string[];
  createdAt: string;
  updatedAt: string;
}

/** Where imported hands go: automatic grouping, an existing match, or one new match for all of them. */
export type ImportTarget = { matchId: string } | { newMatch: string };

export interface MatchHand {
  id: string;
  /** 0-based position in the match. */
  index: number;
  /** Hand number from the source (PHH `hand`, site hand id), when numeric. */
  handNumber?: number;
  bigBlind: number;
  smallBlind: number;
  ante: number;
  playersDealt: number;
  /** Final pot (all contributions minus uncalled returns). */
  pot: number;
  sawFlop: boolean;
  tags: KeyHandTag[];
}

export interface Elimination {
  handIndex: number;
  handId: string;
  player: string;
  /** Players who won chips in the hand the player busted in, biggest winner first. */
  by: string[];
  /** Players still dealt in after this hand. */
  remaining: number;
}

export interface Match {
  id: string;
  name: string;
  notes?: string;
  payouts?: string;
  site: string;
  tournament: boolean;
  start: string;
  end: string;
  /** No hand has a real date (`start`/`end` are import times). */
  dateUnknown: boolean;
  hands: MatchHand[];
  /** Every player, in order of first appearance. */
  players: string[];
  /**
   * Chip counts by player name: `stacks[i]` is the stack at the start of hand i for players
   * dealt into it; the extra last entry holds the stacks after the final hand.
   */
  stacks: Record<string, number>[];
  /** Tournament busts, in hand order. */
  eliminations: Elimination[];
  /**
   * Stable seat per player name for the whole match, when the source seats are not stable
   * (e.g. PHH files without `seats`, which number seats by position every hand).
   */
  seats?: Record<string, number>;
  /** Seat count to draw: covers every seat used in the match. */
  tableSize: number;
}

const SESSION_GAP_MS = 30 * 60 * 1000;
const BIG_POT_BB = 40;

/**
 * Hand number from the source (PHH `hand`, site hand id), when the game number starts with one:
 * "12-abc" → 12, "2345678901" → 2345678901. PHH hands without a `hand` field have a bare content
 * hash as game number ("114aabda…"), which is not a hand number.
 */
export function handNumberOf(ohh: Pick<OhhHand, 'game_number'>): number | undefined {
  const m = /^(\d+)(?:-|$)/.exec(ohh.game_number);
  return m ? Number(m[1]) : undefined;
}

/** Chronological order; hands on the same timestamp (e.g. PHH files with only a date) by hand number. */
export function compareHands(a: Hand, b: Hand): number {
  const t = a.ohh.start_date_utc.localeCompare(b.ohh.start_date_utc);
  if (t) return t;
  const na = handNumberOf(a.ohh);
  const nb = handNumberOf(b.ohh);
  if (na !== undefined && nb !== undefined && na !== nb) return na - nb;
  return a.id.localeCompare(b.id);
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** "2026-12-29 20:36" in local time. */
const localStamp = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/**
 * Automatic grouping key of a hand. Cash hands get a key per site + table and are split into
 * sessions by time gaps (`session`).
 */
export function matchGroupKey(hand: Hand): { key: string; name: string; session: boolean } {
  const { ohh, ext } = hand;
  const site = ohh.site_name;
  const tn = ohh.tournament_info?.tournament_number;
  if (tn) return { key: `${site}|T|${tn}`, name: ohh.tournament_info?.name ?? `Tournament #${tn}`, session: false };
  if (ext.sourceFormat === 'phh') {
    const label = ohh.tournament_info?.name ?? ohh.table_name;
    if (label) return { key: `${site}|E|${label}`, name: label, session: false };
    // No event or table (e.g. Pluribus): everything imported together is one session.
    return { key: `${site}|B|${ext.importedAt}`, name: `${site} import ${localStamp(ext.importedAt)}`, session: false };
  }
  const table = ohh.table_name ?? '?';
  return { key: `${site}|C|${table}`, name: `${site} · ${table}`, session: true };
}

export interface HandGroup {
  /** Grouping key (shared by all sessions of one cash table). */
  key: string;
  /** Unique id of the group: the key, plus the start time for cash sessions. */
  groupId: string;
  name: string;
  session: boolean;
  /** In match order. */
  hands: Hand[];
}

/** Groups hands automatically (tournament, event, import, cash session), in no particular order. */
export function groupHands(hands: readonly Hand[]): HandGroup[] {
  const byKey = new Map<string, { name: string; session: boolean; hands: Hand[] }>();
  for (const h of hands) {
    const g = matchGroupKey(h);
    let group = byKey.get(g.key);
    if (!group) byKey.set(g.key, (group = { name: g.name, session: g.session, hands: [] }));
    group.hands.push(h);
  }

  const groups: HandGroup[] = [];
  for (const [key, group] of byKey) {
    const sorted = group.hands.slice().sort(compareHands);
    if (!group.session) {
      groups.push({ key, groupId: key, name: group.name, session: false, hands: sorted });
      continue;
    }
    let part: Hand[] = [];
    let prev = 0;
    const flush = () => {
      const date = part[0]!.ohh.start_date_utc;
      groups.push({ key, groupId: `${key}|${date}`, name: `${group.name} · ${localStamp(date).slice(0, 10)}`, session: true, hands: part });
      part = [];
    };
    for (const h of sorted) {
      const t = Date.parse(h.ohh.start_date_utc);
      if (part.length && t - prev > SESSION_GAP_MS) flush();
      part.push(h);
      prev = t;
    }
    if (part.length) flush();
  }
  return groups;
}

/** A stored match and the time span of its hands, used to place newly imported hands. */
export interface MatchSpan {
  id: string;
  keys: readonly string[];
  start: string;
  end: string;
}

export interface MatchPlacement {
  /** Existing match to add the hands to; otherwise a new match is created with `key` and `name`. */
  matchId?: string;
  key: string;
  name: string;
  hands: Hand[];
}

/**
 * Decides which match each new hand joins: an existing match with the same grouping key (for
 * cash sessions, only one within the session gap), otherwise a new match per group.
 */
export function planMatches(hands: readonly Hand[], existing: readonly MatchSpan[]): MatchPlacement[] {
  return groupHands(hands).map((g) => {
    const start = Date.parse(g.hands[0]!.ohh.start_date_utc);
    const end = Date.parse(g.hands[g.hands.length - 1]!.ohh.start_date_utc);
    const found = existing.find(
      (m) =>
        m.keys.includes(g.key) &&
        (!g.session || (start - SESSION_GAP_MS <= Date.parse(m.end) && end + SESSION_GAP_MS >= Date.parse(m.start))),
    );
    return { ...(found ? { matchId: found.id } : {}), key: g.key, name: g.name, hands: g.hands };
  });
}

/**
 * Builds matches, newest first. Hands are grouped by their stored match (`ext.matchId` with a
 * record in `records`); hands without one are grouped automatically, with derived ids.
 */
export function buildMatches(hands: readonly Hand[], records: readonly MatchRecord[] = []): Match[] {
  const recordById = new Map(records.map((r) => [r.id, r]));
  const stored = new Map<string, Hand[]>();
  const loose: Hand[] = [];
  for (const h of hands) {
    const id = h.ext.matchId;
    if (id && recordById.has(id)) {
      let list = stored.get(id);
      if (!list) stored.set(id, (list = []));
      list.push(h);
    } else loose.push(h);
  }

  const matches: Match[] = [];
  for (const [id, list] of stored) {
    const r = recordById.get(id)!;
    const m = buildMatch(id, r.name, list.sort(compareHands));
    if (r.notes) m.notes = r.notes;
    if (r.payouts) m.payouts = r.payouts;
    matches.push(m);
  }
  for (const g of groupHands(loose)) matches.push(buildMatch(g.groupId, g.name, g.hands));
  return matches.sort((a, b) => b.start.localeCompare(a.start) || a.name.localeCompare(b.name));
}

function buildMatch(id: string, name: string, hands: Hand[]): Match {
  const players: string[] = [];
  const seen = new Set<string>();
  const stacks: Record<string, number>[] = [];
  const eliminations: Elimination[] = [];
  const matchHands: MatchHand[] = [];
  const tournament = hands.some((h) => h.ohh.tournament);
  let after: Record<string, number> = {};

  hands.forEach((hand, index) => {
    const { ohh } = hand;
    const dealt = dealtPlayers(ohh);
    const nameOf = new Map(ohh.players.map((p) => [p.id, p.name]));
    const before: Record<string, number> = {};
    for (const p of dealt) {
      if (!seen.has(p.name)) {
        seen.add(p.name);
        players.push(p.name);
      }
      before[p.name] = p.starting_stack;
    }
    stacks.push(before);

    const ledger = computeLedger(ohh);
    const won = new Map<number, number>();
    for (const pot of ohh.pots)
      for (const w of pot.player_wins) won.set(w.player_id, money((won.get(w.player_id) ?? 0) + w.win_amount));
    after = {};
    for (const p of dealt) {
      const put = (ledger.contributed.get(p.id) ?? 0) - (ledger.returned.get(p.id) ?? 0);
      after[p.name] = Math.max(0, money(p.starting_stack - put + (won.get(p.id) ?? 0)));
    }

    const tags: KeyHandTag[] = [];
    if (tournament) {
      const busted = dealt.filter((p) => p.starting_stack > 0 && after[p.name] === 0);
      if (busted.length) {
        tags.push('elimination');
        const bustedIds = new Set(busted.map((b) => b.id));
        const by = [...won.entries()]
          .filter(([pid, amount]) => amount > 0 && !bustedIds.has(pid))
          .sort((a, b) => b[1] - a[1])
          .map(([pid]) => nameOf.get(pid) ?? `#${pid}`);
        const remaining = dealt.length - busted.length;
        for (const b of busted) eliminations.push({ handIndex: index, handId: hand.id, player: b.name, by, remaining });
      }
    }
    const actions = ohh.rounds.flatMap((r) => r.actions);
    const shown = new Set(actions.filter((a) => a.action === 'Shows Cards').map((a) => a.player_id));
    if (shown.size >= 2 && actions.some((a) => a.is_allin)) tags.push('all-in');
    const bb = ohh.big_blind_amount;
    if (bb > 0 && ledger.totalPot / bb >= BIG_POT_BB) tags.push('big-pot');
    if (shown.size >= 2) tags.push('showdown');

    const handNumber = handNumberOf(ohh);
    matchHands.push({
      id: hand.id,
      index,
      ...(handNumber !== undefined ? { handNumber } : {}),
      bigBlind: bb,
      smallBlind: ohh.small_blind_amount,
      ante: ohh.ante_amount,
      playersDealt: dealt.length,
      pot: ledger.totalPot,
      sawFlop: ohh.rounds.some((r) => r.street === 'Flop'),
      tags,
    });
  });
  stacks.push(after);

  const seats = stableSeats(hands);
  const tableSize = seats
    ? Math.max(...Object.values(seats))
    : Math.max(...hands.map((h) => Math.max(h.ohh.table_size, ...h.ohh.players.map((p) => p.seat))));

  return {
    id,
    name,
    site: hands[0]!.ohh.site_name,
    tournament,
    start: hands[0]!.ohh.start_date_utc,
    end: hands[hands.length - 1]!.ohh.start_date_utc,
    dateUnknown: hands.every(isDateUnknown),
    hands: matchHands,
    players,
    stacks,
    eliminations,
    ...(seats ? { seats } : {}),
    tableSize,
  };
}

/** Dealt-in players in clockwise seat order. */
const clockwise = (ohh: OhhHand) => dealtPlayers(ohh).slice().sort((a, b) => a.seat - b.seat);

/**
 * When a player's seat changes between hands (sources that number seats by position), builds
 * one seating for the whole match by merging every hand's clockwise player order into a ring.
 * Returns undefined when the source seats are already stable or more than 10 players appear.
 */
export function stableSeats(hands: readonly Hand[]): Record<string, number> | undefined {
  const seatOf = new Map<string, number>();
  let stable = true;
  for (const h of hands)
    for (const p of dealtPlayers(h.ohh)) {
      const s = seatOf.get(p.name);
      if (s !== undefined && s !== p.seat) stable = false;
      seatOf.set(p.name, p.seat);
    }
  if (stable) return undefined;

  const ring: string[] = [];
  for (const h of hands) {
    const order = clockwise(h.ohh).map((p) => p.name);
    for (let i = 0; i < order.length; i++) {
      const name = order[i]!;
      if (ring.includes(name)) continue;
      // Insert after the closest preceding player (clockwise) who is already seated.
      let anchor = -1;
      for (let k = 1; k < order.length && anchor < 0; k++) anchor = ring.indexOf(order[(i - k + order.length) % order.length]!);
      ring.splice(anchor < 0 ? ring.length : anchor + 1, 0, name);
    }
  }
  if (ring.length > 10) return undefined;
  return Object.fromEntries(ring.map((name, i) => [name, i + 1]));
}

/**
 * Re-seats a hand with the match seating, keeping the button on the same player. Returns the
 * hand unchanged if the seating would change its clockwise order (positions would be wrong).
 */
export function applySeats(ohh: OhhHand, seats: Record<string, number> | undefined): OhhHand {
  if (!seats) return ohh;
  const dealt = dealtPlayers(ohh);
  if (dealt.length < 2 || dealt.some((p) => seats[p.name] === undefined)) return ohh;
  const before = clockwise(ohh).map((p) => p.name);
  const after = dealt
    .slice()
    .sort((a, b) => seats[a.name]! - seats[b.name]!)
    .map((p) => p.name);
  const shift = after.indexOf(before[0]!);
  if (before.some((name, i) => after[(i + shift) % after.length] !== name)) return ohh;

  const used = new Set(Object.values(seats));
  let spare = Math.max(...used);
  const players = ohh.players.map((p) => ({ ...p, seat: seats[p.name] ?? (used.has(p.seat) ? ++spare : p.seat) }));
  const button = ohh.players.findIndex((p) => p.seat === ohh.dealer_seat);
  return {
    ...ohh,
    players,
    dealer_seat: button >= 0 ? players[button]!.seat : ohh.dealer_seat,
    table_size: Math.max(ohh.table_size, ...players.map((p) => p.seat), spare),
  };
}
