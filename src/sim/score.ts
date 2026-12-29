import type { Note } from '../engine/types';

export interface Accuracy { played: number; written: number; correct: number }

/** Matches notes by key and start time (within 60 ms). */
export function compare(played: Note[], written: Note[], tolerance = 0.06): Accuracy {
  const used = new Set<Note>();
  let correct = 0;
  for (const p of played) {
    let best: Note | undefined, d = tolerance;
    for (const w of written) if (w.pitch === p.pitch && !used.has(w) && Math.abs(w.start - p.start) < d) { d = Math.abs(w.start - p.start); best = w; }
    if (best) { used.add(best); correct++; }
  }
  return { played: played.length, written: written.length, correct };
}
export const add = (a: Accuracy, b: Accuracy): Accuracy => ({ played: a.played + b.played, written: a.written + b.written, correct: a.correct + b.correct });
export const NONE: Accuracy = { played: 0, written: 0, correct: 0 };
/** 100 means every note found and nothing invented. */
export const f1 = (a: Accuracy): number => (200 * a.correct) / Math.max(1, a.played + a.written);
