import { parseCard } from '../cards/card';
import { comboIndex } from '../cards/combos';
import { type ChartScenario, chartScenario, comboStrategy } from '../chart/chart';
import { type BaseAction, type CellStrategy, type RangeChart, baseActionOf } from '../chart/types';
import { computePositions, dealtPlayers, money } from '../hh/derive';
import type { Hand, OhhAction, Position } from '../hh/types';

/**
 * Preflop deviation detection (design doc §6.8): every hero preflop decision is normalized
 * into a spot, matched against the chart library and graded by the chart frequency of the
 * action actually taken.
 */

export type Severity = 'ok' | 'sizing' | 'inaccuracy' | 'error';
export const SEVERITIES: readonly Severity[] = ['error', 'inaccuracy', 'sizing', 'ok'];
export const SEVERITY_RANK: Record<Severity, number> = { ok: 0, sizing: 1, inaccuracy: 2, error: 3 };

export interface HeroAction {
  base: BaseAction;
  /** Total raise size in BB ("raise to"), for raises and all-ins. */
  raiseToBB?: number;
  /** Raise-to divided by the bet faced (1 BB when opening), for "3x"-style chart sizes. */
  multiple?: number;
}

export interface PreflopSpot {
  /** OHH action_number of hero's decision. */
  actionNumber: number;
  gameType: 'cash' | 'tournament';
  headsUp: boolean;
  /** Hero position; heads-up the button is reported as SB (it posts the small blind). */
  heroPosition: Position;
  /** Actions before hero's decision, folds omitted: "POS:limp|call|raise|allin". */
  line: string[];
  scenario: ChartScenario;
  effectiveStackBB: number;
  anteBB: number;
  /** Chips hero must add to continue, in BB (0 = hero may check). */
  toCallBB: number;
  /** Hero's hole-card combo index, when known. */
  combo?: number;
  action: HeroAction;
}

export interface DecisionAnalysis {
  spot: PreflopSpot;
  chart?: Pick<RangeChart, 'id' | 'name' | 'actions'>;
  /** Chart strategy for hero's combo (frequencies per action key; remainder = fold). */
  strategy?: CellStrategy;
  /** Chart frequency of hero's action type, ignoring sizing. */
  frequency?: number;
  /** Chart keys of hero's action type with a non-zero frequency (e.g. the expected raise sizes). */
  expectedKeys?: string[];
  /** Undefined when no chart matched or hero's cards are unknown. */
  severity?: Severity;
}

export interface HandAnalysis {
  decisions: DecisionAnalysis[];
  /** Worst severity among graded decisions; undefined when nothing could be graded. */
  worst?: Severity;
}

export interface AnalysisOptions {
  /** Frequencies below this (but above 0) are inaccuracies. Default 0.15. */
  inaccuracyThreshold?: number;
  /** Relative tolerance when comparing raise sizes. Default 0.15 (2.3bb matches 2.5bb, 3bb does not). */
  sizingTolerance?: number;
}

export interface MatcherOptions {
  /** Charts whose stack differs from the spot by more than this factor are ignored. Default 1.5. */
  maxStackRatio?: number;
}

export const DEFAULT_INACCURACY_THRESHOLD = 0.15;
const EPS = 1e-6;

const isDecision = (a: OhhAction) =>
  a.action === 'Fold' || a.action === 'Check' || a.action === 'Call' || a.action === 'Raise' || a.action === 'Bet';

