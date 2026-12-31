import type { Note } from '../engine/types';
import { LEVEL_STEP } from '../engine/level';
import { levelOf, TOUCH_LOUDNESS, type Touch } from '../calibration/touch';

/** From very soft to very loud. */
export const LEVELS = ['pp', 'p', 'mp', 'mf', 'f', 'ff'] as const;
/** The loudness each stands for, as MIDI counts it. */
const CENTRE = [36, 48, 60, 72, 84, 96];
const middle = (a: number[]): number => a.sort((x, y) => x - y)[a.length >> 1];

/** How far the sound level is trusted for passages and, on a calibrated piano, for the whole piece, the largest correction of a whole piece that is believed, the power by which loudness becomes sound, how fast a string fades, how long a strike is measured and how far around it to look, in seconds. */
const SOUND = { trust: 0.75, whole: 0.9, most: 40, law: 1.7, fade: 1, strike: 0.3, around: 2.5 };
/**
 * How loud each note was, for the piece. The transcriber listens to a few seconds at a time and evens out their volume first, so it
 * tells loud notes from soft ones near them but makes soft passages too loud. The level of the recording puts that right:
 * where there is more sound than the notes explain, they were louder. On a piano whose touch was calibrated, how much sound
 * a note should make is known. Otherwise how far away the phone was cannot be known, and the middle of the piece stays where it was.
 */
export function trueLoudness(notes: Note[], level?: number[], touch?: Touch): number[] {
  const heard = notes.map((n) => n.velocity);
  if (!level?.length || !notes.length) return heard;
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].start - notes[b].start), power = (db: number) => 10 ** (db / 10);
  const quiet = power([...level].sort((a, b) => a - b)[Math.floor(level.length * 0.02)]), at: number[] = [], more: number[] = [];
  for (let a = 0, b: number; a < order.length; a = b) {
    const t = notes[order[a]].start, from = Math.round(t / LEVEL_STEP), part = level.slice(from, from + Math.round(SOUND.strike / LEVEL_STEP));
    for (b = a + 1; b < order.length && notes[order[b]].start - t < 0.05; ) b++;
    if (!part.length) continue;
    let expected = 1e-10;
    for (let k = b - 1; k >= 0 && notes[order[k]].start > t - 6; k--) { const n = notes[order[k]]; if (n.end >= t + 0.05) expected += (touch ? power(levelOf(touch, n.pitch, n.velocity)) : (n.velocity / 100) ** (2 * SOUND.law)) * Math.exp((-2 * Math.max(0, t - n.start)) / SOUND.fade); }
    at.push(t); more.push(10 * Math.log10(Math.max(1e-10, part.reduce((x, y) => x + power(y), 0) / part.length - quiet) / expected));
  }
  if (!more.length) return heard;
  const usual = middle([...more]), scale = SOUND.trust / (20 * SOUND.law);
  // Decibels for each step of loudness on this piano.
  const slope = touch ? (touch.levels[2] - touch.levels[0]) / (TOUCH_LOUDNESS[2] - TOUCH_LOUDNESS[0]) : 0;
  // So far off, the phone or the volume of the piano must have moved since.
  if (touch && Math.abs(usual / slope) > SOUND.most) return trueLoudness(notes, level);
  let lo = 0, hi = 0;
  const out = heard.slice();
  for (const i of order) {
    const t = notes[i].start;
    while (lo < at.length && at[lo] < t - SOUND.around) lo++;
    while (hi < at.length && at[hi] <= t + SOUND.around) hi++;
    if (hi === lo) continue;
    const extra = middle(more.slice(lo, hi)) - usual;
    out[i] = Math.min(127, Math.max(1, touch ? heard[i] + (SOUND.trust * extra + SOUND.whole * usual) / slope : heard[i] * 10 ** (scale * extra)));
  }
  return out;
}

/** A loudness mark that holds from this note until the next mark: a level, or growing (1) or fading (-1). Kept in seconds, so that it stays put when the beat is corrected. */
export interface LoudMark { time: number; level?: number; swell?: 1 | -1 }
/** How loud a bar was, and how much that says, from 0 to 1. */
export interface Loudness { loud: number; weight: number }

/** A stretch of bars at one level, or growing or fading from one level to another. */
export interface Stretch { from: number; to: number; start: number; end: number }
/** How far a bar strays from its mark, what a new mark and a hairpin cost, what either costs on top for a single step, which a change of texture can feign, and the longest hairpin, in bars. */
const MARKS = { spread: 7, mark: 5, hairpin: 6, step: 8, longest: 8 };
/** Explains the loudness of every bar (undefined where nothing is struck) with as few marks as it can. */
export function findStretches(bars: (Loudness | undefined)[]): Stretch[] {
  const n = bars.length, L = CENTRE.length, off = (b: number, want: number) => (bars[b] ? bars[b]!.weight * Math.min(12, ((bars[b]!.loud - want) / MARKS.spread) ** 2) : 0);
  const cost = Array.from({ length: n + 1 }, () => new Array<number>(L).fill(Infinity)), back: Stretch[][] = Array.from({ length: n + 1 }, () => new Array<Stretch>(L));
  cost[0].fill(0);
  const before: number[][] = cost.map(() => new Array<number>(L).fill(0));
  const reach = (l: number, v: number, by: Stretch, was: number) => { if (v < cost[by.to][l]) { cost[by.to][l] = v; back[by.to][l] = by; before[by.to][l] = was; } };
  for (let b = 0; b < n; b++) for (let was = 0; was < L; was++) for (let l = 0; l < L; l++) {
    const near = Math.abs(l - was) === 1 ? MARKS.step : 0;
    if (b || l === was) reach(l, cost[b][was] + off(b, CENTRE[l]) + (l === was ? 0 : MARKS.mark + near), { from: b, to: b + 1, start: l, end: l }, was);
    if (l !== was) for (let k = 2; k <= MARKS.longest && b + k <= n; k++) {
      let v = cost[b][was] + MARKS.hairpin + near;
      for (let j = 0; j < k; j++) v += off(b + j, CENTRE[was] + ((CENTRE[l] - CENTRE[was]) * (j + 0.5)) / k);
      reach(l, v, { from: b, to: b + k, start: was, end: l }, was);
    }
  }
  const out: Stretch[] = [];
  for (let b = n, l = cost[n].indexOf(Math.min(...cost[n])); b > 0; ) {
    const s = back[b][l], next = out[0];
    // Bars in a row at one level are one stretch.
    if (next && s.start === s.end && next.start === next.end && next.start === s.start) next.from = s.from; else out.unshift({ ...s });
    l = before[b][l]; b = s.from;
  }
  return out;
}

/** Marks for a whole piece, given the notes struck in every bar and how loud they were. */
export function findMarks(bars: { start: number; loud: number }[][]): LoudMark[] {
  const all = bars.map((b) => (b.length ? { loud: b.reduce((x, n) => x + n.loud, 0) / b.length, weight: Math.min(1, new Set(b.map((n) => Math.round(n.start * 10))).size / 3) } : undefined));
  return findStretches(all).flatMap((s) => {
    const first = bars.slice(s.from, s.to).find((b) => b.length);
    if (!first) return [];
    const time = Math.min(...first.map((n) => n.start));
    return [s.start === s.end ? { time, level: s.start } : { time, swell: s.end > s.start ? (1 as const) : (-1 as const) }];
  });
}
