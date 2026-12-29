import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { type ActionDrillResult, type Hand, type Match, type MatchHand, latestDrillAnswers, parsePayouts } from '@nutsight/core';
import { HindsightBadge, VerdictBadge } from '../components/AllInReview';
import { EditableName, MatchPicker, NotesEditor } from '../components/LibraryEditing';
import { CardList } from '../components/PlayingCard';
import { FilterSelect } from '../components/FilterSelect';
import { StackChart } from '../components/StackChart';
import { allInKindLabel, hasAllIn, reviewMatchHand, spotSummary } from '../lib/allin';
import {
  type MatchFilter,
  NEW_MATCH,
  TAG_STYLE,
  blindsLabel,
  handLabel,
  isKeyHand,
  matchHref,
  matchReplayHref,
  passesFilter,
} from '../lib/match';
import { deleteHands, deleteMatch, mergeMatch, moveHands, updateMatch, useDrillResults, useHands, useMatches } from '../lib/queries';
import { useStoredState } from '../lib/storage';
import { trainHref, trainingScore } from '../lib/training';
import { useAction } from '../lib/useAction';

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString();
const matchDates = (m: Match) =>
  m.dateUnknown
    ? 'date unknown'
    : dateLabel(m.start) + (m.end.slice(0, 10) !== m.start.slice(0, 10) ? ` – ${dateLabel(m.end)}` : '');
const kindLabel = (m: Match) => (m.tournament ? 'Tournament' : 'Cash / session');

