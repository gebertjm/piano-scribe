import type { ScoreNote } from './piece';
import { composePiece } from './piece';
import { Random } from './random';

/** Written music with known bars, used to check that rhythm is read correctly. */
export interface Written { name: string; beatsPerBar: number; /** Beats split into three: 6/8, 9/8 or 12/8. */ compound?: true; bpm: number; /** Key signature. */ fifths: number; notes: ScoreNote[] }

type Line = [pitch: number, beats: number][];
/** Lays a melody out in time. Pitch 0 is a rest. */
function line(l: Line, start = 0, velocity = 78): ScoreNote[] {
  let at = start;
  return l.flatMap(([pitch, beats]) => { const n = { beat: at, beats, pitch, velocity }; at += beats; return pitch ? [n] : []; });
}

const odeA: Line = [[64, 1], [64, 1], [65, 1], [67, 1], [67, 1], [65, 1], [64, 1], [62, 1], [60, 1], [60, 1], [62, 1], [64, 1]];
const ode: Line = [...odeA, [64, 1.5], [62, 0.5], [62, 2], ...odeA, [62, 1.5], [60, 0.5], [60, 2]];
const minuet: Line = [
  [74, 1], [67, .5], [69, .5], [71, .5], [72, .5], [74, 1], [67, 1], [67, 1], [76, 1], [72, .5], [74, .5], [76, .5], [78, .5], [79, 1], [67, 1], [67, 1],
  [72, 1], [74, .5], [72, .5], [71, .5], [69, .5], [71, 1], [72, .5], [71, .5], [69, .5], [67, .5], [66, 1], [67, .5], [69, .5], [71, .5], [67, .5], [69, 3],
];

