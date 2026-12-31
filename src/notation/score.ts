import { findPedalMarks, type PedalMark } from './pedal';
import type { Touch } from '../calibration/touch';
import type { Transcription } from '../engine/types';
import { TICKS, type Rhythm } from '../timing/beats';
import { runsOf, shareRun, splitHands } from './hands';
import { findMarks, trueLoudness, type LoudMark } from './dynamics';
import { findKey, findKeys, spell, type Key, type KeyMark, type Spelled } from './key';

/** Lengths are counted in 24ths of a beat, which fits thirty-seconds and sextuplets. In 6/8 the beat is a dotted quarter. */
export const BEAT = 24;
/** The same lengths in a quarter note. */
export const quarterOf = (compound?: boolean): number => (compound ? 16 : BEAT);

export interface Head extends Spelled { pitch: number; /** Which of the notes given this is. */ note: number; tieFrom: boolean; tieTo: boolean }
/** One written symbol: a note, a chord, or a rest when it has no heads. */
export interface Piece { at: number; length: number; heads: Head[]; graces: (Spelled & { pitch: number; note: number })[]; hidden: boolean }
export interface Voice { staff: 0 | 1; voice: 0 | 1; pieces: Piece[] }
export interface Bar { number: number; pickup: boolean; length: number; /** Beat of the rhythm it starts on. */ beat: number; voices: Voice[]; /** Clef of the upper and the lower staff. */ clefs: [Clef, Clef]; key: Key; /** Loudness marks, each where a note starts, and where hairpins end. */ cues: Cue[] }
/** A loudness mark on the page. A hairpin that starts at one cue ends at the next one that says so. */
export interface Cue { at: number; level?: number; swell?: 1 | -1; stop?: true; pedal?: 'start' | 'change' | 'stop' }
export type Clef = 'G' | 'F'
export interface Score { /** Key signatures in order, the first one from the start. */ keys: KeyMark[]; /** Loudness marks in order, if it has any. */ loud: LoudMark[]; /** Pedal marks in order. */ pedal: PedalMark[]; beatsPerBar: number; compound: boolean; bpm: number; bars: Bar[]; /** Staff each note was written on, in the order given. */ hands: number[] }

interface Event { at: number; end: number; notes: number[]; graces: number[]; /** Exact end, when the player chose the length. */ fixed?: number }

/** Puts every note on one grid per beat: sixteenths or triplets, or finer where the beat needs it. In 6/8, eighths or two or four even notes. */
function snap(position: number[], compound?: boolean): number[] {
  const raw = position.map((p) => (p * BEAT) / TICKS), beats = new Map<number, number[]>();
  raw.forEach((t, i) => { const b = Math.floor(t / BEAT); beats.set(b, [...(beats.get(b) ?? []), i]); });
  const out = raw.slice();
  for (const [b, mine] of beats) {
    let best = Infinity, grid = compound ? 4 : 6;
    const spots = [...new Set(mine.map((i) => raw[i] - b * BEAT))];
    for (const [g, extra] of compound ? [[4, 0], [6, 1.5], [2, 1]] : [[6, 0], [8, 0.2], [3, 1], [4, 1]]) {
      const at = spots.map((x) => Math.round(x / g) * g);
      const v = extra + spots.reduce((n, x, k) => n + (x - at[k]) ** 2, 0) + 5 * (spots.length - new Set(at).size);
      if (v < best) { best = v; grid = g; }
    }
    for (const i of mine) out[i] = b * BEAT + Math.round((raw[i] - b * BEAT) / grid) * grid;
  }
  return out;
}

/** The same for 6/8, where a beat is a dotted quarter. */
function compoundSymbols(at: number, length: number, rest: boolean): number[] {
  const out: number[] = [];
  while (length > 0) {
    const o = at % BEAT, whole = Math.floor(length / BEAT), room = Math.min(length, BEAT - o);
    const fits = (x: number) => x <= room && (rest ? (x === 16 ? o === 0 : x === 6 ? o % 12 === 6 : x !== 12 && o % x === 0) : x === 16 ? o % 8 === 0 : x === 12 ? o % 4 === 0 && (o !== 4 && o !== 8) : x === 6 ? o % 6 === 0 && (room - 6) % 4 !== 2 : true);
    const d = o === 0 && whole ? (whole >= 4 && at % 96 === 0 ? 96 : whole >= 2 && !(rest && at % 48) ? 48 : 24) : [16, 12, 8, 6, 4].find(fits) ?? 2;
    out.push(d); at += d; length -= d;
  }
  return out;
}

