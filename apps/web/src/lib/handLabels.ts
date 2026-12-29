import { type Hand, isDateUnknown } from '@nutsight/core';

/** Date and time of a hand, or "date unknown" when the source had none. */
export const handDateLabel = (h: Hand) => (isDateUnknown(h) ? 'date unknown' : new Date(h.ohh.start_date_utc).toLocaleString());

export function gameLabel(h: Hand): string {
  const { ohh } = h;
  if (ohh.tournament) {
    const blinds = `${ohh.small_blind_amount.toLocaleString()}/${ohh.big_blind_amount.toLocaleString()}`;
    const t = ohh.tournament_info;
    return `${t?.name ?? `T#${t?.tournament_number ?? '?'}`} · ${blinds}`;
  }
  return `${sym(ohh.currency)}${ohh.small_blind_amount.toFixed(2)}/${sym(ohh.currency)}${ohh.big_blind_amount.toFixed(2)} · ${ohh.table_size}-max`;
}

const sym = (currency?: string) => (currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$');
