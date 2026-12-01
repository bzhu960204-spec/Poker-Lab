import { COMBO_TO_CLASS, HAND_CLASSES, NUM_COMBOS, comboToString, handClassByName, parseCombo } from '../cards/combos';
import { type ComboWeights, formatRange, parseRange } from '../range/range';
import {
  type BaseAction,
  type CellStrategy,
  type ChartAction,
  type ChartContext,
  type ChartInput,
  type RangeChart,
  baseActionOf,
  chartInputSchema,
  chartLibrarySchema,
} from './types';

const PALETTE: Record<BaseAction, string[]> = {
  raise: ['#e5484d', '#f76b15', '#c2185b', '#ff8a80'],
  allin: ['#7f1d1d', '#991b1b'],
  call: ['#30a46c', '#5bb98b', '#0d9488'],
  limp: ['#8e4ec6', '#a78bfa'],
  check: ['#3e63dd', '#60a5fa'],
  fold: ['#334155'],
};

export const FOLD_COLOR = '#1e293b';

export function defaultActionLabel(key: string): string {
  const [base, size] = key.split(':');
  const name = base === 'allin' ? 'All-in' : base![0]!.toUpperCase() + base!.slice(1);
  return size ? `${name} ${size}` : name;
}

/** Fills missing labels/colors, giving each action of the same base type a distinct shade. */
export function withActionDefaults(actions: { key: string; label?: string; color?: string }[]): ChartAction[] {
  const used: Partial<Record<BaseAction, number>> = {};
  return actions.map((a) => {
    const base = baseActionOf(a.key);
    const n = used[base] ?? 0;
    used[base] = n + 1;
    const shades = PALETTE[base];
    return { key: a.key, label: a.label ?? defaultActionLabel(a.key), color: a.color ?? shades[n % shades.length]! };
  });
}

const toFreq = (v: number) => (v > 1 ? v / 100 : v);
const round4 = (v: number) => Math.round(v * 10000) / 10000;

function cleanStrategy(s: CellStrategy): CellStrategy {
  const out: CellStrategy = {};
  for (const [k, v] of Object.entries(s)) {
    const f = round4(toFreq(v));
    if (f > 0 && baseActionOf(k) !== 'fold') out[k] = f;
  }
  return out;
}

const sameStrategy = (a: CellStrategy, b: CellStrategy) => {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) < 1e-4);
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'chart';

/** Per-combo strategy matrix: one strategy per combo index. */
type ComboMatrix = CellStrategy[];

function matrixToChartCells(matrix: ComboMatrix): Pick<RangeChart, 'cells' | 'combos'> {
  const cells: Record<string, CellStrategy> = {};
  const combos: Record<string, CellStrategy> = {};
  for (const h of HAND_CLASSES) {
    const first = matrix[h.combos[0]!]!;
    if (h.combos.every((c) => sameStrategy(matrix[c]!, first))) {
      if (Object.keys(first).length) cells[h.name] = first;
    } else {
      for (const c of h.combos) if (Object.keys(matrix[c]!).length) combos[comboToString(c)] = matrix[c]!;
    }
  }
  return Object.keys(combos).length ? { cells, combos } : { cells };
}

function chartToMatrix(chart: Pick<RangeChart, 'cells' | 'combos'>): ComboMatrix {
  const matrix: ComboMatrix = Array.from({ length: NUM_COMBOS }, () => ({}));
  for (const [name, s] of Object.entries(chart.cells)) {
    const h = handClassByName(name);
    if (h) for (const c of h.combos) matrix[c] = { ...s };
  }
  for (const [combo, s] of Object.entries(chart.combos ?? {})) matrix[parseCombo(combo)] = { ...s };
  return matrix;
}

export interface NormalizeResult {
  chart: RangeChart;
  warnings: string[];
}