export function repertoire(seed: number): Written[] {
  const r = new Random(seed), up = r.pick([-3, 0, 2, 4]);
  // Everything below this is written for the left hand.
  const move = (n: ScoreNote[], split: number) => n.map((x) => ({ ...x, pitch: x.pitch + up, writtenHand: x.writtenHand ?? (x.pitch < split ? 1 : 0) }));
  const bars = (count: number, f: (bar: number) => ScoreNote[]) => Array.from({ length: count }, (_, b) => f(b)).flat();
  const roots = [48, 53, 55, 48, 45, 50, 43, 48], tune = (b: number) => roots[b % 8] + 24;
  // Chords on A and D are minor, which keeps the music in C.
  const third = (b: number) => (roots[b % 8] === 45 || roots[b % 8] === 50 ? 3 : 4);
  const v = (n: number) => n + Math.floor(r.next() * 12);
  const own = Math.floor(new Random(seed).next() * 12) - 5, sharps = (k: number) => (k * 7 + 65) % 12 - 5;
  return [
    { name: 'chords and melody', beatsPerBar: 4, bpm: 96, fifths: sharps(own), notes: composePiece(seed, 12) },
    { name: 'Ode to Joy', beatsPerBar: 4, bpm: 108, fifths: sharps(up), notes: move([...line(ode), ...bars(8, (b) => [48, 52, 55].map((p, i) => ({ beat: b * 4, beats: 4, pitch: p + (b % 4 === 3 && i ? -1 : 0), velocity: 55 })))], 57) },
    { name: 'Minuet in G', beatsPerBar: 3, bpm: 116, fifths: sharps(up + 7), notes: move([...line(minuet), ...line([[55, 2], [57, 1], [59, 3], [60, 3], [59, 3], [57, 3], [55, 3], [50, 1], [47, 1], [43, 1], [50, 3]], 0, 58)], 63) },
    { name: 'waltz', beatsPerBar: 3, bpm: 126, fifths: sharps(up), notes: move(bars(16, (b) => [
      { beat: b * 3, beats: 1, pitch: roots[b % 8] - 12, velocity: v(66) }, ...[1, 2].flatMap((k) => [0, third(b), 7].map((p) => ({ beat: b * 3 + k, beats: 0.8, pitch: roots[b % 8] + p, velocity: v(42) }))),
      ...(b % 2 ? [{ beat: b * 3, beats: 2, pitch: tune(b), velocity: v(74) }, { beat: b * 3 + 2, beats: 1, pitch: tune(b) + 2, velocity: v(70) }] : [{ beat: b * 3, beats: 3, pitch: tune(b) + third(b), velocity: v(76) }])]), 63) },
    { name: 'nocturne (triplets)', beatsPerBar: 4, bpm: 66, fifths: sharps(up), notes: move(bars(8, (b) => [
      ...Array.from({ length: 12 }, (_, i) => ({ beat: b * 4 + i / 3, beats: 1 / 3, pitch: roots[b % 8] - (i % 6 ? 0 : 12) + [0, 7, 12, 12 + third(b), 12, 7][i % 6], velocity: v(40), writtenHand: 1 })),
      { beat: b * 4, beats: 2, pitch: tune(b) + third(b), velocity: v(76) }, { beat: b * 4 + 2, beats: 1, pitch: tune(b) + 7, velocity: v(74) }, { beat: b * 4 + 3, beats: 1, pitch: tune(b) + 5, velocity: v(72) }]), 0) },
    { name: 'broken chords (Alberti)', beatsPerBar: 4, bpm: 100, fifths: sharps(up), notes: move(bars(10, (b) => [
      ...Array.from({ length: 8 }, (_, i) => ({ beat: b * 4 + i / 2, beats: 0.5, pitch: roots[b % 8] + [0, 7, third(b), 7][i % 4], velocity: v(48) })),
      ...line(b % 2 ? [[tune(b), 1], [tune(b) + 2, .5], [tune(b) + third(b), .5], [tune(b) + 2, 2]] : [[tune(b) + 7, 2], [tune(b) + 5, 1], [tune(b) + third(b), 1]], b * 4)]), 63) },
    { name: 'dotted march', beatsPerBar: 4, bpm: 104, fifths: sharps(up), notes: move(bars(10, (b) => [
      ...[0, 2].map((k) => ({ beat: b * 4 + k, beats: 1, pitch: roots[b % 8] - (k ? 5 : 12), velocity: v(62) })), ...[1, 3].flatMap((k) => [third(b), 7].map((p) => ({ beat: b * 4 + k, beats: 1, pitch: roots[b % 8] + p, velocity: v(46) }))),
      ...line([[tune(b), .75], [tune(b) + 2, .25], [tune(b) + third(b), 1], [tune(b) + 7, .75], [tune(b) + 5, .25], [tune(b) + third(b), 1]], b * 4)]), 63) },
  ];
}

const greensleeves: Line = [[0, 5], [69, 1], [72, 2], [74, 1], [76, 1.5], [77, .5], [76, 1], [74, 2], [71, 1], [67, 1.5], [69, .5], [71, 1], [72, 2], [69, 1], [69, 1.5], [68, .5], [69, 1], [71, 2], [68, 1], [64, 2], [69, 1],
  [72, 2], [74, 1], [76, 1.5], [77, .5], [76, 1], [74, 2], [71, 1], [67, 1.5], [69, .5], [71, 1], [72, 1.5], [71, .5], [69, 1], [68, 1.5], [66, .5], [68, 1], [69, 6]];
const silent: Line = [[67, 1.5], [69, .5], [67, 1], [64, 3], [67, 1.5], [69, .5], [67, 1], [64, 3], [74, 2], [74, 1], [71, 3], [72, 2], [72, 1], [67, 3], [69, 2], [69, 1], [72, 1.5], [71, .5], [69, 1], [67, 1.5], [69, .5], [67, 1], [64, 3]];
const row: Line = [[60, 3], [60, 3], [60, 2], [62, 1], [64, 3], [64, 2], [62, 1], [64, 2], [65, 1], [67, 6], [72, 1], [72, 1], [72, 1], [67, 1], [67, 1], [67, 1], [64, 1], [64, 1], [64, 1], [60, 1], [60, 1], [60, 1], [67, 2], [65, 1], [64, 2], [62, 1], [60, 6]];
const washer: Line = [71, 67, 67, 62, 67, 67, 71, 67, 71, 74, 72, 71, 72, 69, 69, 64, 69, 69, 72, 69, 72, 76, 74, 72, 71, 67, 67, 62, 67, 67, 71, 67, 71, 74, 72, 71, 72, 71, 72, 69, 74, 72, 71, 67, 67, 67].map((x, i) => [x, i === 45 ? 3 : 1]);
const grace: Line = [[0, 2], [62, 1], [67, 2], [71, .5], [67, .5], [71, 2], [69, 1], [67, 2], [64, 1], [62, 2], [62, 1], [67, 2], [71, .5], [67, .5], [71, 2], [69, 1], [74, 3], [74, 2], [71, 1], [74, 2], [71, .5], [67, .5], [71, 2], [69, 1], [67, 2], [64, 1], [62, 2], [62, 1], [67, 2], [71, .5], [67, .5], [71, 2], [69, 1], [67, 3]];

