import type { Note } from '../engine/types';
import type { LoudMark } from '../notation/dynamics';
import type { KeyMark } from '../notation/key';
import type { PedalMark } from '../notation/pedal';
import { BEAT, places, type Bar, type Score } from '../notation/score';
import type { Rhythm } from '../timing/beats';

/** The bar a note is written in. */
export function barOfNote(score: Score, i: number): Bar {
  const at = places(score).get(i) ?? 0;
  return score.bars.findLast((b) => b.beat * BEAT <= at) ?? score.bars[0];
}

/** Signs the bar a note is in, and what follows up to the next signature, in another key. */
export function keyFrom(score: Score, rhythm: Rhythm, i: number, fifths: number): KeyMark[] {
  const bar = barOfNote(score, i), time = bar === score.bars[0] ? 0 : rhythm.beats[bar.beat], out = [...score.keys.filter((k) => Math.abs(k.time - time) > 0.01), { time, fifths }].sort((a, b) => a.time - b.time);
  // A signature that repeats the one before it is no change.
  return out.filter((k, n) => !n || out[n - 1].fifths !== k.fifths);
}

const at = (m: { time: number }, notes: Note[], i: number): boolean => Math.abs(m.time - notes[i].start) < 0.06;
/** The mark that stands at a note, if there is one. */
export const markAt = (score: Score, notes: Note[], i: number): LoudMark | undefined => score.loud.find((m) => at(m, notes, i));
/** Puts another mark at a note, or takes away the one it has. */
export function loudFrom(score: Score, notes: Note[], i: number, mark?: Omit<LoudMark, 'time'>): LoudMark[] {
  const rest = score.loud.filter((m) => !at(m, notes, i));
  return mark ? [...rest, { time: notes[i].start, ...mark }].sort((a, b) => a.time - b.time) : rest;
}

/** The same for the pedal. */
export const pedalAt = (score: Score, notes: Note[], i: number): PedalMark | undefined => score.pedal.find((m) => at(m, notes, i));
export function pedalFrom(score: Score, notes: Note[], i: number, kind?: PedalMark['kind']): PedalMark[] {
  const rest = score.pedal.filter((m) => !at(m, notes, i));
  return kind ? [...rest, { time: notes[i].start, kind }].sort((a, b) => a.time - b.time) : rest;
}
