import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  type ChartContext,
  type RangeChart,
  HAND_CLASSES,
  POSITIONS,
  actionKeySchema,
  actionRangeText,
  chartStats,
  classStrategy,
  paintClass,
  setActionRangeText,
  withActionDefaults,
} from '@nutsight/core';
import { StrategyGrid } from './StrategyGrid';

const FREQS = [1, 0.75, 0.5, 0.25];
const FOLD_BRUSH = 'fold';

interface History {
  past: RangeChart[];
  present: RangeChart;
  future: RangeChart[];
}

interface ChartEditorProps {
  chart: RangeChart;
  onSave: (chart: RangeChart) => void | Promise<void>;
  onDelete: () => void;
  onDuplicate: (chart: RangeChart) => void;
  onExport: (chart: RangeChart) => void;
}

export function ChartEditor({ chart, onSave, onDelete, onDuplicate, onExport }: ChartEditorProps) {
  const [h, setH] = useState<History>({ past: [], present: chart, future: [] });
  const draft = h.present;
  const dirty = draft !== chart;
  const [brush, setBrush] = useState<string>(chart.actions[0]?.key ?? FOLD_BRUSH);
  const [freq, setFreq] = useState(1);
  const [hover, setHover] = useState<number | null>(null);

  const update = useCallback((fn: (c: RangeChart) => RangeChart) => {
    setH((s) => ({ past: [...s.past.slice(-99), s.present], present: fn(s.present), future: [] }));
  }, []);
  const undo = useCallback(
    () => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past.at(-1)!, future: [s.present, ...s.future] } : s)),
    [],
  );
  const redo = useCallback(
    () => setH((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0]!, future: s.future.slice(1) } : s)),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'z' && !e.shiftKey) undo();
      else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) redo();
      else if (e.key === 's') void onSave(draft);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, onSave, draft]);

  const stats = useMemo(() => chartStats(draft), [draft]);
  const strategies = useMemo(() => HAND_CLASSES.map((c) => classStrategy(draft, c.index)), [draft]);
  const setCtx = (patch: Partial<ChartContext>) => update((c) => ({ ...c, context: { ...c.context, ...patch } }));

  const paint = (classIndex: number, erase: boolean) => {
    const name = HAND_CLASSES[classIndex]!.name;
    update((c) =>
      brush === FOLD_BRUSH
        ? paintClass(c, name, 'fold', erase ? 0 : freq)
        : paintClass(c, name, brush, erase ? 0 : freq),
    );
  };
  const isPainted = (classIndex: number) => {
    const s = strategies[classIndex]!;
    if (brush === FOLD_BRUSH) return Object.keys(s).length === 0;
    return Math.abs((s[brush] ?? 0) - freq) < 1e-3;
  };

  const hovered = hover !== null ? HAND_CLASSES[hover]! : undefined;
  const hoveredStrategy = hover !== null ? strategies[hover]! : undefined;

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={draft.name}
          onChange={(e) => update((c) => ({ ...c, name: e.target.value }))}
          className="min-w-64 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-xl font-semibold hover:border-slate-700 focus:border-emerald-500 focus:outline-none"
        />
        <button type="button" onClick={undo} disabled={!h.past.length} className="btn-secondary" title="Undo (Ctrl+Z)">
          ↶
        </button>
        <button type="button" onClick={redo} disabled={!h.future.length} className="btn-secondary" title="Redo (Ctrl+Y)">
          ↷
        </button>
        <button type="button" onClick={() => void onSave(draft)} disabled={!dirty} className="btn-primary" title="Save (Ctrl+S)">
          {dirty ? 'Save' : 'Saved'}
        </button>
        <button type="button" onClick={() => setH({ past: [], present: chart, future: [] })} disabled={!dirty} className="btn-secondary">
          Revert
        </button>
        <button type="button" onClick={() => onDuplicate(draft)} className="btn-secondary">
          Duplicate
        </button>
        <button type="button" onClick={() => onExport(draft)} className="btn-secondary">
          Export
        </button>
        <button
          type="button"
          onClick={() => confirm(`Delete chart "${chart.name}"?`) && onDelete()}
          className="rounded-md bg-red-900/60 px-3 py-1.5 text-sm text-red-200 hover:bg-red-800"
        >
          Delete
        </button>
      </div>
      {(draft.library || draft.source) && (
        <p className="-mt-3 px-2 text-xs text-slate-500">
          {draft.library && <>Library: {draft.library}</>}
          {draft.source && <> · Source: {draft.source}</>}
        </p>
      )}

      {/* Context */}
      <div className="flex flex-wrap items-end gap-3 rounded-lg bg-slate-900/60 p-3 text-sm">
        <Field label="Game">
          <select value={draft.context.gameType} onChange={(e) => setCtx({ gameType: e.target.value as ChartContext['gameType'] })} className="input">
            {['cash', 'mtt', 'sng', 'spin'].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </Field>
        <Field label="Players">
          <input type="number" min={2} max={10} value={draft.context.tableSize} onChange={(e) => setCtx({ tableSize: Number(e.target.value) || 6 })} className="input w-16" />
        </Field>
        <Field label="Stack (bb)">
          <input
            key={JSON.stringify(draft.context.effectiveStackBB)}
            defaultValue={Array.isArray(draft.context.effectiveStackBB) ? draft.context.effectiveStackBB.join('-') : draft.context.effectiveStackBB}
            onBlur={(e) => {
              const m = /^\s*(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?))?\s*$/.exec(e.target.value);
              if (m) setCtx({ effectiveStackBB: m[2] ? [Number(m[1]), Number(m[2])] : Number(m[1]) });
            }}
            className="input w-20"
            title="e.g. 100 or 8-12"
          />
        </Field>
        <Field label="Hero">
          <select value={draft.context.heroPosition} onChange={(e) => setCtx({ heroPosition: e.target.value as ChartContext['heroPosition'] })} className="input">
            {POSITIONS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Villain">
          <select
            value={draft.context.villainPosition ?? ''}
            onChange={(e) => setCtx({ villainPosition: (e.target.value || undefined) as ChartContext['villainPosition'] })}
            className="input"
          >
            <option value="">—</option>
            {POSITIONS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Preflop line (before hero)">
          <input
            key={draft.context.preflopLine.join(',')}
            defaultValue={draft.context.preflopLine.join(', ')}
            placeholder="RFI — or e.g. CO:raise, BTN:raise"
            onBlur={(e) =>
              setCtx({
                preflopLine: e.target.value
                  .split(/[,\s]+/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            className="input w-64"
          />
        </Field>
        <Field label="Tags">
          <input
            key={draft.tags.join(',')}
            defaultValue={draft.tags.join(', ')}
            onBlur={(e) => update((c) => ({ ...c, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) }))}
            className="input w-48"
          />
        </Field>
      </div>

      <div className="flex flex-col gap-5 xl:flex-row">
        <div className="flex flex-1 flex-col gap-2">
          <StrategyGrid
            actions={draft.actions}
            strategyOf={(i) => strategies[i]!}
            onPaint={paint}
            isPainted={isPainted}
            onHover={setHover}
            highlight={hover}
          />
          <p className="h-5 text-sm text-slate-300">
            {hovered && hoveredStrategy ? (
              <>
                <span className="font-semibold">{hovered.name}</span> ({hovered.combos.length} combos):{' '}
                {draft.actions
                  .filter((a) => hoveredStrategy[a.key])
                  .map((a) => `${a.label} ${Math.round(hoveredStrategy[a.key]! * 100)}%`)
                  .concat(`Fold ${Math.round((1 - Object.values(hoveredStrategy).reduce((x, y) => x + y, 0)) * 100)}%`)
                  .join(' · ')}
              </>
            ) : (
              <span className="text-slate-500">Hover a cell for details · drag to paint</span>
            )}
          </p>
        </div>

        <div className="flex w-full flex-col gap-4 xl:w-[420px]">
          <section className="rounded-lg bg-slate-900/60 p-3">
            <h3 className="mb-2 text-sm font-medium text-slate-300">Brush</h3>
            <div className="flex flex-wrap gap-1.5">
              {draft.actions.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  onClick={() => setBrush(a.key)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm ${brush === a.key ? 'ring-2 ring-white' : 'opacity-80'}`}
                  style={{ background: a.color }}
                >
                  {a.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setBrush(FOLD_BRUSH)}
                className={`rounded-md bg-slate-700 px-2.5 py-1 text-sm ${brush === FOLD_BRUSH ? 'ring-2 ring-white' : 'opacity-80'}`}
              >
                Fold / erase
              </button>
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-sm">
              <span className="text-slate-400">Frequency</span>
              {FREQS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFreq(f)}
                  className={`rounded px-2 py-0.5 ${freq === f ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}
                >
                  {f * 100}%
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-lg bg-slate-900/60 p-3">
            <h3 className="mb-2 text-sm font-medium text-slate-300">Actions</h3>
            <ul className="flex flex-col gap-3">
              {draft.actions.map((a, i) => {
                const st = stats.find((s) => s.key === a.key);
                return (
                  <li key={a.key} className="flex flex-col gap-1">
                    <div className="flex items-center gap-2 text-sm">
                      <input
                        type="color"
                        value={a.color}
                        onChange={(e) => update((c) => ({ ...c, actions: c.actions.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) }))}
                        className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                      <input
                        value={a.label}
                        onChange={(e) => update((c) => ({ ...c, actions: c.actions.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))}
                        className="input w-32"
                      />
                      <code className="text-xs text-slate-500">{a.key}</code>
                      <span className="ml-auto text-xs text-slate-400">
                        {st?.combos.toFixed(1)} combos · {st?.percent.toFixed(1)}%
                      </span>
                      <button
                        type="button"
                        title="Remove action"
                        onClick={() =>
                          update((c) => {
                            const cleared = setActionRangeText(c, a.key, '').chart;
                            return { ...cleared, actions: cleared.actions.filter((x) => x.key !== a.key) };
                          })
                        }
                        className="text-slate-500 hover:text-red-400"
                      >
                        ✕
                      </button>
                    </div>
                    <RangeTextBox
                      value={actionRangeText(draft, a.key)}
                      onCommit={(text) => {
                        const r = setActionRangeText(draft, a.key, text);
                        update(() => r.chart);
                        return r.errors;
                      }}
                    />
                  </li>
                );
              })}
            </ul>
            <AddAction
              existing={draft.actions.map((a) => a.key)}
              onAdd={(key) =>
                update((c) => {
                  const added = withActionDefaults([...c.actions, { key }]).at(-1)!;
                  return { ...c, actions: [...c.actions, added] };
                })
              }
            />
            <p className="mt-3 text-xs text-slate-400">
              Fold: {stats.at(-1)?.combos.toFixed(1)} combos · {stats.at(-1)?.percent.toFixed(1)}%
            </p>
          </section>

          <Field label="Notes">
            <textarea
              key={draft.notes ?? ''}
              defaultValue={draft.notes ?? ''}
              onBlur={(e) => update((c) => ({ ...c, notes: e.target.value || undefined }))}
              rows={3}
              className="input w-full"
            />
          </Field>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-slate-400">{label}</span>
      {children}
    </label>
  );
}

/** Editable range text for one action; re-initializes when the chart changes elsewhere. */
function RangeTextBox({ value, onCommit }: { value: string; onCommit: (text: string) => string[] }) {
  return <RangeTextBoxInner key={value} value={value} onCommit={onCommit} />;
}

function RangeTextBoxInner({ value, onCommit }: { value: string; onCommit: (text: string) => string[] }) {
  const [text, setText] = useState(value);
  const [errors, setErrors] = useState<string[]>([]);
  return (
    <div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== value && setErrors(onCommit(text))}
        rows={2}
        spellCheck={false}
        placeholder="(empty)"
        className="input w-full font-mono text-xs"
      />
      {errors.length > 0 && <p className="text-xs text-red-300">{errors.join('; ')}</p>}
    </div>
  );
}

function AddAction({ existing, onAdd }: { existing: string[]; onAdd: (key: string) => void }) {
  const [key, setKey] = useState('');
  const valid = actionKeySchema.safeParse(key).success && !existing.includes(key) && !key.startsWith('fold');
  return (
    <form
      className="mt-3 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onAdd(key);
        setKey('');
      }}
    >
      <input
        value={key}
        onChange={(e) => setKey(e.target.value.trim())}
        placeholder="new action, e.g. call, raise:3x, allin"
        className="input flex-1"
      />
      <button type="submit" disabled={!valid} className="btn-secondary">
        Add
      </button>
    </form>
  );
}