/**
 * Music in 6/8, 9/8 and 12/8, written in eighth notes and counted in dotted quarters. Nothing marked
 * `unseen` was used to tune how the beat is found.
 */
export function compoundPieces(seed: number, unseen = false): Written[] {
  const r = new Random(seed + 77), up = r.pick([-3, 0, 2, 4]), v = (n: number) => n + Math.floor(r.next() * 12), sharps = (k: number) => (k * 7 + 65) % 12 - 5;
  const third = (n: ScoreNote[]) => n.map((x) => ({ ...x, beat: x.beat / 3, beats: x.beats / 3 }));
  const make = (name: string, beatsPerBar: number, bpm: number, key: number, right: ScoreNote[], left: ScoreNote[]): Written => ({ name, beatsPerBar, compound: true, bpm, fifths: sharps(up + key), notes: third([...right.map((x) => ({ ...x, writtenHand: 0 })), ...left.map((x) => ({ ...x, writtenHand: 1 }))]).map((x) => ({ ...x, pitch: x.pitch + up })) });
  const bars = (count: number, f: (bar: number) => ScoreNote[]) => Array.from({ length: count }, (_, b) => f(b)).flat();
  const minor = (p: number) => p % 12 === 9 || p % 12 === 2 || p % 12 === 4 ? 3 : 4;
  const rolled = (roots: number[], from = 0, per = 6) => bars(roots.length, (b) => Array.from({ length: per }, (_, i) => ({ beat: (b + from) * per + i, beats: 1, pitch: roots[b] + [0, 7, 12, 12 + minor(roots[b]), 12, 7][i % 6], velocity: v(i % 6 ? 42 : 54) })));
  const strummed = (roots: number[]) => bars(roots.length, (b) => [0, 3].flatMap((k) => [{ beat: b * 6 + k, beats: 1, pitch: roots[b] - (k ? 5 : 12), velocity: v(62) }, ...[0, minor(roots[b]), 7].map((p) => ({ beat: b * 6 + k + 2, beats: 1, pitch: roots[b] + p, velocity: v(44) }))]));
  const low = (roots: number[], per = 6) => bars(roots.length, (b) => Array.from({ length: per / 3 }, (_, k) => ({ beat: b * per + k * 3, beats: 3, pitch: roots[b] - (k % 2 ? 5 : 12), velocity: v(58) })));
  const roots = [48, 53, 55, 48, 45, 50, 43, 48], scale = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];
  if (unseen) return [
    make('Row Your Boat', 2, 76, 0, line(row), strummed([48, 48, 48, 48, 48, 48, 43, 48])),
    make('Irish Washerwoman', 2, 112, 7, line(washer), low([55, 55, 57, 57, 55, 55, 50, 55])),
    make('siciliana', 2, 44, 0, bars(8, (b) => line([[72 + r.pick(scale), 1.5], [72 + r.pick(scale), .5], [72 + r.pick(scale), 1], [72 + r.pick(scale), 2], [72 + r.pick(scale), 1]], b * 6, v(74))), bars(8, (b) => [0, 3].map((k) => ({ beat: b * 6 + k, beats: k ? 3 : 2, pitch: roots[b] - (k ? 5 : 12), velocity: v(56) })))),
  ];
  let at = 7;
  const step = () => { at = Math.max(0, Math.min(9, at + r.pick([-2, -1, -1, 1, 1, 2]))); return 72 + scale[at]; };
  return [
    make('Greensleeves', 2, 58, 0, line(greensleeves), rolled([45, 43, 45, 40, 45, 43, 40, 45], 1)),
    make('jig', 2, 108, 0, bars(10, (b) => line(b % 4 === 3 ? [[step(), 2], [step(), 1], [step(), 3]] : [1, 1, 1, 1, 1, 1].map((n) => [step(), n]), b * 6, v(74))), low([...roots, 43, 48])),
    make('Silent Night', 2, 48, 0, line(silent).map((n) => ({ ...n, pitch: n.pitch + 12 })), rolled([48, 48, 43, 48, 53, 48])),
    make('barcarolle', 2, 60, 0, bars(10, (b) => line(b % 3 === 0 ? [[step(), 3], [step(), 2], [step(), 1]] : b % 3 === 1 ? [[step(), 5], [step(), .5], [step(), .5]] : [[step(), 6]], b * 6, v(76))), rolled([...roots, 43, 48])),
    make('lilting dance', 2, 88, 0, bars(10, (b) => line(b % 4 === 3 ? [[step(), 6]] : b % 2 ? [[step(), 1], [step(), 1], [step(), 1], [step(), 2], [step(), 1]] : [[step(), 2], [step(), 1], [step(), 2], [step(), 1]], b * 6, v(76))), strummed([...roots, 43, 48])),
    make('flowing 9/8', 3, 66, 0, bars(8, (b) => line(Array.from({ length: 9 }, () => [step(), 1]), b * 9, v(66))), low(roots, 9)),
    make('ballad 12/8', 4, 60, 0, bars(6, (b) => [...line([[step(), 5], [step(), 1], [step(), 3], [step(), 3]], b * 12, v(80)), ...Array.from({ length: 12 }, (_, i) => [0, minor(roots[b])].map((p) => ({ beat: b * 12 + i, beats: 1, pitch: roots[b] + 12 + p, velocity: v(42) }))).flat()]), bars(6, (b) => [0, 6].map((k) => ({ beat: b * 12 + k, beats: 6, pitch: roots[b] - (k ? 5 : 12), velocity: v(60) })))),
  ];
}

