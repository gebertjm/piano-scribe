import type { ScoreNote } from './piece';
import { composePiece } from './piece';
import { Random } from './random';

/** Written music with known bars, used to check that rhythm is read correctly. */
export interface Written { name: string; beatsPerBar: number; bpm: number; /** Key signature. */ fifths: number; notes: ScoreNote[] }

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