/** Extracts hero's preflop decisions. Hands with straddles or extra blinds are skipped. */
export function heroPreflopSpots(hand: Hand): PreflopSpot[] {
  const { ohh, ext } = hand;
  const heroId = ohh.hero_player_id;
  const preflop = ohh.rounds.find((r) => r.street === 'Preflop');
  if (heroId == null || !preflop) return [];
  if (preflop.actions.some((a) => a.action === 'Straddle' || a.action === 'Post Extra Blind')) return [];

  const bb = ohh.big_blind_amount || 1;
  const dealt = dealtPlayers(ohh);
  const headsUp = dealt.length === 2;
  const rawPositions = computePositions(ohh);
  const posOf = (id: number): Position | undefined => {
    const p = rawPositions.get(id);
    return headsUp && p === 'BTN' ? 'SB' : p;
  };
  const heroPosition = posOf(heroId);
  if (!heroPosition) return [];

  let combo: number | undefined;
  if (ext.heroCards?.length === 2) {
    try {
      combo = comboIndex(parseCard(ext.heroCards[0]), parseCard(ext.heroCards[1]));
    } catch {
      combo = undefined;
    }
  }

  const stackOf = new Map(dealt.map((p) => [p.id, p.starting_stack]));
  const behind = new Map(stackOf);
  const committed = new Map<number, number>();
  const folded = new Set<number>();
  const line: string[] = [];
  let raises = 0;
  let toMatch = 0;
  const spots: PreflopSpot[] = [];

  for (const a of preflop.actions) {
    const id = a.player_id;
    if (id == null || !stackOf.has(id)) continue;
    const amount = a.amount ?? 0;
    const prev = committed.get(id) ?? 0;

    if (!isDecision(a)) {
      if (a.action.startsWith('Post') && amount) {
        behind.set(id, money(behind.get(id)! - amount));
        if (a.action !== 'Post Ante' && a.action !== 'Post Dead') {
          committed.set(id, money(prev + amount));
          toMatch = Math.max(toMatch, prev + amount);
        }
      }
      continue;
    }

    const after = money(prev + amount);
    const allIn = !!a.is_allin || (amount > 0 && behind.get(id)! - amount <= EPS);
    let base: BaseAction;
    if (a.action === 'Raise' || a.action === 'Bet') base = allIn ? 'allin' : 'raise';
    else if (a.action === 'Call') base = raises === 0 ? 'limp' : 'call';
    else base = a.action === 'Check' ? 'check' : 'fold';

    if (id === heroId) {
      const opponents = dealt.filter((p) => p.id !== heroId && !folded.has(p.id)).map((p) => p.starting_stack);
      const eff = Math.min(stackOf.get(heroId)!, opponents.length ? Math.max(...opponents) : Infinity);
      const action: HeroAction = { base };
      if (base === 'raise' || base === 'allin') {
        action.raiseToBB = money(after / bb);
        if (toMatch > 0) action.multiple = money(after / toMatch);
      }
      spots.push({
        actionNumber: a.action_number,
        gameType: ohh.tournament ? 'tournament' : 'cash',
        headsUp,
        heroPosition,
        line: [...line],
        scenario: chartScenario({ preflopLine: line }),
        effectiveStackBB: money(eff / bb),
        anteBB: money((ohh.ante_amount ?? 0) / bb),
        toCallBB: money(Math.max(0, Math.min(toMatch - prev, behind.get(id)!)) / bb),
        ...(combo !== undefined ? { combo } : {}),
        action,
      });
    }

    if (amount) {
      behind.set(id, money(behind.get(id)! - amount));
      committed.set(id, after);
    }
    if (base === 'fold') folded.add(id);
    else if (base !== 'check') line.push(`${posOf(id) ?? '?'}:${base}`);
    if (base === 'raise' || base === 'allin') raises++;
    toMatch = Math.max(toMatch, after);
  }
  return spots;
}

// ---------------------------------------------------------------------------
// Chart matching

/** Normalizes a chart preflop line: sizes dropped, calls before any raise become limps. */
export function normalizeChartLine(line: readonly string[], headsUp = false): string[] {
  let raises = 0;
  return line.map((entry) => {
    const [rawPos, rawBase] = entry.split(':');
    const pos = headsUp && rawPos === 'BTN' ? 'SB' : rawPos;
    let base = rawBase;
    if (base === 'call' || base === 'limp') base = raises === 0 ? 'limp' : 'call';
    if (base === 'raise' || base === 'allin') raises++;
    return `${pos}:${base}`;
  });
}

const spotKey = (headsUp: boolean, pos: string, line: readonly string[]) =>
  `${headsUp ? 'hu' : 'ring'}|${pos}|${line.join(',')}`;

const chartKey = (c: RangeChart) => {
  const hu = c.context.tableSize === 2;
  const pos = hu && c.context.heroPosition === 'BTN' ? 'SB' : c.context.heroPosition;
  return spotKey(hu, pos, normalizeChartLine(c.context.preflopLine, hu));
};

function stackDistance(chart: RangeChart, stackBB: number): number {
  const s = chart.context.effectiveStackBB;
  const [lo, hi] = Array.isArray(s) ? [Math.min(...s), Math.max(...s)] : [s, s];
  if (stackBB >= lo && stackBB <= hi) return 0;
  return Math.abs(Math.log(stackBB / (stackBB < lo ? lo : hi)));
}

const compareScores = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > EPS) return a[i]! - b[i]!;
  return 0;
};

export interface ChartMatcher {
  find(spot: PreflopSpot): RangeChart | undefined;
}

/**
 * Indexes charts by (heads-up or not, hero position, normalized line). Among candidates the
 * best chart has the same game type, then the closest stack, then the closest ante.
 */
export function createChartMatcher(charts: readonly RangeChart[], opts: MatcherOptions = {}): ChartMatcher {
  const maxDist = Math.log(opts.maxStackRatio ?? 1.5) + EPS;
  const index = new Map<string, RangeChart[]>();
  for (const c of charts) {
    const k = chartKey(c);
    let list = index.get(k);
    if (!list) index.set(k, (list = []));
    list.push(c);
  }
  return {
    find(spot) {
      let best: RangeChart | undefined;
      let bestScore: number[] = [];
      for (const c of index.get(spotKey(spot.headsUp, spot.heroPosition, spot.line)) ?? []) {
        const dist = stackDistance(c, spot.effectiveStackBB);
        if (dist > maxDist) continue;
        const sameGame = (c.context.gameType === 'cash') === (spot.gameType === 'cash');
        const score = [sameGame ? 0 : 1, dist, Math.abs((c.context.anteBB ?? 0) - spot.anteBB)];
        const cmp = best ? compareScores(score, bestScore) : -1;
        if (cmp < 0 || (cmp === 0 && c.id < best!.id)) {
          best = c;
          bestScore = score;
        }
      }
      return best;
    },
  };
}

