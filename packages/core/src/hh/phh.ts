import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { parseCard } from '../cards/card';
import { evaluate } from '../eval/evaluator';
import { buildHand, computeLedger, money, validateHand } from './derive';
import {
  type ActionType,
  type Hand,
  OHH_SPEC_VERSION,
  type OhhAction,
  type OhhHand,
  type OhhPlayer,
  type OhhPot,
  type OhhRound,
  type Street,
} from './types';

/**
 * Converter for the Poker Hand History (PHH) format — https://phh.readthedocs.io/
 * PHH is TOML: one hand per `.phh` file, or many hands as numbered tables (`[1]`, `[2]`, …)
 * in a `.phhs` file. Only hold'em variants are supported: `NT` (no-limit) and `FT` (fixed-limit).
 *
 * Key differences from OHH that this module bridges:
 * - Players are ordered by position (p1 = SB … pN = BTN); heads-up, forced bets are reversed
 *   (p1 = BB, p2 = BTN/SB). Seat numbers are optional.
 * - Forced bets are implicit (`antes`, `blinds_or_straddles`) and are synthesized as Post actions.
 * - `cbr X` is "bet/raise TO X" on the street; OHH wants the chips added by the action.
 * - Pot results are optional (`winnings` / `finishing_stacks`); otherwise they are computed,
 *   evaluating the showdown when needed.
 */

export type PhhRecord = Record<string, unknown>;

export class PhhError extends Error {}

const SUPPORTED_VARIANTS: Record<string, 'NL' | 'FL'> = { NT: 'NL', FT: 'FL' };
const STREET_ORDER: Street[] = ['Preflop', 'Flop', 'Turn', 'River'];
const CARD_RE = /^[2-9TJQKA][cdhs]$/;