/** Music in three that is easily mistaken for 6/8, kept apart from tuning in the same way. */
export function waltzes(seed: number, unseen = false): Written[] {
  const r = new Random(seed + 177), up = r.pick([-3, 0, 2, 4]), v = (n: number) => n + Math.floor(r.next() * 12), sharps = (k: number) => (k * 7 + 65) % 12 - 5;
  const roots = [48, 53, 55, 48, 45, 50, 43, 48], minor = (p: number) => (p % 12 === 9 || p % 12 === 2 || p % 12 === 4 ? 3 : 4), scale = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];
  const make = (name: string, bpm: number, key: number, right: ScoreNote[], left: ScoreNote[]): Written => ({ name, beatsPerBar: 3, bpm, fifths: sharps(up + key), notes: [...right.map((x) => ({ ...x, writtenHand: 0 })), ...left.map((x) => ({ ...x, writtenHand: 1 }))].map((x) => ({ ...x, pitch: x.pitch + up })) });
  const oom = (list: number[]) => list.flatMap((p, b) => [{ beat: b * 3, beats: 1, pitch: p - 12, velocity: v(66) }, ...[1, 2].flatMap((k) => [0, minor(p), 7].map((q) => ({ beat: b * 3 + k, beats: .8, pitch: p + q, velocity: v(42) })))]);
  let at = 7;
  const step = () => { at = Math.max(0, Math.min(9, at + r.pick([-2, -1, -1, 1, 1, 2]))); return 72 + scale[at]; };
  const tune = (count: number, f: (b: number) => number[]) => Array.from({ length: count }, (_, b) => line(f(b).map((n) => [step(), n]), b * 3, v(76))).flat();
  if (unseen) return [
    make('Amazing Grace', 84, 7, line(grace), [55, 55, 55, 60, 55, 55, 50, 50, 55, 55, 60, 55, 55, 50, 55].slice(0, 14).flatMap((p, b) => [0, 1, 2].map((k) => ({ beat: b * 3 + 3 + k, beats: 1, pitch: p - 12 + [0, 7, 12][k], velocity: v(50) })))),
    make('quick waltz, plain', 168, 0, tune(16, (b) => (b % 4 === 3 ? [3] : b % 2 ? [1, 1, 1] : [2, 1])), oom([...roots, ...roots])),
  ];
  return [
    make('waltz with running notes', 150, 0, tune(16, (b) => (b % 4 === 3 ? [3] : [.5, .5, .5, .5, .5, .5])), oom([...roots, ...roots])),
    make('slow three', 72, 0, tune(10, (b) => (b % 2 ? [1.5, .5, 1] : [1, .5, .5, 1])), [...roots, 43, 48].flatMap((p, b) => [0, 1, 2].map((k) => ({ beat: b * 3 + k, beats: 1, pitch: p - 12 + [0, 7, 12][k], velocity: v(50) })))),
    make('minuet, broken eighths', 112, 0, tune(12, (b) => (b % 2 ? [2, 1] : [1, 1, 1])), [...roots, 45, 50, 43, 48].flatMap((p, b) => [0, 1, 2, 3, 4, 5].map((k) => ({ beat: b * 3 + k / 2, beats: .5, pitch: p + [0, 7, 12, 7, 12, 7][k] - 12, velocity: v(48) })))),
  ];
}

