export interface TrainingScore {
  answered: number;
  correct: number;
  /** Right bet/raise answers whose size was graded, and how many of those had the right size. */
  sized: number;
  sizedRight: number;
}

export function trainingScore(answers: Iterable<{ correct: boolean; sizing?: boolean }>): TrainingScore {
  const s: TrainingScore = { answered: 0, correct: 0, sized: 0, sizedRight: 0 };
  for (const a of answers) {
    s.answered++;
    if (a.correct) s.correct++;
    if (a.sizing !== undefined) {
      s.sized++;
      if (a.sizing) s.sizedRight++;
    }
  }
  return s;
}

export const scoreLabel = (s: TrainingScore) =>
  s.answered
    ? `${s.correct}/${s.answered} right (${Math.round((s.correct / s.answered) * 100)}%)${s.sized ? ` · size ${s.sizedRight}/${s.sized}` : ''}`
    : 'no answers yet';

/** Replayer link that trains as `player` (optionally opening at one of their decisions). */
export const trainHref = (base: string, player: string, actionNumber?: number) =>
  `${base}${base.includes('?') ? '&' : '?'}${new URLSearchParams({ train: player, ...(actionNumber !== undefined ? { action: String(actionNumber) } : {}) })}`;
