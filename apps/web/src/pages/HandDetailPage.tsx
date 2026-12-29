import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { analyzeHand, computePositions, exportOhh, narrateHand } from '@nutsight/core';
import { NotesEditor, StarButton } from '../components/LibraryEditing';
import { CardList } from '../components/PlayingCard';
import { formatAmount, useAmountUnit } from '../lib/amount';
import { DecisionCard, SeverityBadge } from '../components/Deviation';
import { decisionTitle, useDeviationAnalysis } from '../lib/analysis';
import { gameLabel } from '../lib/handLabels';
import { matchHref } from '../lib/match';
import { deleteHands, updateHand, useHand, useMatches } from '../lib/queries';
import { useAction } from '../lib/useAction';

export function HandDetailPage() {
  const { id } = useParams();
  const hand = useHand(id);
  const navigate = useNavigate();
  const location = useLocation();
  const match = useMatches()?.byHand.get(id ?? '');
  const remove = useAction();
  const [unit, setUnit] = useAmountUnit();
  const [tab, setTab] = useState<'actions' | 'raw' | 'json'>('actions');
  // Back to the list the hand was opened from (keeps its filters), or to all hands for a direct link.
  const back = () => (location.key !== 'default' ? navigate(-1) : navigate('/hands'));

  const rounds = useMemo(() => (hand ? narrateHand(hand.ohh) : []), [hand]);
  const positions = useMemo(() => (hand ? computePositions(hand.ohh) : new Map()), [hand]);
  const { matcher, options } = useDeviationAnalysis();
  const analysis = useMemo(() => (hand && matcher ? analyzeHand(hand, matcher, options) : undefined), [hand, matcher, options]);
  const decisionByAction = useMemo(
    () => new Map((analysis?.decisions ?? []).map((d) => [d.spot.actionNumber, d])),
    [analysis],
  );

  if (hand === undefined) return <p className="text-slate-400">Loading…</p>;
  if (!hand) return <p className="text-slate-400">Hand not found.</p>;

  const { ohh, ext } = hand;
  const fmt = (n: number, signed = false) =>
    formatAmount(n, unit, ohh.big_blind_amount, { currency: ohh.currency, tournament: ohh.tournament, signed });
  const heroId = ohh.hero_player_id;
  const shown = new Map<number, string[]>();
  for (const r of ohh.rounds)
    for (const a of r.actions)
      if ((a.action === 'Shows Cards' || a.action === 'Dealt Cards') && a.player_id != null && a.cards) shown.set(a.player_id, a.cards);
  const winnings = new Map<number, number>();
  for (const p of ohh.pots) for (const w of p.player_wins) winnings.set(w.player_id, (winnings.get(w.player_id) ?? 0) + w.win_amount);

  const download = () => {
    const blob = new Blob([exportOhh([hand])], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${hand.id.replace(/[^\w.-]+/g, '_')}.ohh`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const del = () =>
    remove.run(async () => {
      if (!confirm('Delete this hand from the library?')) return;
      await deleteHands([hand.id]);
      back();
    });

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <div className="flex items-center gap-3 text-sm">
        <button type="button" onClick={back} className="text-slate-400 hover:text-slate-200">
          ← Back
        </button>
        <div className="ml-auto flex rounded-md bg-slate-800 p-0.5">
          {(['bb', 'money'] as const).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => setUnit(u)}
              className={`rounded px-3 py-1 ${unit === u ? 'bg-slate-600 text-white' : 'text-slate-400'}`}
            >
              {u === 'bb' ? 'BB' : 'Amount'}
            </button>
          ))}
        </div>
        <Link
          to={`/replayer/${encodeURIComponent(hand.id)}`}
          className="rounded-md bg-emerald-500 px-3 py-1.5 font-medium text-slate-950 hover:bg-emerald-400"
        >
          ▶ Replay
        </Link>
        <button type="button" onClick={download} className="rounded-md bg-slate-800 px-3 py-1.5 hover:bg-slate-700">
          Export .ohh
        </button>
        <button
          type="button"
          disabled={remove.busy}
          onClick={() => void del()}
          className="rounded-md bg-red-900/60 px-3 py-1.5 text-red-200 hover:bg-red-800 disabled:opacity-50"
        >
          Delete
        </button>
      </div>
      {remove.error && <p className="text-sm text-red-300">{remove.error}</p>}

      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <StarButton handId={hand.id} tags={ext.tags} className="text-2xl" />
            {ohh.site_name} #{ohh.game_number}
          </h1>
          <p className="text-sm text-slate-400">
            {gameLabel(hand)}
            {ohh.table_name && ` · ${ohh.table_name}`} · {new Date(ohh.start_date_utc).toLocaleString()}
            {match && (
              <>
                {' '}
                · Match{' '}
                <Link to={matchHref(match.id)} className="text-emerald-400 hover:underline">
                  {match.name}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <CardList cards={ext.heroCards} size="md" />
          <span className="text-sm text-slate-300">
            {ext.heroPosition} · {ext.preflopScenario} · {ext.potType}
          </span>
          {ext.heroNet !== undefined && (
            <span className={`text-lg font-semibold ${ext.heroNet >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {fmt(ext.heroNet, true)}
            </span>
          )}
        </div>
      </header>

      {ext.warnings && ext.warnings.length > 0 && (
        <ul className="rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-xs text-amber-200">
          {ext.warnings.map((w, i) => (
            <li key={i}>⚠ {w}</li>
          ))}
        </ul>
      )}

      <NotesEditor
        key={hand.id}
        value={ext.notes ?? ''}
        onSave={(notes) => updateHand(hand.id, { notes })}
        placeholder="Notes on this hand (searchable from the Hands page)"
      />

      {analysis && analysis.decisions.length > 0 && (
        <section className="text-sm">
          <h2 className="mb-2 font-medium text-slate-300">Preflop vs chart</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {analysis.decisions.map((d) => (
              <DecisionCard key={d.spot.actionNumber} d={d} />
            ))}
          </div>
        </section>
      )}

      <section className="overflow-x-auto rounded-lg border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900 text-left text-xs uppercase text-slate-400">
            <tr>
              <th className="px-3 py-2">Seat</th>
              <th className="px-3 py-2">Pos</th>
              <th className="px-3 py-2">Player</th>
              <th className="px-3 py-2">Stack</th>
              <th className="px-3 py-2">Cards</th>
              <th className="px-3 py-2 text-right">Won</th>
            </tr>
          </thead>
          <tbody>
            {ohh.players.map((p) => (
              <tr key={p.id} className={`border-t border-slate-800/70 ${p.id === heroId ? 'bg-emerald-950/30' : ''} ${p.is_sitting_out ? 'opacity-40' : ''}`}>
                <td className="px-3 py-1.5 text-slate-400">
                  {p.seat}
                  {p.seat === ohh.dealer_seat && <span className="ml-1 rounded bg-amber-400 px-1 text-[10px] font-bold text-slate-900">D</span>}
                </td>
                <td className="px-3 py-1.5 font-medium">{positions.get(p.id) ?? '—'}</td>
                <td className="px-3 py-1.5">{p.name}{p.is_sitting_out ? ' (sitting out)' : ''}</td>
                <td className="px-3 py-1.5">{fmt(p.starting_stack)}</td>
                <td className="px-3 py-1.5"><CardList cards={shown.get(p.id)} /></td>
                <td className="px-3 py-1.5 text-right text-emerald-400">{winnings.get(p.id) ? fmt(winnings.get(p.id)!) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="flex gap-1 border-b border-slate-800 text-sm">
        {(['actions', 'raw', 'json'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 ${tab === t ? 'border-emerald-400 text-emerald-300' : 'border-transparent text-slate-400'}`}
          >
            {t === 'actions' ? 'Actions' : t === 'raw' ? 'Original text' : 'OHH JSON'}
          </button>
        ))}
      </div>

      {tab === 'actions' && (
        <div className="flex flex-col gap-4">
          {rounds.map((r) => (
            <section key={r.id} className="rounded-lg bg-slate-900/60 p-4">
              <h3 className="mb-2 flex items-center gap-3 font-medium">
                {r.street}
                <CardList cards={r.cards} />
                <span className="ml-auto text-xs font-normal text-slate-400">Pot {fmt(r.potStart)}</span>
              </h3>
              <ul className="space-y-1 text-sm">
                {r.actions
                  .filter((a) => a.action.action !== 'Dealt Cards')
                  .map((a) => (
                    <li key={a.action.action_number} className="flex items-center gap-2">
                      <span className={a.action.player_id === heroId ? 'font-semibold text-emerald-300' : 'text-slate-200'}>
                        {a.playerName}
                      </span>
                      <span className="text-slate-400">{a.verb}</span>
                      {a.amount ? <span>{fmt(a.toAmount ?? a.amount)}</span> : null}
                      {a.action.is_allin && <span className="rounded bg-red-900/70 px-1.5 text-xs text-red-200">all-in</span>}
                      {a.action.cards && <CardList cards={a.action.cards} />}
                      {(() => {
                        const d = decisionByAction.get(a.action.action_number);
                        return d?.severity ? <SeverityBadge severity={d.severity} title={decisionTitle(d)} /> : null;
                      })()}
                    </li>
                  ))}
                {r.returned && (
                  <li className="text-xs text-slate-500">
                    Uncalled {fmt(r.returned.amount)} returned to {r.returned.playerName}
                  </li>
                )}
              </ul>
            </section>
          ))}
          {ext.boards && ext.boards.length > 1 && (
            <section className="rounded-lg bg-slate-900/60 p-4 text-sm">
              <h3 className="mb-2 font-medium">Run it {ext.boards.length === 2 ? 'twice' : `${ext.boards.length} times`}</h3>
              {ext.boards.map((b, i) => (
                <p key={i} className="flex items-center gap-2">
                  Board {i + 1}: <CardList cards={b} />
                </p>
              ))}
            </section>
          )}
          <section className="rounded-lg bg-slate-900/60 p-4 text-sm">
            <h3 className="mb-2 font-medium">Pots</h3>
            {ohh.pots.map((p) => (
              <p key={p.number} className="text-slate-300">
                {p.number === 0 ? 'Main pot' : `Side pot ${p.number}`}: {fmt(p.amount)}
                {p.rake ? ` (rake ${fmt(p.rake)})` : ''}
                {p.jackpot ? ` (jackpot/fees ${fmt(p.jackpot)})` : ''} →{' '}
                {p.player_wins
                  .map((w) => `${ohh.players.find((x) => x.id === w.player_id)?.name} ${fmt(w.win_amount)}`)
                  .join(', ')}
              </p>
            ))}
          </section>
        </div>
      )}
      {tab === 'raw' && (
        <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 font-mono text-xs text-slate-300">
          {ext.rawText ?? '(not available — imported from OHH)'}
        </pre>
      )}
      {tab === 'json' && (
        <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 font-mono text-xs text-slate-300">
          {JSON.stringify({ ohh }, null, 2)}
        </pre>
      )}
    </div>
  );
}