/** Splits a length into symbols that exist and that keep the beats visible. */
export function symbols(at: number, length: number, rest = false, compound = false): number[] {
  if (compound) return compoundSymbols(at, length, rest);
  const out: number[] = [];
  while (length > 0) {
    const o = at % BEAT, whole = Math.floor(length / BEAT);
    let d: number;
    if (o === 0 && whole) {
      const dotted = whole === 1 && length % BEAT >= 12 && (length % BEAT) % 3 === 0 && !rest;
      d = dotted ? 36 : Math.min(4, whole) * BEAT;
      if (rest && d === 72) d = at % 48 ? 24 : 48;
    } else if (o === 12 && length === BEAT && !rest && Math.floor(at / BEAT) % 2 === 0) d = BEAT;
    else {
      const room = Math.min(length, BEAT - o), sizes = o % 3 || room % 3 ? [16, 8, 4] : [18, 12, 9, 6, 3];
      d = sizes.find((x) => x <= room && (x !== 12 || o % (rest ? 12 : 6) === 0) && (x !== 18 || o % 6 === 0) && !(rest && (x === 18 || x === 9))) ?? room;
    }
    out.push(d); at += d; length -= d;
  }
  return out;
}

/** Position on the page, in 24ths of a beat, to seconds and back. */
const beatOf = (r: Rhythm, b: number): number => Math.max(0, Math.min(r.beats.length - 2, b));
export function timeAt(r: Rhythm, tick: number): number {
  const b = beatOf(r, Math.floor(tick / BEAT));
  return r.beats[b] + (tick / BEAT - b) * (r.beats[b + 1] - r.beats[b]);
}
export function tickAt(r: Rhythm, t: number): number {
  let b = 0;
  while (b < r.beats.length - 2 && r.beats[b + 1] <= t) b++;
  return (b + (t - r.beats[b]) / (r.beats[b + 1] - r.beats[b])) * BEAT;
}

const middle = (events: Event[], pitch: (k: number) => number): number => { const all = events.flatMap((e) => e.notes); return all.reduce((n, k) => n + pitch(k), 0) / all.length; };
/** Moves notes between a hand's two voices until every length the player chose has room, where that is possible. */
function makeRoom(voices: Event[][], pitch: (k: number) => number): void {
  for (const e of voices.flat().filter((x) => x.fixed !== undefined).sort((a, b) => a.at - b.at)) {
    const v = voices[0].includes(e) ? 0 : 1, during = voices[v].filter((x) => x.at > e.at && x.at < e.fixed!);
    if (!during.length) continue;
    const other = voices[1 - v], fits = (x: Event) => !other.some((y) => y.at === x.at || (y.at < x.at && (y.fixed ?? 0) > x.at));
    const move = (list: Event[]) => { for (const x of list) voices[v].splice(voices[v].indexOf(x), 1); other.push(...list); other.sort((a, b) => a.at - b.at); };
    const self = fits(e) && !other.some((y) => y.at > e.at && y.at < e.fixed!), rest = during.every(fits);
    // The upper voice belongs on top.
    const above = middle([e], pitch) >= middle(during, pitch), stay = above === (v === 0);
    if (rest && (stay || !self)) move(during); else if (self) move([e]);
  }
}

/** Lines to add above or below the staff for a note, counted in steps of the scale. */
const ledgers = (h: { step: string; octave: number }, clef: Clef): number => { const step = h.octave * 7 + 'CDEFGAB'.indexOf(h.step), low = clef === 'G' ? 30 : 18; return Math.floor(Math.max(0, low - step, step - low - 8) / 2); };
/** Changes the clef of a staff for a stretch of bars that would otherwise hang on ledger lines. */
function chooseClefs(bars: Bar[]): void {
  for (const staff of [0, 1] as const) {
    const usual: Clef = staff ? 'F' : 'G', other: Clef = staff ? 'G' : 'F';
    const want = bars.map((b) => {
      const heads = b.voices.filter((v) => v.staff === staff).flatMap((v) => v.pieces.flatMap((p) => p.heads));
      if (!heads.length) return undefined;
      const mean = (c: Clef) => heads.reduce((n, h) => n + ledgers(h, c), 0) / heads.length;
      return mean(usual) >= 2.5 && mean(other) <= 1;
    });
    for (let a = 0; a < bars.length; a++) {
      if (!want[a]) continue;
      let b = a, last = a;
      while (b + 1 < bars.length && want[b + 1] !== false) if (want[++b]) last = b;
      // A bar or two is not worth a change of clef.
      if (last > a + 1) for (let k = a; k <= last; k++) bars[k].clefs[staff] = other;
      a = b;
    }
  }
}

