import { z } from 'zod';

/**
 * Open Hand History (OHH) v1 model — https://hh-specs.handhistory.org/
 * Schemas are "loose" so unknown/extra fields from other tools survive a round-trip.
 *
 * NOTE on action amounts (per spec): `amount` is the chips put in by THIS action,
 * not the "raise to" total. E.g. bet 2, then raise to 20 => raise amount = 18.
 */

export const OHH_SPEC_VERSION = '1.4.9';

export const ACTION_TYPES = [
  'Dealt Cards',
  'Mucks Cards',
  'Shows Cards',
  'Post Ante',
  'Post SB',
  'Post BB',
  'Straddle',
  'Post Dead',
  'Post Extra Blind',
  'Fold',
  'Check',
  'Bet',
  'Raise',
  'Call',
  'Added Chips',
  'Sits Down',
  'Stands Up',
  'Add to Pot',
  'Player Adjustment',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const STREETS = ['Preflop', 'Flop', 'Turn', 'River', 'Showdown'] as const;
export type Street = (typeof STREETS)[number];

export const ohhPlayerSchema = z.looseObject({
  id: z.number().int(),
  seat: z.number().int(),
  name: z.string(),
  display: z.string().optional(),
  starting_stack: z.number(),
  player_bounty: z.number().optional(),
  is_sitting_out: z.boolean().optional(),
});

export const ohhActionSchema = z.looseObject({
  action_number: z.number().int(),
  player_id: z.number().int().nullish(),
  action: z.enum(ACTION_TYPES),
  amount: z.number().nullish(),
  is_allin: z.boolean().optional(),
  cards: z.array(z.string()).optional(),
});

export const ohhRoundSchema = z.looseObject({
  id: z.number().int(),
  street: z.enum(STREETS),
  cards: z.array(z.string()).optional(),
  actions: z.array(ohhActionSchema),
});

export const ohhPlayerWinSchema = z.looseObject({
  player_id: z.number().int(),
  win_amount: z.number(),
  cashout_amount: z.number().optional(),
  cashout_fee: z.number().optional(),
  bonus_amount: z.number().optional(),
  contributed_rake: z.number().optional(),
});

export const ohhPotSchema = z.looseObject({
  number: z.number().int(),
  amount: z.number(),
  rake: z.number().optional(),
  jackpot: z.number().optional(),
  player_wins: z.array(ohhPlayerWinSchema),
});

export const ohhTournamentInfoSchema = z.looseObject({
  tournament_number: z.string().optional(),
  name: z.string().optional(),
  start_date_utc: z.string().optional(),
  currency: z.string().optional(),
  buyin_amount: z.number().optional(),
  fee_amount: z.number().optional(),
  bounty_fee_amount: z.number().optional(),
  initial_stack: z.number().optional(),
  type: z.string().optional(),
  flags: z.array(z.string()).optional(),
});

export const ohhHandSchema = z.looseObject({
  spec_version: z.string(),
  site_name: z.string(),
  network_name: z.string().optional(),
  internal_version: z.string().optional(),
  tournament: z.boolean().default(false),
  tournament_info: ohhTournamentInfoSchema.optional(),
  game_number: z.coerce.string(),
  start_date_utc: z.string(),
  table_name: z.string().optional(),
  game_type: z.string(),
  bet_limit: z.looseObject({
    bet_type: z.string(),
    bet_cap: z.number().optional(),
  }),
  table_size: z.number().int(),
  currency: z.string().optional(),
  dealer_seat: z.number().int(),
  small_blind_amount: z.number(),
  big_blind_amount: z.number(),
  ante_amount: z.number().default(0),
  hero_player_id: z.number().int().nullish(),
  flags: z.array(z.string()).optional(),
  players: z.array(ohhPlayerSchema),
  rounds: z.array(ohhRoundSchema),
  pots: z.array(ohhPotSchema),
});

/** File-level wrapper as defined by the spec: { "ohh": { ...hand } } */
export const ohhWrapperSchema = z.object({ ohh: ohhHandSchema });

export type OhhPlayer = z.infer<typeof ohhPlayerSchema>;
export type OhhAction = z.infer<typeof ohhActionSchema>;
export type OhhRound = z.infer<typeof ohhRoundSchema>;
export type OhhPot = z.infer<typeof ohhPotSchema>;
export type OhhPlayerWin = z.infer<typeof ohhPlayerWinSchema>;
export type OhhHand = z.infer<typeof ohhHandSchema>;

export const POSITIONS = ['UTG', 'UTG1', 'UTG2', 'UTG3', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'] as const;
export type Position = (typeof POSITIONS)[number];

export type SourceFormat = 'pokerstars' | 'ggpoker' | 'ohh' | 'phh' | 'manual';

export type PreflopScenario = 'RFI' | 'vs-limp' | 'vs-RFI' | 'vs-3bet' | 'vs-4bet+' | 'walk';
export type PotType = 'limped' | 'SRP' | '3bet' | '4bet+' | 'walk';

/** App-level extensions stored next to the spec-compliant OHH object. */
export interface HandExt {
  sourceFormat: SourceFormat;
  rawText?: string;
  importedAt: string;
  tags: string[];
  notes?: string;
  /** Stored match the hand belongs to (see `MatchRecord`). */
  matchId?: string;
  /** The source has no date: `start_date_utc` is the import time (keeps the order) and is not shown. */
  dateUnknown?: boolean;
  /** All boards when the pot was run more than once (each a full 5-card board). */
  boards?: string[][];
  runItTwice?: boolean;
  /** Non-fatal parser warnings (unrecognized lines, consistency mismatches...). */
  warnings?: string[];
  // ---- derived, cached for queries ----
  heroPosition?: Position;
  heroCards?: [string, string];
  heroNet?: number;
  heroNetBB?: number;
  effectiveStackBB?: number;
  preflopScenario?: PreflopScenario;
  potType?: PotType;
  sawFlop?: boolean;
  wentToShowdown?: boolean;
  playersDealt?: number;
}

export interface Hand {
  /** `${site_name}:${game_number}` */
  id: string;
  ohh: OhhHand;
  ext: HandExt;
}

export const handId = (ohh: Pick<OhhHand, 'site_name' | 'game_number'>): string =>
  `${ohh.site_name}:${ohh.game_number}`;

/**
 * Whether the hand's date is a stand-in (PHH without a date). Hands imported before the flag
 * existed are recognized by carrying the exact import time (real PHH dates have no milliseconds).
 */
export const isDateUnknown = (h: Pick<Hand, 'ohh' | 'ext'>): boolean =>
  !!h.ext.dateUnknown || (h.ext.sourceFormat === 'phh' && h.ohh.start_date_utc === h.ext.importedAt);