const CELLS = { compound: [[3], [2, 1], [2, 1], [1, 1, 1], [1, 1, 1], [1.5, .5, 1], [1, 2], [2, .5, .5]], simple: [[1], [1], [1], [.5, .5], [.5, .5], [.75, .25], [.5, .25, .25]] };
/** Made-up pieces that mix accompaniments, rhythms, harmony and speeds at random, so tuning cannot learn particular tunes. */
export function madeUp(seed: number, count = 10): Written[] {
  return Array.from({ length: count }, (_, k) => {
    const r = new Random(seed * 100 + k + 5000), compound = k % 2 === 0, m = compound ? r.pick([2, 2, 2, 2, 3, 4]) : r.pick([2, 3, 3, 3, 4, 4]);
    // Everything is laid out in eighths for 6/8 and in quarters otherwise.
    const per = compound ? m * 3 : m, unit = compound ? 3 : 1, bpm = compound ? 40 + 75 * r.next() : m === 3 ? 70 + 115 * r.next() : 60 + 80 * r.next(), scale = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];
    const v = (n: number) => n + Math.floor(r.next() * 14), bars = r.pick([8, 12, 16]), left = Math.floor(r.next() * 5), changes = r.next() < 0.2 ? 2 : r.next() < 0.25 ? 0.5 : 1, busy = r.next(), up = r.pick([-3, 0, 2, 4]);
    const some = Array.from({ length: 2 }, () => Array.from({ length: m }, () => (r.next() > busy ? r.pick(compound ? [[3], [2, 1]] : [[1]]) : r.pick(CELLS[compound ? 'compound' : 'simple']))).flat());
    const notes: ScoreNote[] = [];
    let at = 6, root = 48;
    for (let b = 0; b < bars; b++) {
      if (changes !== 2 || b % 2 === 0) root = r.pick([48, 53, 55, 45, 50, 43]);
      const minor = root % 12 === 9 || root % 12 === 2 ? 3 : 4, chord = [0, minor, 7], put = (beat: number, beats: number, p: number, vel: number) => notes.push({ beat: b * per + beat, beats, pitch: p + up, velocity: v(vel), writtenHand: 1 });
      const half = compound && m % 2 === 0 ? per / 2 : m === 4 ? 2 : per;
      for (let h = 0; h < per; h += half) {
        if (h && changes === 0.5) root = r.pick([48, 53, 55, 45, 50, 43]);
        if (left === 0) put(h, half, root - 12, 56);
        else if (left === 1) for (const c of chord) put(h, half, root + c, 46);
        else if (left === 2) { put(h, unit, root - 12, 62); for (let x = compound ? 2 : 1; x < half; x += compound ? 3 : 1) for (const c of chord) put(h + x, compound ? 1 : .9, root + c, 44); if (compound) for (let x = 3; x < half; x += 3) put(h + x, 1, root - 5, 54); }
        else if (left === 3) { const step = compound || busy < 0.4 ? 1 : .5; for (let x = 0, i = 0; x < half; x += step, i++) put(h + x, step, root - 12 + [0, 7, 12, 12 + minor, 12, 7][i % 6], i ? 42 : 54); }
        else for (let x = 0; x < half; x += unit) put(h + x, unit, root - (x % (2 * unit) ? 5 : 12), 56);
      }
      let t = 0;
      for (const n of b === bars - 1 || (b % 4 === 3 && r.next() < 0.5) ? [per] : r.next() < 0.75 ? some[b % 2] : Array.from({ length: m }, () => r.pick(CELLS[compound ? 'compound' : 'simple'])).flat()) {
        at = Math.max(0, Math.min(9, at + r.pick([-2, -1, -1, 0, 1, 1, 2])));
        notes.push({ beat: b * per + t, beats: n, pitch: 72 + scale[at] + up, velocity: v(t ? 70 : 76), writtenHand: 0 }); t += n;
      }
    }
    return { name: compound ? 'made up, 6/8 family' : `made up, ${m}/4`, beatsPerBar: m, ...(compound ? { compound: true as const } : {}), bpm, fifths: ((up * 7 + 65) % 12) - 5, notes: notes.map((n) => ({ ...n, beat: n.beat / unit, beats: n.beats / unit })) };
  });
}

