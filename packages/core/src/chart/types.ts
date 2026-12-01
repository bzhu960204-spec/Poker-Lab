import { z } from 'zod';
import { POSITIONS } from '../hh/types';

/**
 * Range charts ("MPT / GTO Wizard style"): each of the 169 hand classes holds a
 * mixed strategy — a frequency per action. Unlisted frequency is an implicit fold.
 *
 * Action keys start with a base action, optionally followed by a sizing:
 *   fold | check | call | limp | raise | allin, e.g. "raise:2.5bb", "raise:3x", "allin"
 */

export const BASE_ACTIONS = ['fold', 'check', 'call', 'limp', 'raise', 'allin'] as const;
export type BaseAction = (typeof BASE_ACTIONS)[number];

export const actionKeySchema = z
  .string()
  .regex(
    /^(fold|check|call|limp|raise|allin)(:[^\s,]+)?$/,
    'Action key must be fold|check|call|limp|raise|allin, optionally followed by ":<size>" (e.g. "raise:2.5bb")',
  )
  .describe('Action key: fold|check|call|limp|raise|allin with optional sizing suffix, e.g. "raise:2.5bb", "raise:3x", "allin".');

export const baseActionOf = (key: string): BaseAction => key.split(':')[0] as BaseAction;

/** Frequencies per action key: 0..1, or 0..100 (values above 1 are read as percentages). */
export const cellStrategySchema = z.record(actionKeySchema, z.number().min(0).max(100));
export type CellStrategy = Record<string, number>;

export const chartActionSchema = z.object({
  key: actionKeySchema,
  label: z.string().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #RRGGBB')
    .optional(),
});
export interface ChartAction {
  key: string;
  label: string;
  color: string;
}

const positionSchema = z.enum(POSITIONS);

export const chartContextSchema = z.object({
  gameType: z.enum(['cash', 'mtt', 'sng', 'spin']).default('cash'),
  tableSize: z.number().int().min(2).max(10).default(6),
  /** Effective stack in big blinds; a [min, max] pair for charts that cover a stack range. */
  effectiveStackBB: z
    .union([z.number().positive(), z.tuple([z.number().positive(), z.number().positive()])])
    .default(100)
    .describe('Effective stack in big blinds, or [min, max] for a stack range.'),
  anteBB: z.number().min(0).optional().describe('Ante per player in big blinds (e.g. 0.125).'),
  heroPosition: positionSchema.describe('Position of the player whose decision this chart describes.'),
  villainPosition: positionSchema.optional().describe('Main opponent position, if the chart is vs a specific seat.'),
  /**
   * Preflop actions before hero's decision, folds omitted:
   *   []                         -> hero is first in (RFI)
   *   ["CO:raise"]               -> hero faces a CO open
   *   ["CO:raise", "BTN:raise"]  -> hero (e.g. BB) faces an open and a 3-bet
   */
  preflopLine: z
    .array(
      z
        .string()
        .regex(
          /^(UTG|UTG1|UTG2|UTG3|LJ|HJ|CO|BTN|SB|BB):(call|limp|raise|allin)(:[^\s,]+)?$/,
          'Use "POS:action", e.g. "CO:raise"',
        ),
    )
    .default([])
    .describe(
      'Preflop actions before hero acts, folds omitted, as "POS:action[:size]". [] = hero is first in (RFI); ["CO:raise"] = hero faces a CO open; ["CO:raise","BTN:raise"] = hero faces open + 3-bet.',
    ),
  icm: z.boolean().optional().describe('True if the chart accounts for ICM (tournament payout pressure).'),
});
export type ChartContext = z.infer<typeof chartContextSchema>;

/** Chart as written in import files (by humans or AI). */
export const chartInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  source: z.string().optional(),
  tags: z.array(z.string()).default([]),
  notes: z.string().optional(),
  context: chartContextSchema,
  actions: z
    .array(chartActionSchema)
    .min(1)
    .describe('Legend of non-fold actions in display order. Fold is implicit (= 1 - sum of frequencies).'),
  /** Standard range text per action key, e.g. { "raise:2.5bb": "22+, A2s+, KTs+" } */
  rangeText: z
    .record(actionKeySchema, z.string())
    .optional()
    .describe(
      'Range per action in standard notation: "AA", "AKs", "AKo", "TT+", "A5s-A2s", "ATs+", "AhKh"; weights as "AKs:0.5" or "AKs:50%". A hand in two actions must have frequencies summing to <= 1.',
    ),
  /** Per hand-class overrides. Replaces the whole cell. */
  cells: z
    .record(z.string(), cellStrategySchema)
    .optional()
    .describe('Per hand-class overrides that replace the whole cell, e.g. { "A5o": { "raise:2.5bb": 0.5, "call": 0.25 } }.'),
  /** Per combo overrides. Replaces the whole combo. */
  combos: z
    .record(z.string(), cellStrategySchema)
    .optional()
    .describe('Per combo overrides, e.g. { "AhKh": { "allin": 1 } }. Rarely needed.'),
});
export type ChartInput = z.input<typeof chartInputSchema>;

export const chartLibrarySchema = z.object({
  kind: z.literal('chart-library'),
  version: z.literal(1).default(1),
  name: z.string().min(1),
  source: z.string().optional(),
  description: z.string().optional(),
  charts: z.array(chartInputSchema).min(1),
});
export type ChartLibraryInput = z.input<typeof chartLibrarySchema>;

/** Normalized chart as stored by the app. */
export interface RangeChart {
  id: string;
  name: string;
  library?: string;
  source?: string;
  tags: string[];
  notes?: string;
  context: ChartContext;
  actions: ChartAction[];
  /** Strategy per hand-class name ("AKs"), only for classes with non-zero frequencies. */
  cells: Record<string, CellStrategy>;
  /** Combo overrides ("AhKh") when a class is not played uniformly. */
  combos?: Record<string, CellStrategy>;
  updatedAt: string;
}
