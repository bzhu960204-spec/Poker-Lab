import { buildHand, validateHand } from './derive';
import { convertPhhHand, looksLikePhh, splitPhh } from './phh';
import { detectDialect, parseStarsLikeHand, splitStarsLike } from './starsLike';
import { type Hand, ohhHandSchema } from './types';

export type DetectedFormat = 'pokerstars' | 'ggpoker' | 'ohh' | 'phh' | 'study-json' | 'unknown';

export interface ImportFailure {
  /** Index of the hand within the file, or -1 for file-level errors. */
  index: number;
  gameNumber?: string;
  message: string;
  snippet?: string;
}

export interface ImportResult {
  format: DetectedFormat;
  hands: Hand[];
  failures: ImportFailure[];
}

export interface ImportOptions {
  importedAt?: string;
  keepRawText?: boolean;
}

export function detectFormat(text: string): DetectedFormat {
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  // Before the JSON check: `.phhs` files start with a `[1]` table header.
  if (looksLikePhh(trimmed)) return 'phh';
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    // Cheap sniffing; full validation happens during import.
    if (/"ohh"\s*:/.test(trimmed.slice(0, 2000)) || /"spec_version"\s*:/.test(trimmed.slice(0, 5000))) return 'ohh';
    if (/"kind"\s*:/.test(trimmed.slice(0, 2000))) return 'study-json';
    return 'unknown';
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  return detectDialect(firstLine) ?? 'unknown';
}

/** Splits OHH storage format: JSON objects separated by blank lines; also accepts arrays / single objects. */
function parseJsonObjects(text: string): unknown[] {
  const t = text.replace(/^\uFEFF/, '').trim();
  try {
    const v = JSON.parse(t);
    return Array.isArray(v) ? v : [v];
  } catch {
    return t
      .split(/\r?\n\s*\r?\n/)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => JSON.parse(chunk));
  }
}

export function importOhhText(text: string, opts: ImportOptions = {}): ImportResult {
  const result: ImportResult = { format: 'ohh', hands: [], failures: [] };
  let objects: unknown[];
  try {
    objects = parseJsonObjects(text);
  } catch (e) {
    result.failures.push({ index: -1, message: `Invalid JSON: ${(e as Error).message}` });
    return result;
  }
  objects.forEach((obj, index) => {
    const raw = obj && typeof obj === 'object' && 'ohh' in obj ? (obj as { ohh: unknown }).ohh : obj;
    const parsed = ohhHandSchema.safeParse(raw);
    if (!parsed.success) {
      result.failures.push({
        index,
        gameNumber: (raw as { game_number?: string })?.game_number,
        message: parsed.error.issues
          .slice(0, 5)
          .map((iss) => `${iss.path.join('.')}: ${iss.message}`)
          .join('; '),
      });
      return;
    }
    const warnings = validateHand(parsed.data);
    result.hands.push(
      buildHand(parsed.data, {
        sourceFormat: 'ohh',
        importedAt: opts.importedAt ?? new Date().toISOString(),
        tags: [],
        ...(warnings.length ? { warnings } : {}),
      }),
    );
  });
  return result;
}

export function importStarsLikeText(text: string, opts: ImportOptions = {}): ImportResult {
  const chunks = splitStarsLike(text);
  const format = (detectDialect(chunks[0]?.split('\n', 1)[0] ?? '') ?? 'unknown') as DetectedFormat;
  const result: ImportResult = { format, hands: [], failures: [] };
  chunks.forEach((chunk, index) => {
    try {
      result.hands.push(parseStarsLikeHand(chunk, opts));
    } catch (e) {
      const header = chunk.split('\n', 1)[0] ?? '';
      result.failures.push({
        index,
        gameNumber: /#([A-Za-z]*\d+)/.exec(header)?.[1],
        message: (e as Error).message,
        snippet: chunk.slice(0, 300),
      });
    }
  });
  return result;
}

/** Imports a `.phh` (one hand) or `.phhs` (numbered tables, many hands) TOML document. */
export function importPhhText(text: string, opts: ImportOptions = {}): ImportResult {
  const result: ImportResult = { format: 'phh', hands: [], failures: [] };
  let entries: ReturnType<typeof splitPhh>;
  try {
    entries = splitPhh(text);
  } catch (e) {
    result.failures.push({ index: -1, message: `Invalid PHH/TOML: ${(e as Error).message}` });
    return result;
  }
  const single = entries.length === 1 && entries[0]!.key === undefined;
  entries.forEach(({ key, record }, index) => {
    try {
      result.hands.push(
        convertPhhHand(record, {
          importedAt: opts.importedAt,
          keepRawText: opts.keepRawText,
          ...(single ? { rawText: text } : {}),
        }),
      );
    } catch (e) {
      result.failures.push({
        index,
        gameNumber: record.hand !== undefined ? String(record.hand) : key,
        message: (e as Error).message,
      });
    }
  });
  return result;
}

/** Imports any supported hand-history text (auto-detected). */
export function importHandHistoryText(text: string, opts: ImportOptions = {}): ImportResult {
  const format = detectFormat(text);
  switch (format) {
    case 'pokerstars':
    case 'ggpoker':
      return importStarsLikeText(text, opts);
    case 'ohh':
      return importOhhText(text, opts);
    case 'phh':
      return importPhhText(text, opts);
    default:
      return {
        format,
        hands: [],
        failures: [
          {
            index: -1,
            message:
              format === 'study-json'
                ? 'This is a study-data file (charts/quizzes); import it from the Ranges page.'
                : 'Unrecognized format. Supported: PokerStars / GGPoker text, Open Hand History (.ohh / JSON), Poker Hand History (.phh / .phhs).',
          },
        ],
      };
  }
}

/** Serializes hands to the OHH storage format (objects separated by a blank line). */
export function exportOhh(hands: readonly Hand[]): string {
  return hands.map((h) => JSON.stringify({ ohh: h.ohh })).join('\n\n') + '\n';
}
