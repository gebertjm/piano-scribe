/** Key signature: sharps when positive, flats when negative. */
export interface Key { fifths: number; minor: boolean }
/** A signature that holds from this moment in the recording until the next one. Kept in seconds, so that it stays put when the beat is corrected. */
export interface KeyMark { time: number; fifths: number }

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const wrap = (f: number): number => (((f + 5) % 12) + 12) % 12 - 5;

function match(have: number[], want: number[], tonic: number): number {
  const mh = have.reduce((a, b) => a + b, 0) / 12, mw = want.reduce((a, b) => a + b, 0) / 12;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < 12; i++) { const a = have[(tonic + i) % 12] - mh, b = want[i] - mw; ab += a * b; aa += a * a; bb += b * b; }
  return aa ? ab / Math.sqrt(aa * bb) : 0;
}

const SCALE = [0, 2, 4, 5, 7, 9, 11], NATURAL_MINOR = [0, 2, 3, 5, 7, 8, 10];
/** What notes outside the key signature count against it. Raised sixths and sevenths are at home in a minor key. */
const OUTSIDE = 6, RAISED = 0.3;

type Sounding = { pitch: number; start: number; end: number };
/** What strikes outside a signature count against it, for each pitch of the scale it starts on. */
const strange = (step: number, minor: boolean): number => ((minor ? NATURAL_MINOR : SCALE).includes(step) ? 0 : minor && (step === 9 || step === 11) ? RAISED : 1);

/** Judges the key from how long each note sounds, which notes the signature would not fit, and the bass note the music ends on. With `fifths`, only whether it is major or minor. */
export function findKey(notes: Sounding[], fifths?: number): Key {
  const have = new Array<number>(12).fill(0);
  const struck = new Array<number>(12).fill(0);
  let last = 0;
  for (const n of notes) { have[n.pitch % 12] += Math.min(1.5, Math.max(0.1, n.end - n.start)); struck[n.pitch % 12]++; last = Math.max(last, n.start); }
  const close = notes.filter((n) => n.start > last - 0.15).map((n) => n.pitch), home = close.length ? Math.min(...close) % 12 : -1;
  let best = { v: -Infinity, fifths: fifths ?? 0, minor: false };
  for (let t = 0; t < 12; t++) for (const minor of [false, true]) {
    const f = wrap(t * 7 - (minor ? 3 : 0));
    if (fifths !== undefined && wrap(fifths) !== f) continue;
    let outside = 0;
    for (let i = 0; i < 12; i++) outside += struck[(t + i) % 12] * strange(i, minor);
    const v = match(have, minor ? MINOR : MAJOR, t) + (t === home ? 0.08 : 0) - (OUTSIDE * outside) / Math.max(1, notes.length);
    if (v > best.v) best = { v, minor, fifths: fifths ?? f };
  }
  return { fifths: best.fifths, minor: best.minor };
}

/** What a change of key has to save, in accidentals, and the fewest bars and notes worth a signature of their own. */
export const CHANGE = { cost: 6, bars: 6, notes: 20 };
/**
 * Finds where the key changes, given the notes of every bar. Gives the first bar of each stretch and its key.
 * A signature is only changed if that saves a good many accidentals: a few bars that lean into another key keep the one they are in.
 */
export function findKeys(bars: Sounding[][]): { bar: number; key: Key }[] {
  const n = bars.length, all = findKey(bars.flat()), whole = [{ bar: 0, key: all }];
  if (n < 2 * CHANGE.bars) return whole;
  // Accidentals up to each bar, for every signature in major and in minor.
  const wrong = Array.from({ length: 24 }, (_, k) => { const t = k >> 1, minor = k % 2 === 1, sum = [0]; for (const b of bars) sum.push(sum[sum.length - 1] + b.reduce((x, y) => x + strange((((y.pitch - t) % 12) + 12) % 12, minor), 0)); return sum; });
  const count = [0]; for (const b of bars) count.push(count[count.length - 1] + b.length);
  const cost = new Array<number>(n + 1).fill(Infinity), from = new Array<number>(n + 1).fill(0);
  cost[0] = 0;
  for (let b = CHANGE.bars; b <= n; b++) for (let a = 0; a <= b - CHANGE.bars; a++) {
    if (cost[a] === Infinity || count[b] - count[a] < CHANGE.notes) continue;
    const v = cost[a] + (a ? CHANGE.cost : 0) + Math.min(...wrong.map((w) => w[b] - w[a]));
    if (v < cost[b]) { cost[b] = v; from[b] = a; }
  }
  if (cost[n] === Infinity) return whole;
  const cuts: number[] = [];
  for (let b = n; b > 0; b = from[b]) cuts.unshift(from[b]);
  const out: { bar: number; key: Key }[] = [];
  cuts.forEach((a, k) => { const key = findKey(bars.slice(a, cuts[k + 1] ?? n).flat()); if (!out.length || out[out.length - 1].key.fifths !== key.fifths) out.push({ bar: a, key }); });
  return out.length > 1 ? out : whole;
}

export interface Spelled { step: string; alter: number; octave: number }
/** Names a key on the piano the way it would be written in this key: F sharp in G major, G flat in D flat major. */
export function spell(pitch: number, key: Key): Spelled {
  const low = key.fifths - (key.minor ? 3 : 4), f = low + ((((pitch * 7 - low) % 12) + 12) % 12), alter = Math.floor((f + 1) / 7);
  return { step: 'FCGDAEB'[(((f + 1) % 7) + 7) % 7], alter, octave: Math.floor((pitch - alter) / 12) - 1 };
}

const SIGNS: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };
/** Name for people to read, such as F♯4. */
export const pitchName = (pitch: number, key: Key): string => { const s = spell(pitch, key); return `${s.step}${SIGNS[s.alter]}${s.octave}`; };

const NAMES = ['F♭', 'C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];
export const keyName = (fifths: number): string => `${NAMES[fifths + 8]} major or ${NAMES[fifths + 11]} minor`;
