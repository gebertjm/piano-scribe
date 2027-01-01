import { describe, expect, test } from 'vitest';
import { toBarMidi } from '../src/engine/midi';
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { compoundPieces, contrasts, madeUp, quickThrees, repertoire, waltzes } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { findRhythm, mend, retime, rhythmFromTaps, setMeter, strikes, TICKS } from '../src/timing/beats';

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
describe('pauses', () => {
  const run = (gap: number, at = 13, lengths = (_: number) => 1) => { let t = 1, n = 0; return Array.from({ length: 32 }, (_, i) => { if (i === at) t += gap; const x = { start: t, end: t + lengths(i) * 0.6 - 0.05, pitch: (n % 4 ? 60 : 43) + (i % 5), velocity: 70 }; t += lengths(i) * 0.6; n += lengths(i); return x; }); };
  const steps = (notes: ReturnType<typeof run>) => { const p = findRhythm(notes)!.position; return p.slice(1).map((x, i) => x - p[i]); };
  test('are not written as extra time, however long', () => { for (const gap of [0.3, 0.45, 0.6, 0.8, 1.1, 2]) expect(new Set(steps(run(gap))).size, `${gap} s`).toBe(1); });
  test('are not confused with long notes', () => {
    const long = (i: number) => (i % 8 === 7 ? 2 : 1), d = steps(run(0, 99, long)), unit = Math.min(...d);
    expect(d.map((x) => x / unit)).toEqual(d.map((_, i) => long(i)));
  });
  test('in whole pieces are mostly not written as longer notes', () => {
    let right = 0, all = 0;
    for (const seed of [61, 62, 63, 64]) [...repertoire(seed), ...waltzes(seed)].forEach((w, k) => {
      const p = performWithBeats(w.notes, seed * 7 + k, { ...LOOSE, hesitation: 0.05 }, w.bpm), at = findRhythm(p.notes)!.position;
      for (const { beat } of p.pauses) {
        const after = p.notes.findIndex((n) => n.beat === beat), before = p.notes.reduce((b, n, i) => (n.beat < beat && (b < 0 || n.beat >= p.notes[b].beat) ? i : b), -1);
        if (after < 0 || before < 0) continue;
        all++;
        if (Math.abs(at[after] - at[before] - (beat - p.notes[before].beat) * TICKS) < 0.01) right++;
      }
    });
    expect(all).toBeGreaterThan(60);
    expect(right / all).toBeGreaterThan(0.72);
  });
  test('leave the bar lines after them in place', () => {
    const bars = (loose: typeof LOOSE) => mean([51, 52, 53, 54].flatMap((seed) => repertoire(seed).filter((w) => !w.name.startsWith('nocturne')).map((w, k) => { const p = performWithBeats(w.notes, seed * 7 + k, loose, w.bpm); return rhythmScore(p.notes, p.beats, w.beatsPerBar, findRhythm(p.notes)!).bars; })));
    expect(bars({ ...LOOSE, hesitation: 0.05 })).toBeGreaterThan(0.85);
    expect(bars({ ...LOOSE, hesitation: 0 })).toBeGreaterThan(0.92);
  });
});
test('slow chords between flowing notes keep the tempo', () => {
  const steady = { drift: 0.02, jitter: 0.008, hesitation: 0 }, found = [201, 202, 203, 204, 205, 206].flatMap((seed) => contrasts(seed).map((w, k) => { const p = performWithBeats(w.notes, seed * 7 + k, steady, w.bpm); return rhythmScore(p.notes, p.beats, 4, findRhythm(p.notes)!); }));
  expect(mean(found.map((x) => x.rhythm))).toBeGreaterThan(0.97);
  expect(mean(found.map((x) => x.bars))).toBeGreaterThan(0.93);
});
test('slow chords keep the tempo in loose playing too', () => {
  const found = Array.from({ length: 8 }, (_, k) => 301 + k).flatMap((seed) => contrasts(seed).map((w, k) => { const p = performWithBeats(w.notes, seed * 7 + k, { drift: 0.05, jitter: 0.015, hesitation: 0.03 }, w.bpm); return rhythmScore(p.notes, p.beats, 4, findRhythm(p.notes)!); }));
  expect(mean(found.map((x) => x.rhythm))).toBeGreaterThan(0.9);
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

// Chord, melody note held for two beats, again and again: the wait is part of the music, not a hesitation.
test('long notes that come round in every bar are not taken for pauses', () => {
  const held = Array.from({ length: 12 }, (_, seed) => {
    const notes: { beat: number; beats: number; pitch: number; velocity: number }[] = [], root = (b: number) => [29, 31, 33, 31][b % 4];
    for (let b = 0; b < 8; b++) { for (const k of [0, 7, 12, 16, 23]) notes.push({ beat: b * 3, beats: 3, pitch: root(b) + k, velocity: 70 }); notes.push({ beat: b * 3 + 1, beats: 2, pitch: 64, velocity: 70 }); }
    for (let b = 0; b < 24; b++) { for (const k of [7, 12, 19, 24]) notes.push({ beat: 24 + b, beats: 1, pitch: root(Math.floor(b / 6)) + k, velocity: 70 }); notes.push({ beat: 24.5 + b, beats: 1, pitch: root(Math.floor(b / 6)), velocity: 70 }); }
    return performWithBeats(notes, seed, LOOSE, 62);
  });
  const read = held.map((p) => { const r = findRhythm(p.notes)!, at = [...new Set(p.notes.map((n, i) => (n.beat < 24 ? r.position[i] / 12 : -1)))].filter((x) => x >= 0).sort((a, b) => a - b); return at.slice(1).filter((x, i) => Math.abs(x - at[i] - (i % 2 ? 2 : 1)) < 0.01).length / (at.length - 1); });
  expect(mean(read)).toBeGreaterThan(0.9);
});

test('fast arpeggios from uneven fingers are written in one note value', () => {
  const steps = Array.from({ length: 16 }, (_, seed) => {
    const notes = Array.from({ length: 24 }, (_, i) => ({ beat: Math.floor(i / 4), beats: 1, pitch: 41 + [0, 7, 12, 16][i % 4], velocity: 70 }));
    for (let i = 0; i < 96; i++) notes.push({ beat: 6 + i / 4, beats: 0.25, pitch: 33 + [0, 2, 4, 2][Math.floor(i / 24)] + [0, 4, 7, 12, 16, 19, 24, 19, 16, 12, 7, 4][i % 12], velocity: 65 });
    const p = performWithBeats(notes, seed, { ...LOOSE, jitter: 0.022 }, 100), r = findRhythm(p.notes)!, run = p.notes.map((n, i) => ({ beat: n.beat, at: r.position[i] })).filter((n) => n.beat >= 6).map((n) => n.at);
    const length = run.slice(1).map((x, i) => x - run[i]);
    return Math.max(...[2, 3, 4, 6, 12].map((v) => length.filter((x) => x === v).length)) / length.length;
  });
  expect(mean(steps)).toBeGreaterThan(0.9);
});

// Practising: the same arpeggio up and down, slowly and then fast, with a breath of any length between.
describe('arpeggios practised with breaths between', () => {
  const LOW = [0, 7, 12, 16, 19, 24], UP = [...LOW, ...LOW.slice(1, -1).reverse()];
  const session = (seed: number, speeds: number[]) => {
    const r = new Random(seed), notes: { start: number; end: number; pitch: number; velocity: number; phrase: number }[] = [];
    let t = 0.5;
    speeds.forEach((step, phrase) => {
      for (const d of [...UP, ...UP, 0]) { const g = step * (1 + 0.09 * r.normal()); notes.push({ start: t, end: t + g * 1.1, pitch: 29 + d, velocity: 65, phrase }); t += g; }
      t += 0.8 + 1.2 * r.next();
    });
    const at = findRhythm(notes)!.position;
    return speeds.map((_, k) => { const own = notes.flatMap((n, i) => (n.phrase === k ? [at[i]] : [])); return { start: own[0] % TICKS, steps: own.slice(1).map((x, i) => x - own[i]) }; });
  };
  const usual = (steps: number[]) => [...steps].sort((a, b) => a - b)[steps.length >> 1], sessions = (speeds: number[]) => Array.from({ length: 12 }, (_, k) => session(k + 1, speeds)).flat();
  test('start on the beat after every breath', () => {
    const all = sessions([0.38, 0.38, 0.14, 0.14, 0.38, 0.14]);
    expect(all.filter((p) => p.start === 0).length / all.length).toBeGreaterThan(0.95);
  });
  test('a phrase that slipped by a little is put back on the beat', () => {
    // Four phrases in 6/8, two bars each and half a bar of silence, the third written a sixth of a beat late.
    const right = Array.from({ length: 4 }, (_, k) => Array.from({ length: 12 }, (_, i) => ({ phrase: k, at: k * 5 * TICKS + i * 4 }))).flat(), eighth = 0.36;
    const notes = right.map((x, i) => ({ start: 0.5 + (x.at / 4) * eighth, end: 0.8 + (x.at / 4) * eighth, pitch: 29 + UP[(i % 12) % UP.length], velocity: 65 }));
    const beats = Array.from({ length: 20 }, (_, b) => 0.5 + b * 3 * eighth), slipped = { beats, beatsPerBar: 2, compound: true as const, firstDownbeat: 0, confidence: beats.map(() => 1), position: right.map((x) => x.at + (x.phrase === 2 ? 2 : 0)) };
    expect(mend(strikes(notes), slipped, notes).position.map((x) => x % TICKS)).toEqual(right.map((x) => x.at % TICKS));
  });
  test('are written in one note value, in even notes', () => {
    const all = sessions([0.38, 0.38, 0.14, 0.14, 0.38, 0.14]);
    expect(mean(all.map((p) => p.steps.filter((x) => x === usual(p.steps)).length / p.steps.length))).toBeGreaterThan(0.95);
  });
  test('get shorter notes when played faster, not a faster beat', () => {
    for (let seed = 1; seed <= 6; seed++) { const [slow, fast] = session(seed, [0.38, 0.14, 0.38, 0.14]).map((p) => usual(p.steps)); expect(slow, `seed ${seed}`).toBeGreaterThan(fast); }
  });
});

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
  test('is not heard in quick waltzes that go low note, chord, chord', () => {
    const quick = Array.from({ length: 12 }, (_, k) => k + 71).flatMap((s) => [waltzes(s, true)[1], ...quickThrees(s, 8).filter((w) => w.name === 'quick waltz, low chord chord')].map((w, k) => play(w, s * 7 + k)));
    const read = quick.map((p) => findRhythm(p.notes)!);
    expect(quick.length).toBeGreaterThan(25);
    expect(read.filter((x) => x.beatsPerBar === 3 && !x.compound).length / quick.length).toBeGreaterThan(0.9);
    expect(mean(quick.map((p, i) => rhythmScore(p.notes, p.beats, 3, read[i]).rhythm))).toBeGreaterThan(0.8);
  });
  test('is still heard in ballads that repeat a chord on every eighth', () => {
    const slow = Array.from({ length: 10 }, (_, k) => k + 71).map((s) => play(compoundPieces(s).find((w) => w.name === 'ballad 12/8')!, s));
    expect(slow.filter((p) => findRhythm(p.notes)!.compound).length).toBeGreaterThan(8);
  });
  test('and back to 3/4 keeps the rhythm of a waltz', () => {
    const w = play(waltzes(51)[0], 4), r = findRhythm(w.notes, { beatsPerBar: 3 })!, back = setMeter(setMeter(r, w.notes, { beatsPerBar: 2, compound: true }), w.notes, { beatsPerBar: 3 });
    expect(back.compound).toBeUndefined();
    const ratio = (back.position[40] - back.position[0]) / (r.position[40] - r.position[0]);
    expect(r.position.every((x, i) => Math.abs((back.position[i] - back.position[0]) - (x - r.position[0]) * ratio) < 0.01)).toBe(true);
  });
  test('MIDI says so', () => expect(Buffer.from(toBarMidi({ notes: six[0].notes, pedals: [] }, { ...findRhythm(six[0].notes, { beatsPerBar: 2, compound: true })! }, 'x')).toString('hex')).toContain('ff580406032408'));
});
