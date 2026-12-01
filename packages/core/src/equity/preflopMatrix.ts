import { NUM_HAND_CLASSES } from '../cards/combos';
import { PREFLOP_MATRIX_B64, PREFLOP_MATRIX_INFO } from './preflopMatrix.data';

/**
 * 169x169 all-in preflop equity table (row class vs column class, grid indices).
 * Generated offline by `npm run gen:preflop` (Monte Carlo, see PREFLOP_MATRIX_INFO).
 */
let matrix: Float32Array | undefined;

function load(): Float32Array {
  if (matrix) return matrix;
  const bin = atob(PREFLOP_MATRIX_B64);
  const m = new Float32Array(NUM_HAND_CLASSES * NUM_HAND_CLASSES);
  for (let i = 0; i < m.length; i++) {
    const v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    m[i] = v / 65535;
  }
  matrix = m;
  return m;
}

/** Equity of hand class `a` against hand class `b` when all-in preflop. */
export function preflopEquity(a: number, b: number): number {
  return load()[a * NUM_HAND_CLASSES + b]!;
}

/** Full matrix (row-major), e.g. for solvers. */
export const preflopMatrix = (): Float32Array => load();

export const preflopMatrixInfo = PREFLOP_MATRIX_INFO;

/** Encodes a matrix of equities (0..1) for the data file. */
export function encodePreflopMatrix(values: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(0, Math.min(65535, Math.round(values[i]! * 65535)));
    s += String.fromCharCode(v & 0xff, v >> 8);
  }
  return btoa(s);
}