// ---------------------------------------------------------------------------
// Grading

/** Parses a raise-size suffix: "2.5bb" / "2.5" (big blinds) or "3x" (multiple of the bet faced). */
function parseSize(key: string): { bb?: number; x?: number } | undefined {
  const size = key.split(':')[1];
  if (!size) return undefined;
  const m = /^(\d+(?:\.\d+)?)(bb|x)?$/i.exec(size);
  if (!m) return undefined;
  const v = Number(m[1]);
  return m[2]?.toLowerCase() === 'x' ? { x: v } : { bb: v };
}

function sizeMatches(key: string, action: HeroAction, tolerance: number): boolean {
  const size = parseSize(key);
  if (!size) return true; // no (or unrecognized) size: any size matches
  const close = (actual: number | undefined, expected: number) =>
    actual !== undefined && Math.abs(actual - expected) / expected <= tolerance + EPS;
  return size.x !== undefined ? close(action.multiple, size.x) : close(action.raiseToBB, size.bb!);
}

/** Grades one decision against a chart. */
export function gradeDecision(spot: PreflopSpot, chart: RangeChart, opts: AnalysisOptions = {}): DecisionAnalysis {
  const summary = { id: chart.id, name: chart.name, actions: chart.actions };
  if (spot.combo === undefined) return { spot, chart: summary };
  const threshold = opts.inaccuracyThreshold ?? DEFAULT_INACCURACY_THRESHOLD;
  const tolerance = opts.sizingTolerance ?? 0.15;

  const strategy = comboStrategy(chart, spot.combo);
  const entries = Object.entries(strategy).filter(([, v]) => v > 0);
  const remainder = Math.max(0, 1 - entries.reduce((t, [, v]) => t + v, 0));
  const ofBases = (bases: BaseAction[]) => entries.filter(([k]) => bases.includes(baseActionOf(k)));
  const sum = (list: [string, number][]) => list.reduce((t, [, v]) => t + v, 0);

  const { action } = spot;
  let family: [string, number][];
  let frequency: number;
  let sizing = false;
  switch (action.base) {
    case 'fold':
      family = [];
      frequency = remainder;
      break;
    case 'check':
      // When checking is free, the chart's implicit "fold" remainder means check.
      family = ofBases(['check']);
      frequency = sum(family) + remainder;
      break;
    case 'call':
    case 'limp':
      family = ofBases(['call', 'limp']);
      frequency = sum(family);
      break;
    default: {
      family = ofBases(['raise', 'allin']);
      frequency = sum(family);
      const exact = family.filter(([k]) =>
        baseActionOf(k) === 'allin' ? action.base === 'allin' : sizeMatches(k, action, tolerance),
      );
      sizing = frequency > EPS && exact.length === 0;
    }
  }

  const severity: Severity =
    frequency <= EPS ? 'error' : frequency < threshold - EPS ? 'inaccuracy' : sizing ? 'sizing' : 'ok';
  return {
    spot,
    chart: summary,
    strategy,
    frequency: Math.min(1, frequency),
    expectedKeys: family.map(([k]) => k),
    severity,
  };
}

export function analyzeHand(hand: Hand, matcher: ChartMatcher, opts: AnalysisOptions = {}): HandAnalysis {
  const decisions = heroPreflopSpots(hand).map((spot): DecisionAnalysis => {
    const chart = matcher.find(spot);
    return chart ? gradeDecision(spot, chart, opts) : { spot };
  });
  let worst: Severity | undefined;
  for (const d of decisions)
    if (d.severity && (!worst || SEVERITY_RANK[d.severity] > SEVERITY_RANK[worst])) worst = d.severity;
  return worst ? { decisions, worst } : { decisions };
}

// ---------------------------------------------------------------------------
// Aggregation

export interface DeviationCounts {
  /** Hero preflop decisions seen. */
  decisions: number;
  /** Decisions graded against a chart. */
  graded: number;
  counts: Record<Severity, number>;
}

export interface DeviationSummary extends DeviationCounts {
  byScenario: Partial<Record<ChartScenario, DeviationCounts>>;
  byPosition: Partial<Record<Position, DeviationCounts>>;
}

const emptyCounts = (): DeviationCounts => ({
  decisions: 0,
  graded: 0,
  counts: { ok: 0, sizing: 0, inaccuracy: 0, error: 0 },
});

function addDecision(c: DeviationCounts, d: DecisionAnalysis) {
  c.decisions++;
  if (!d.severity) return;
  c.graded++;
  c.counts[d.severity]++;
}

export function summarizeDeviations(analyses: Iterable<HandAnalysis>): DeviationSummary {
  const total: DeviationSummary = { ...emptyCounts(), byScenario: {}, byPosition: {} };
  for (const a of analyses) {
    for (const d of a.decisions) {
      addDecision(total, d);
      addDecision((total.byScenario[d.spot.scenario] ??= emptyCounts()), d);
      addDecision((total.byPosition[d.spot.heroPosition] ??= emptyCounts()), d);
    }
  }
  return total;
}
