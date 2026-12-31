import { describe, expect, test } from 'vitest';
import { findPedal, pedalBelief } from '../src/engine/pedal';
import type { Note } from '../src/engine/types';
import { pedalFrom } from '../src/app/marks';
import { toMusicXml } from '../src/notation/musicxml';
import { findPedalMarks, pressesOf } from '../src/notation/pedal';
import { writeScore } from '../src/notation/score';

const press = (start: number, end: number) => ({ start, end, kind: 'sustain' as const });

describe('hearing the pedal', () => {
  test('belief weighs every way to lay presses', () => {
    // One press from 2 to 6 stands out.
    const T = 10, score = new Float32Array(T * T).fill(-8);
    score[2 * T + 6] = 9;
    const b = pedalBelief(score, T, 0);
    for (let i = 0; i < T; i++) if (i >= 2 && i < 6) expect(b[i]).toBeGreaterThan(0.95); else expect(b[i]).toBeLessThan(0.05);
  });

  // Broken chords, eight seconds each: the first without the pedal, the second with it, then silence.
  const step = 0.0232, N = Math.round(20 / step), notes: Note[] = [];
  for (let i = 0; i < 32; i++) notes.push({ start: 1 + i * 0.25, end: 1 + (i + 1) * 0.25, pitch: 40 + [0, 7, 12, 16][i % 4], velocity: 60 });
  for (let i = 0; i < 32; i++) notes.push({ start: 9 + i * 0.25, end: Math.min(17, 9 + (i + 4) * 0.25), pitch: 40 + [0, 7, 12, 16][i % 4], velocity: 60 });
  const level = Array.from({ length: 400 }, (_, i) => (i * 0.05 > 0.95 && i * 0.05 < 17.2 ? -30 : -75)), flat = (v: number) => new Float64Array(N).fill(v);
  const down = (p: [number, number][], t: number) => p.some(([a, b]) => a <= t && b > t);
  test('where the network is unsure, the notes decide', () => {
    const p = findPedal({ step, plain: flat(0.6), keen: flat(0.75) }, notes, [], level);
    expect([2, 4, 6].map((t) => down(p, t))).toEqual([false, false, false]);
    expect([11, 13, 15].map((t) => down(p, t))).toEqual([true, true, true]);
  });
  test('where the network is sure, it is believed, but not in silence', () => {
    const p = findPedal({ step, plain: flat(0.995), keen: flat(0.999) }, notes.slice(0, 32), [[0, 20]], level);
    expect([2, 4, 6].every((t) => down(p, t))).toBe(true);
    expect([0.4, 19].some((t) => down(p, t))).toBe(false);
  });
  test('where the pedal shows in the notes of a piano, they overrule even a sure network', () => {
    const p = findPedal({ step, plain: flat(0.995), keen: flat(0.999) }, notes, [[0, 20]], level);
    expect([2, 4, 6].some((t) => down(p, t))).toBe(false);
    expect([11, 13, 15].every((t) => down(p, t))).toBe(true);
  });
  test('nothing played, no pedal', () => expect(findPedal({ step, plain: flat(0.9), keen: flat(0.9) }, [], [[0, 5]], level)).toEqual([]));
});

describe('pedal marks', () => {
  // Four bars of 4/4, a chord on each half and quarters above.
  const beats = Array.from({ length: 17 }, (_, i) => 1 + i * 0.5), notes: Note[] = [], position: number[] = [];
  for (let b = 0; b < 16; b++) {
    notes.push({ start: beats[b], end: beats[b] + 0.45, pitch: 72 + (b % 5), velocity: 60 }); position.push(b * 12);
    if (b % 2 === 0) for (const pitch of [48, 52, 55]) { notes.push({ start: beats[b], end: beats[b] + 0.95, pitch, velocity: 60 }); position.push(b * 12); }
  }
  const r = { beats, beatsPerBar: 4, firstDownbeat: 0, position, confidence: beats.map(() => 1) }, write = (pedals: ReturnType<typeof press>[], choice = {}) => writeScore({ notes, pedals }, r, choice);
  const cues = (s: ReturnType<typeof writeScore>) => s.bars.flatMap((b) => b.cues.filter((c) => c.pedal).map((c) => `${b.number}.${c.at / 24 + 1} ${c.pedal}`));
  // Lifted with every new bar and pressed just after.
  const legato = [press(1.15, 3.05), press(3.2, 5.02), press(5.2, 7.04)];
  test('late presses belong to the chord they catch, and quick lifts are changes', () => {
    expect(findPedalMarks(legato, notes.map((n) => ({ time: n.start, beat: true }))).map((m) => `${m.time} ${m.kind}`)).toEqual(['1 down', '3 change', '5 change', '7 up']);
    expect(cues(write(legato))).toEqual(['1.1 start', '2.1 change', '3.1 change', '3.5 stop']);
  });
  test('are written in order and always closed', () => {
    for (const p of [legato, [press(0, 0.8)], [press(1.6, 30)], [press(1.1, 1.3), press(1.35, 1.6), press(6, 6.2)]]) {
      const kinds = [...toMusicXml(write(p), 'x').matchAll(/<pedal type="(\w+)"/g)].map((m) => m[1]);
      let down = false;
      for (const k of kinds) { expect(k === 'start').toBe(!down); down = k !== 'stop'; }
      expect(down).toBe(false);
    }
    expect(toMusicXml(write([press(0, 0.8)]), 'x')).not.toContain('<pedal');
  });
  test('can be set and taken away, and played back that way', () => {
    const s = write(legato), i = notes.findIndex((n) => n.start === 3 && n.pitch === 48), set = pedalFrom(s, notes, i, 'up'), t = write(legato, { pedal: set });
    expect(cues(t)).toEqual(['1.1 start', '1.5 stop', '3.1 start', '3.5 stop']);
    expect(cues(write(legato, { pedal: pedalFrom(t, notes, i) }))).toEqual(['1.1 start', '3.1 change', '3.5 stop']);
    expect(cues(write(legato, { pedal: [] }))).toEqual([]);
    // Up and down on one bar line is a change at the start of the new bar.
    expect(cues(write([], { pedal: [{ time: 1, kind: 'down' }, { time: 3, kind: 'up' }, { time: 3, kind: 'down' }, { time: 5, kind: 'up' }] }))).toEqual(['1.1 start', '2.1 change', '2.5 stop']);
    expect(pressesOf(s.pedal, 9).map((p) => [p.start, p.end])).toEqual([[1, 3], [3.1, 5], [5.1, 7]]);
  });
});
