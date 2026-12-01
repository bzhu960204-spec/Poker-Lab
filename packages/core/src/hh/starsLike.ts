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
 * Parser for the PokerStars text format and GGPoker's PokerStars-like format.
 * One hand per call; use `splitStarsLike` to split a file into hands.
 */

export type Dialect = 'pokerstars' | 'ggpoker';

export const PS_HEADER_RE = /^\uFEFF?PokerStars (?:Zoom )?(?:Hand|Game) #(\d+):\s*(.*)$/;
export const GG_HEADER_RE = /^\uFEFF?Poker Hand #([A-Za-z]*\d+):\s*(.*)$/;

export function detectDialect(firstLine: string): Dialect | undefined {
  if (PS_HEADER_RE.test(firstLine.trim())) return 'pokerstars';
  if (GG_HEADER_RE.test(firstLine.trim())) return 'ggpoker';
  return undefined;
}

/** Splits a file containing many hands into one text block per hand. */
export function splitStarsLike(text: string): string[] {
  const hands: string[] = [];
  let current: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (detectDialect(line) && current.some((l) => l.trim())) {
      hands.push(current.join('\n').trim());
      current = [];
    }
    current.push(line);
  }
  if (current.some((l) => l.trim())) hands.push(current.join('\n').trim());
  return hands.filter((h) => detectDialect(h.split('\n', 1)[0]!));
}

export class HandParseError extends Error {
  constructor(
    message: string,
    public line?: number,
  ) {
    super(line !== undefined ? `Line ${line + 1}: ${message}` : message);
  }
}

const MONEY = String.raw`[$€£]?[\d.,]+`;

export function parseAmount(s: string): number {
  const n = Number(s.replace(/[$€£,\s]/g, '').replace(/[A-Z]{3}$/, ''));
  if (!Number.isFinite(n)) throw new HandParseError(`Invalid amount "${s}"`);
  return n;
}

function currencyOf(s: string): string | undefined {
  if (s.includes('$')) return 'USD';
  if (s.includes('€')) return 'EUR';
  if (s.includes('£')) return 'GBP';
  return /\b(USD|EUR|GBP|CAD|CNY)\b/.exec(s)?.[1];
}

// ---- time handling ----

/** n-th Sunday (1-based) of a month, as a day-of-month number. */
function nthSunday(year: number, month0: number, n: number): number {
  const firstDow = new Date(Date.UTC(year, month0, 1)).getUTCDay();
  return 1 + ((7 - firstDow) % 7) + (n - 1) * 7;
}

/** US Eastern time -> UTC ISO string (DST: 2nd Sunday of March to 1st Sunday of November). */
function easternToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number): string {
  const start = Date.UTC(y, 2, nthSunday(y, 2, 2), 2);
  const end = Date.UTC(y, 10, nthSunday(y, 10, 1), 2);
  const local = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = local >= start && local < end ? 4 : 5;
  return isoNoMs(local + offset * 3600_000);
}

const isoNoMs = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

const TZ_OFFSETS: Record<string, number> = { UTC: 0, GMT: 0, WET: 0, CET: 1, CEST: 2, MSK: 3 };

/** Picks the best timestamp in the header, preferring an explicit ET/UTC one. */
function parseHeaderDate(header: string): string {
  const re = /(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})(?:\s+([A-Z]{2,4}))?/g;
  const found = [...header.matchAll(re)];
  if (found.length === 0) throw new HandParseError('No date found in header', 0);
  const pick = found.find((m) => m[7] === 'ET') ?? found.find((m) => m[7] && m[7] in TZ_OFFSETS) ?? found[0]!;
  const [y, mo, d, h, mi, s] = pick.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (pick[7] === 'ET') return easternToUtc(y, mo, d, h, mi, s);
  // Unknown or missing zone (e.g. GGPoker): treated as UTC.
  const offset = TZ_OFFSETS[pick[7] ?? 'UTC'] ?? 0;
  return isoNoMs(Date.UTC(y, mo - 1, d, h, mi, s) - offset * 3600_000);
}

// ---- main parser ----

interface ParseOptions {
  importedAt?: string;
  keepRawText?: boolean;
}