/** Converts an import-format chart into the normalized stored form. */
export function normalizeChart(input: ChartInput, opts: { library?: string; now?: string } = {}): NormalizeResult {
  const parsed = chartInputSchema.parse(input);
  const warnings: string[] = [];
  const declared = new Set(parsed.actions.map((a) => a.key));
  const extraKeys = new Set<string>();
  const noteKey = (k: string) => {
    if (!declared.has(k) && baseActionOf(k) !== 'fold') extraKeys.add(k);
  };

  const matrix: ComboMatrix = Array.from({ length: NUM_COMBOS }, () => ({}));

  for (const [key, text] of Object.entries(parsed.rangeText ?? {})) {
    noteKey(key);
    if (baseActionOf(key) === 'fold') continue;
    const { weights, errors } = parseRange(text);
    for (const e of errors) warnings.push(`rangeText["${key}"]: "${e.token}" — ${e.message}`);
    for (let c = 0; c < NUM_COMBOS; c++) if (weights[c]! > 0) matrix[c]![key] = weights[c]!;
  }
  for (const [name, strat] of Object.entries(parsed.cells ?? {})) {
    const h = handClassByName(name);
    if (!h) {
      warnings.push(`cells: unknown hand class "${name}" (use e.g. "AA", "AKs", "AKo")`);
      continue;
    }
    Object.keys(strat).forEach(noteKey);
    for (const c of h.combos) matrix[c] = cleanStrategy(strat);
  }
  for (const [combo, strat] of Object.entries(parsed.combos ?? {})) {
    try {
      Object.keys(strat).forEach(noteKey);
      matrix[parseCombo(combo)] = cleanStrategy(strat);
    } catch {
      warnings.push(`combos: invalid combo "${combo}" (use e.g. "AhKh")`);
    }
  }

  const overfull = new Set<string>();
  for (let c = 0; c < NUM_COMBOS; c++) {
    const s = cleanStrategy(matrix[c]!);
    const sum = Object.values(s).reduce((a, b) => a + b, 0);
    if (sum > 1 + 1e-3) {
      for (const k of Object.keys(s)) s[k] = round4(s[k]! / sum);
      overfull.add(HAND_CLASSES[COMBO_TO_CLASS[c]!]!.name);
    }
    matrix[c] = s;
  }
  if (overfull.size) warnings.push(`Frequencies above 100% were scaled down for: ${[...overfull].join(', ')}`);
  if (extraKeys.size) warnings.push(`Actions used but not declared were added: ${[...extraKeys].join(', ')}`);

  const actions = withActionDefaults([
    ...parsed.actions.filter((a) => baseActionOf(a.key) !== 'fold'),
    ...[...extraKeys].map((key) => ({ key })),
  ]);

  const chart: RangeChart = {
    id: `${opts.library ? slug(opts.library) : 'user'}:${parsed.id ?? slug(parsed.name)}`,
    name: parsed.name,
    ...(opts.library ? { library: opts.library } : {}),
    ...(parsed.source ? { source: parsed.source } : {}),
    tags: parsed.tags,
    ...(parsed.notes ? { notes: parsed.notes } : {}),
    context: parsed.context,
    actions,
    ...matrixToChartCells(matrix),
    updatedAt: opts.now ?? new Date().toISOString(),
  };
  return { chart, warnings };
}

/** Strategy for a single combo (combo override, else its class cell). */
export function comboStrategy(chart: Pick<RangeChart, 'cells' | 'combos'>, combo: number): CellStrategy {
  const key = comboToString(combo);
  if (chart.combos?.[key]) return chart.combos[key]!;
  return chart.cells[HAND_CLASSES[COMBO_TO_CLASS[combo]!]!.name] ?? {};
}

/** Average strategy across a class's combos (exact cell when uniform). */
export function classStrategy(chart: Pick<RangeChart, 'cells' | 'combos'>, classIndex: number): CellStrategy {
  const h = HAND_CLASSES[classIndex]!;
  if (!chart.combos || !h.combos.some((c) => chart.combos![comboToString(c)])) return chart.cells[h.name] ?? {};
  const sum: CellStrategy = {};
  for (const c of h.combos) for (const [k, v] of Object.entries(comboStrategy(chart, c))) sum[k] = (sum[k] ?? 0) + v;
  for (const k of Object.keys(sum)) sum[k] = sum[k]! / h.combos.length;
  return sum;
}

/** Weight of one action for every combo. */
export function actionWeights(chart: Pick<RangeChart, 'cells' | 'combos'>, key: string): ComboWeights {
  const w = new Float32Array(NUM_COMBOS);
  const matrix = chartToMatrix(chart);
  for (let c = 0; c < NUM_COMBOS; c++) w[c] = matrix[c]![key] ?? 0;
  return w;
}

export interface ActionStat {
  key: string;
  label: string;
  color: string;
  combos: number;
  percent: number;
}

/** Weighted combos and % of all hands per action, plus the implicit fold. */
export function chartStats(chart: RangeChart): ActionStat[] {
  const matrix = chartToMatrix(chart);
  const totals = new Map<string, number>();
  for (const s of matrix) for (const [k, v] of Object.entries(s)) totals.set(k, (totals.get(k) ?? 0) + v);
  const stats = chart.actions.map((a) => {
    const combos = totals.get(a.key) ?? 0;
    return { ...a, combos, percent: (combos / NUM_COMBOS) * 100 };
  });
  const played = stats.reduce((t, s) => t + s.combos, 0);
  stats.push({
    key: 'fold',
    label: 'Fold',
    color: FOLD_COLOR,
    combos: NUM_COMBOS - played,
    percent: ((NUM_COMBOS - played) / NUM_COMBOS) * 100,
  });
  return stats;
}

/**
 * Sets one action's frequency in a hand class. Other actions are scaled
 * proportionally so the total never exceeds 100%. Clears combo overrides for the class.
 */
