import type { Note } from '../engine/types';
import { Random } from './random';

/** A note as written, in beats. */
export interface ScoreNote { beat: number; beats: number; pitch: number; velocity: number; /** Hand it was written for: 0 right, 1 left. Kept apart from `hand`, which would tell the app the answer. */ writtenHand?: number }

export interface Looseness {
  /** How much the tempo wanders from beat to beat (0 = metronome, 0.05 = relaxed, 0.1 = very free). */
  drift: number;
  /** Spread of individual note onsets, in seconds. */
  jitter: number;
  /** Chance per beat of stopping to find the next notes. */
  hesitation: number;
  /** Hesitations stretch the whole beat evenly, as if slowing down, instead of a stop before the next beat. */
  stretched?: boolean;
}
export const LOOSE: Looseness = { drift: 0.05, jitter: 0.012, hesitation: 0.03 };

const CHORDS = [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]], SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];

/** Writes a simple two-hand piece: chords and bass under a wandering melody. */
export function composePiece(seed: number, bars = 8): ScoreNote[] {
  const r = new Random(seed), key = Math.floor(r.next() * 12) - 5, notes: ScoreNote[] = [];
  const add = (beat: number, beats: number, pitch: number, velocity: number) => notes.push({ beat, beats, pitch, velocity, writtenHand: pitch - key < 66 ? 1 : 0 });
  for (let bar = 0; bar < bars; bar++) {
    const chord = CHORDS[bar % 4], broken = r.next() < 0.4;
    add(bar * 4, 4, 36 + key + (chord[0] % 12), 70);
    for (let b = 0; b < 4; b++) {
      const at = bar * 4 + b;
      if (broken) { add(at, 0.5, 48 + key + chord[0], 52); add(at + 0.5, 0.5, 48 + key + r.pick([chord[1], chord[2]]), 48); }
      else if (b % 2 === 0) for (const c of chord) add(at, 2, 48 + key + c, 50);
      const n = r.next() < 0.4 ? 2 : 1;
      for (let j = 0; j < n; j++) add(at + j / n, 1 / n, 67 + key + r.pick(SCALE), 60 + Math.floor(r.next() * 35));
    }
  }
  return notes;
}

/** Plays a written piece the way a person might. Returns what a perfect transcription would contain. */
export function perform(score: ScoreNote[], seed: number, loose: Looseness = LOOSE, bpm = 96): Note[] {
  return performWithBeats(score, seed, loose, bpm).notes;
}

/** As `perform`, also saying when each beat fell and which beat each note was written on. */
export function performWithBeats(score: ScoreNote[], seed: number, loose: Looseness = LOOSE, bpm = 96): { notes: (Note & { beat: number; beats: number; writtenHand?: number })[]; beats: number[]; pauses: { beat: number; seconds: number }[] } {
  const r = new Random(seed + 1000), beats = Math.ceil(Math.max(...score.map((n) => n.beat + n.beats))) + 1;
  const at = [0.5], playing: number[] = [], pauses: { beat: number; seconds: number }[] = [];
  let d = 60 / bpm;
  const mid = d;
  for (let b = 0; b < beats; b++) {
    d = Math.min(mid * 1.35, Math.max(mid * 0.75, d * (1 + loose.drift * r.normal())));
    const wait = r.next() < loose.hesitation ? 0.3 + 0.7 * r.next() : 0;
    if (wait) pauses.push({ beat: b + 1, seconds: wait });
    playing.push(loose.stretched ? d + wait : d);
    at.push(at[b] + d + wait);
  }
  const time = (x: number) => { const i = Math.min(at.length - 2, Math.floor(x)); return at[i] + (x - i) * playing[i]; };
  const notes = score.map((n) => {
    const start = Math.max(0, time(n.beat) + loose.jitter * r.normal());
    return { start, end: Math.max(start + 0.08, time(n.beat + n.beats) - 0.03), pitch: n.pitch, velocity: n.velocity, beat: n.beat, beats: n.beats, writtenHand: n.writtenHand };
  }).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  return { notes, beats: at, pauses };
}
