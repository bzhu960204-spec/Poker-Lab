import { useEffect, useState } from 'react';
import { type Guess, type GuessCategory, type GuessGrade, type GuessSpot, categoryLabel } from '@nutsight/core';
import { type TrainingScore, scoreLabel } from '../lib/training';

type Fmt = (amount: number) => string;

const KEYS: Record<GuessCategory, string[]> = { fold: ['f'], passive: ['c', 'k'], aggressive: ['r', 'b'] };

/**
 * "Guess the action": asks what the trained player does at a decision, then shows what they
 * really did. Keys: F fold, C/K check or call, R/B bet or raise, then 1–9 for the size.
 */
export function TrainingPanel({
  player,
  spot,
  feedback,
  fmt,
  onAnswer,
  hand,
  overall,
  absent,
}: {
  player: string;
  /** Decision waiting for an answer. */
  spot?: GuessSpot;
  /** The last answered decision at or just before the current step. */
  feedback?: { spot: GuessSpot; guess: Guess; grade: GuessGrade };
  fmt: Fmt;
  onAnswer: (spot: GuessSpot, guess: Guess) => void;
  hand: TrainingScore;
  overall?: { label: string; score: TrainingScore };
  /** The player is not dealt in this hand. */
  absent?: boolean;
}) {
  const [sizing, setSizing] = useState<string>();
  // Size choice belongs to one decision.
  const choosingSize = spot && sizing === `${spot.stepIndex}` ? spot : undefined;

  const pick = (category: GuessCategory) => {
    if (!spot) return;
    if (category === 'aggressive' && spot.sizes.length > 1) setSizing(`${spot.stepIndex}`);
    else onAnswer(spot, { category, ...(category === 'aggressive' && spot.sizes.length ? { sizeIndex: 0 } : {}) });
  };

  useEffect(() => {
    if (!spot) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      const key = e.key.toLowerCase();
      if (choosingSize && /^[1-9]$/.test(key) && Number(key) <= spot.sizes.length) {
        onAnswer(spot, { category: 'aggressive', sizeIndex: Number(key) - 1 });
      } else if (key === 'escape' && choosingSize) {
        setSizing(undefined);
      } else {
        const category = spot.categories.find((c) => KEYS[c].includes(key));
        if (!category) return;
        pick(category);
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Capture phase, so the replayer's own keys (e.g. Space) do not skip the question.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const actualText = (s: GuessSpot) => {
    const verb = categoryLabel(s, s.actual.category);
    if (s.actual.category !== 'aggressive') return `${verb}${s.actual.category === 'passive' && s.toCall > 0 ? ` ${fmt(s.toCall)}` : ''}`;
    const size = s.actual.sizeIndex !== undefined ? s.sizes[s.actual.sizeIndex] : undefined;
    return `${verb} ${s.aggressiveVerb === 'raise' ? 'to ' : ''}${fmt(s.actual.to ?? 0)}${size && !size.allIn ? ` (≈ ${size.label})` : size?.allIn ? ' (all-in)' : ''}`;
  };
  const guessText = (s: GuessSpot, g: Guess) =>
    `${categoryLabel(s, g.category)}${g.category === 'aggressive' && g.sizeIndex !== undefined && s.sizes[g.sizeIndex] ? ` ${s.sizes[g.sizeIndex]!.label}` : ''}`;

  return (
    <section className="rounded-lg border border-violet-800/70 bg-violet-950/30 p-3 text-sm" aria-live="polite">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="font-medium text-violet-200">Training as {player}</h2>
        <span className="text-xs text-slate-400">This hand: {scoreLabel(hand)}</span>
        {overall && (
          <span className="text-xs text-slate-400">
            {overall.label}: {scoreLabel(overall.score)}
          </span>
        )}
      </div>

      {absent ? (
        <p className="text-slate-400">{player} is not dealt into this hand — go to the next hand.</p>
      ) : spot ? (
        <div className="flex flex-col gap-2">
          <p className="text-slate-200">
            What does <span className="font-semibold">{player}</span> do?{' '}
            <span className="text-slate-400">
              Pot {fmt(spot.pot)}
              {spot.toCall > 0 ? ` · ${fmt(spot.toCall)} to call` : ''}
            </span>
          </p>
          {!choosingSize ? (
            <div className="flex flex-wrap gap-2">
              {spot.categories.map((c) => (
                <button key={c} type="button" onClick={() => pick(c)} className={BUTTON[c]}>
                  {categoryLabel(spot, c)}
                  {c === 'passive' && spot.toCall > 0 ? ` ${fmt(spot.toCall)}` : ''}
                  <kbd className="ml-1.5 text-[10px] opacity-60">{KEYS[c][0]!.toUpperCase()}</kbd>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400">{categoryLabel(spot, 'aggressive')} size:</span>
              {spot.sizes.map((s, i) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => onAnswer(spot, { category: 'aggressive', sizeIndex: i })}
                  className={BUTTON.aggressive}
                  title={s.allIn ? 'All-in' : `${spot.aggressiveVerb === 'raise' ? 'Raise to' : 'Bet'} ${fmt(s.to)}`}
                >
                  {s.label}
                  <kbd className="ml-1.5 text-[10px] opacity-60">{i + 1}</kbd>
                </button>
              ))}
              <button type="button" onClick={() => setSizing(undefined)} className="text-slate-400 hover:text-slate-200">
                Back
              </button>
            </div>
          )}
        </div>
      ) : feedback ? (
        <p className={feedback.grade.correct ? 'text-emerald-300' : 'text-red-300'}>
          {feedback.grade.correct ? '✓ Right' : '✗ Not quite'} — {player}: {actualText(feedback.spot)}
          {!feedback.grade.correct || feedback.grade.sizing === false ? (
            <span className="text-slate-400"> · you: {guessText(feedback.spot, feedback.guess)}</span>
          ) : null}
          {feedback.grade.correct && feedback.grade.sizing === false && <span className="text-amber-300"> (size off)</span>}
        </p>
      ) : (
        <p className="text-slate-400">Play the hand — it stops before each of {player}&apos;s decisions.</p>
      )}
    </section>
  );
}

const BUTTON: Record<GuessCategory, string> = {
  fold: 'rounded-md bg-slate-700 px-3 py-1.5 font-medium text-slate-100 hover:bg-slate-600',
  passive: 'rounded-md bg-sky-700 px-3 py-1.5 font-medium text-white hover:bg-sky-600',
  aggressive: 'rounded-md bg-red-700 px-3 py-1.5 font-medium text-white hover:bg-red-600',
};
