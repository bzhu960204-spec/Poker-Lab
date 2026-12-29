import { MATCH_FILTERS, type MatchFilter } from '../lib/match';

/** Which hands of a match to step through: all, saw a flop, or key hands. */
export function FilterSelect({ value, onChange }: { value: MatchFilter; onChange: (v: MatchFilter) => void }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as MatchFilter)}
      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm"
      title="Which hands to step through"
    >
      {MATCH_FILTERS.map((f) => (
        <option key={f.value} value={f.value} title={f.title}>
          {f.label}
        </option>
      ))}
    </select>
  );
}
