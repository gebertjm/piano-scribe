import type { Note } from '../engine/types';

/** Positions are counted in twelfths of a beat, which fits both sixteenths and triplets. */
export const TICKS = 12;

/** Notes struck together, as one musical event. */
export interface Strike { time: number; notes: number[]; accent: number }

export interface Rhythm {
  /** Time of every beat, in seconds. The first bar starts at `beats[firstDownbeat]`. */
  beats: number[];
  beatsPerBar: number;
  firstDownbeat: number;
  /** Where each note belongs, in ticks from the first beat. Can be a fraction after halving the beat. Same order as the notes given. */
  position: number[];
  /** 0 to 1 for each beat: how well the playing around it fits the rhythm found. */
  confidence: number[];
}

const PHASES = [0, 3, 4, 6, 8, 9];
const STEP = 0.035, SLOWEST = 38, FASTEST = 200, BINS = Math.floor(Math.log(FASTEST / SLOWEST) / STEP) + 1;
/** Weights of the search, tuned on simulated performances (bench/tune-rhythm.ts). */
export const TUNE = { quarter: 2.58, third: 3.64, half: 0.653, silent: 0.432, accent: 1.32, drift: 0.0886, slip: 0.0267, stretch: 0.0956, pause: 5.5, tempo: 0.183, spread: 0.586, centre: 80.5, grace: 3.74 };
const phaseCost = (): number[] => [0, TUNE.quarter, TUNE.third, TUNE.half, TUNE.third, TUNE.quarter];
const MAX_BEATS = 8, TEMPO_REACH = 4, BEAM = 16;
const PERIOD = Float64Array.from({ length: BINS }, (_, k) => 60 / (FASTEST * Math.exp(-k * STEP)));

/** Groups notes into strikes. Chords are rarely struck perfectly together, least of all by hand. */
export function strikes(notes: Note[], gap = 0.045): Strike[] {
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].start - notes[b].start), groups: number[][] = [];
  for (const i of order) {
    const g = groups[groups.length - 1];
    if (g && notes[i].start - notes[g[g.length - 1]].start < gap && notes[i].start - notes[g[0]].start < gap * 2.2) g.push(i);
    else groups.push([i]);
  }
  const sorted = notes.map((n) => n.pitch).sort((a, b) => a - b), low = sorted[Math.floor(sorted.length * 0.25)] ?? 0;
  return groups.map((g) => {
    const bass = Math.min(...g.map((i) => notes[i].pitch)) <= low ? 1 : 0, loud = Math.max(...g.map((i) => notes[i].velocity)) / 127;
    const long = Math.min(1, Math.max(...g.map((i) => notes[i].end - notes[i].start)) / 1.5);
    // The strike happens when most of its notes sound, not when the first finger lands.
    const times = g.map((i) => notes[i].start).sort((a, b) => a - b);
    return { time: times[times.length >> 1], notes: g, accent: 0.3 * Math.min(1, (g.length - 1) / 2) + 0.35 * bass + 0.15 * loud + 0.2 * long };
  });
}

interface Placement { ticks: number[]; period: number[]; cost: number[] }

/**
 * Finds the rhythm and the tempo curve together. Each strike is given a place within the beat and a
 * local tempo; the best path balances simple rhythms, a tempo that changes gradually, and small
 * timing slips. A strike that comes very late can be explained as a pause without slowing the tempo.
 */
