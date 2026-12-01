import { useCallback, useSyncExternalStore } from 'react';

export type AmountUnit = 'bb' | 'money';

const KEY = 'nutsight.unit';
const listeners = new Set<() => void>();

export function useAmountUnit(): [AmountUnit, (u: AmountUnit) => void] {
  const unit = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => (localStorage.getItem(KEY) as AmountUnit | null) ?? 'bb',
  );
  const set = useCallback((u: AmountUnit) => {
    localStorage.setItem(KEY, u);
    listeners.forEach((l) => l());
  }, []);
  return [unit, set];
}

const SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£' };

/** Formats an amount either in big blinds or in the table's currency / chips. */
export function formatAmount(
  amount: number,
  unit: AmountUnit,
  bb: number,
  opts: { currency?: string; tournament?: boolean; signed?: boolean } = {},
): string {
  const sign = opts.signed && amount > 0 ? '+' : '';
  if (unit === 'bb') return `${sign}${Number((amount / bb).toFixed(2))} BB`;
  if (opts.tournament) return `${sign}${Math.round(amount).toLocaleString()}`;
  const sym = SYMBOLS[opts.currency ?? 'USD'] ?? '';
  const neg = amount < 0 ? '-' : sign;
  return `${neg}${sym}${Math.abs(amount).toFixed(2)}`;
}
