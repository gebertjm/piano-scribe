import { describe, expect, test } from 'vitest';
import { toBarMidi } from '../src/engine/midi';
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { repertoire } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { findRhythm, retime, rhythmFromTaps, TICKS } from '../src/timing/beats';

const played = (seed: number) => repertoire(seed).map((w, k) => ({ w, ...performWithBeats(w.notes, seed * 7 + k, LOOSE, w.bpm) }));
const all = [51, 52, 53].flatMap(played), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

test('reads the rhythm of loosely played pieces', () => {
  expect(mean(all.map((p) => rhythmScore(p.notes, p.beats, p.w.beatsPerBar, findRhythm(p.notes)!).steady))).toBeGreaterThan(0.9);
});
test('follows taps that lag and wobble', () => {
  const r = new Random(9);
  expect(mean(all.map((p) => {
    const last = Math.ceil(Math.max(...p.notes.map((n) => n.beat)));
    return rhythmScore(p.notes, p.beats, p.w.beatsPerBar, rhythmFromTaps(p.notes, p.beats.slice(0, last + 1).map((t) => t + 0.06 + 0.03 * r.normal()))!).rhythm;
  }))).toBeGreaterThan(0.93);
});
// A long pause can sound like an extra beat, and may be written as one. It must not disturb what follows.
test('the rhythm resumes unchanged after a pause', () => {
  const notes = Array.from({ length: 24 }, (_, i) => ({ start: 1 + i * 0.6 + (i >= 13 ? 0.8 : 0), end: 1.5 + i * 0.6 + (i >= 13 ? 0.8 : 0), pitch: 60 + (i % 5), velocity: 70 }));
  const p = findRhythm(notes)!.position;
  const step = p.slice(1).map((x, i) => x - p[i]), unit = step[0];
  expect(step.filter((_, i) => i !== 12).every((d) => d === unit)).toBe(true);
  expect(step[12]).toBeLessThanOrEqual(unit * 2);
});
describe('corrections', () => {
  const p = all[1], r = findRhythm(p.notes)!;
  test('every correction keeps beats in order and notes on them', () => {
    for (const c of ['double', 'halve', 'shift', { beatsPerBar: 3 }] as const) for (const base of [r, retime(r, 'shift')]) {
      const x = retime(base, c);
      expect(x.beats.every((t, i) => i === 0 || t > x.beats[i - 1])).toBe(true);
      expect(x.confidence.length).toBe(x.beats.length);
      expect(x.firstDownbeat).toBeLessThan(x.beatsPerBar);
      const on = p.notes.map((n, i) => [n.start, x.position[i]]).filter(([, q]) => q % TICKS === 0);
      expect(on.filter(([t, q]) => Math.abs(x.beats[q / TICKS] - t) < 0.1).length / on.length).toBeGreaterThan(0.9);
    }
  });
  test('MIDI with bars carries the time signature and closes every note', () => {
    const m = toBarMidi({ notes: p.notes, pedals: [] }, r, 'x'), hex = Buffer.from(m).toString('hex');
    expect(hex).toContain(`ff58040${r.beatsPerBar}0218`);
    expect(new DataView(m.buffer).getUint32(18)).toBe(m.length - 22);
  });
});
test('very short takes have no rhythm rather than a wrong one', () => expect(findRhythm([{ start: 0, end: 1, pitch: 60, velocity: 60 }])).toBeUndefined());