function place(s: Strike[]): Placement {
  const P = PHASES.length, S = P * BINS, n = s.length;
  const PHASE_COST = phaseCost(), back: Int32Array[] = [], moved: Uint8Array[] = [];
  let cost = new Float64Array(S);
  for (let p = 0; p < P; p++) for (let k = 0; k < BINS; k++) cost[p * BINS + k] = PHASE_COST[p] * 2 + 2 * tempoCost(k);
  const local: Float64Array[] = [cost.slice()];
  for (let i = 1; i < n; i++) {
    const dt = s[i].time - s[i - 1].time, next = new Float64Array(S).fill(Infinity), from = new Int32Array(S).fill(-1), step = new Uint8Array(S);
    let best = Infinity;
    for (const c of cost) best = Math.min(best, c);
    for (let p = 0; p < P; p++) for (let k = 0; k < BINS; k++) {
      const at = p * BINS + k, base = cost[at];
      if (base > best + BEAM) continue;
      // Too close to be two written notes: a grace note or a spread chord.
      if (dt < 0.13) { const c = base + TUNE.grace + (dt / 0.05) ** 2 * 0.5; if (c < next[at]) { next[at] = c; from[at] = at; step[at] = 0; } }
      for (let b = 0; b <= MAX_BEATS; b++) for (let q = 0; q < P; q++) {
        const d = b * TICKS + PHASES[q] - PHASES[p];
        if (d <= 0) continue;
        if (b === 0 && p > 0 && !sameGrid(PHASES[p], PHASES[q])) continue;
        const rough = (dt * TICKS) / d / PERIOD[k];
        if (rough < 0.6) break;
        // Beats passed over without a note make a fast tempo less believable.
        const silent = Math.max(0, b - 1 + (q > 0 ? 1 : 0)), fixed = base + PHASE_COST[q] * (0.6 + TUNE.accent * s[i].accent) + TUNE.silent * silent;
        const drift = TUNE.drift * Math.sqrt(Math.max(0.5, d / TICKS));
        for (let k2 = Math.max(0, k - TEMPO_REACH); k2 <= Math.min(BINS - 1, k + TEMPO_REACH); k2++) {
          const want = (d * (PERIOD[k] + PERIOD[k2])) / 2 / TICKS, r = dt - want, sd = Math.sqrt(TUNE.slip ** 2 + (TUNE.stretch * want) ** 2);
          let slip = 0.5 * (r / sd) ** 2 + Math.log(sd / TUNE.slip);
          if (r > 0) slip = Math.min(slip, TUNE.pause + r * 1.2);
          const c = fixed + slip + 0.5 * (((k2 - k) * STEP) / drift) ** 2 + tempoCost(k2), to = q * BINS + k2;
          if (c < next[to]) { next[to] = c; from[to] = at; step[to] = d; }
        }
      }
    }
    back.push(from); moved.push(step); cost = next; local.push(cost);
  }
  let end = 0;
  for (let x = 1; x < S; x++) if (cost[x] < cost[end]) end = x;
  const ticks = new Array<number>(n), period = new Array<number>(n), spent = new Array<number>(n), path = new Array<number>(n);
  path[n - 1] = end;
  for (let i = n - 1; i > 0; i--) path[i - 1] = back[i - 1][path[i]];
  ticks[0] = PHASES[Math.floor(path[0] / BINS)];
  for (let i = 0; i < n; i++) {
    if (i) ticks[i] = ticks[i - 1] + moved[i - 1][path[i]];
    period[i] = PERIOD[path[i] % BINS];
    spent[i] = i ? local[i][path[i]] - local[i - 1][path[i - 1]] : 0;
  }
  return { ticks, period, cost: spent };
}
const tempoCost = (k: number): number => TUNE.tempo * (Math.log2(60 / PERIOD[k] / TUNE.centre) / TUNE.spread) ** 2;
const sameGrid = (a: number, b: number): boolean => (a % 3 === 0 && b % 3 === 0) || (a % 4 === 0 && b % 4 === 0);

/** Time of each beat, read off the strikes on it or drawn between its neighbours. */
function beatTimes(s: Strike[], p: Placement): number[] {
  const last = Math.ceil(p.ticks[s.length - 1] / TICKS), out: number[] = [];
  let j = 0;
  for (let b = 0; b <= last; b++) {
    const t = b * TICKS;
    while (j < s.length - 1 && p.ticks[j + 1] <= t) j++;
    if (p.ticks[j] > t) out.push(s[0].time - ((p.ticks[0] - t) / TICKS) * p.period[0]);
    else if (p.ticks[j] === t || j === s.length - 1) {
      let f = j;
      while (f > 0 && p.ticks[f - 1] === p.ticks[j]) f--;
      out.push(s[f].time + ((t - p.ticks[j]) / TICKS) * p.period[j]);
    } else out.push(s[j].time + ((s[j + 1].time - s[j].time) * (t - p.ticks[j])) / (p.ticks[j + 1] - p.ticks[j]));
  }
  return out;
}

/** Weights of the clues for where bars start, fitted on simulated performances. */
export const BARS = { accent: 0.79, deep: 1.47, turn: 0.45, turn2: 1.56, bass: 0.46, long: 0.6, four: 0.12, two: -0.73, start: 0.17 };