const STREET_RE =
  /^\*\*\* (?:(FIRST|SECOND|THIRD) )?(HOLE CARDS|FLOP|TURN|RIVER|SHOW ?DOWN|SUMMARY) \*\*\*\s*(.*)$/;

const IGNORED_PLAYER_LINES =
  /^(is sitting out|sits out|sitting out|is disconnected|is connected|has timed out|has returned|leaves the table|joins the table|said, |will be allowed to play|was removed from the table|finished the tournament|wins the tournament|re-buys|doesn't show hand|is out of the hand|stands up|sits down)/;

const IGNORED_LINES =
  /^(.+ (joins|leaves) the table|.+ (has timed out|has returned|is disconnected|is connected|is sitting out|finished the tournament|wins the tournament|will be allowed to play).*|Hand was run (twice|three times).*|.+ said, ".*|Betting is capped)/;

export function parseStarsLikeHand(text: string, opts: ParseOptions = {}): Hand {
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd());
  const warnings: string[] = [];
  let i = 0;
  while (i < lines.length && !lines[i]!.trim()) i++;
  const headerLine = lines[i]!.replace(/^\uFEFF/, '');
  const dialect = detectDialect(headerLine);
  if (!dialect) throw new HandParseError('Unrecognized header', i);
  const hm = (dialect === 'pokerstars' ? PS_HEADER_RE : GG_HEADER_RE).exec(headerLine)!;
  const gameNumber = hm[1]!;
  const headerRest = hm[2]!;

  if (!/Hold'?em No Limit/i.test(headerRest)) {
    throw new HandParseError('Only No Limit Hold\'em is supported', i);
  }

  const blindsM = new RegExp(
    String.raw`\(\s*(${MONEY})\s*/\s*(${MONEY})(?:\s*\(\s*(${MONEY})\s*\))?(?:\s+[A-Z]{3})?\s*\)`,
  ).exec(headerRest);
  if (!blindsM) throw new HandParseError('Could not find blinds in header', i);
  const sb = parseAmount(blindsM[1]!);
  const bb = parseAmount(blindsM[2]!);
  let ante = blindsM[3] ? parseAmount(blindsM[3]) : 0;

  const tournM = /Tournament #(\d+),\s*(.*?)\s*Hold'?em/i.exec(headerRest);
  const ohh: OhhHand = {
    spec_version: OHH_SPEC_VERSION,
    site_name: dialect === 'pokerstars' ? 'PokerStars' : 'GGPoker',
    network_name: dialect === 'pokerstars' ? 'PokerStars' : 'GGNetwork',
    tournament: !!tournM,
    game_number: gameNumber,
    start_date_utc: parseHeaderDate(headerRest),
    game_type: 'Holdem',
    bet_limit: { bet_type: 'NL' },
    table_size: 9,
    dealer_seat: 0,
    small_blind_amount: sb,
    big_blind_amount: bb,
    ante_amount: ante,
    players: [],
    rounds: [],
    pots: [],
  };
  if (tournM) {
    ohh.tournament_info = parseTournamentInfo(tournM[1]!, tournM[2]!);
    ohh.currency = ohh.tournament_info.currency;
  } else {
    ohh.currency = currencyOf(blindsM[0]) ?? 'USD';
  }

  // Table line
  i++;
  const tableM = /^Table '(.+?)'\s+(\d+)-max\s+(?:\(Play Money\)\s+)?Seat #(\d+) is the button/.exec(lines[i] ?? '');
  if (!tableM) throw new HandParseError('Expected table line', i);
  ohh.table_name = tableM[1]!;
  ohh.table_size = Number(tableM[2]);
  ohh.dealer_seat = Number(tableM[3]);
  i++;

  // Seats
  const seatRe = new RegExp(
    String.raw`^Seat (\d+): (.+?) \((${MONEY}) in chips(?:,\s*(${MONEY}) bounty)?\)(.*)$`,
  );
  for (; i < lines.length; i++) {
    const m = seatRe.exec(lines[i]!);
    if (!m) break;
    const seat = Number(m[1]);
    const player: OhhPlayer = {
      id: seat,
      seat,
      name: m[2]!,
      starting_stack: parseAmount(m[3]!),
    };
    if (m[4]) player.player_bounty = parseAmount(m[4]);
    if (/sitting out|out of hand/.test(m[5]!)) player.is_sitting_out = true;
    ohh.players.push(player);
  }
  if (ohh.players.length < 2) throw new HandParseError('Fewer than 2 players found', i);

  const names = [...ohh.players].sort((a, b) => b.name.length - a.name.length);
  const byName = new Map(ohh.players.map((p) => [p.name, p]));
  const playerPrefix = (line: string): [OhhPlayer, string] | undefined => {
    for (const p of names) if (line.startsWith(p.name + ': ')) return [p, line.slice(p.name.length + 2)];
    return undefined;
  };

  let actionNo = 0;
  let round: OhhRound | undefined;
  let committed = new Map<number, number>();
  const deferredShows: OhhAction[] = [];
  const declaredReturns = new Map<number, number>();
  const wins = new Map<number, Map<number, number>>(); // pot number -> player -> amount
  const boards: string[][] = [];
  let runItTwice = false;
  let sawShowdown = false;
  let section: 'action' | 'summary' = 'action';
  const summary = { total: undefined as number | undefined, potAmounts: new Map<number, number>(), rake: 0, jackpot: 0 };

  const newRound = (street: Street, cards?: string[]) => {
    round = { id: ohh.rounds.length, street, actions: [] };
    if (cards) round.cards = cards;
    ohh.rounds.push(round);
    committed = new Map();
  };
  const ensurePreflop = () => {
    if (!round) newRound('Preflop');
    return round!;
  };
  const push = (playerId: number | null, action: ActionType, amount?: number, extra: Partial<OhhAction> = {}) => {
    const r = ensurePreflop();
    const a: OhhAction = { action_number: ++actionNo, player_id: playerId, action, ...extra };
    if (amount !== undefined) a.amount = money(amount);
    r.actions.push(a);
    const live = action !== 'Post Ante' && action !== 'Post Dead';
    if (amount && live && playerId !== null) committed.set(playerId, money((committed.get(playerId) ?? 0) + amount));
  };
  const cardsIn = (s: string) => [...s.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]!.trim().split(/\s+/).filter(Boolean));

  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;

    const sm = STREET_RE.exec(line);
    if (sm) {
      const run = sm[1];
      const kind = sm[2]!;
      if (kind === 'HOLE CARDS') ensurePreflop();
      else if (kind === 'SUMMARY') section = 'summary';
      else if (kind.startsWith('SHOW')) sawShowdown = true;
      else {
        const groups = cardsIn(sm[3]!);
        const all = groups.flat();
        const last = groups[groups.length - 1] ?? [];
        const runIdx = run === 'SECOND' ? 1 : run === 'THIRD' ? 2 : 0;
        boards[runIdx] = all;
        if (runIdx > 0) runItTwice = true;
        else newRound((kind[0] + kind.slice(1).toLowerCase()) as Street, last);
      }
      continue;
    }

    if (section === 'summary') {
      const tm = new RegExp(String.raw`^Total pot (${MONEY})(.*)$`).exec(line);
      if (tm) {
        summary.total = parseAmount(tm[1]!);
        const rest = tm[2]!;
        const mainM = new RegExp(String.raw`Main pot (${MONEY})`).exec(rest);
        if (mainM) summary.potAmounts.set(0, parseAmount(mainM[1]!));
        for (const m of rest.matchAll(new RegExp(String.raw`Side pot(?:-(\d+))? (${MONEY})`, 'g'))) {
          summary.potAmounts.set(m[1] ? Number(m[1]) : 1, parseAmount(m[2]!));
        }
        const rakeM = new RegExp(String.raw`Rake (${MONEY})`).exec(rest);
        if (rakeM) summary.rake = parseAmount(rakeM[1]!);
        for (const m of rest.matchAll(new RegExp(String.raw`(?:Jackpot|Bingo|Fortune|Tax) (${MONEY})`, 'g'))) {
          summary.jackpot = money(summary.jackpot + parseAmount(m[1]!));
        }
      }
      continue; // board / per-seat summary lines carry no new information
    }

    const dealtM = /^Dealt to (.+?)(?: \[(.+?)\])?(?: \[(.+?)\])?$/.exec(line);
    if (dealtM) {
      const p = byName.get(dealtM[1]!);
      const cards = (dealtM[3] ?? dealtM[2])?.trim().split(/\s+/);
      if (p && cards?.length === 2) {
        ohh.hero_player_id = p.id;
        push(p.id, 'Dealt Cards', undefined, { cards });
      }
      continue;
    }

    const uncalledM = new RegExp(String.raw`^Uncalled bet \((${MONEY})\) returned to (.+)$`).exec(line);
    if (uncalledM) {
      const p = byName.get(uncalledM[2]!);
      if (p) declaredReturns.set(p.id, money((declaredReturns.get(p.id) ?? 0) + parseAmount(uncalledM[1]!)));
      continue;
    }

    const collectedM = new RegExp(String.raw`^(.+?) collected \(?(${MONEY})\)? from (.+?)\s*$`).exec(line);
    if (collectedM && byName.has(collectedM[1]!)) {
      const p = byName.get(collectedM[1]!)!;
      const label = collectedM[3]!.toLowerCase();
      const sideM = /side pot(?:-(\d+))?/.exec(label);
      const potNo = sideM ? (sideM[1] ? Number(sideM[1]) : 1) : 0;
      const potWins = wins.get(potNo) ?? new Map<number, number>();
      potWins.set(p.id, money((potWins.get(p.id) ?? 0) + parseAmount(collectedM[2]!)));
      wins.set(potNo, potWins);
      continue;
    }

    const pp = playerPrefix(line);
    if (pp) {
      const [p, rest] = pp;
      const allIn = /and is all-in/.test(rest);
      const extra = allIn ? { is_allin: true } : {};
      let m: RegExpExecArray | null;
      if ((m = new RegExp(String.raw`^posts small & big blinds (${MONEY})`).exec(rest))) {
        const total = parseAmount(m[1]!);
        push(p.id, 'Post Dead', sb);
        push(p.id, 'Post BB', money(total - sb));
      } else if ((m = new RegExp(String.raw`^posts small blind (${MONEY})`).exec(rest))) {
        push(p.id, 'Post SB', parseAmount(m[1]!), extra);
      } else if ((m = new RegExp(String.raw`^posts big blind (${MONEY})`).exec(rest))) {
        push(p.id, 'Post BB', parseAmount(m[1]!), extra);
      } else if ((m = new RegExp(String.raw`^posts the ante (${MONEY})`).exec(rest))) {
        const a = parseAmount(m[1]!);
        if (!ante) ante = a;
        push(p.id, 'Post Ante', a, extra);
      } else if ((m = new RegExp(String.raw`^posts (?:a )?straddle (${MONEY})`).exec(rest))) {
        push(p.id, 'Straddle', parseAmount(m[1]!), extra);
      } else if ((m = new RegExp(String.raw`^posts (?:a )?dead (?:blind )?(${MONEY})`).exec(rest))) {
        push(p.id, 'Post Dead', parseAmount(m[1]!), extra);
      } else if (/^folds/.test(rest)) {
        push(p.id, 'Fold');
      } else if (/^checks/.test(rest)) {
        push(p.id, 'Check');
      } else if ((m = new RegExp(String.raw`^calls (${MONEY})`).exec(rest))) {
        push(p.id, 'Call', parseAmount(m[1]!), extra);
      } else if ((m = new RegExp(String.raw`^bets (${MONEY})`).exec(rest))) {
        push(p.id, round && round.street !== 'Preflop' ? 'Bet' : 'Raise', parseAmount(m[1]!), extra);
      } else if ((m = new RegExp(String.raw`^raises (${MONEY}) to (${MONEY})`).exec(rest))) {
        const to = parseAmount(m[2]!);
        push(p.id, 'Raise', money(to - (committed.get(p.id) ?? 0)), extra);
      } else if ((m = /^shows \[(.+?)\]/.exec(rest))) {
        deferredShows.push({ action_number: 0, player_id: p.id, action: 'Shows Cards', cards: m[1]!.trim().split(/\s+/) });
      } else if ((m = /^mucks(?: hand)?(?: \[(.+?)\])?/.exec(rest))) {
        const a: OhhAction = { action_number: 0, player_id: p.id, action: 'Mucks Cards' };
        if (m[1]) a.cards = m[1].trim().split(/\s+/);
        deferredShows.push(a);
      } else if (!IGNORED_PLAYER_LINES.test(rest)) {
        warnings.push(`Unrecognized action: "${line}"`);
      }
      continue;
    }

    if (!IGNORED_LINES.test(line)) warnings.push(`Unrecognized line: "${line}"`);
  }

  ohh.ante_amount = ante;

  if (sawShowdown || deferredShows.length) {
    const sd: OhhRound = { id: ohh.rounds.length, street: 'Showdown', actions: [] };
    for (const a of deferredShows) sd.actions.push({ ...a, action_number: ++actionNo });
    ohh.rounds.push(sd);
  }

  ohh.pots = buildPots(wins, summary);

  // Cross-check: declared "Uncalled bet ... returned" lines vs. computed returns.
  const ledger = computeLedger(ohh);
  for (const [pid, amt] of declaredReturns) {
    if (Math.abs((ledger.returned.get(pid) ?? 0) - amt) > 1e-6) {
      warnings.push(`Uncalled bet mismatch for player ${pid}: declared ${amt}, computed ${ledger.returned.get(pid) ?? 0}`);
    }
  }
  warnings.push(...validateHand(ohh));

  return buildHand(ohh, {
    sourceFormat: dialect,
    importedAt: opts.importedAt ?? new Date().toISOString(),
    tags: [],
    ...(opts.keepRawText !== false ? { rawText: text } : {}),
    ...(runItTwice ? { runItTwice, boards } : {}),
    ...(warnings.length ? { warnings } : {}),
  });
}