export function paintClass<T extends Pick<RangeChart, 'cells' | 'combos'>>(
  chart: T,
  className: string,
  actionKey: string,
  freq: number,
): T {
  const h = handClassByName(className);
  if (!h) return chart;
  const current = { ...classStrategy(chart, h.index) };
  const f = Math.max(0, Math.min(1, freq));
  if (baseActionOf(actionKey) === 'fold') {
    // Painting fold = remove everything (or the given share).
    for (const k of Object.keys(current)) current[k] = current[k]! * (1 - f);
  } else {
    delete current[actionKey];
    const others = Object.values(current).reduce((a, b) => a + b, 0);
    const room = 1 - f;
    if (others > room && others > 0) for (const k of Object.keys(current)) current[k] = (current[k]! * room) / others;
    if (f > 0) current[actionKey] = f;
  }
  const cells = { ...chart.cells };
  const cleaned = cleanStrategy(current);
  if (Object.keys(cleaned).length) cells[h.name] = cleaned;
  else delete cells[h.name];
  let combos = chart.combos;
  if (combos) {
    combos = { ...combos };
    for (const c of h.combos) delete combos[comboToString(c)];
    if (!Object.keys(combos).length) combos = undefined;
  }
  const next = { ...chart, cells };
  if (combos) next.combos = combos;
  else delete next.combos;
  return next;
}

/** Replaces an action's range from standard range text (used by the per-action text boxes). */
export function setActionRangeText<T extends Pick<RangeChart, 'cells' | 'combos'>>(
  chart: T,
  actionKey: string,
  text: string,
): { chart: T; errors: string[] } {
  const { weights, errors } = parseRange(text);
  const matrix = chartToMatrix(chart);
  for (let c = 0; c < NUM_COMBOS; c++) {
    const s = { ...matrix[c]! };
    delete s[actionKey];
    const others = Object.values(s).reduce((a, b) => a + b, 0);
    const w = Math.min(weights[c]!, Math.max(0, 1 - others));
    if (w > 0) s[actionKey] = round4(w);
    matrix[c] = s;
  }
  const { cells, combos } = matrixToChartCells(matrix);
  const next = { ...chart, cells };
  if (combos) next.combos = combos;
  else delete next.combos;
  return { chart: next, errors: errors.map((e) => `"${e.token}": ${e.message}`) };
}

/** Compact range text for one action. */
export const actionRangeText = (chart: Pick<RangeChart, 'cells' | 'combos'>, key: string): string =>
  formatRange(actionWeights(chart, key));

/** Converts a stored chart back into the import format (compact range text per action). */
export function chartToInput(chart: RangeChart): ChartInput {
  const rangeText: Record<string, string> = {};
  for (const a of chart.actions) {
    const t = actionRangeText(chart, a.key);
    if (t) rangeText[a.key] = t;
  }
  return {
    id: chart.id.includes(':') ? chart.id.slice(chart.id.indexOf(':') + 1) : chart.id,
    name: chart.name,
    ...(chart.source ? { source: chart.source } : {}),
    tags: chart.tags,
    ...(chart.notes ? { notes: chart.notes } : {}),
    context: chart.context,
    actions: chart.actions.map(({ key, label, color }) => ({ key, label, color })),
    rangeText,
  };
}

export function exportChartLibrary(name: string, charts: RangeChart[], source?: string): string {
  return JSON.stringify(
    { kind: 'chart-library', version: 1, name, ...(source ? { source } : {}), charts: charts.map(chartToInput) },
    null,
    2,
  );
}

export type ChartScenario = 'RFI' | 'vs-limp' | 'vs-RFI' | 'vs-3bet' | 'vs-4bet+';

export function chartScenario(ctx: Pick<ChartContext, 'preflopLine'>): ChartScenario {
  const raises = ctx.preflopLine.filter((a) => /:(raise|allin)/.test(a)).length;
  if (raises === 0) return ctx.preflopLine.length ? 'vs-limp' : 'RFI';
  return raises === 1 ? 'vs-RFI' : raises === 2 ? 'vs-3bet' : 'vs-4bet+';
}

export function stackLabel(ctx: Pick<ChartContext, 'effectiveStackBB'>): string {
  const s = ctx.effectiveStackBB;
  return Array.isArray(s) ? `${s[0]}–${s[1]}bb` : `${s}bb`;
}

export interface StudyImportResult {
  kind?: string;
  libraryName?: string;
  charts: RangeChart[];
  warnings: string[];
  errors: string[];
}

/** Parses a study-data JSON file (currently: kind = "chart-library"). */
export function importStudyJson(text: string, opts: { now?: string } = {}): StudyImportResult {
  const result: StudyImportResult = { charts: [], warnings: [], errors: [] };
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    result.errors.push(`Invalid JSON: ${(e as Error).message}`);
    return result;
  }
  result.kind = (data as { kind?: string })?.kind;
  if (result.kind !== 'chart-library') {
    result.errors.push(`Unsupported kind "${result.kind ?? '(missing)'}". Expected "chart-library".`);
    return result;
  }
  const parsed = chartLibrarySchema.safeParse(data);
  if (!parsed.success) {
    result.errors.push(
      ...parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
    return result;
  }
  result.libraryName = parsed.data.name;
  const ids = new Set<string>();
  parsed.data.charts.forEach((input, i) => {
    const { chart, warnings } = normalizeChart(
      { ...input, source: input.source ?? parsed.data.source },
      { library: parsed.data.name, now: opts.now },
    );
    if (ids.has(chart.id)) chart.id = `${chart.id}-${i + 1}`;
    ids.add(chart.id);
    result.charts.push(chart);
    result.warnings.push(...warnings.map((w) => `${chart.name}: ${w}`));
  });
  return result;
}