/** Broken chords that give way to a stretch of slow ones and come back, all at one tempo. The slow chords fall on or off the beat. */
export function contrasts(seed: number): Written[] {
  const r = new Random(seed * 53 + 9), falls: [string, number[]][] = [['3+3+2', [0, 1.5, 3]], ['3+5', [0, 1.5]], ['quarters and halves', [0, 1, 2]], ['dotted', [0, 2.5]], ['mixed', []]];
  const triad = (d: number, from: number) => [0, 2, 4].map((k) => from + [0, 2, 4, 5, 7, 9, 11][(d + k) % 7] + 12 * Math.floor((d + k) / 7));
  return falls.map(([name, fixed]) => {
    const up = Math.floor(r.next() * 9) - 4, before = 3 + Math.floor(r.next() * 4), slow = 3 + Math.floor(r.next() * 3), after = 3 + Math.floor(r.next() * 3), notes: ScoreNote[] = [], chords = [0, 2, 5, 3, 4, 1];
    for (let b = 0; b < before + slow + after; b++) {
      const d = chords[Math.floor(r.next() * chords.length)], low = triad(d, 48 + up), at = b * 4, add = (beat: number, beats: number, pitch: number, velocity: number, hand: number) => notes.push({ beat: at + beat, beats, pitch, velocity: velocity + Math.floor(r.next() * 12), writtenHand: hand });
      if (b >= before && b < before + slow) {
        const on = fixed.length ? fixed : r.pick([[0, 1.5, 3], [0, 1.5], [0, 2], [0, 1.5, 2.5], [0, 1, 3]]);
        on.forEach((t, i) => { const e = Math.floor(r.next() * 6), c = triad(e, 48 + up), long = (on[i + 1] ?? 4) - t; add(t, long, c[0], 52, 1); add(t, long, c[1] + 12, 50, 0); add(t, long, c[2] + 12, 64, 0); });
      } else {
        [low[0] - 12, low[2] - 12, low[1], low[2], low[1], low[2], low[1], low[2]].forEach((p, i) => { if (i < 5 || r.next() < 0.8) add(i / 2, 0.5, p, i ? 46 : 58, 1); });
        for (const [t, l] of r.pick([[[0, 3], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 2]], [[0, 2], [2, 2]]])) add(t, l, triad(Math.floor(r.next() * 5), 60 + up)[Math.floor(r.next() * 3)] + (t ? 0 : 12), 74, 0);
      }
    }
    return { name: `slow chords, ${name}`, beatsPerBar: 4, bpm: 92 + r.next() * 34, fifths: ((up * 7 + 65) % 12) - 5, notes };
  });
}