/** Cheap sniffing: a TOML document with the two fields every PHH hand needs. */
export function looksLikePhh(text: string): boolean {
  const head = text.slice(0, 20000);
  return /^\s*variant\s*=\s*["']/m.test(head) && /^\s*actions\s*=/m.test(head);
}

/** Parses a `.phh` / `.phhs` document into hand records (throws on invalid TOML). */
export function splitPhh(text: string): { key?: string; record: PhhRecord }[] {
  const doc = parseToml(text.replace(/^\uFEFF/, '')) as PhhRecord;
  if ('actions' in doc || 'variant' in doc) return [{ record: doc }];
  return Object.entries(doc)
    .filter(
      ([, v]) => v && typeof v === 'object' && !Array.isArray(v) && 'actions' in (v as object),
    )
    .sort(([a], [b]) => (Number(a) || 0) - (Number(b) || 0) || a.localeCompare(b))
    .map(([key, record]) => ({ key, record: record as PhhRecord }));
}

// ---- small helpers ----

const isNum = (x: unknown): x is number => typeof x === 'number' && !Number.isNaN(x);

function numArray(rec: PhhRecord, field: string, n: number, required: boolean): number[] {
  const v = rec[field];
  if (v === undefined) {
    if (required) throw new PhhError(`Missing required field "${field}"`);
    return Array(n).fill(0);
  }
  if (!Array.isArray(v)) throw new PhhError(`"${field}" must be an array`);
  if (v.length !== n) throw new PhhError(`"${field}" has ${v.length} entries, expected ${n}`);
  return v.map((x, i) => {
    if (!isNum(x)) throw new PhhError(`"${field}[${i}]" is not a number`);
    return x;
  });
}

function splitCards(s: string): string[] {
  if (s.length % 2 !== 0) throw new PhhError(`Invalid card list "${s}"`);
  const out: string[] = [];
  for (let i = 0; i < s.length; i += 2) {
    const c = s.slice(i, i + 2);
    if (c !== '??' && !CARD_RE.test(c)) throw new PhhError(`Invalid card "${c}"`);
    out.push(c);
  }
  return out;
}

/** Deterministic 64-bit FNV-1a style hash (two 32-bit lanes) -> 16 hex chars. */
function hashText(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 15);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

const ABBREVIATION_OFFSETS: Record<string, number> = {
  UTC: 0,
  GMT: 0,
  WET: 0,
  BST: 1,
  CET: 1,
  CEST: 2,
  EET: 2,
  EEST: 3,
  MSK: 3,
  EST: -5,
  EDT: -4,
  CST: -6,
  CDT: -5,
  MST: -7,
  MDT: -6,
  PST: -8,
  PDT: -7,
  JST: 9,
  KST: 9,
  AEST: 10,
  AEDT: 11,
};

/** Offset (ms) of an IANA zone at the given UTC instant. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return (
    Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) -
    utcMs
  );
}

const toInt = (x: unknown): number | undefined => {
  const n = typeof x === 'string' ? Number(x) : x;
  return isNum(n) && Number.isInteger(n) ? n : undefined;
};

/** Builds `start_date_utc` from year/month/day/time (+ time_zone[_abbreviation]); undefined without a date. */
function startDate(rec: PhhRecord, warnings: string[]): string | undefined {
  let year = toInt(rec.year);
  let month = toInt(rec.month);
  let day = toInt(rec.day);
  let h = 0;
  let mi = 0;
  let s = 0;
  if (rec.time !== undefined) {
    const t = rec.time instanceof Date ? rec.time.toISOString() : String(rec.time);
    const dm = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (dm) [year, month, day] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
    const tm = /(\d{2}):(\d{2})(?::(\d{2}))?/.exec(t);
    if (tm) [h, mi, s] = [Number(tm[1]), Number(tm[2]), Number(tm[3] ?? 0)];
  }
  if (year === undefined) return undefined;
  const local = Date.UTC(year, (month ?? 1) - 1, day ?? 1, h, mi, s);
  let utc = local;
  const tz = rec.time_zone;
  const abbr = rec.time_zone_abbreviation;
  if (typeof tz === 'string' && tz) {
    try {
      utc = local - zoneOffsetMs(local, tz);
      utc = local - zoneOffsetMs(utc, tz); // second pass settles DST boundaries
    } catch {
      warnings.push(`Unknown time zone "${tz}", time treated as UTC`);
    }
  } else if (typeof abbr === 'string' && abbr) {
    const off = ABBREVIATION_OFFSETS[abbr.toUpperCase()];
    if (off === undefined)
      warnings.push(`Unknown time zone abbreviation "${abbr}", time treated as UTC`);
    else utc = local - off * 3600_000;
  }
  return new Date(utc).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// ---- pots ----

interface PotLayer {
  amount: number;
  eligible: number[];
}

/** Splits net contributions into main/side pots; `contenders` keeps position order. */
function layerPots(net: Map<number, number>, contenders: number[]): PotLayer[] {
  const levels = [...new Set(contenders.map((id) => net.get(id) ?? 0))]
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const maxAll = Math.max(0, ...net.values());
  if (levels.length === 0 || levels[levels.length - 1]! < maxAll) levels.push(maxAll);
  const pots: PotLayer[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const v of net.values()) amount += Math.max(0, Math.min(v, level) - prev);
    const eligible = contenders.filter((id) => (net.get(id) ?? 0) >= level);
    prev = level;
    if (amount <= 0) continue;
    const last = pots[pots.length - 1];
    // Dead money above every contender, or an identical eligible set, joins the previous pot.
    if (last && (eligible.length === 0 || eligible.join() === last.eligible.join()))
      last.amount = money(last.amount + amount);
    else pots.push({ amount: money(amount), eligible });
  }
  return pots;
}

/** Splits `amount` evenly; indivisible remainder goes to the earliest winners (left of the button). */
function splitEvenly(amount: number, winners: number[]): [number, number][] {
  const unit = Number.isInteger(amount) ? 1 : 0.01;
  const units = Math.round(amount / unit);
  const base = Math.floor(units / winners.length);
  let rem = units - base * winners.length;
  return winners.map((id) => [id, money((base + (rem-- > 0 ? 1 : 0)) * unit)]);
}

/** Distributes known per-player totals (`winnings`) over the pot layers. */
function allocateKnownWinnings(layers: PotLayer[], winnings: Map<number, number>): OhhPot[] {
  const left = new Map(winnings);
  const pots: OhhPot[] = layers.map((l, number) => ({ number, amount: l.amount, player_wins: [] }));
  // Side pots first: a player eligible for fewer pots must have won from the earlier ones.
  for (let i = layers.length - 1; i >= 0; i--) {
    let remaining = layers[i]!.amount;
    for (const id of layers[i]!.eligible) {
      const take = money(Math.min(remaining, left.get(id) ?? 0));
      if (take <= 0) continue;
      pots[i]!.player_wins.push({ player_id: id, win_amount: take });
      left.set(id, money(left.get(id)! - take));
      remaining = money(remaining - take);
    }
  }
  // Anything still unassigned (inconsistent data) goes to the main pot so totals stay exact.
  for (const [id, v] of left)
    if (v > 0) pots[0]?.player_wins.push({ player_id: id, win_amount: v });
  const won = (p: OhhPot) => p.player_wins.reduce((s, w) => s + w.win_amount, 0);
  const rake = money(pots.reduce((s, p) => s + p.amount - won(p), 0));
  if (pots[0] && rake > 0) pots[0].rake = rake;
  if (pots[0] && rake < 0) pots[0].amount = money(pots[0].amount - rake);
  return pots;
}

// ---- main conversion ----

export interface PhhConvertOptions {
  importedAt?: string;
  keepRawText?: boolean;
  /** Raw text of this hand, kept when `keepRawText` is not false. */
  rawText?: string;
}

export function convertPhhHand(rec: PhhRecord, opts: PhhConvertOptions = {}): Hand {
  const warnings: string[] = [];
  const importedAt = opts.importedAt ?? new Date().toISOString();

  const variant = rec.variant;
  if (typeof variant !== 'string') throw new PhhError('Missing required field "variant"');
  const betType = SUPPORTED_VARIANTS[variant];
  if (!betType)
    throw new PhhError(`Variant "${variant}" is not supported (only NT and FT hold'em)`);
  if (toInt(rec.starting_board_count) !== undefined && toInt(rec.starting_board_count)! > 1) {
    throw new PhhError('Multi-board hands are not supported');
  }

  const stacksRaw = rec.starting_stacks;
  if (!Array.isArray(stacksRaw)) throw new PhhError('Missing required field "starting_stacks"');
  const n = stacksRaw.length;
  if (n < 2) throw new PhhError('Fewer than 2 players');
  const knownStack = stacksRaw.map((x) => isNum(x) && Number.isFinite(x) && x > 0);
  const stacks = stacksRaw.map((x, i) => (knownStack[i] ? (x as number) : Infinity));

  // Heads-up, the forced-bet arrays are reversed by rule (p1 = BB, p2 = button/SB).
  const rev = <T>(a: T[]) => (n === 2 ? [...a].reverse() : a);
  const antesRaw = numArray(rec, 'antes', n, true);
  const blindsRaw = numArray(rec, 'blinds_or_straddles', n, true);
  const antes = rev(antesRaw);
  const blinds = rev(blindsRaw);
  if (variant === 'NT' && !isNum(rec.min_bet)) warnings.push('Missing "min_bet"');

  const actionsRaw = rec.actions;
  if (!Array.isArray(actionsRaw) || actionsRaw.some((a) => typeof a !== 'string')) {
    throw new PhhError('"actions" must be an array of strings');
  }

  // ---- players ----
  const names = Array.isArray(rec.players) ? rec.players : [];
  const seatsRaw =
    Array.isArray(rec.seats) && rec.seats.length === n ? rec.seats.map(toInt) : undefined;
  const seats = seatsRaw?.every((s) => s !== undefined)
    ? (seatsRaw as number[])
    : stacks.map((_, i) => i + 1);
  const players: OhhPlayer[] = stacks.map((_, i) => ({
    id: i + 1,
    seat: seats[i]!,
    name: typeof names[i] === 'string' && names[i] ? (names[i] as string) : `p${i + 1}`,
    starting_stack: 0, // filled in below once unknown stacks are resolved
  }));
  const seatCount = toInt(rec.seat_count);

  const event = typeof rec.event === 'string' ? rec.event : undefined;
  const venue = typeof rec.venue === 'string' && rec.venue ? rec.venue : undefined;
  const table = rec.table !== undefined ? String(rec.table) : undefined;
  const handNo = rec.hand !== undefined ? String(rec.hand) : undefined;
  const level = toInt(rec.level);
  const tournament =
    level !== undefined || /tournament|event\s*#|wsop|wpt|ept\b|\bmtt\b/i.test(event ?? '');

  const date = startDate(rec, warnings);

  const ohh: OhhHand = {
    spec_version: OHH_SPEC_VERSION,
    site_name: venue ?? 'PHH',
    tournament,
    // Hand numbers repeat across files (e.g. Pluribus sessions), so a content hash keeps ids unique
    // while re-importing the same hand still de-duplicates.
    game_number: `${handNo !== undefined ? `${handNo}-` : ''}${hashText(JSON.stringify(rec))}`,
    // Without a date the import time keeps the hand in order; `ext.dateUnknown` says it is not real.
    start_date_utc: date ?? importedAt,
    game_type: 'Holdem',
    bet_limit: { bet_type: betType },
    table_size: Math.max(seatCount ?? n, ...seats),
    dealer_seat: seats[n - 1]!,
    small_blind_amount: blindsRaw[0] ?? 0,
    big_blind_amount: blindsRaw[1] ?? 0,
    ante_amount: Math.max(0, ...antesRaw),
    hero_player_id: null,
    players,
    rounds: [],
    pots: [],
  };
  if (table ?? event) ohh.table_name = table ?? event;
  if (typeof rec.currency === 'string') ohh.currency = rec.currency;
  if (tournament) {
    ohh.tournament_info = {};
    if (event) ohh.tournament_info.name = event;
  }

  // ---- actions ----
  let actionNo = 0;
  const remaining = stacks.slice();
  let committed = new Map<number, number>();
  const folded = new Set<number>();
  const mucked = new Set<number>();
  const holeCards = new Map<number, string[]>();
  const board: string[] = [];
  const deferred: OhhAction[] = [];
  let round!: OhhRound;

  const newRound = (street: Street, cards?: string[]) => {
    round = { id: ohh.rounds.length, street, actions: [] };
    if (cards) round.cards = cards;
    ohh.rounds.push(round);
    committed = new Map();
  };
  const maxCommitted = () => Math.max(0, ...committed.values());
  const put = (pid: number, action: ActionType, want: number, live: boolean) => {
    const i = pid - 1;
    const amount = money(Math.min(want, remaining[i]!));
    remaining[i] = money(remaining[i]! - amount);
    const a: OhhAction = { action_number: ++actionNo, player_id: pid, action, amount };
    if (remaining[i] === 0) a.is_allin = true;
    round.actions.push(a);
    if (live) committed.set(pid, money((committed.get(pid) ?? 0) + amount));
    return amount;
  };

  newRound('Preflop');
  antes.forEach((a, i) => {
    if (a > 0) put(i + 1, 'Post Ante', a, false);
  });
  const blindOrder = blinds.map((b, i) => ({ b, i })).filter(({ b }) => b > 0);
  if (n === 2) blindOrder.reverse(); // SB (button, p2) posts before BB (p1)
  for (const { b, i } of blindOrder) {
    const type: ActionType =
      n === 2
        ? i === 1
          ? 'Post SB'
          : 'Post BB'
        : i === 0
          ? 'Post SB'
          : i === 1
            ? 'Post BB'
            : 'Straddle';
    put(i + 1, type, b, true);
  }

  const playerOf = (tok: string) => {
    const m = /^p(\d+)$/.exec(tok);
    const id = m ? Number(m[1]) : NaN;
    if (!(id >= 1 && id <= n)) throw new PhhError(`Unknown actor "${tok}"`);
    return id;
  };

  actionsRaw.forEach((raw: string, idx) => {
    const text = raw.replace(/#.*$/, '').trim();
    if (!text) return;
    const where = `Action ${idx + 1} ("${raw.trim()}")`;
    const [actor, verb, ...args] = text.split(/\s+/);
    try {
      if (actor === 'd') {
        if (verb === 'dh') {
          const pid = playerOf(args[0] ?? '');
          const cards = splitCards(args[1] ?? '');
          if (cards.length !== 2) throw new PhhError(`Expected 2 hole cards, got ${cards.length}`);
          if (cards.every((c) => c !== '??')) {
            holeCards.set(pid, cards);
            round.actions.push({
              action_number: ++actionNo,
              player_id: pid,
              action: 'Dealt Cards',
              cards,
            });
          }
        } else if (verb === 'db') {
          const cards = splitCards(args[0] ?? '');
          if (cards.includes('??')) throw new PhhError('Unknown board cards');
          const next = STREET_ORDER[ohh.rounds.filter((r) => r.street !== 'Showdown').length];
          if (!next) throw new PhhError('Too many board dealings');
          board.push(...cards);
          newRound(next, cards);
        } else throw new PhhError(`Unknown dealer action "${verb}"`);
        return;
      }
      const pid = playerOf(actor ?? '');
      if (folded.has(pid)) warnings.push(`${where}: player already folded`);
      switch (verb) {
        case 'f':
          folded.add(pid);
          round.actions.push({ action_number: ++actionNo, player_id: pid, action: 'Fold' });
          break;
        case 'cc': {
          const toCall = money(maxCommitted() - (committed.get(pid) ?? 0));
          if (toCall <= 0)
            round.actions.push({ action_number: ++actionNo, player_id: pid, action: 'Check' });
          else put(pid, 'Call', toCall, true);
          break;
        }
        case 'cbr': {
          const to = Number(args[0]);
          if (!isNum(to) || to <= 0) throw new PhhError('Invalid amount');
          const top = maxCommitted();
          const add = money(to - (committed.get(pid) ?? 0));
          if (add <= 0) throw new PhhError(`Raise to ${to} does not add chips`);
          if (add > remaining[pid - 1]! + 1e-9)
            warnings.push(`${where}: exceeds the remaining stack`);
          put(pid, round.street === 'Preflop' || top > 0 ? 'Raise' : 'Bet', add, true);
          break;
        }
        case 'sm': {
          const arg = args[0];
          if (!arg) {
            mucked.add(pid);
            deferred.push({ action_number: 0, player_id: pid, action: 'Mucks Cards' });
            break;
          }
          const shown = arg === '-' ? holeCards.get(pid) : splitCards(arg);
          const known = (shown ?? []).filter((c) => c !== '??');
          // `sm ????` (cash games): neither shown nor mucked, so the player stays in contention.
          if (known.length === 0) break;
          if (known.length === 2 && !holeCards.has(pid)) holeCards.set(pid, known);
          deferred.push({ action_number: 0, player_id: pid, action: 'Shows Cards', cards: known });
          break;
        }
        case 'sd':
        case 'pb':
          throw new PhhError(`"${verb}" is not valid in hold'em`);
        default:
          throw new PhhError(`Unknown action "${verb}"`);
      }
    } catch (e) {
      if (e instanceof PhhError) throw new PhhError(`${where}: ${e.message}`);
      throw e;
    }
  });

  // ---- resolve unknown stacks (`inf`) ----
  const finiteStacks = stacks.filter(Number.isFinite);
  const ledgerSoFar = knownStack.every(Boolean) ? undefined : computeLedger(ohh);
  const fallback = finiteStacks.length
    ? Math.max(...finiteStacks)
    : 100 * (ohh.big_blind_amount || 1);
  players.forEach((p, i) => {
    if (knownStack[i]) {
      p.starting_stack = stacks[i]!;
      return;
    }
    const used = (ledgerSoFar!.contributed.get(p.id) ?? 0) - (ledgerSoFar!.returned.get(p.id) ?? 0);
    p.starting_stack = money(Math.max(fallback, used));
    warnings.push(`Unknown starting stack for ${p.name}; assumed ${p.starting_stack}`);
  });

  // ---- showdown & pots ----
  const contenders = players.map((p) => p.id).filter((id) => !folded.has(id) && !mucked.has(id));
  const stillIn = players.map((p) => p.id).filter((id) => !folded.has(id));
  if (deferred.length || stillIn.length > 1) {
    const sd: OhhRound = { id: ohh.rounds.length, street: 'Showdown', actions: [] };
    for (const a of deferred) sd.actions.push({ ...a, action_number: ++actionNo });
    ohh.rounds.push(sd);
  }

  const ledger = computeLedger(ohh);
  const net = new Map<number, number>();
  for (const p of players) {
    net.set(p.id, money((ledger.contributed.get(p.id) ?? 0) - (ledger.returned.get(p.id) ?? 0)));
  }
  const layers = layerPots(net, contenders.length ? contenders : stillIn);

  const winningsRaw = rec.winnings;
  const finishing = rec.finishing_stacks;
  let pots: OhhPot[] | undefined;
  if (Array.isArray(winningsRaw) && winningsRaw.length === n && winningsRaw.every(isNum)) {
    pots = allocateKnownWinnings(layers, new Map(winningsRaw.map((w, i) => [i + 1, w as number])));
  } else if (
    Array.isArray(finishing) &&
    finishing.length === n &&
    finishing.every(isNum) &&
    knownStack.every(Boolean)
  ) {
    const won = new Map(
      finishing.map(
        (f, i) =>
          [i + 1, money((f as number) - (stacks[i]! - net.get(i + 1)!))] as [number, number],
      ),
    );
    pots = allocateKnownWinnings(layers, won);
  } else {
    pots = layers.map((layer, number) => {
      const pot: OhhPot = { number, amount: layer.amount, player_wins: [] };
      let winners: number[] = [];
      if (layer.eligible.length === 1) winners = layer.eligible;
      else if (board.length === 5 && layer.eligible.every((id) => holeCards.has(id))) {
        let best = -1;
        for (const id of layer.eligible) {
          const v = evaluate([...holeCards.get(id)!, ...board].map(parseCard));
          if (v > best) [best, winners] = [v, [id]];
          else if (v === best) winners.push(id);
        }
      }
      if (winners.length)
        pot.player_wins = splitEvenly(layer.amount, winners).map(([player_id, win_amount]) => ({
          player_id,
          win_amount,
        }));
      else
        warnings.push(
          `Could not determine the winner of pot ${number} (incomplete board or unknown hole cards)`,
        );
      return pot;
    });
  }
  ohh.pots = pots.length ? pots : [{ number: 0, amount: 0, player_wins: [] }];

  warnings.push(...validateHand(ohh).filter((w) => !warnings.includes(w)));

  let rawText = opts.rawText;
  if (opts.keepRawText !== false && rawText === undefined) {
    try {
      rawText = stringifyToml(rec);
    } catch {
      rawText = undefined;
    }
  }
  return buildHand(ohh, {
    sourceFormat: 'phh',
    importedAt,
    tags: [],
    ...(date === undefined ? { dateUnknown: true } : {}),
    ...(opts.keepRawText !== false && rawText ? { rawText } : {}),
    ...(warnings.length ? { warnings } : {}),
  });
}