function buildPots(
  wins: Map<number, Map<number, number>>,
  summary: { total?: number; potAmounts: Map<number, number>; rake: number; jackpot: number },
): OhhPot[] {
  const numbers = new Set<number>([...wins.keys(), ...summary.potAmounts.keys()]);
  if (numbers.size === 0) numbers.add(0);
  const single = numbers.size === 1;
  return [...numbers]
    .sort((a, b) => a - b)
    .map((n) => {
      const pw = wins.get(n) ?? new Map<number, number>();
      const player_wins = [...pw].map(([player_id, win_amount]) => ({ player_id, win_amount }));
      const wonSum = player_wins.reduce((s, w) => s + w.win_amount, 0);
      const pot: OhhPot = { number: n, amount: 0, player_wins };
      if (n === 0) {
        pot.rake = summary.rake;
        if (summary.jackpot) pot.jackpot = summary.jackpot;
      }
      pot.amount = money(
        single && summary.total !== undefined
          ? summary.total
          : (summary.potAmounts.get(n) ?? wonSum + (n === 0 ? summary.rake + summary.jackpot : 0)),
      );
      return pot;
    });
}

function parseTournamentInfo(number: string, desc: string): NonNullable<OhhHand['tournament_info']> {
  const info: NonNullable<OhhHand['tournament_info']> = { tournament_number: number };
  const d = desc.trim();
  if (/freeroll/i.test(d)) {
    info.buyin_amount = 0;
    info.fee_amount = 0;
    return info;
  }
  // PokerStars: "$10+$1 USD" or "$4.40+$5+$0.60 USD" (buy-in + bounty + fee)
  const plus = new RegExp(String.raw`^(${MONEY})((?:\+${MONEY})+)(?:\s+([A-Z]{3}))?$`).exec(d);
  if (plus) {
    const parts = [plus[1]!, ...plus[2]!.split('+').filter(Boolean)].map(parseAmount);
    info.currency = plus[3] ?? currencyOf(d);
    info.buyin_amount = parts[0];
    if (parts.length === 3) {
      info.bounty_fee_amount = parts[1];
      info.fee_amount = parts[2];
    } else info.fee_amount = parts[1];
    return info;
  }
  // GGPoker: "Daily Special $10.8"
  const gg = new RegExp(String.raw`^(.*?)\s*(${MONEY})$`).exec(d);
  if (gg) {
    if (gg[1]) info.name = gg[1];
    info.buyin_amount = parseAmount(gg[2]!);
    info.currency = currencyOf(gg[2]!);
  } else if (d) info.name = d;
  return info;
}