/** The signatures a player chose, each put on the nearest bar line. */
function chosenKeys(chosen: number | KeyMark[], bars: Transcription['notes'][], start: (bar: number) => number): { bar: number; key: Key }[] {
  const marks = typeof chosen === 'number' ? [{ time: 0, fifths: chosen }] : [...chosen].sort((a, b) => a.time - b.time), at = new Map<number, number>();
  marks.forEach((m, i) => { let bar = 0; if (i) for (let b = 1; b < bars.length; b++) if (Math.abs(start(b) - m.time) < Math.abs(start(bar) - m.time)) bar = b; at.set(bar, m.fifths); });
  const order = [...at].sort((a, b) => a[0] - b[0]).filter(([, f], i, all) => !i || all[i - 1][1] !== f);
  return order.map(([bar, fifths], i) => ({ bar, key: findKey(bars.slice(bar, order[i + 1]?.[0]).flat(), fifths) }));
}

/** Puts loudness marks on the notes they were given for, and ends each hairpin where the next mark begins. */
function putCues(bars: Bar[], marks: LoudMark[], starts: number[], tick: number[], startOf: (bar: number) => number, barOf: (t: number) => number): void {
  if (!bars.length) return;
  const from = barOf(Math.min(...tick)), placed = new Map<number, LoudMark>();
  for (const m of [...marks].sort((a, b) => a.time - b.time)) {
    let near = 0;
    starts.forEach((t, i) => { if (Math.abs(t - m.time) < Math.abs(starts[near] - m.time)) near = i; });
    placed.set(tick[near], m);
  }
  const put = (t: number, cue: Omit<Cue, 'at'>, end = false) => {
    let k = Math.min(bars.length - 1, Math.max(0, barOf(t) - from));
    // A hairpin that runs up to a bar line ends before it.
    if (end && k && t === startOf(k + from)) k--;
    const at = Math.min(bars[k].length, t - startOf(k + from)), spots = [...bars[k].voices.flatMap((v) => v.pieces.map((p) => p.at)), ...(end ? [bars[k].length] : [])];
    bars[k].cues.push({ at: spots.reduce((x, y) => (Math.abs(y - at) < Math.abs(x - at) ? y : x)), ...cue });
  };
  const order = [...placed].sort((a, b) => a[0] - b[0]);
  order.forEach(([t, m], i) => {
    if (m.swell && order[i - 1]?.[1].swell !== m.swell) put(t, { swell: m.swell });
    if (m.level !== undefined) put(t, { level: m.level });
    if (m.swell && order[i + 1]?.[1].swell !== m.swell) put(order[i + 1]?.[0] ?? startOf(from + bars.length), { stop: true }, true);
  });
}

/** Puts pedal marks under the notes and rests of the lower staff, where they are closest to the moment they were given for. Marks that say nothing new are left out. */
function putPedal(bars: Bar[], marks: PedalMark[], place: (time: number) => number, starts: number[]): void {
  const spots = bars.flatMap((b, k) => [...new Set(b.voices.flatMap((v) => (v.staff ? v.pieces.map((p) => p.at) : [])))].map((at) => ({ bar: k, at, abs: starts[k] + at })).concat({ bar: k, at: b.length, abs: starts[k] + b.length })).sort((a, b) => a.abs - b.abs);
  let down = false, last = -Infinity, lift: { cue: Cue; bar: number } | undefined;
  for (const m of [...marks].sort((a, b) => a.time - b.time)) {
    const t = place(m.time), open = spots.filter((s) => (down ? s.abs > last : s.abs >= last));
    if (!open.length || (m.kind === 'up' && !down)) continue;
    // A lift on a bar line is written before it, everything else after.
    const s = open.reduce((x, y) => { const d = Math.abs(y.abs - t) - Math.abs(x.abs - t); return d < 0 || (!d && y.bar > x.bar && m.kind !== 'up') ? y : x; });
    // Down again where it has just come up is one change.
    if (!down && lift && s.abs === last) { bars[lift.bar].cues.splice(bars[lift.bar].cues.indexOf(lift.cue), 1); bars[s.bar].cues.push({ at: s.at, pedal: 'change' }); down = true; continue; }
    const cue: Cue = { at: s.at, pedal: m.kind === 'up' ? 'stop' : down ? 'change' : 'start' };
    bars[s.bar].cues.push(cue);
    down = m.kind !== 'up'; last = s.abs; lift = down ? undefined : { cue, bar: s.bar };
  }
  const end = bars[bars.length - 1];
  if (down && last < starts[bars.length - 1] + end.length) end.cues.push({ at: end.length, pedal: 'stop' });
}