/** Chooses how many beats make a bar and where bars start, from bass notes, chord changes and weight. */
export function findBars(s: Strike[], ticks: number[], notes: Note[], beatCount: number, only?: number): { beatsPerBar: number; firstDownbeat: number } {
  const weight = new Float64Array(beatCount), chroma = Array.from({ length: beatCount }, () => new Float64Array(12)), bass = new Float64Array(beatCount).fill(NaN), long = new Float64Array(beatCount);
  const span = s.length > 1 ? (s[s.length - 1].time - s[0].time) / Math.max(1, beatCount - 1) : 1;
  s.forEach((x, i) => {
    const b = Math.floor(ticks[i] / TICKS);
    if (b >= beatCount) return;
    for (const k of x.notes) chroma[b][notes[k].pitch % 12] += 1;
    if (ticks[i] % TICKS) return;
    weight[b] = Math.max(weight[b], x.accent);
    bass[b] = Math.min(...x.notes.map((k) => notes[k].pitch), Number.isNaN(bass[b]) ? 999 : bass[b]);
    long[b] = Math.max(long[b], Math.min(1, Math.max(...x.notes.map((k) => notes[k].end - notes[k].start)) / span / 4));
  });
  const lows = [...bass].filter((v) => !Number.isNaN(v)).sort((a, b) => a - b), deep = lows[Math.floor(lows.length * 0.3)] ?? 0;
  /** How different the harmony is on either side of a beat, comparing `n` beats each way. */
  const turn = (b: number, n: number) => {
    if (b < 1) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let c = 0; c < 12; c++) {
      let x = 0, y = 0;
      for (let k = 0; k < n; k++) { x += chroma[b + k]?.[c] ?? 0; y += chroma[b - 1 - k]?.[c] ?? 0; }
      dot += x * y; na += x * x; nb += y * y;
    }
    return na && nb ? 1 - dot / Math.sqrt(na * nb) : 0;
  };
  let under = NaN;
  const score = Array.from({ length: beatCount }, (_, b) => {
    // A new low note, compared with the one before it.
    const low = bass[b] <= deep + 7, fresh = low && bass[b] !== under ? 1 : 0;
    if (low) under = bass[b];
    return BARS.accent * weight[b] + BARS.turn * turn(b, 1) + BARS.turn2 * turn(b, 2) + (bass[b] <= deep ? BARS.deep : 0) + BARS.bass * fresh + BARS.long * long[b];
  });
  const mean = score.reduce((a, b) => a + b, 0) / beatCount, sd = Math.sqrt(score.reduce((a, b) => a + (b - mean) ** 2, 0) / beatCount) || 1;
  let best = { beatsPerBar: only ?? 4, firstDownbeat: 0, v: -Infinity };
  for (const m of only ? [only] : [2, 3, 4]) for (let o = 0; o < m; o++) {
    let sum = 0, n = 0;
    for (let b = o; b < beatCount; b += m) { sum += score[b]; n++; }
    if (!n) continue;
    // How far bar starts stand out, judged against how often chance would do the same.
    const v = ((sum / n - mean) / sd) * Math.sqrt((n * beatCount) / Math.max(1, beatCount - n)) + (m === 4 ? BARS.four : m === 2 ? BARS.two : 0) + (o === 0 ? BARS.start : 0);
    if (v > best.v) best = { beatsPerBar: m, firstDownbeat: o, v };
  }
  return { beatsPerBar: best.beatsPerBar, firstDownbeat: best.firstDownbeat };
}

function finish(s: Strike[], p: Placement, notes: Note[], beats: number[], beatsPerBar?: number): Rhythm {
  const position = new Array<number>(notes.length).fill(0), strain = beats.map(() => 0), hits = beats.map(() => 0);
  s.forEach((x, i) => {
    for (const k of x.notes) position[k] = p.ticks[i];
    const b = Math.min(beats.length - 1, Math.floor(p.ticks[i] / TICKS));
    strain[b] += Math.max(0, p.cost[i]); hits[b]++;
  });
  const confidence = beats.map((_, b) => {
    let c = 0, h = 0;
    for (let j = Math.max(0, b - 2); j <= Math.min(beats.length - 1, b + 2); j++) { c += strain[j]; h += hits[j]; }
    return h ? Math.max(0, Math.min(1, 1.35 - c / h / 4)) : 1;
  });
  return { beats, position, confidence, ...findBars(s, p.ticks, notes, beats.length, beatsPerBar) };
}

/** Works out beats, bars and written rhythm from notes played at a natural, uneven pace. */
export function findRhythm(notes: Note[], beatsPerBar?: number): Rhythm | undefined {
  const s = strikes(notes);
  if (s.length < 4) return undefined;
  const p = place(s);
  return finish(s, p, notes, beatTimes(s, p), beatsPerBar);
}

/**
 * Rhythm from beats the player tapped while listening back. Taps are allowed to be a little early or
 * late: the usual lag is removed, then each tap moves to a strike close by.
 */
