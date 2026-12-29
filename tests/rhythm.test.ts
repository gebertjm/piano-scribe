import { describe, expect, test } from 'vitest';
import { toBarMidi } from '../src/engine/midi';
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { compoundPieces, madeUp, repertoire, waltzes } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { findRhythm, retime, rhythmFromTaps, setMeter, TICKS } from '../src/timing/beats';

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
    for (const c of ['double', 'halve', 'shift', { beatsPerBar: 3 }, { beatsPerBar: 2, compound: true }] as const) for (const base of [r, retime(r, 'shift')]) {
      const x = typeof c === 'string' ? retime(base, c) : setMeter(base, p.notes, c);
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

describe('6/8', () => {
  const play = (w: ReturnType<typeof repertoire>[number], seed: number) => ({ w, ...performWithBeats(w.notes, seed, LOOSE, w.bpm) });
  const six = [51, 52, 53].flatMap((s) => compoundPieces(s).map((w, k) => play(w, s * 7 + k)));
  const taps = (p: (typeof six)[number], seed: number) => { const r = new Random(seed), last = Math.ceil(Math.max(...p.notes.map((n) => n.beat))); return p.beats.slice(0, last + 1).map((t) => t + 0.05 + 0.03 * r.normal()); };
  test('is told apart from other meters', () => {
    expect(mean(six.map((p) => Number(!!findRhythm(p.notes)!.compound)))).toBeGreaterThan(0.85);
    const others = [51, 52, 53, 54, 55, 56, 57, 58].flatMap((s) => [...waltzes(s), ...repertoire(s).filter((w) => !w.name.startsWith('nocturne')), ...madeUp(s).filter((w) => !w.compound)].map((w, k) => play(w, s * 7 + k)));
    expect(mean(others.map((p) => Number(!findRhythm(p.notes)!.compound)))).toBeGreaterThan(0.93);
  });
  test('chosen by hand, puts the eighths in threes', () => {
    expect(mean(six.map((p) => rhythmScore(p.notes, p.beats, p.w.beatsPerBar, setMeter(findRhythm(p.notes, { beatsPerBar: 3 })!, p.notes, { beatsPerBar: p.w.beatsPerBar, compound: true })).rhythm))).toBeGreaterThan(0.85);
  });
  test('follows tapped beats, and gives way when they split in two', () => {
    expect(mean(six.map((p) => rhythmScore(p.notes, p.beats, p.w.beatsPerBar, rhythmFromTaps(p.notes, taps(p, 3), { beatsPerBar: p.w.beatsPerBar, compound: true })!).rhythm))).toBeGreaterThan(0.9);
    const march = all.filter((p) => p.w.name === 'dotted march' || p.w.name.startsWith('broken'));
    expect(march.every((p) => !rhythmFromTaps(p.notes, taps(p, 4), { beatsPerBar: 2, compound: true })!.compound)).toBe(true);
  });
  test('and back to 3/4 keeps the rhythm of a waltz', () => {
    const w = play(waltzes(51)[0], 4), r = findRhythm(w.notes, { beatsPerBar: 3 })!, back = setMeter(setMeter(r, w.notes, { beatsPerBar: 2, compound: true }), w.notes, { beatsPerBar: 3 });
    expect(back.compound).toBeUndefined();
    const ratio = (back.position[40] - back.position[0]) / (r.position[40] - r.position[0]);
    expect(r.position.every((x, i) => Math.abs((back.position[i] - back.position[0]) - (x - r.position[0]) * ratio) < 0.01)).toBe(true);
  });
  test('MIDI says so', () => expect(Buffer.from(toBarMidi({ notes: six[0].notes, pedals: [] }, { ...findRhythm(six[0].notes, { beatsPerBar: 2, compound: true })! }, 'x')).toString('hex')).toContain('ff580406032408'));
});
