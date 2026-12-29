import type { Note } from '../engine/types';
import { TICKS, type Rhythm } from '../timing/beats';

/**
 * rhythm: share of neighbouring notes written the right distance apart, so one slip costs one step.
 * steady: the same, but allowing the whole piece to be written in, say, half-length notes, which is
 *   a fair way to write it and one tap to change.
 * bars: share of real bar lines that were found, less invented ones (F1 score).
 */
export function rhythmScore(notes: (Note & { beat: number })[], beats: number[], beatsPerBar: number, r: Rhythm): { rhythm: number; steady: number; bars: number } {
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].beat - notes[b].beat || notes[a].start - notes[b].start);
  const RATIOS = [1, 2, 0.5, 1.5, 2 / 3, 3, 1 / 3];
  const good = RATIOS.map(() => 0);
  let total = 0;
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1], b = order[i], want = Math.round((notes[b].beat - notes[a].beat) * TICKS);
    if (want === 0) continue;
    total++;
    RATIOS.forEach((x, k) => { if (Math.abs(r.position[b] - r.position[a] - want * x) < 0.01) good[k]++; });
  }
  const end = Math.max(...notes.map((n) => n.start)) + 0.1, first = Math.min(...notes.map((n) => n.start)) - 0.1;
  const real = beats.filter((t, i) => i % beatsPerBar === 0 && t < end && t > first), found = r.beats.filter((t, i) => i % r.beatsPerBar === r.firstDownbeat && t < end && t > first);
  const hit = real.filter((t) => found.some((f) => Math.abs(f - t) < 0.08)).length;
  return { rhythm: total ? good[0] / total : 1, steady: total ? Math.max(...good) / total : 1, bars: (2 * hit) / Math.max(1, real.length + found.length) };
}