export function rhythmFromTaps(notes: Note[], taps: number[], beatsPerBar?: number): Rhythm | undefined {
  const s = strikes(notes);
  if (s.length < 2 || taps.length < 2) return undefined;
  const sorted = [...taps].sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 0.15);
  if (sorted.length < 2) return undefined;
  const near = (t: number, reach: number) => { let b: Strike | undefined, v = Infinity; for (const x of s) { const d = Math.abs(x.time - t); if (d < reach && d - 0.05 * x.accent < v) { v = d - 0.05 * x.accent; b = x; } } return b; };
  const lags = sorted.map((t) => near(t, 0.2)).map((x, i) => (x ? sorted[i] - x.time : NaN)).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b), lag = lags[lags.length >> 1] ?? 0;
  const beats = sorted.map((t, i) => {
    const gap = Math.min(i ? t - sorted[i - 1] : Infinity, i + 1 < sorted.length ? sorted[i + 1] - t : Infinity);
    return near(t - lag, gap * 0.25)?.time ?? t - lag;
  });
  // Music before the first tap and after the last carries on at the tapped pace.
  const lead = beats[1] - beats[0], tail = beats[beats.length - 1] - beats[beats.length - 2];
  while (beats[0] > s[0].time + 0.06) beats.unshift(beats[0] - lead);
  while (beats[beats.length - 1] < s[s.length - 1].time) beats.push(beats[beats.length - 1] + tail);
  const ticks = new Array<number>(s.length), cost = new Array<number>(s.length).fill(0), period = new Array<number>(s.length);
  for (let b = 0, i = 0; b < beats.length; b++) {
    const len = b + 1 < beats.length ? beats[b + 1] - beats[b] : tail, mine: number[] = [];
    while (i < s.length && (b + 1 === beats.length || s[i].time < beats[b + 1] - 0.02)) mine.push(i++);
    // Within one beat, use either sixteenths or triplets, whichever fits the strikes better.
    let pick = { v: Infinity, at: [] as number[], each: [] as number[] };
    for (const grid of [[0, 3, 6, 9, 12], [0, 4, 8, 12]]) {
      const at: number[] = [], each: number[] = [];
      for (const k of mine) {
        const x = ((s[k].time - beats[b]) / len) * TICKS;
        let g = grid[0], v = Infinity;
        for (const c of grid) { const e = ((x - c) / 1.3) ** 2 + (c % 12 === 0 ? 0 : c === 6 ? 0.4 : 1); if (e < v) { v = e; g = c; } }
        at.push(g); each.push(v);
      }
      const v = each.reduce((a, c) => a + c, 0);
      if (v < pick.v) pick = { v, at, each };
    }
    mine.forEach((k, j) => { ticks[k] = b * TICKS + pick.at[j]; cost[k] = pick.each[j]; period[k] = len; });
  }
  return finish(s, { ticks, period, cost }, notes, beats, beatsPerBar);
}

/** Corrections a player can make with one tap when the beat was read wrongly. */
export function retime(r: Rhythm, change: 'double' | 'halve' | 'shift' | { beatsPerBar: number }): Rhythm {
  if (typeof change === 'object') return { ...r, beatsPerBar: change.beatsPerBar, firstDownbeat: r.firstDownbeat % change.beatsPerBar };
  if (change === 'shift') return { ...r, firstDownbeat: (r.firstDownbeat + 1) % r.beatsPerBar };
  if (change === 'double') {
    const beats: number[] = [], confidence: number[] = [];
    r.beats.forEach((t, i) => { beats.push(t); confidence.push(r.confidence[i]); if (i + 1 < r.beats.length) { beats.push((t + r.beats[i + 1]) / 2); confidence.push(r.confidence[i]); } });
    return { ...r, beats, confidence, position: r.position.map((p) => p * 2), firstDownbeat: (r.firstDownbeat * 2) % r.beatsPerBar };
  }
  const o = r.firstDownbeat % 2, beats = r.beats.filter((_, i) => i % 2 === o), confidence = r.confidence.filter((_, i) => i % 2 === o);
  if (o) { beats.unshift(2 * r.beats[0] - (r.beats[1] ?? r.beats[0] + 0.5)); confidence.unshift(r.confidence[0]); }
  return { ...r, beats, confidence, position: r.position.map((p) => (p + (o ? TICKS : 0)) / 2), firstDownbeat: ((r.firstDownbeat + o) / 2) % r.beatsPerBar };
}
