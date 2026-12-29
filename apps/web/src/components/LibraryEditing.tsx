import { useState } from 'react';
import type { Match } from '@nutsight/core';
import { NEW_MATCH } from '../lib/match';
import { isStarred, toggleStar } from '../lib/queries';
import { useAction } from '../lib/useAction';

/** A heading with a "Rename" button that turns it into a text field. */
export function EditableName({ value, onSave }: { value: string; onSave: (name: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string>();
  const { busy, error, run } = useAction();

  if (draft === undefined)
    return (
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="truncate text-2xl font-semibold" title={value}>
          {value}
        </h1>
        <button
          type="button"
          onClick={() => setDraft(value)}
          className="shrink-0 rounded px-1.5 py-0.5 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-200"
        >
          ✎ Rename
        </button>
      </div>
    );

  const save = () =>
    run(async () => {
      const name = draft.trim();
      if (name && name !== value) await onSave(name);
      setDraft(undefined);
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setDraft(undefined)}
        aria-label="Name"
        className="input w-[28rem] max-w-full text-lg"
      />
      <button type="submit" disabled={busy || !draft.trim()} className="btn-primary">
        Save
      </button>
      <button type="button" onClick={() => setDraft(undefined)} className="btn-secondary">
        Cancel
      </button>
      {error && <span className="text-sm text-red-300">{error}</span>}
    </form>
  );
}

/** Free-text notes, saved when the field loses focus. */
export function NotesEditor({ value, onSave, placeholder }: { value: string; onSave: (notes: string) => Promise<void>; placeholder: string }) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  const { busy, error, run } = useAction();
  // Take over changes saved elsewhere (another tab) unless the user is editing.
  if (value !== synced) {
    setSynced(value);
    if (draft === synced) setDraft(value);
  }
  return (
    <div className="flex flex-col gap-1">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== value && void run(() => onSave(draft))}
        rows={Math.min(8, Math.max(2, draft.split('\n').length))}
        placeholder={placeholder}
        className="input w-full text-sm"
      />
      <span className="text-xs text-slate-500">
        {busy ? 'Saving…' : error ? <span className="text-red-300">{error}</span> : draft !== value ? 'Unsaved — click outside to save' : ''}
      </span>
    </div>
  );
}

/** Select of matches to move hands into, optionally with a "New match…" entry (`NEW_MATCH`). */
export function MatchPicker({
  matches,
  value,
  onChange,
  exclude,
  allowNew = true,
  placeholder,
}: {
  matches: readonly Match[];
  value: string;
  onChange: (v: string) => void;
  exclude?: string;
  allowNew?: boolean;
  placeholder: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="input max-w-xs py-1.5 text-sm">
      <option value="">{placeholder}</option>
      {allowNew && <option value={NEW_MATCH}>New match…</option>}
      {matches
        .filter((m) => m.id !== exclude)
        .map((m) => (
          <option key={m.id} value={m.id}>
            {m.name} ({m.hands.length})
          </option>
        ))}
    </select>
  );
}

/** Star toggle for a hand (stored as a tag). */
export function StarButton({ handId, tags, className = '' }: { handId: string; tags: readonly string[] | undefined; className?: string }) {
  const { busy, run } = useAction();
  const on = isStarred(tags);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        void run(() => toggleStar(handId, tags));
      }}
      aria-pressed={on}
      title={on ? 'Starred — click to unstar' : 'Star this hand to find it again'}
      className={`leading-none ${on ? 'text-amber-300' : 'text-slate-600 hover:text-slate-300'} ${className}`}
    >
      {on ? '★' : '☆'}
    </button>
  );
}
