import type { ScoreNote } from './piece';
import { composePiece } from './piece';
import { Random } from './random';

/** Written music with known bars, used to check that rhythm is read correctly. */
export interface Written { name: string; beatsPerBar: number; bpm: number; notes: ScoreNote[] }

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
  const r = new Random(seed), up = r.pick([-3, 0, 2, 4]), move = (n: ScoreNote[]) => n.map((x) => ({ ...x, pitch: x.pitch + up }));
  const bars = (count: number, f: (bar: number) => ScoreNote[]) => Array.from({ length: count }, (_, b) => f(b)).flat();
  const roots = [48, 53, 55, 48, 45, 50, 43, 48], tune = (b: number) => roots[b % 8] + 24;
  const v = (n: number) => n + Math.floor(r.next() * 12);
  return [
    { name: 'chords and melody', beatsPerBar: 4, bpm: 96, notes: composePiece(seed, 12) },
    { name: 'Ode to Joy', beatsPerBar: 4, bpm: 108, notes: move([...line(ode), ...bars(8, (b) => [48, 52, 55].map((p, i) => ({ beat: b * 4, beats: 4, pitch: p + (b % 4 === 3 && i ? -1 : 0), velocity: 55 })))]) },
    { name: 'Minuet in G', beatsPerBar: 3, bpm: 116, notes: move([...line(minuet), ...line([[55, 2], [57, 1], [59, 3], [60, 3], [59, 3], [57, 3], [55, 3], [50, 1], [47, 1], [43, 1], [50, 3]], 0, 58)]) },
    { name: 'waltz', beatsPerBar: 3, bpm: 126, notes: move(bars(16, (b) => [
      { beat: b * 3, beats: 1, pitch: roots[b % 8] - 12, velocity: v(66) }, ...[1, 2].flatMap((k) => [0, 4, 7].map((p) => ({ beat: b * 3 + k, beats: 0.8, pitch: roots[b % 8] + p, velocity: v(42) }))),
      ...(b % 2 ? [{ beat: b * 3, beats: 2, pitch: tune(b), velocity: v(74) }, { beat: b * 3 + 2, beats: 1, pitch: tune(b) + 2, velocity: v(70) }] : [{ beat: b * 3, beats: 3, pitch: tune(b) + 4, velocity: v(76) }])])) },
    { name: 'nocturne (triplets)', beatsPerBar: 4, bpm: 66, notes: move(bars(8, (b) => [
      ...Array.from({ length: 12 }, (_, i) => ({ beat: b * 4 + i / 3, beats: 1 / 3, pitch: roots[b % 8] - (i % 6 ? 0 : 12) + [0, 7, 12, 16, 12, 7][i % 6], velocity: v(40) })),
      { beat: b * 4, beats: 2, pitch: tune(b) + 4, velocity: v(76) }, { beat: b * 4 + 2, beats: 1, pitch: tune(b) + 7, velocity: v(74) }, { beat: b * 4 + 3, beats: 1, pitch: tune(b) + 5, velocity: v(72) }])) },
    { name: 'broken chords (Alberti)', beatsPerBar: 4, bpm: 100, notes: move(bars(10, (b) => [
      ...Array.from({ length: 8 }, (_, i) => ({ beat: b * 4 + i / 2, beats: 0.5, pitch: roots[b % 8] + [0, 7, 4, 7][i % 4], velocity: v(48) })),
      ...line(b % 2 ? [[tune(b), 1], [tune(b) + 2, .5], [tune(b) + 4, .5], [tune(b) + 2, 2]] : [[tune(b) + 7, 2], [tune(b) + 5, 1], [tune(b) + 4, 1]], b * 4)])) },
    { name: 'dotted march', beatsPerBar: 4, bpm: 104, notes: move(bars(10, (b) => [
      ...[0, 2].map((k) => ({ beat: b * 4 + k, beats: 1, pitch: roots[b % 8] - (k ? 5 : 12), velocity: v(62) })), ...[1, 3].flatMap((k) => [4, 7].map((p) => ({ beat: b * 4 + k, beats: 1, pitch: roots[b % 8] + p, velocity: v(46) }))),
      ...line([[tune(b), .75], [tune(b) + 2, .25], [tune(b) + 4, 1], [tune(b) + 7, .75], [tune(b) + 5, .25], [tune(b) + 4, 1]], b * 4)])) },
  ];
}
