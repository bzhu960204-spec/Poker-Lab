import { RANKS } from '../cards/card';
import {
  HAND_CLASSES,
  type HandClassKind,
  NUM_COMBOS,
  NUM_HAND_CLASSES,
  comboToString,
  handClassIndexOf,
  parseCombo,
} from '../cards/combos';

/** Weight (0..1) per combo, indexed by ComboIndex. */
export type ComboWeights = Float32Array;

export interface RangeParseError {
  token: string;
  message: string;
}

export interface RangeParseResult {
  weights: ComboWeights;
  errors: RangeParseError[];
}

export const emptyRange = (): ComboWeights => new Float32Array(NUM_COMBOS);

const R = '[2-9TJQKA]';
const RE_COMBO = new RegExp(`^${R}[cdhs]${R}[cdhs]$`, 'i');
const RE_SINGLE = new RegExp(`^(${R})(${R})([so]?)(\\+?)$`);
const RE_SPAN = new RegExp(`^(${R})(${R})([so]?)-(${R})(${R})([so]?)$`);
const RE_BRACKET = /\[\s*(\d+(?:\.\d+)?)\s*\]|\[\s*\/\s*[\d.]*\s*\]/g;

function parseWeight(raw: string): number {
  const pct = raw.endsWith('%');
  const n = Number(pct ? raw.slice(0, -1) : raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid weight "${raw}"`);
  const w = pct || n > 1 ? n / 100 : n;
  if (w > 1) throw new Error(`Weight out of range "${raw}"`);
  return w;
}

/** Uppercases ranks and lowercases the s/o suffix: "aks" -> "AKs", "10" -> "T". */
function normalizeBody(body: string): string {
  if (RE_COMBO.test(body)) return body[0]!.toUpperCase() + body[1]!.toLowerCase() + body[2]!.toUpperCase() + body[3]!.toLowerCase();
  return body
    .replace(/10/g, 'T')
    .replace(/[2-9tjqka](?=[2-9tjqkaso+-]|$)/gi, (ch) => ch.toUpperCase())
    .replace(/[SO]/g, (ch) => ch.toLowerCase());
}

function kindsFor(suffix: string, isPair: boolean): HandClassKind[] {
  if (isPair) return ['pair'];
  if (suffix === 's') return ['suited'];
  if (suffix === 'o') return ['offsuit'];
  return ['suited', 'offsuit'];
}

/** Expands a token body into hand-class indices or combo indices. */
function expand(body: string): { classes: number[]; combos: number[] } {
  const classes: number[] = [];
  const add = (hi: number, lo: number, kinds: HandClassKind[]) => {
    for (const k of kinds) classes.push(handClassIndexOf(hi, lo, k));
  };

  if (/^(any|random|all|100%)$/i.test(body)) {
    return { classes: HAND_CLASSES.map((h) => h.index), combos: [] };
  }
  if (RE_COMBO.test(body)) return { classes: [], combos: [parseCombo(body)] };

  let m = RE_SINGLE.exec(body);
  if (m) {
    let [hi, lo] = [RANKS.indexOf(m[1]!), RANKS.indexOf(m[2]!)];
    if (lo > hi) [hi, lo] = [lo, hi];
    const suffix = m[3]!;
    const plus = m[4] === '+';
    if (hi === lo) {
      if (suffix) throw new Error('Pairs cannot be suited/offsuit');
      for (let r = hi; r <= (plus ? 12 : hi); r++) add(r, r, ['pair']);
    } else {
      for (let l = lo; l <= (plus ? hi - 1 : lo); l++) add(hi, l, kindsFor(suffix, false));
    }
    return { classes, combos: [] };
  }

  m = RE_SPAN.exec(body);
  if (m) {
    const a = [RANKS.indexOf(m[1]!), RANKS.indexOf(m[2]!)];
    const b = [RANKS.indexOf(m[4]!), RANKS.indexOf(m[5]!)];
    const suffix = m[3] || m[6]!;
    if (m[3] && m[6] && m[3] !== m[6]) throw new Error('Mismatched suffixes in span');
    if (a[0] === a[1] && b[0] === b[1]) {
      const [from, to] = [Math.min(a[0]!, b[0]!), Math.max(a[0]!, b[0]!)];
      if (suffix) throw new Error('Pairs cannot be suited/offsuit');
      for (let r = from; r <= to; r++) add(r, r, ['pair']);
    } else {
      if (a[0] !== b[0] || a[0] === a[1] || b[0] === b[1]) {
        throw new Error('Span must share the same high card, e.g. A5s-A2s');
      }
      const hi = a[0]!;
      const [from, to] = [Math.min(a[1]!, b[1]!), Math.max(a[1]!, b[1]!)];
      if (to >= hi) throw new Error('Kicker must be lower than the high card');
      for (let l = from; l <= to; l++) add(hi, l, kindsFor(suffix, false));
    }
    return { classes, combos: [] };
  }
  throw new Error('Unrecognized range token');
}

/**
 * Parses range text. Supported syntax:
 *   AA, AKs, AKo, AK, TT+, ATs+, AA-TT, A5s-A2s, AhKh, any
 *   weights: "AKs:0.5", "AKs:50%", "[50]AKs, AQs[/50]"
 * Later tokens override earlier ones.
 */
export function parseRange(text: string): RangeParseResult {
  const weights = emptyRange();
  const errors: RangeParseError[] = [];

  // Split into segments carrying a bracket weight.
  const segments: { text: string; weight: number }[] = [];
  let bracketWeight = 1;
  let last = 0;
  for (const m of text.matchAll(RE_BRACKET)) {
    segments.push({ text: text.slice(last, m.index), weight: bracketWeight });
    bracketWeight = m[1] !== undefined ? parseWeight(m[1]) : 1;
    last = m.index! + m[0].length;
  }
  segments.push({ text: text.slice(last), weight: bracketWeight });

  for (const seg of segments) {
    for (const raw of seg.text.split(/[,\s;]+/)) {
      const token = raw.trim();
      if (!token) continue;
      try {
        const [bodyRaw, weightRaw] = token.split(':');
        const weight = weightRaw !== undefined ? parseWeight(weightRaw) : seg.weight;
        const { classes, combos } = expand(normalizeBody(bodyRaw!));
        for (const ci of classes) for (const c of HAND_CLASSES[ci]!.combos) weights[c] = weight;
        for (const c of combos) weights[c] = weight;
      } catch (e) {
        errors.push({ token, message: (e as Error).message });
      }
    }
  }
  return { weights, errors };
}

/** Average weight per hand class (169 entries, grid order). */
export function toClassWeights(weights: ComboWeights): Float32Array {
  const out = new Float32Array(NUM_HAND_CLASSES);
  for (const h of HAND_CLASSES) {
    let sum = 0;
    for (const c of h.combos) sum += weights[c]!;
    out[h.index] = sum / h.combos.length;
  }
  return out;
}

/** Weighted number of combos in the range. */
export function comboCount(weights: ComboWeights): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += weights[i]!;
  return sum;
}

export const rangePercent = (weights: ComboWeights): number => (comboCount(weights) / NUM_COMBOS) * 100;

const fmtWeight = (w: number): string => (w >= 0.99995 ? '' : `:${Number(w.toFixed(4))}`);

/** Serializes weights into compact standard notation, e.g. "TT+, AKs, A5s-A2s:0.5". */
export function formatRange(weights: ComboWeights): string {
  // Class weight if uniform across its combos, otherwise undefined (emit combos individually).
  const classW: (number | undefined)[] = HAND_CLASSES.map((h) => {
    const w0 = weights[h.combos[0]!]!;
    return h.combos.every((c) => Math.abs(weights[c]! - w0) < 1e-6) ? w0 : undefined;
  });
  const parts: string[] = [];
  const name = (hi: number, lo: number, sfx: string) => RANKS[hi]! + RANKS[lo]! + sfx;

  const emitRuns = (
    items: { w: number | undefined; hi: number; lo: number }[],
    sfx: string,
    topLo: number,
  ) => {
    let i = 0;
    while (i < items.length) {
      const w = items[i]!.w;
      if (!w) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < items.length && items[j + 1]!.w !== undefined && Math.abs(items[j + 1]!.w! - w) < 1e-6) j++;
      const first = items[i]!;
      const lastItem = items[j]!;
      let token: string;
      if (i === j) token = name(first.hi, first.lo, sfx);
      else if (first.lo === topLo) token = name(lastItem.hi, lastItem.lo, sfx) + '+';
      else token = `${name(first.hi, first.lo, sfx)}-${name(lastItem.hi, lastItem.lo, sfx)}`;
      parts.push(token + fmtWeight(w));
      i = j + 1;
    }
  };

  // Pairs, from AA downward. "+" only when the run starts at AA.
  emitRuns(
    Array.from({ length: 13 }, (_, k) => {
      const r = 12 - k;
      return { w: classW[handClassIndexOf(r, r, 'pair')], hi: r, lo: r };
    }),
    '',
    12,
  );
  for (const [kind, sfx] of [['suited', 's'], ['offsuit', 'o']] as const) {
    for (let hi = 12; hi >= 1; hi--) {
      emitRuns(
        Array.from({ length: hi }, (_, k) => {
          const lo = hi - 1 - k;
          return { w: classW[handClassIndexOf(hi, lo, kind)], hi, lo };
        }),
        sfx,
        hi - 1,
      );
    }
  }
  // Non-uniform classes: list individual combos.
  for (const h of HAND_CLASSES) {
    if (classW[h.index] !== undefined) continue;
    for (const c of h.combos) {
      if (weights[c]! > 0) parts.push(comboName(c) + fmtWeight(weights[c]!));
    }
  }
  return parts.join(', ');
}

const comboName = comboToString;