/** Quick waltzes, and music in 6/8 at the speeds and with the accompaniments that make the two hard to tell apart. */
export function quickThrees(seed: number, count = 6): Written[] {
  return Array.from({ length: count }, (_, k) => {
    const r = new Random(seed * 1000 + k * 37 + 71), waltz = k % 2 === 0, scale = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16], up = r.pick([-3, 0, 2, 4]), v = (n: number) => n + Math.floor(r.next() * 14);
    // Everything is laid out in groups of three quarters, or three eighths. In 6/8 two of them make a bar.
    const quick = waltz ? 140 + 75 * r.next() : 110 + 110 * r.next(), groups = r.pick([16, 24, 32]), bars = waltz ? 1 : 2;
    const left = waltz ? r.pick([0, 0, 0, 0, 1, 2, 3]) : r.pick([0, 1, 1, 2, 3, 3, 3, 4]), lasts = waltz ? r.pick([1, 1, 2, 2, 4]) : r.pick([2, 2, 2, 4, 1]);
    const cells = waltz ? [[3], [2, 1], [2, 1], [1, 1, 1], [1, 2], [1.5, .5, 1], [1, .5, .5, 1], [.5, .5, .5, .5, .5, .5]] : [[3], [2, 1], [2, 1], [1, 1, 1], [1, 1, 1], [1.5, .5, 1], [1, 2]];
    const some = Array.from({ length: 4 }, () => r.pick(cells)), notes: ScoreNote[] = [];
    let root = 48, at = 6;
    for (let g = 0; g < groups; g++) {
      const put = (beat: number, beats: number, pitch: number, velocity: number, hand: number) => notes.push({ beat: g * 3 + beat, beats, pitch: pitch + up, velocity: v(velocity), writtenHand: hand });
      if (g % lasts === 0) root = r.pick([48, 53, 55, 45, 50, 43]);
      const minor = root % 12 === 9 || root % 12 === 2 ? 3 : 4, chord = [0, minor, 7], low = root - (g % 2 && lasts > 1 ? 5 : 12);
      if (left === 0) { put(0, 1, low, 62, 1); for (const b of [1, 2]) for (const c of chord) put(b, .8, root + c, 44, 1); }
      else if (left === 1) { put(0, 1, low, 62, 1); for (const c of chord) put(2, .8, root + c, 44, 1); }
      else if (left === 2) { put(0, 3, low, 60, 1); for (const c of chord) put(1, 2, root + c, 44, 1); }
      else if (left === 3) for (let i = 0; i < 3; i++) put(i, 1, waltz || g % 2 === 0 ? root - 12 + [0, 7, 12][i] : root + [minor, 0, -5][i], i ? 42 : 54, 1);
      else put(0, 3, low, 58, 1);
      let t = 0;
      for (const n of g === groups - 1 || (g % 8 === 7 && r.next() < 0.6) ? [3] : r.next() < 0.7 ? some[g % 4] : r.pick(cells)) { at = Math.max(0, Math.min(9, at + r.pick([-2, -1, -1, 0, 1, 1, 2]))); put(t, n, 72 + scale[at], t ? 70 : 78, 0); t += n; }
    }
    const size = waltz ? 1 : 3;
    return { name: `${waltz ? 'quick waltz' : 'quick 6/8'}, ${['low chord chord', 'low rest chord', 'low and held chord', 'broken chords', 'low notes'][left]}`, beatsPerBar: waltz ? 3 : bars, ...(waltz ? {} : { compound: true as const }), bpm: quick / size, fifths: ((up * 7 + 65) % 12) - 5, notes: notes.map((n) => ({ ...n, beat: n.beat / size, beats: n.beats / size })) };
  });
}