export function MatchesPage() {
  const index = useMatches();
  const navigate = useNavigate();
  const [hideSingles, setHideSingles] = useStoredState('nutsight.matches.hideSingles', true);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = index?.matches.filter(
    (m) =>
      (!hideSingles || m.hands.length > 1) &&
      (!q || [m.name, m.site, m.notes ?? '', ...m.players].some((s) => s.toLowerCase().includes(q))),
  );
  const hidden = (index?.matches.length ?? 0) - (matches?.length ?? 0);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Matches</h1>
          <p className="text-sm text-slate-400">
            Hands grouped by tournament, event or session — watch a whole match from the first hand to the last. Open a match to
            rename it, add notes, merge it with another or move hands between matches.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, site, player, notes"
            className="input w-64 py-1.5 text-sm"
          />
          <label className="flex items-center gap-1.5 text-sm text-slate-400">
            <input type="checkbox" checked={hideSingles} onChange={(e) => setHideSingles(e.target.checked)} className="accent-emerald-500" />
            Hide single hands
          </label>
        </div>
      </header>

      {!index ? (
        <p className="text-slate-400">Loading…</p>
      ) : !matches?.length ? (
        <div className="rounded-lg border border-slate-800 p-10 text-center text-slate-400">
          {index.matches.length ? (
            <>No matches match the search{hideSingles ? ' (single-hand matches are hidden)' : ''}.</>
          ) : (
            <>
              No matches yet. <Link to="/import" className="text-emerald-400 hover:underline">Import</Link> a tournament or a folder
              of PHH files from one event.
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-3 py-2">Match</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Site</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">Hands</th>
                <th className="px-3 py-2 text-right">Players</th>
                <th className="px-3 py-2 text-right">Key hands</th>
                <th className="px-3 py-2 text-right">Eliminations</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => (
                <tr
                  key={m.id}
                  onClick={() => navigate(matchHref(m.id))}
                  className="cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/50"
                >
                  <td className="max-w-md truncate px-3 py-1.5 font-medium text-slate-200" title={m.notes ? `${m.name}\n\n${m.notes}` : m.name}>
                    {m.name}
                    {m.notes && <span className="ml-1.5 text-xs text-slate-500">📝</span>}
                  </td>
                  <td className="px-3 py-1.5 text-slate-300">{kindLabel(m)}</td>
                  <td className="px-3 py-1.5 text-slate-300">{m.site}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-slate-400">{m.dateUnknown ? '—' : dateLabel(m.start)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.hands.length.toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.players.length}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.hands.filter(isKeyHand).length}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.eliminations.length || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {index && matches && matches.length > 0 && hidden > 0 && (
        <p className="-mt-3 text-xs text-slate-500">
          {hidden} {hidden === 1 ? 'match' : 'matches'} hidden by the search{hideSingles ? ' or because they have a single hand' : ''}.
        </p>
      )}
    </div>
  );
}

const ROW_LIMIT = 300;

export function MatchDetailPage() {
  const { id = '' } = useParams();
  // Keyed so that selection and other local state reset when switching matches (e.g. after a merge).
  return <MatchDetail key={id} id={id} />;
}

function MatchDetail({ id }: { id: string }) {
  const index = useMatches();
  const navigate = useNavigate();
  const [filter, setFilter] = useStoredState<MatchFilter>('nutsight.match.filter', 'all');
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const match = index?.byId.get(id);

  const rows = useMemo(() => match?.hands.filter((h) => passesFilter(h, filter)) ?? [], [match, filter]);

  if (!index) return <p className="text-slate-400">Loading…</p>;
  if (!match)
    return (
      <p className="text-slate-400">
        Match not found — it may have been merged or deleted.{' '}
        <Link to="/matches" className="text-emerald-400 hover:underline">
          All matches
        </Link>
      </p>
    );

  const first = rows[0] ?? match.hands[0]!;
  const keyHands = match.hands.filter(isKeyHand);
  const open = (h: MatchHand) => navigate(matchReplayHref(match.id, h.id));
  const shownRows = showAll ? rows : rows.slice(0, ROW_LIMIT);
  const selectedHere = match.hands.filter((h) => selected.has(h.id)).map((h) => h.id);
  const allShownSelected = shownRows.length > 0 && shownRows.every((h) => selected.has(h.id));
  const toggle = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const hid of ids) {
        if (on) next.add(hid);
        else next.delete(hid);
      }
      return next;
    });

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <p className="text-sm text-slate-500">
            <Link to="/matches" className="hover:text-slate-300 hover:underline">
              Matches
            </Link>{' '}
            /
          </p>
          <EditableName key={match.id} value={match.name} onSave={(name) => updateMatch(match.id, { name })} />
          <p className="text-sm text-slate-400">
            {kindLabel(match)} · {match.site} · {matchDates(match)} ·{' '}
            {match.hands.length.toLocaleString()} hands · {match.players.length} players
          </p>
        </div>
        <FilterSelect value={filter} onChange={setFilter} />
        <Link to={matchReplayHref(match.id, first.id, true)} className="btn-primary">
          ▶ Watch from hand {handLabel(first)}
        </Link>
      </header>

      <ManageMatch key={`manage-${match.id}`} match={match} others={index.matches} />

      <section className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="mr-1 text-slate-400" title="Stats and hands of one player in this match, from their point of view">
          Study a player:
        </span>
        {match.players.map((name) => (
          <span key={name} className="flex overflow-hidden rounded-md bg-slate-800">
            <Link
              to={`/stats?${new URLSearchParams({ match: match.id, player: name })}`}
              className="px-2 py-0.5 text-slate-200 hover:bg-slate-700"
              title={`${name}'s stats in this match`}
            >
              {name}
            </Link>
            <Link
              to={`/hands?${new URLSearchParams({ as: name, all: '1', match: match.id })}`}
              className="border-l border-slate-700 px-1.5 py-0.5 text-slate-400 hover:bg-slate-700 hover:text-slate-200"
              title={`${name}'s hands in this match`}
            >
              hands
            </Link>
            <Link
              to={trainHref(matchReplayHref(match.id, match.hands[0]!.id), name)}
              className="border-l border-slate-700 px-1.5 py-0.5 text-violet-300 hover:bg-slate-700 hover:text-violet-200"
              title={`Guess ${name}'s decisions hand by hand`}
            >
              train
            </Link>
          </span>
        ))}
      </section>

      <TrainingSection match={match} />

      <section className="rounded-lg bg-slate-900 p-3">
        <h2 className="mb-2 text-sm font-medium text-slate-300">Chip stacks</h2>
        <StackChart match={match} onSelect={(i) => open(match.hands[i]!)} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {match.eliminations.length > 0 && (
          <section className="rounded-lg bg-slate-900 p-3 text-sm">
            <h2 className="mb-2 font-medium text-slate-300">Eliminations</h2>
            <ol className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
              {match.eliminations.map((e) => {
                const h = match.hands[e.handIndex]!;
                return (
                  <li key={`${e.player}-${e.handIndex}`}>
                    <button type="button" onClick={() => open(h)} className="flex w-full gap-2 rounded px-2 py-1 text-left hover:bg-slate-800">
                      <span className="w-14 shrink-0 tabular-nums text-slate-500">{handLabel(h)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-red-300">{e.player}</span>
                        {e.by.length > 0 && <span className="text-slate-400"> by {e.by.join(', ')}</span>}
                      </span>
                      <span className="shrink-0 text-slate-500">{e.remaining} left</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
        <section className="rounded-lg bg-slate-900 p-3 text-sm">
          <h2 className="mb-2 font-medium text-slate-300">Key hands ({keyHands.length})</h2>
          {keyHands.length ? (
            <ol className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
              {keyHands.map((h) => (
                <li key={h.id}>
                  <button type="button" onClick={() => open(h)} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-slate-800">
                    <span className="w-14 shrink-0 tabular-nums text-slate-500">{handLabel(h)}</span>
                    <span className="w-24 shrink-0 tabular-nums text-slate-300">{potBB(h)}</span>
                    <Tags hand={h} />
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-slate-500">No all-in showdowns, eliminations or big pots.</p>
          )}
        </section>
      </div>

      <AllInSection match={match} onOpen={(handId, step) => navigate(`${matchReplayHref(match.id, handId)}&step=${step}`)} />

      <section className="overflow-x-auto rounded-lg border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-slate-400">
            <tr>
              <th className="w-8 px-3 py-2">
                <input
                  type="checkbox"
                  checked={allShownSelected}
                  onChange={(e) =>
                    toggle(
                      shownRows.map((h) => h.id),
                      e.target.checked,
                    )
                  }
                  aria-label="Select all shown hands"
                  className="accent-emerald-500"
                />
              </th>
              <th className="px-3 py-2">Hand</th>
              <th className="px-3 py-2">Blinds (ante)</th>
              <th className="px-3 py-2 text-right">Players</th>
              <th className="px-3 py-2 text-right">Pot</th>
              <th className="px-3 py-2">Flop</th>
              <th className="px-3 py-2">Tags</th>
            </tr>
          </thead>
          <tbody>
            {shownRows.map((h) => (
              <tr
                key={h.id}
                onClick={() => open(h)}
                className={`cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/50 ${selected.has(h.id) ? 'bg-emerald-950/30' : ''}`}
              >
                <td className="px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.has(h.id)}
                    onChange={(e) => toggle([h.id], e.target.checked)}
                    aria-label={`Select hand ${handLabel(h)}`}
                    className="accent-emerald-500"
                  />
                </td>
                <td className="px-3 py-1.5 tabular-nums text-slate-300">{handLabel(h)}</td>
                <td className="px-3 py-1.5 tabular-nums text-slate-400">{blindsLabel(h)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{h.playersDealt}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{potBB(h)}</td>
                <td className="px-3 py-1.5 text-slate-400">{h.sawFlop ? '✓' : ''}</td>
                <td className="px-3 py-1.5">
                  <Tags hand={h} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!showAll && rows.length > ROW_LIMIT && (
          <button type="button" onClick={() => setShowAll(true)} className="w-full border-t border-slate-800 py-2 text-sm text-emerald-400 hover:bg-slate-900">
            Show all {rows.length.toLocaleString()} hands
          </button>
        )}
      </section>
      {selectedHere.length > 0 && (
        <SelectionBar match={match} others={index.matches} handIds={selectedHere} onDone={() => setSelected(new Set())} />
      )}
    </div>
  );
}

const potBB = (h: MatchHand) => (h.bigBlind ? `${Number((h.pot / h.bigBlind).toFixed(1))} BB` : h.pot.toLocaleString());

/** Notes, merging and deleting a whole match. */
function ManageMatch({ match, others }: { match: Match; others: readonly Match[] }) {
  const navigate = useNavigate();
  const [mergeInto, setMergeInto] = useState('');
  const { busy, error, run } = useAction();
  const target = others.find((m) => m.id === mergeInto);

  const merge = () =>
    run(async () => {
      if (!target) return;
      if (!confirm(`Move all ${match.hands.length} hands of "${match.name}" into "${target.name}"? "${match.name}" will be removed.`)) return;
      await mergeMatch(match.id, target.id);
      navigate(matchHref(target.id), { replace: true });
    });
  const remove = () =>
    run(async () => {
      if (
        !confirm(
          `Delete "${match.name}" and its ${match.hands.length} hands from the library? A snapshot of the database is saved first (Import → Database).`,
        )
      )
        return;
      await deleteMatch(match.id);
      navigate('/matches', { replace: true });
    });

  return (
    <details className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-sm" open={!!match.notes}>
      <summary className="cursor-pointer text-slate-300">
        Notes & manage{match.notes ? '' : <span className="text-slate-500"> — notes, merge, delete</span>}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <NotesEditor
          value={match.notes ?? ''}
          onSave={(notes) => updateMatch(match.id, { notes })}
          placeholder="Notes about this match (venue, buy-in, what to study…)"
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-400">Merge into</span>
          <MatchPicker matches={others} exclude={match.id} value={mergeInto} onChange={setMergeInto} allowNew={false} placeholder="Choose a match…" />
          <button type="button" disabled={busy || !target} onClick={() => void merge()} className="btn-secondary">
            Merge
          </button>
          <button type="button" disabled={busy} onClick={() => void remove()} className="ml-auto rounded-md bg-red-900/60 px-3 py-1.5 text-red-200 hover:bg-red-800">
            Delete match…
          </button>
        </div>
        <p className="text-xs text-slate-500">
          To split a match, select hands in the table below and move them to a new match. Hands imported later with the same
          tournament / event go to the match they were merged into.
        </p>
        {error && <p className="text-red-300">{error}</p>}
      </div>
    </details>
  );
}

/** Actions on the hands selected in the match table: move to another / a new match, or delete. */
function SelectionBar({
  match,
  others,
  handIds,
  onDone,
}: {
  match: Match;
  others: readonly Match[];
  handIds: string[];
  onDone: () => void;
}) {
  const navigate = useNavigate();
  const [dest, setDest] = useState('');
  const [newName, setNewName] = useState('');
  const { busy, error, run } = useAction();
  const all = handIds.length === match.hands.length;
  const canMove = dest === NEW_MATCH ? !!newName.trim() : !!dest;

  const move = () =>
    run(async () => {
      const result = await moveHands(handIds, dest === NEW_MATCH ? { newMatch: newName.trim() } : { matchId: dest });
      onDone();
      // Moving every hand removes this match; follow the hands.
      if (all) navigate(matchHref('id' in result ? result.id : dest), { replace: true });
    });
  const remove = () =>
    run(async () => {
      if (!confirm(`Delete ${handIds.length} ${handIds.length === 1 ? 'hand' : 'hands'} from the library?`)) return;
      await deleteHands(handIds);
      onDone();
      if (all) navigate('/matches', { replace: true });
    });

  return (
    <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-800 bg-slate-950/95 p-3 text-sm shadow-lg">
      <span className="font-medium text-emerald-300">
        {handIds.length} {handIds.length === 1 ? 'hand' : 'hands'} selected
      </span>
      <MatchPicker matches={others} exclude={match.id} value={dest} onChange={setDest} placeholder="Move to…" />
      {dest === NEW_MATCH && (
        <input
          autoFocus
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New match name"
          className="input w-56 py-1.5 text-sm"
        />
      )}
      <button type="button" disabled={busy || !canMove} onClick={() => void move()} className="btn-primary">
        Move
      </button>
      <button type="button" disabled={busy} onClick={() => void remove()} className="rounded-md bg-red-900/60 px-3 py-1.5 text-red-200 hover:bg-red-800">
        Delete
      </button>
      <button type="button" onClick={onDone} className="ml-auto text-slate-400 hover:text-slate-200">
        Clear selection
      </button>
      {error && <span className="w-full text-red-300">{error}</span>}
    </div>
  );
}

/** Reviews many hands on the main thread, so very large matches wait for an explicit click. */
const AUTO_REVIEW_HANDS = 40;

/** "Guess the action" results in this match, per trained player, with the misses to retry. */
function TrainingSection({ match }: { match: Match }) {
  const results = useDrillResults('action');
  const [openPlayer, setOpenPlayer] = useState<string>();
  const rows = useMemo(() => {
    const latest = latestDrillAnswers((results ?? []).filter((r) => r.matchId === match.id));
    const byPlayer = new Map<string, ActionDrillResult[]>();
    for (const r of latest) byPlayer.set(r.player, [...(byPlayer.get(r.player) ?? []), r]);
    const order = new Map(match.hands.map((h, i) => [h.id, i]));
    return [...byPlayer].map(([player, list]) => ({
      player,
      score: trainingScore(list),
      decisions: list.length,
      misses: list
        .filter((r) => !r.correct || r.sizing === false)
        .sort((a, b) => (order.get(a.handId) ?? 0) - (order.get(b.handId) ?? 0) || a.actionNumber - b.actionNumber),
    }));
  }, [results, match]);
  if (!rows.length) return null;
  const handOf = new Map(match.hands.map((h) => [h.id, h]));

  return (
    <section className="rounded-lg border border-violet-900/60 bg-violet-950/20 p-3 text-sm">
      <h2 className="mb-2 font-medium text-violet-200">Training</h2>
      <table className="w-full">
        <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-2 py-1">Player</th>
            <th className="px-2 py-1 text-right">Decisions guessed</th>
            <th className="px-2 py-1 text-right">Right</th>
            <th className="px-2 py-1 text-right">Size right</th>
            <th className="px-2 py-1" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.player}>
              <tr className="border-t border-slate-800/70">
                <td className="px-2 py-1 font-medium">{r.player}</td>
                <td className="px-2 py-1 text-right tabular-nums">{r.decisions}</td>
                <td className="px-2 py-1 text-right tabular-nums">
                  {r.score.correct} ({Math.round((r.score.correct / r.score.answered) * 100)}%)
                </td>
                <td className="px-2 py-1 text-right tabular-nums">{r.score.sized ? `${r.score.sizedRight}/${r.score.sized}` : '—'}</td>
                <td className="px-2 py-1 text-right">
                  {r.misses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOpenPlayer(openPlayer === r.player ? undefined : r.player)}
                      className="text-violet-300 hover:underline"
                    >
                      {openPlayer === r.player ? 'Hide' : 'Show'} {r.misses.length} to retry
                    </button>
                  )}
                </td>
              </tr>
              {openPlayer === r.player && (
                <tr>
                  <td colSpan={5} className="px-2 pb-2">
                    <ul className="flex flex-col gap-0.5">
                      {r.misses.map((m) => {
                        const h = handOf.get(m.handId);
                        return (
                          <li key={m.id}>
                            <Link
                              to={trainHref(matchReplayHref(match.id, m.handId), m.player, m.actionNumber)}
                              className="flex gap-3 rounded px-2 py-0.5 hover:bg-slate-800"
                            >
                              <span className="w-14 tabular-nums text-slate-500">{h ? handLabel(h) : '?'}</span>
                              <span className="w-16 text-slate-400">{m.street}</span>
                              <span className="text-slate-300">
                                {m.player}: {GUESS_TEXT[m.actual]}
                                {m.actualSize ? ` ${m.actualSize}` : ''}
                              </span>
                              <span className="text-red-300">
                                you: {GUESS_TEXT[m.guess]}
                                {m.guessSize ? ` ${m.guessSize}` : ''}
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const GUESS_TEXT = { fold: 'fold', passive: 'check/call', aggressive: 'bet/raise' } as const;

function AllInSection({ match, onOpen }: { match: Match; onOpen: (handId: string, step: number) => void }) {
  const hands = useHands();
  // Edited locally and saved with the match when the field loses focus.
  const saved = match.payouts ?? '';
  const [text, setText] = useState(saved);
  const payouts = useMemo(() => parsePayouts(text), [text]);
  const [requested, setRequested] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(false);

  const allInHands = useMemo(() => {
    const byId = new Map((hands ?? []).map((h) => [h.id, h]));
    return match.hands.map((mh) => byId.get(mh.id)).filter((h): h is Hand => hasAllIn(h));
  }, [hands, match]);
  const enabled = requested || allInHands.length <= AUTO_REVIEW_HANDS;
  const spots = useMemo(
    () => (enabled ? allInHands.flatMap((h) => reviewMatchHand(match, h, payouts).map((s) => ({ s, h }))) : []),
    [enabled, allInHands, match, payouts],
  );
  const handIndex = useMemo(() => new Map(match.hands.map((h) => [h.id, h])), [match]);
  const shown = onlyFlagged ? spots.filter(({ s }) => s.verdict === 'mistake' || s.hindsight === 'wrong') : spots;
  const nash = { good: 0, close: 0, mistake: 0 };
  const result = { right: 0, close: 0, wrong: 0 };
  for (const { s } of spots) {
    if (s.verdict) nash[s.verdict]++;
    if (s.hindsight) result[s.hindsight]++;
  }

  if (!hands || !allInHands.length) return null;
  return (
    <section className="flex flex-col gap-3 rounded-lg bg-slate-900 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="font-medium text-slate-300">All-in decisions</h2>
        {enabled && (
          <span className="text-xs text-slate-400">
            {spots.length} decisions · Nash: <span className="text-emerald-300">{nash.good} good</span>,{' '}
            <span className="text-amber-300">{nash.close} close</span>, <span className="text-red-300">{nash.mistake} mistakes</span> · vs
            actual hands: <span className="text-emerald-300">{result.right} right</span>,{' '}
            <span className="text-red-300">{result.wrong} wrong</span>
          </span>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-400">
          <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} className="accent-emerald-500" />
          Only Nash mistakes and wrong results
        </label>
      </div>
      {match.tournament && (
        <label className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          Payouts for ICM (1st, 2nd, …)
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => text !== saved && void updateMatch(match.id, { payouts: text })}
            placeholder="e.g. 1.2M 800k 500k 350k"
            className="input w-72 text-sm"
          />
          <span className="text-slate-500">
            {payouts.length
              ? `${payouts.length} places · chip stacks of the players at this table are used`
              : 'Without payouts, decisions are judged in chips only'}
          </span>
        </label>
      )}
      <p className="text-xs text-slate-500">
        <span className="text-slate-400">Nash</span> grades the decision against heads-up push/fold ranges (folded to the small blind,
        25 BB or less). <span className="text-slate-400">vs actual</span> says whether the call or fold was the profitable choice
        against the hands the opponents really held (using ICM when payouts are entered) — a result, not proof of a good or bad
        decision.
      </p>
      {!enabled ? (
        <button type="button" onClick={() => setRequested(true)} className="btn-secondary self-start">
          Review {allInHands.length} all-in hands
        </button>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-2 py-1">Hand</th>
                <th className="px-2 py-1">Player</th>
                <th className="px-2 py-1">Cards</th>
                <th className="px-2 py-1">Action</th>
                <th className="px-2 py-1">Street</th>
                <th className="px-2 py-1 text-right">Eff. stack</th>
                <th className="px-2 py-1">Details</th>
                <th className="px-2 py-1">Nash</th>
                <th className="px-2 py-1">vs actual</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ s, h }) => {
                const mh = handIndex.get(s.handId)!;
                const fmtBB = (chips: number) => `${Number((chips / h.ohh.big_blind_amount).toFixed(1))} BB`;
                return (
                  <tr
                    key={`${s.handId}-${s.actionNumber}`}
                    onClick={() => onOpen(s.handId, s.stepIndex)}
                    className="cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/50"
                  >
                    <td className="px-2 py-1 tabular-nums text-slate-400">{handLabel(mh)}</td>
                    <td className="whitespace-nowrap px-2 py-1">
                      {s.player}
                      {s.position && <span className="ml-1 text-xs text-slate-500">{s.position}</span>}
                    </td>
                    <td className="px-2 py-1">
                      <CardList cards={s.cards} />
                    </td>
                    <td className="px-2 py-1">{allInKindLabel(s)}</td>
                    <td className="px-2 py-1 text-slate-400">{s.street === 'Start' ? 'Preflop' : s.street}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{s.effStackBB} BB</td>
                    <td className="px-2 py-1 text-xs text-slate-400">{spotSummary(s, fmtBB)}</td>
                    <td className="px-2 py-1">
                      <VerdictBadge verdict={s.verdict} />
                    </td>
                    <td className="px-2 py-1">
                      <HindsightBadge hindsight={s.hindsight} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Tags({ hand }: { hand: MatchHand }) {
  return (
    <span className="flex flex-wrap gap-1">
      {hand.tags.map((t) => (
        <span key={t} className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${TAG_STYLE[t].className}`}>
          {TAG_STYLE[t].label}
        </span>
      ))}
    </span>
  );
}