/** What the player chose, or the level of the recording, from which loudness marks are worked out. Without either, there are none. */
export interface Choices { keys?: number | KeyMark[]; loud?: LoudMark[]; level?: number[]; /** How loud the piano was measured to be, if it was. */ touch?: Touch; /** Pedal marks the player chose, or none at all. */ pedal?: PedalMark[] }
/** Turns played notes and their rhythm into a piano score on two staves. */
export function writeScore({ notes, pedals }: Transcription, r: Rhythm, { keys: chosen, loud: marks, level, touch, pedal: feet }: Choices = {}): Score {
  const per = r.beatsPerBar * BEAT, lead = r.firstDownbeat * BEAT, tick = snap(r.position, r.compound), compound = !!r.compound;
  // What counts as a gap between notes is judged in quarters, and lengths are rounded to those or, in 6/8, to eighths.
  const quarter = quarterOf(compound), even = compound ? 8 : BEAT;
  const gaps = r.beats.slice(1).map((t, i) => t - r.beats[i]).sort((a, b) => a - b), bpm = Math.round(60 / (gaps[gaps.length >> 1] || 0.6));
  // Bars run from a pickup, if there is one, to the last note struck.
  const triplets = new Set(tick.filter((t) => t % 3).map((t) => Math.floor(t / BEAT)));
  const fixed = notes.map((n, i) => {
    if (!n.fixedEnd) return undefined;
    // Exact unless the beat has been changed since, and then the nearest place that can be written.
    const t = tickAt(r, n.end), near = Math.round(t), grid = compound ? 4 : triplets.has(Math.floor(t / BEAT)) ? 8 : 6, exact = compound ? near % 2 === 0 : near % 3 === 0 || near % 4 === 0;
    return Math.max(tick[i] + (compound ? 2 : tick[i] % 3 ? 4 : 3), Math.abs(t - near) < 0.05 && exact ? near : Math.round(t / grid) * grid);
  });
  const first = Math.min(...tick), final = Math.max(...tick, ...fixed.map((t) => (t ?? 0) - 1)), barOf = (t: number) => Math.floor((t - lead) / per), from = barOf(first), to = barOf(final), limit = lead + (to + 1) * per;
  const startOf = (b: number) => Math.max(0, lead + b * per);
  const inBar: Transcription['notes'][] = Array.from({ length: to - from + 1 }, () => []);
  notes.forEach((n, i) => inBar[barOf(tick[i]) - from].push(n));
  const keys = chosen === undefined ? findKeys(inBar) : chosenKeys(chosen, inBar, (b) => timeAt(r, startOf(b + from))), keyOf = (bar: number) => keys[keys.findLastIndex((k) => k.bar <= Math.max(0, bar - from))].key;
  // Notes caught by the pedal ring on after the finger lifts, so their length says nothing about how to write them.
  const release = notes.map((n, i) => fixed[i] ?? (pedals.some((p) => p.kind === 'sustain' && p.start < n.end - 0.05 && Math.abs(p.end - n.end) < 0.12) ? Infinity : tickAt(r, n.end)));

  const open = notes.map((_, i) => i).filter((i) => notes[i].hand === undefined), pick = (a: number[]) => open.map((i) => a[i]);
  const split = splitHands(pick(notes.map((n) => n.pitch)), pick(tick), pick(release.map((t) => (t === Infinity ? 0 : t))), BEAT), hands = notes.map((n) => n.hand ?? 0);
  open.forEach((i, k) => { hands[i] = split[k] as 0 | 1; });
  // An arpeggio that passes from hand to hand: each takes what lies within an octave, and every note ends where the next begins.
  const until = new Map<number, number>();
  for (const run of runsOf(tick, notes.map((n) => n.start))) {
    if (new Set(run.flat().map((i) => hands[i])).size < 2) continue;
    const share = shareRun(run, notes.map((n) => n.pitch), hands);
    if (!share) continue;
    for (const [i, hand] of share) hands[i] = notes[i].hand ?? (hand as 0 | 1);
    run.slice(1).forEach((o, k) => { for (const i of run[k]) until.set(i, tick[o[0]]); });
  }
  const voices: Event[][][] = [[[], []], [[], []]];
  for (const staff of [0, 1]) {
    const chords = new Map<number, Event>();
    for (const i of notes.map((_, k) => k).filter((k) => hands[k] === staff).sort((x, y) => tick[x] - tick[y] || notes[x].start - notes[y].start)) {
      const e = chords.get(tick[i]) ?? { at: tick[i], end: 0, notes: [], graces: [] };
      chords.set(tick[i], e);
      const same = e.notes.find((k) => notes[k].pitch === notes[i].pitch);
      if (same !== undefined) { release[same] = Math.max(release[same], release[i]); continue; }
      // A neighbouring note struck just before is an ornament, not part of the chord.
      const slips = e.notes.filter((k) => Math.abs(notes[k].pitch - notes[i].pitch) <= 2 && notes[i].start - notes[k].start > 0.05);
      e.graces.push(...slips); e.notes = [...e.notes.filter((k) => !slips.includes(k)), i];
    }
    const all = [...chords.values()].sort((x, y) => x.at - y.at);
    for (let bar = from; bar <= to; bar++) {
      const mine = all.filter((e) => barOf(e.at) === bar), held = new Set<number>();
      mine.forEach((e) => {
        const next = all[all.indexOf(e) + 1];
        if (next) for (const k of e.notes) if (!until.has(k) && release[k] < Infinity && release[k] - next.at >= 0.8 * quarter && next.at < startOf(bar) + per) held.add(k);
      });
      const others = mine.flatMap((e) => e.notes).filter((k) => !held.has(k)), spots = (a: number[]) => new Set(a.map((k) => tick[k])).size, mid = (a: number[]) => a.reduce((n, k) => n + notes[k].pitch, 0) / a.length;
      // Notes held under or over moving ones get their own voice. If nearly everything is held, it is one line played smoothly.
      if (!held.size || !others.length || spots([...held]) > spots(others)) { voices[staff][0].push(...mine); continue; }
      const top = mid([...held]) > mid(others) ? 0 : 1;
      for (const e of mine) {
        const h = e.notes.filter((k) => held.has(k)), o = e.notes.filter((k) => !held.has(k));
        if (h.length) voices[staff][top].push({ ...e, notes: h, graces: o.length ? [] : e.graces });
        if (o.length) voices[staff][1 - top].push({ ...e, notes: o });
      }
    }
    for (const line of voices[staff]) for (const e of line) { const chosen = e.notes.map((k) => fixed[k]).filter((t) => t !== undefined); if (chosen.length) e.fixed = Math.max(...chosen); }
    makeRoom(voices[staff], (k) => notes[k].pitch);
    const struck = new Set(all.map((e) => e.at));
    for (const line of voices[staff]) line.forEach((e, i) => {
      const next = line[i + 1]?.at ?? limit, barEnd = lead + (barOf(e.at) + 1) * per, up = Math.max(...e.notes.map((k) => release[k]));
      // When the hand strikes again on the next bar line, a note is not meant to be held far beyond it.
      const slack = (struck.has(barEnd) ? 1.6 : 0.75) * quarter, long = up - e.at >= per / 2 && barEnd - up < 1.3 * quarter && next >= barEnd;
      if (e.fixed !== undefined) e.end = Math.min(next, e.fixed);
      else if (e.notes.every((k) => until.has(k))) e.end = Math.min(next, ...e.notes.map((k) => until.get(k)!));
      else if (up === Infinity || (long && up < barEnd + slack)) e.end = Math.min(next, barEnd);
      // Small gaps are touch, not silence. A short overhang past the bar line is touch too.
      else if (up > next - quarter) e.end = next > barEnd && up < barEnd + slack ? barEnd : next;
      else { e.end = Math.min(next, Math.max(Math.round(up / even), Math.floor(e.at / even) + 1) * even); if (e.end > barEnd && up < barEnd + slack) e.end = barEnd; }
    });
  }

  const bars: Bar[] = [];
  for (let bar = from; bar <= to; bar++) {
    const start = startOf(bar), end = lead + (bar + 1) * per, out: Voice[] = [], key = keyOf(bar);
    for (const staff of [0, 1] as const) for (const voice of [0, 1] as const) {
      const within = (e: Event) => e.at < end && e.end > start, mine = voices[staff][voice].filter(within), other = voices[staff][1 - voice].filter(within).length;
      if (voice && !mine.length) continue;
      const pieces: Piece[] = [], hidden = other > mine.length || (voice === 1 && other === mine.length);
      const rest = (x: number, y: number) => { let t = x; for (const d of symbols(x - start, y - x, true, compound)) { pieces.push({ at: t - start, length: d, heads: [], graces: [], hidden }); t += d; } };
      let at = start;
      if (!mine.length) pieces.push({ at: 0, length: end - start, heads: [], graces: [], hidden });
      else {
        for (const e of mine) {
          const x = Math.max(e.at, start), y = Math.min(e.end, end), sizes = symbols(x - start, y - x, false, compound);
          // A note tied over a change of key keeps its name.
          const own = keyOf(barOf(e.at));
          if (x > at) rest(at, x);
          let t = x;
          sizes.forEach((d, i) => {
            const heads = e.notes.map((k) => ({ ...spell(notes[k].pitch, own), pitch: notes[k].pitch, note: k, tieFrom: t > e.at, tieTo: t + d < e.end })).sort((p, q) => p.pitch - q.pitch);
            pieces.push({ at: t - start, length: d, heads, graces: i || t > e.at ? [] : e.graces.map((k) => ({ ...spell(notes[k].pitch, key), pitch: notes[k].pitch, note: k })), hidden: false });
            t += d;
          });
          at = y;
        }
        if (at < end) rest(at, end);
      }
      out.push({ staff, voice, pieces });
    }
    bars.push({ number: bar + 1, pickup: bar < 0, length: end - start, beat: start / BEAT, voices: out, clefs: ['G', 'F'], key, cues: [] });
  }
  chooseClefs(bars);
  let loud = marks ?? [];
  if (!marks && level) {
    const how = trueLoudness(notes, level, touch), struck: { start: number; loud: number }[][] = inBar.map(() => []);
    notes.forEach((n, i) => struck[barOf(tick[i]) - from].push({ start: n.start, loud: how[i] }));
    loud = findMarks(struck);
  }
  putCues(bars, loud, notes.map((n) => n.start), tick, startOf, barOf);
  const pedal = feet ?? findPedalMarks(pedals, notes.map((n, i) => ({ time: n.start, beat: tick[i] % BEAT === 0 })));
  const placeOf = (time: number) => { let near = -1; notes.forEach((n, i) => { if (Math.abs(n.start - time) < 0.06 && (near < 0 || Math.abs(n.start - time) < Math.abs(notes[near].start - time))) near = i; }); return near < 0 ? tickAt(r, time) : tick[near]; };
  putPedal(bars, pedal, placeOf, bars.map((_, k) => startOf(k + from)));
  return { keys: keys.map((k) => ({ time: k.bar ? timeAt(r, startOf(k.bar + from)) : 0, fifths: k.key.fifths })), loud, pedal, beatsPerBar: r.beatsPerBar, compound, bpm, bars, hands };
}

/** Where every note starts on the page. Ornaments have no place of their own. */
export function places(s: Score): Map<number, number> {
  const out = new Map<number, number>();
  for (const b of s.bars) for (const v of b.voices) for (const p of v.pieces) for (const h of p.heads) if (!h.tieFrom) out.set(h.note, b.beat * BEAT + p.at);
  return out;
}

/** How a note was written: where it starts, how long it is with its ties, and what it shares a stem with. Ornaments have no length. */
export function written(s: Score, note: number): { at: number; length: number; together: number[] } | undefined {
  let found: { at: number; length: number; together: number[] } | undefined;
  for (const b of s.bars) for (const v of b.voices) for (const p of v.pieces) {
    const h = p.heads.find((x) => x.note === note);
    if (!h) continue;
    if (!h.tieFrom) found = { at: b.beat * BEAT + p.at, length: p.length, together: p.heads.map((x) => x.note) };
    else if (found) found.length += p.length;
  }
  return found;
}
