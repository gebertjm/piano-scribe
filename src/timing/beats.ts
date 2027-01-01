import type { Note } from '../engine/types';

/** Positions are counted in twelfths of a beat, which fits both sixteenths and triplets. */
export const TICKS = 12;

/** Notes struck together, as one musical event. */
export interface Strike { time: number; notes: number[]; accent: number; /** Whether it counted as low for the piece. */ bass?: boolean }

export interface Rhythm {
  /** Time of every beat, in seconds. The first bar starts at `beats[firstDownbeat]`. */
  beats: number[];
  beatsPerBar: number;
  /** Each beat is a dotted quarter that splits into three eighths, so two in a bar is 6/8. */
  compound?: true;
  firstDownbeat: number;
  /** Where each note belongs, in ticks from the first beat. Can be a fraction after halving the beat. Same order as the notes given. */
  position: number[];
  /** 0 to 1 for each beat: how well the playing around it fits the rhythm found. */
  confidence: number[];
}

/** How the music is counted. */
export interface Meter { beatsPerBar: number; compound?: boolean }
export const meterName = (m: Meter): string => (m.compound ? `${m.beatsPerBar * 3}/8` : `${m.beatsPerBar}/4`);

const PHASES = [0, 3, 4, 6, 8, 9], THIRDS = [0, 2, 4, 6, 8, 10];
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
    return { time: times[times.length >> 1], notes: g, accent: 0.3 * Math.min(1, (g.length - 1) / 2) + 0.35 * bass + 0.15 * loud + 0.2 * long, bass: !!bass };
  });
}

export interface Placement { ticks: number[]; period: number[]; cost: number[]; /** Strikes that carry on an even run. */ even?: boolean[] }

/**
 * Finds the rhythm and the tempo curve together. Each strike is given a place within the beat and a
 * local tempo; the best path balances simple rhythms, a tempo that changes gradually, and small
 * timing slips. A strike that comes very late can be explained as a pause without slowing the tempo.
 */
export function place(s: Strike[], loose = TUNE.drift): Placement {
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
        const drift = loose * Math.sqrt(Math.max(0.5, d / TICKS));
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

const EVEN = { least: 12, reach: 5, share: 0.8, apart: 2.6, fast: 0.17, near: [0.6, 1.5] };
/**
 * Runs, like arpeggios, are written in one note value even when the fingers are not quite even. Taken gap by
 * gap, a slower stretch looks like longer notes. Here each gap is counted in steps of the run around it instead.
 * Only for notes so fast that uneven fingers blur their lengths, and only where all are much alike.
 * What comes after a run keeps the place within the beat that it had.
 */
export function evenRuns(s: Strike[], p: Placement): Placement {
  const n = s.length, gap = s.map((x, i) => (i ? x.time - s[i - 1].time : 0)), step = p.ticks.map((t, i) => (i ? t - p.ticks[i - 1] : 0)), period = [...p.period];
  const usual = (i: number, a: number, b: number) => { const near = gap.slice(Math.max(a, i - EVEN.reach), Math.min(b, i + EVEN.reach + 1)).sort((x, y) => x - y); return near[near.length >> 1]; };
  const even = new Array<boolean>(n).fill(false);
  let found = false;
  // The tempo of the rest of the piece, which a run should not double: its notes get shorter values instead.
  const slow = p.period.filter((_, i) => i && gap[i] > EVEN.fast).sort((x, y) => x - y), tempo = slow.length >= EVEN.least ? slow[slow.length >> 1] : 60 / TUNE.centre;
  for (let a = 1; a < n; ) {
    // A run is one key at a time (two may fall together), with no gap far from the ones before it.
    let b = a;
    while (b < n && s[b].notes.length <= 2 && s[b - 1].notes.length <= 2 && gap[b] < EVEN.apart * usual(b, a, Math.min(n, b + EVEN.reach))) b++;
    if (b - a >= EVEN.least) {
      const pace = Array.from({ length: b - a }, (_, k) => usual(a + k, a, b)), steps = pace.map((m, k) => Math.max(1, Math.round(gap[a + k] / m)));
      const alike = pace.filter((m, k) => gap[a + k] > EVEN.near[0] * m && gap[a + k] < EVEN.near[1] * m).length, middle = [...pace].sort((x, y) => x - y)[pace.length >> 1];
      if (middle < EVEN.fast && alike >= EVEN.share * steps.length) {
        // The note value that most of the run was given, in its steps.
        const votes = new Map<number, number>();
        steps.forEach((x, k) => { const u = step[a + k] / x; if (u > 0) votes.set(u, (votes.get(u) ?? 0) + 1); });
        let unit = [...votes].filter(([u]) => u === 3 || u === 4 || u === 6 || u === 12).sort((x, y) => y[1] - x[1])[0]?.[0];
        const off = (u: number) => Math.abs(Math.log2((middle * TICKS) / u / tempo));
        while (unit && unit % 6 === 0 && off(unit / 2) < off(unit)) unit /= 2;
        if (unit) {
          let moved = 0;
          steps.forEach((x, k) => { moved += x * unit - step[a + k]; step[a + k] = x * unit; period[a + k] = (pace[k] * TICKS) / unit; even[a + k] = found = true; });
          // The pause after the run takes up the difference.
          if (b < n) { const back = ((moved % TICKS) + TICKS) % TICKS; step[b] += step[b] > back ? -back : TICKS - back; }
        }
      }
    }
    a = Math.max(b, a + 1);
  }
  if (!found) return p;
  let at = p.ticks[0];
  return { ticks: step.map((d) => (at += d)), period, cost: p.cost, even };
}

/** Extra cost of changing where everything from here on falls within the beat. */
const SHIFT = 0.35;
/** How close two notes of an even run have to be to count as struck together. Elsewhere, notes this fast may be a spread chord. */
const TOGETHER = 0.06;
/** A fresh start: a silence this many beats long, and this many times the gaps around it. Then how many strikes a phrase needs, what starting on the beat is worth, how much simpler it has to read, and how far its last note may be drawn out. */
const FRESH = { beats: 1, longer: 2.2, least: 6, start: 0.85, gain: 0.5, linger: 2.3 };
/** The usual gap around strike `i`, itself left out. */
function usualGap(gap: number[], i: number): number {
  const near = [...gap.slice(Math.max(1, i - 4), i), ...gap.slice(i + 1, i + 5)].sort((a, b) => a - b);
  return near[near.length >> 1] ?? 0;
}
const gaps = (s: Strike[]): number[] => s.map((x, i) => (i ? x.time - s[i - 1].time : Infinity));
/** Which strikes start afresh after a clear silence. */
const fresh = (gap: number[], period: number[]): boolean[] => gap.map((g, i) => !i || (g >= FRESH.beats * period[i] && g > FRESH.longer * usualGap(gap, i)));
/** Weights of the second reading, which tells pauses from long notes (bench/tune-pauses.ts). */
export const FLOW = { struck: 0.956, skipped: 0.344, pause: 1.25, longer: 1, least: 0.12, down: 1.69, slip: 0.0279, stretch: 0.0941, prior: 1.44, keep: 0.917, start: 3.0 };

/** How many beats either side tell most about which places in the bar are played, and how many bars' worth the whole piece counts for. */
export const LOCAL = { beats: 24, trust: 2 };

/**
 * Reads the rhythm again, knowing the pattern of the piece. A gap on its own could be a long note or
 * a pause, but a beat left empty where this piece nearly always has a note is most likely a pause.
 * `bar` is how many beats the pattern lasts, and `down` how much each strike sounds like the start of a bar.
 */
function settle(s: Strike[], p: Placement, bar: number, phases: number[], down?: number[], held?: Map<number, number>): Placement {
  const n = s.length, spots = Array.from({ length: bar }, (_, b) => phases.map((x) => b * TICKS + x)).flat(), S = spots.length, size = bar * TICKS, W = FLOW;
  // How often each place in the bar is struck, leaning on how often its place in the beat is.
  const hits = new Float64Array(S), inBeat = new Float64Array(phases.length), bars = Math.max(1, (p.ticks[n - 1] - p.ticks[0]) / size);
  const spotOf = (t: number) => { const x = ((t % size) + size) % size; let k = 0; for (let j = 1; j < S; j++) if (Math.abs(spots[j] - x) < Math.abs(spots[k] - x)) k = j; return k; };
  new Set(p.ticks).forEach((t) => { const k = spotOf(t); hits[k]++; inBeat[k % phases.length]++; });
  const often = Array.from(hits, (h, k) => Math.min(0.98, Math.max(0.01, (h + (W.prior * inBeat[k % phases.length]) / (bars * bar)) / (bars + W.prior))));
  // The bars close by say more than the rest, as the texture of a piece changes. The bar itself is left out: it is the one in question.
  const barOf = p.ticks.map((t) => Math.floor(t / size)), first = barOf[0], played = Array.from({ length: barOf[n - 1] - first + 1 }, () => new Uint8Array(S));
  p.ticks.forEach((t, i) => { played[barOf[i] - first][spotOf(t)] = 1; });
  const around = new Map<number, { struck: number[]; before: number[] }>(), reach = LOCAL.beats / bar;
  const near = (b: number) => {
    let x = around.get(b);
    if (!x) {
      const hit = new Float64Array(S), wide = Math.ceil(reach * 3);
      let all = 0;
      for (let k = Math.max(0, b - wide); k <= Math.min(played.length - 1, b + wide); k++) if (k !== b) { const w = Math.exp(-(Math.abs(k - b) - 1) / reach); all += w; for (let c = 0; c < S; c++) hit[c] += w * played[k][c]; }
      const share = often.map((o, c) => Math.min(0.98, Math.max(0.01, (hit[c] + LOCAL.trust * o) / (all + LOCAL.trust)))), before = [0];
      for (const o of share) before.push(before[before.length - 1] - W.skipped * Math.log(1 - o));
      around.set(b, (x = { struck: share.map((o) => -W.struck * Math.log(o)), before }));
    }
    return x;
  };
  /** Cost of passing over every place between two strikes, `k` whole bars and a bit apart. */
  const passed = (before: number[], a: number, c: number, k: number) => (c > a ? before[c] - before[a + 1] : before[S] - before[a + 1] + before[c]) + (k - (c > a ? 0 : 1)) * before[S];
  // The pace around each strike, not thrown off by a pause.
  const pace = p.period.map((_, i) => { const near = p.period.slice(Math.max(0, i - 6), i + 7).sort((a, b) => a - b); return near[near.length >> 1]; });
  // Moving every bar line by a beat needs more evidence than moving some of them.
  const began = spotOf(p.ticks[0]);
  let cost = Float64Array.from(near(0).struck, (x, c) => x - (down && c === 0 ? W.down * down[0] : 0) + (c === began ? 0 : W.start));
  // The silence before an even run was measured before the run was evened, so it may well be wrong.
  const anew = fresh(gaps(s), pace), back: Int16Array[] = [], moved: Int32Array[] = [], local = [cost.slice()];
  for (let i = 1; i < n; i++) {
    const dt = s[i].time - s[i - 1].time, next = new Float64Array(S).fill(Infinity), from = new Int16Array(S), step = new Int32Array(S), per = (pace[i] + pace[i - 1]) / 2, was = p.ticks[i] - p.ticks[i - 1], { struck, before } = near(barOf[i] - first);
    for (let a = 0; a < S; a++) {
      if (dt < (p.even?.[i] ? TOGETHER : 0.13)) { const c = cost[a] + TUNE.grace + (dt / 0.05) ** 2 * 0.5; if (c < next[a]) { next[a] = c; from[a] = a; step[a] = 0; } }
      for (let k = 0; ; k++) {
        const least = k * size + (k ? 0 : 1);
        if (k && ((least - size) * per) / TICKS > dt * 1.6 + 0.2) break;
        for (let c = 0; c < S; c++) {
          const d = spots[c] - spots[a] + k * size;
          if (d <= 0) continue;
          const want = (d * per) / TICKS;
          if (want > dt * 1.6 + 0.2) break;
          if (d < TICKS && spots[a] % TICKS && Math.floor(spots[a] / TICKS) === Math.floor(spots[c] / TICKS) && k === 0 && phases.includes(3) && !sameGrid(spots[a] % TICKS, spots[c] % TICKS)) continue;
          const r = dt - want, sd = Math.sqrt(W.slip ** 2 + (W.stretch * want) ** 2);
          let slip = 0.5 * (r / sd) ** 2 + Math.log(sd / W.slip);
          if (r > W.least && !(d < (held?.get(i) ?? 0) - 0.01)) slip = Math.min(slip, W.pause + r * W.longer);
          const v = cost[a] + slip + struck[c] + passed(before, a, c, k) - (down && c === 0 ? W.down * down[i] : 0) + (d === was ? 0 : (W.keep + ((d - was) % TICKS ? SHIFT : 0)) * (anew[i] && p.even?.[i + 1] ? 0.5 : 1));
          if (v < next[c]) { next[c] = v; from[c] = a; step[c] = d; }
        }
      }
    }
    back.push(from); moved.push(step); cost = next; local.push(cost);
  }
  let end = 0;
  for (let x = 1; x < S; x++) if (cost[x] < cost[end]) end = x;
  if (cost[end] === Infinity) return p;
  const path = new Array<number>(n), ticks = new Array<number>(n);
  path[n - 1] = end;
  for (let i = n - 1; i > 0; i--) path[i - 1] = back[i - 1][path[i]];
  ticks[0] = spots[path[0]];
  for (let i = 1; i < n; i++) ticks[i] = ticks[i - 1] + moved[i - 1][path[i]];
  return { ticks, period: pace, cost: p.cost, even: p.even };
}

/**
 * Gaps of two beats or more that come round regularly. Nobody hesitates at the same place in bar after
 * bar, so these are held notes. The player may linger on one, but it is never a shorter note and a pause.
 * Gives the usual length of each, in ticks.
 */
function heldNotes(p: Placement): Map<number, number> {
  const out = new Map<number, number>(), gap = (i: number) => p.ticks[i] - p.ticks[i - 1], wide = p.ticks.map((_, i) => i).filter((i) => i && gap(i) >= 2 * TICKS), apart = (k: number) => p.ticks[wide[k]] - p.ticks[wide[k - 1]];
  for (let a = 0; a + 1 < wide.length; ) {
    let b = a + 2;
    while (b < wide.length && apart(b) === apart(a + 1)) b++;
    if (b - a >= REGULAR && apart(a + 1) <= 8 * TICKS) { const run = wide.slice(a, b), usual = run.map(gap).sort((x, y) => x - y)[run.length >> 1]; for (const i of run) out.set(i, usual); }
    a = b - 1;
  }
  return out;
}
const REGULAR = 4;

/**
 * How long a silence lasts in beats is anyone's guess, so a phrase after one may fall anywhere within the beat.
 * Each is moved, by less than a beat, to where it reads most simply. The silence before it takes up the difference.
 */
function freshStarts(s: Strike[], p: Placement, notes: Note[], compound: boolean): number[] {
  const n = s.length, { ticks, period } = p, gap = gaps(s), out = [...ticks], spots = compound ? THIRDS : PHASES;
  const starts = fresh(gap, period).flatMap((x, i) => (x ? [i] : []));
  const prices = compound ? [0, TUNE.quarter, TUNE.half, TUNE.quarter, TUNE.half, TUNE.quarter] : phaseCost(), price = (t: number) => prices[spots.indexOf(((t % TICKS) + TICKS) % TICKS)] ?? Infinity;
  const deep = s.map((x) => Math.min(...x.notes.map((k) => notes[k].pitch)));
  let later = 0;
  starts.forEach((a, k) => {
    // Players linger before the last note of a phrase, so its place says little about the rest.
    const b = starts[k + 1] ?? n, before = gap.slice(Math.max(a + 1, b - 7), b - 1).sort((x, y) => x - y), drawn = gap[b - 1] / (before[before.length >> 1] ?? Infinity);
    const lingers = b - a > FRESH.least && drawn > 1.3 && drawn < FRESH.linger;
    // Within a phrase it is the lowest note that carries the beat, not every low one.
    const lowest = Math.min(...deep.slice(a, b)), weight = s.slice(a, b).map((x, i) => 0.6 + TUNE.accent * (x.accent + 0.35 * (Number(deep[a + i] === lowest) - Number(!!x.bass)))), cost = (by: number) => {
      let c = (((ticks[a] + by) % TICKS) + TICKS) % TICKS ? FRESH.start : 0;
      for (let i = a; i < (lingers ? b - 1 : b); i++) c += price(ticks[i] + by) * weight[i - a];
      return c;
    };
    let best = 0;
    if (b - a >= FRESH.least) {
      let least = cost(0) - FRESH.gain;
      for (const by of [-6, 6, -4, 4, -3, 3, -2, 2, 8, 9]) { const c = cost(by); if (c < least) { least = c; best = by; } }
    }
    // Never into the phrase before, nor less than a beat after it when a run begins: then a beat later.
    let by = best + later;
    if (a) while (ticks[a] + by < out[a - 1] + (p.even?.[a + 1] ? TICKS : Math.min(TICKS / 2, ticks[a] - ticks[a - 1]))) { by += TICKS; later += TICKS; }
    for (let i = a; i < b; i++) out[i] += by;
    // It is written as one more even step if that is the simpler place for it.
    if (lingers) { const even = out[b - 2] + ticks[b - 2] - ticks[b - 3]; if (even > out[b - 2] && price(even) < price(out[b - 1])) out[b - 1] = even; }
  });
  return out;
}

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
/** The same for music counted in eighths, then what tells 6/8 from other meters (bench/tune-compound.ts). */
export const EIGHTHS = { accent: 0.408, deep: 0.0573, turn: 0.00809, turn2: -0.0882, bass: 0.0997, long: 2.35, nine: -1, twelve: -0.212, start: 0.87, beat: 0.738, bias: -0.0824, clearer: 0.208, tempo: 0.375, centre: 59.9, finer: 1.72, third: 5.73, moves: 8.18, rival: 2.85, split: 2.19, triple: -6.34 };

type Clue = 'accent' | 'deep' | 'turn' | 'turn2' | 'bass' | 'long';
type Clues = Record<Clue, number>[];
/** What each beat has that the start of a bar often has. Harmony is compared `near` and `far` beats each way. */
function clues(s: Strike[], ticks: number[], notes: Note[], beatCount: number, near: number, far: number): Clues {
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
  return Array.from({ length: beatCount }, (_, b) => {
    // A new low note, compared with the one before it.
    const low = bass[b] <= deep + 7, fresh = low && bass[b] !== under ? 1 : 0;
    if (low) under = bass[b];
    return { accent: weight[b], turn: turn(b, near), turn2: turn(b, far), deep: bass[b] <= deep ? 1 : 0, bass: fresh, long: long[b] };
  });
}
const weigh = (c: Clues, w: Record<Clue, number>): number[] => c.map((x) => w.accent * x.accent + w.turn * x.turn + w.turn2 * x.turn2 + w.deep * x.deep + w.bass * x.bass + w.long * x.long);

/** How far every `m`th beat from `o` stands out, judged against how often chance would do the same. */
function standsOut(score: number[], m: number, o: number): number {
  const count = score.length, mean = score.reduce((a, b) => a + b, 0) / count, sd = Math.sqrt(score.reduce((a, b) => a + (b - mean) ** 2, 0) / count) || 1;
  let sum = 0, n = 0;
  for (let b = o; b < count; b += m) { sum += score[b]; n++; }
  return n ? ((sum / n - mean) / sd) * Math.sqrt((n * count) / Math.max(1, count - n)) : -Infinity;
}

/** Chooses how many beats make a bar and where bars start, from bass notes, chord changes and weight. */
export function findBars(s: Strike[], ticks: number[], notes: Note[], beatCount: number, only?: number): { beatsPerBar: number; firstDownbeat: number; clear: number } {
  const score = weigh(clues(s, ticks, notes, beatCount, 1, 2), BARS);
  let best = { beatsPerBar: only ?? 4, firstDownbeat: 0, clear: -Infinity };
  for (const m of only ? [only] : [2, 3, 4]) for (let o = 0; o < m; o++) {
    const clear = standsOut(score, m, o) + (m === 4 ? BARS.four : m === 2 ? BARS.two : 0) + (o === 0 ? BARS.start : 0);
    if (clear > best.clear) best = { beatsPerBar: m, firstDownbeat: o, clear };
  }
  return best;
}

/** Ticks of a rhythm that one eighth takes, if its beats were really eighths, quarters or dotted quarters. */
const EIGHTH = [12, 6, 4];
export interface Regrouping { /** Ticks in an eighth, in the rhythm as it stands. */ eighth: number; /** Where the first new beat falls, in the same ticks. */ from: number; beatsPerBar: number; firstDownbeat: number; score: number }

interface Counting { eighth: number; base: number; clues: Clues; bpm: number; finer: number; third: number }
/** The ways this rhythm could be counted in dotted quarters, with what speaks for each. */
export function countings(s: Strike[], ticks: number[], notes: Note[], beats: number[]): Counting[] {
  const first = Math.min(...ticks), last = Math.max(...ticks), gaps = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b), beat = gaps[gaps.length >> 1] ?? 0.6;
  // Beats already split in three speak for 6/8.
  const inside = ticks.filter((t) => t % TICKS), third = inside.length ? inside.filter((t) => t % 4 === 0).length / inside.length : 0;
  return EIGHTH.map((eighth) => {
    const base = Math.floor(first / eighth) * eighth, at = ticks.map((t) => ((t - base) / eighth) * TICKS);
    return {
      eighth, base, clues: clues(s, at, notes, Math.max(2, Math.floor((last - base) / eighth) + 1), 3, 6), bpm: 60 / ((beat * eighth * 3) / TICKS),
      finer: at.filter((t) => Math.abs(t % TICKS) > 0.01).length / at.length, third: eighth === 4 ? third * Math.min(1, inside.length / beats.length) : -third,
    };
  });
}

/** Finds the best way to count in dotted quarters. A score above zero means it beats the way the music is counted now. */
export function findCompound(ways: Counting[], clear: number, only?: number): Regrouping {
  const W = EIGHTHS;
  let best: Regrouping = { eighth: 4, from: 0, beatsPerBar: only ?? 2, firstDownbeat: 0, score: -Infinity };
  for (const w of ways) {
    // Eighths in pairs carry their weight every two, not every three.
    const score = weigh(w.clues, W), pairs = w.eighth === 6 ? Math.max(standsOut(score, 2, 0), standsOut(score, 2, 1)) : 0;
    const fit = W.bias + (w.eighth === 6 ? W.split : w.eighth === 4 ? W.triple : 0) - W.tempo * Math.log2(w.bpm / W.centre) ** 2 - W.finer * w.finer + W.third * w.third;
    for (let p = 0; p < 3; p++) {
      const pulse = standsOut(score, 3, p);
      for (const m of only ? [only] : [2, 3, 4]) for (let k = 0; k < m; k++) {
        const o = k * 3 + p;
        // Harmony tends to last a whole bar of 6/8, but changes every three in a waltz.
        let still = 0, n = 0;
        w.clues.forEach((c, b) => { if (b % 3 === p && b % (m * 3) !== o) { still += c.turn; n++; } });
        const v = standsOut(score, m * 3, o) + W.beat * pulse - W.rival * pairs + (m === 3 ? W.nine : m === 4 ? W.twelve : 0) + (o === 0 ? W.start : 0) - W.moves * (n ? still / n : 0), total = W.clearer * (v - clear) + fit;
        if (total > best.score) best = { eighth: w.eighth, from: w.base + (p ? p - 3 : 0) * w.eighth, beatsPerBar: m, firstDownbeat: (k + (p ? 1 : 0)) % m, score: total };
      }
    }
  }
  return best;
}

/** What makes a waltz: in how many bars it has to go low note, chord, chord, and the speeds it is played at. */
export const WALTZ = { share: 0.6, slowest: 100, fastest: 250, sizes: [12, 8, 6, 4] };
/**
 * A quick waltz is easily counted one beat to the bar, as 6/8, or in beats of two. Its left hand gives it away: a low note
 * and then two chords, bar after bar. Looks for that in beats of other lengths, given in ticks of the rhythm as it stands.
 */
export function findWaltz(s: Strike[], ticks: number[], notes: Note[], beats: number[]): { size: number; from: number; share: number } | undefined {
  const first = Math.min(...ticks), last = Math.max(...ticks), long = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b), beat = long[long.length >> 1] ?? 0.6;
  let best: { size: number; from: number; share: number } | undefined;
  for (const size of WALTZ.sizes) {
    const bpm = (60 * TICKS) / (beat * size);
    if (bpm < WALTZ.slowest || bpm > WALTZ.fastest) continue;
    const base = (Math.floor(first / size) - 2) * size, count = Math.floor((last - base) / size) + 1, at = Array.from({ length: count }, () => [] as number[]), chord = new Array<boolean>(count).fill(false);
    s.forEach((x, i) => {
      const b = (ticks[i] - base) / size, pitch = x.notes.map((n) => notes[n].pitch).sort((a, c) => a - c);
      if (b % 1) return;
      at[b].push(...pitch); chord[b] ||= pitch.length > 1 && pitch[1] - pitch[0] < 12;
    });
    // A pause can move the bars along, so they count wherever they fall, and the commonest place is where bars start.
    const hits = [0, 0, 0], low = at.map((x) => Math.min(...x));
    // Ballads repeat the chord on the first beat too.
    for (let b = 0; b + 2 < count; b++) if (chord[b + 1] && chord[b + 2] && low[b] < Math.min(low[b + 1], low[b + 2]) - 2 && !at[b].includes(low[b + 1])) hits[b % 3]++;
    const all = hits[0] + hits[1] + hits[2], share = all / ((count - 2) / 3), k = hits.indexOf(Math.max(...hits));
    if (all >= 4 && share >= WALTZ.share && share > (best?.share ?? 0)) best = { size, from: base + k * size, share };
  }
  return best;
}

/** Counts the same music in beats of another length. `size` and `from` are in ticks of the rhythm as it stands. */
function regroup(r: Rhythm, notes: Note[], size: number, from: number, meter: { beatsPerBar: number; firstDownbeat: number; compound?: true }): Rhythm {
  const position = r.position.map((p) => ((p - from) * TICKS) / size), last = Math.max(...position), n = r.beats.length, struck = new Map<number, number[]>();
  notes.forEach((x, i) => { const l = struck.get(r.position[i]); if (l) l.push(x.start); else struck.set(r.position[i], [x.start]); });
  const timeOf = (t: number) => {
    const on = struck.get(t)?.sort((a, b) => a - b);
    if (on) return on[on.length >> 1];
    const b = Math.max(0, Math.min(n - 2, Math.floor(t / TICKS)));
    return r.beats[b] + (t / TICKS - b) * (r.beats[b + 1] - r.beats[b]);
  };
  const beats: number[] = [], confidence: number[] = [];
  for (let b = 0; b < 2 || (b - 1) * TICKS < last; b++) {
    const t = from + b * size, i = Math.max(0, Math.min(n - 1, Math.floor(t / TICKS))), j = Math.max(i + 1, Math.min(n, Math.ceil((t + size) / TICKS))), mine = r.confidence.slice(i, j);
    beats.push(Math.max(timeOf(t), b ? beats[b - 1] + 0.05 : -Infinity)); confidence.push(mine.reduce((a, c) => a + c, 0) / Math.max(1, mine.length));
  }
  return { beats, confidence, position, ...meter };
}
export const counted = (r: Rhythm, notes: Note[], g: Regrouping): Rhythm => regroup(r, notes, g.eighth * 3, g.from, { beatsPerBar: g.beatsPerBar, firstDownbeat: g.firstDownbeat, compound: true });

/** The strikes as written, before bars are known. */
function written(s: Strike[], p: Placement, notes: Note[], beats: number[]): Pick<Rhythm, 'beats' | 'position' | 'confidence'> {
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
  return { beats, position, confidence };
}

function finish(s: Strike[], p: Placement, notes: Note[], beats: number[], meter?: Meter, tapped = false): Rhythm {
  const { clear, ...bars } = findBars(s, p.ticks, notes, beats.length, meter?.compound ? undefined : meter?.beatsPerBar || undefined), plain: Rhythm = { ...written(s, p, notes, beats), ...bars };
  const waltz = !tapped && (!meter || (meter.beatsPerBar === 3 && !meter.compound)) ? findWaltz(s, p.ticks, notes, beats) : undefined;
  if (waltz) {
    // Start on the first beat with a note in it, not on an empty bar.
    const empty = Math.floor((Math.min(...p.ticks) - waltz.from) / waltz.size);
    return regroup(plain, notes, waltz.size, waltz.from + empty * waltz.size, { beatsPerBar: 3, firstDownbeat: (3 - (empty % 3)) % 3 });
  }
  if (meter && !meter.compound) return plain;
  // Beats the player tapped are theirs: they may split in three, but are not regrouped. Fast taps for 6/8 are its eighths.
  const pace = ((beats.length - 1) * 60) / (beats[beats.length - 1] - beats[0]), ways = countings(s, p.ticks, notes, beats).filter((w) => !tapped || w.eighth === (meter && pace > 130 ? 12 : 4));
  const g = findCompound(ways, clear, meter?.beatsPerBar);
  return (meter || g.score > 0) ? counted(plain, notes, g) : plain;
}

/** Reads the rhythm once more, now that the bars are known, so that pauses are not written as extra beats. */
function refine(s: Strike[], p: Placement, r: Rhythm, notes: Note[], held: Map<number, number>): Rhythm {
  const at = s.map((x) => r.position[x.notes[0]]), n = s.length, m = r.beatsPerBar;
  if (at[n - 1] <= at[0]) return r;
  const size = (p.ticks[n - 1] - p.ticks[0]) / (at[n - 1] - at[0]), score = weigh(clues(s, at, notes, r.beats.length, 1, 2), BARS);
  const mean = score.reduce((a, b) => a + b, 0) / score.length, sd = Math.sqrt(score.reduce((a, b) => a + (b - mean) ** 2, 0) / score.length) || 1;
  // Off the beat is no place for a bar to start: worse than an ordinary beat, or all could slip by half a beat.
  const down = at.map((t) => (t % TICKS ? -1 : ((score[t / TICKS] ?? mean) - mean) / sd));
  const q = settle(s, { ticks: at.map((t) => t - r.firstDownbeat * TICKS), period: p.period.map((x) => x * size), cost: p.cost, even: p.even }, m, r.compound ? THIRDS : PHASES, down, new Map([...held].map(([i, x]) => [i, x / size])));
  q.ticks = freshStarts(s, q, notes, !!r.compound);
  // Start on the beat of the first note, not on an empty bar.
  const lead = Math.floor(q.ticks[0] / TICKS);
  q.ticks = q.ticks.map((t) => t - lead * TICKS);
  return { ...written(s, q, notes, beatTimes(s, q)), beatsPerBar: m, ...(r.compound ? { compound: true as const } : {}), firstDownbeat: (m - (lead % m)) % m };
}

/** Works out beats, bars and written rhythm from notes played at a natural, uneven pace. */
export function findRhythm(notes: Note[], meter?: Meter): Rhythm | undefined {
  const s = strikes(notes);
  if (s.length < 4) return undefined;
  const slow = slowStretches(s).length > 0;
  const first = place(s), last = (r: Rhythm) => (meter && !meter.beatsPerBar ? r : mend(s, r, notes, !!meter));
  const ways = readings(s, first, slow ? place(s, STEADY.drift) : undefined, notes, meter).map(last);
  if (!slow) return ways[0];
  // Each way so far can have the tempo carried through its slow chords.
  const more = ways.flatMap((r) => STEADY.paces.flatMap((by) => carried(s, r, by, notes, meter) ?? [])).map((r) => ({ r, by: strayed(s, r, notes) })).sort((a, b) => a.by - b.by);
  ways.push(...more.slice(0, 2).map((x) => last(x.r)));
  let best = ways[0], least = strayed(s, best, notes) - STEADY.sure;
  for (const r of ways.slice(1)) { const by = strayed(s, r, notes); if (by < least) { least = by; best = r; } }
  return best;
}
/** Weights of the last look: what bars standing out are worth, what beats off the beat cost, what a change has to gain, how long a pause has to be in seconds, and what keeping the meter is worth. */
export const MEND = { bars: 1, off: 0.3, gain: 0.4, least: 0.22, same: 0.5, start: 10, rounds: 4, odd: 1.35, pairs: 6, work: 30000 };
/**
 * A pause written as an extra beat moves every bar line after it, which shows only in the piece as a whole. So each gap that
 * could be read another way is tried that way, and the change is kept if the rest of the piece then lines up clearly better.
 */
export function mend(s: Strike[], r: Rhythm, notes: Note[], fixed = false): Rhythm {
  const n = s.length, gap = gaps(s), prices = r.compound ? [0, TUNE.quarter, TUNE.half, TUNE.quarter, TUNE.half, TUNE.quarter] : phaseCost(), spots = r.compound ? THIRDS : PHASES;
  const price = (t: number) => prices[spots.indexOf(((t % TICKS) + TICKS) % TICKS)] ?? 3, weight = s.map((x) => 0.6 + TUNE.accent * x.accent);
  // Phrases after a silence start on the beat.
  const anew = fresh(gap, s.map(() => (r.beats[r.beats.length - 1] - r.beats[0]) / Math.max(1, r.beats.length - 1)));
  const look = (at: number[]) => {
    const count = Math.max(2, Math.floor(at[n - 1] / TICKS) + 1);
    let best = { beatsPerBar: r.beatsPerBar, firstDownbeat: 0, value: -Infinity };
    for (const m of r.compound || fixed ? [r.beatsPerBar] : [2, 3, 4]) { const b = findBars(s, at, notes, count, m), value = b.clear + (m === r.beatsPerBar ? MEND.same : 0); if (value > best.value) best = { beatsPerBar: m, firstDownbeat: b.firstDownbeat, value }; }
    let off = 0;
    for (let i = 0; i < n; i++) off += price(at[i]) * weight[i] + (anew[i] && at[i] % TICKS ? MEND.start : 0);
    return { ...best, value: MEND.bars * best.value - MEND.off * off };
  };
  let at = s.map((x) => r.position[x.notes[0]]), now = look(at), changed = false;
  if (at.some((t) => Math.abs(t - Math.round(t)) > 0.01)) return r;
  // The pace of the notes nearby that were not paused at.
  const paces = () => { const each = s.map((_, i) => (i && at[i] > at[i - 1] ? (gap[i] * TICKS) / (at[i] - at[i - 1]) : NaN)); return each.map((_, i) => { const near = each.slice(Math.max(1, i - 8), i + 9).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b); return near[near.length >> 1] ?? 0.6; }); };
  // Gaps that stand out from those around them are looked at first. In a long recording there is only time for those that stand out most.
  const stands = gap.map((g, i) => (i ? g / (usualGap(gap, i) || 1) : 0)), most = Math.ceil(MEND.work / n);
  const tried = gap.map((_, i) => i).filter((i) => i && gap[i] >= MEND.least * 2).sort((a, b) => stands[b] - stands[a]).slice(0, most), odd = tried.filter((i) => stands[i] > MEND.odd).slice(0, most >> 1).sort((a, b) => a - b);
  for (let round = 0; round < MEND.rounds; round++) {
    const pace = paces();
    let best: { at: number[]; seen: typeof now } | undefined, top = now.value + MEND.gain;
    /** Whether the gap before strike `i` can be written longer or shorter by so much. Shorter means there was a pause or that it was written too long, longer that there was no pause. */
    const can = (i: number, by: number) => {
      const d = at[i] - at[i - 1], fits = (gap[i] * TICKS) / pace[i], to = d + by;
      return d > 0 && gap[i] >= MEND.least * 2 && to >= 2 && (by < 0 ? ((fits - to) * pace[i]) / TICKS >= MEND.least || to >= fits * 0.8 : to <= fits * 1.25);
    };
    const consider = (next: number[]) => { const seen = look(next); if (seen.value > top) { top = seen.value; best = { at: next, seen }; } };
    // A stretch between two gaps that stand out may have slipped on its own.
    for (const by of r.compound ? [-24, -12, -8, -6, -4, -2, 2, 4, 6, 8, 12, 24] : [-24, -18, -12, -8, -6, -4, 4, 6, 8, 12, 18, 24]) {
      for (const i of tried) if (can(i, by)) consider(at.map((t, k) => (k < i ? t : t + by)));
      odd.forEach((i, x) => { if (can(i, by)) for (const j of odd.slice(x + 1, x + 1 + MEND.pairs)) if (can(j, -by)) consider(at.map((t, k) => (k < i || k >= j ? t : t + by))); });
    }
    if (!best) break;
    ({ at, seen: now } = best); changed = true;
  }
  if (!changed) return r;
  const pace = paces(), p: Placement = { ticks: at, period: pace, cost: at.map(() => 0) }, w = written(s, p, notes, beatTimes(s, p));
  return { ...w, confidence: w.beats.map((_, i) => r.confidence[Math.min(i, r.confidence.length - 1)]), beatsPerBar: now.beatsPerBar, ...(r.compound ? { compound: true as const } : {}), firstDownbeat: now.firstDownbeat };
}
/** The same reading with the tempo of the flowing notes carried straight through the slow chords between them, `by` times as slow. */
function carried(s: Strike[], r: Rhythm, by: number, notes: Note[], meter?: Meter): Rhythm | undefined {
  const slow = slowChords(s), ends = new Map(slowStretches(s)), at = s.map((x) => r.position[x.notes[0]]), gap = gaps(s), n = s.length, grid = r.compound ? TICKS / 3 : TICKS / 2, out = at.slice();
  const pace = (i: number) => (gap[i] * TICKS) / (at[i] - at[i - 1]), middle = (x: number[]) => x.sort((a, b) => a - b)[x.length >> 1];
  let moved = 0, changed = false;
  for (let i = 1; i < n; i++) {
    const end = ends.get(i);
    if (!end) { out[i] = at[i] + moved; continue; }
    const near = (from: number, to: number) => { const x: number[] = []; for (let k = Math.max(1, from); k < Math.min(n, to); k++) if (!slow[k] && at[k] > at[k - 1]) x.push(pace(k)); return x.length > 2 ? middle(x) : undefined; };
    const before = near(i - 12, i), after = near(end, end + 12);
    if (before === undefined || after === undefined) { out[i] = at[i] + moved; continue; }
    const a = before, b = after, whole = s[end - 1].time - s[i - 1].time;
    for (let k = i; k < end; k++) {
      const there = (s[k].time - s[i - 1].time) / whole, step = gap[k] < TOO_CLOSE ? at[k] - at[k - 1] : Math.max(grid, Math.round((gap[k] * TICKS) / ((a + (b - a) * there) * by) / grid) * grid);
      out[k] = out[k - 1] + step;
    }
    const next = out[end - 1] - at[end - 1];
    if (next !== moved || out.slice(i, end).some((t, k) => t !== at[i + k] + moved)) changed = true;
    moved = next; i = end - 1;
  }
  if (!changed) return undefined;
  const p: Placement = { ticks: out, period: gap.map((g, i) => (i && out[i] > out[i - 1] ? (g * TICKS) / (out[i] - out[i - 1]) : 0.6)), cost: out.map(() => 0) }, beats = beatTimes(s, p);
  const { clear: _, ...bars } = findBars(s, out, notes, beats.length, r.compound ? r.beatsPerBar : meter?.beatsPerBar || undefined);
  return { ...written(s, p, notes, beats), ...bars, ...(r.compound ? { compound: true as const } : {}) };
}
/** Strikes closer than this belong to one chord that was spread. */
const TOO_CLOSE = 0.13;
/** How uneven the beats of a finished reading are, less what speaks for its bars. */
function strayed(s: Strike[], r: Rhythm, notes: Note[]): number {
  const at = s.map((x) => r.position[x.notes[0]]), { off, jump } = wander(r);
  // Phrases after a silence start on the beat.
  const anew = fresh(gaps(s), s.map(() => (r.beats[r.beats.length - 1] - r.beats[0]) / Math.max(1, r.beats.length - 1))).map((x, i) => x && at[i] % TICKS !== 0), late = anew.filter(Boolean).length;
  return off + jump + STEADY.start * late - STEADY.bars * findBars(s, at, notes, Math.max(2, Math.floor(at[at.length - 1] / TICKS) + 1), r.beatsPerBar).clear;
}
/** The reading that follows from a free first pass, and the one from a steady first pass if that differs. */
export function readings(s: Strike[], first: Placement, second: Placement | undefined, notes: Note[], meter?: Meter): Rhythm[] {
  const free = read(s, first, notes, meter), slow = slowChords(s);
  if (!second) return [free];
  // Only the slow chords are taken from the steady reading. Elsewhere, as at the end, the tempo may well change.
  const step = (p: Placement, i: number) => p.ticks[i] - p.ticks[i - 1];
  if (s.filter((_, i) => slow[i] && step(first, i) !== step(second, i)).length < STEADY.apart) return [free];
  let at = first.ticks[0];
  const both: Placement = { ticks: s.map((_, i) => (i ? (at += step(slow[i] ? second : first, i)) : at)), period: first.period.map((x, i) => (slow[i] ? second.period[i] : x)), cost: first.cost.map((x, i) => (slow[i] ? second.cost[i] : x)) };
  let steady = read(s, both, notes, meter);
  // Chords off the beat can look like 6/8, but it is the rest of the piece that tells.
  if (steady.compound && !free.compound) steady = read(s, both, notes, { beatsPerBar: free.beatsPerBar });
  return [free, steady];
}
/**
 * Slow chords between flowing notes can be taken for a change of tempo. So the piece is read a second time with a tempo
 * that hardly moves, and that reading is kept if its beats turn out clearly more even: what free playing never does.
 */
export const STEADY = { drift: 0.01, bars: 0.05, sure: 0.035, start: 0.15, paces: [0.94, 1, 1.06], least: 4, share: 0.65, apart: 2, longer: 1.6 };
/** Chords that stand further apart than the notes of the piece mostly do, among others like them. */
export function slowChords(s: Strike[]): boolean[] {
  const gap = gaps(s), middle = (x: number[]) => [...x].sort((a, b) => a - b)[x.length >> 1] ?? 0, usual = middle(gap.slice(1).filter((g) => g > 0.13));
  return s.map((x, i) => x.notes.length > 1 && i > 0 && middle(gap.slice(Math.max(1, i - 2), i + 3)) > STEADY.longer * usual);
}
/** Where slow chords follow one another: from which strike up to which. A quicker step between two of them does not end it, but chords that take turns with single notes are something else. */
function slowStretches(s: Strike[]): [number, number][] {
  const slow = slowChords(s), out: [number, number][] = [];
  for (let i = 1; i < s.length; i++) {
    if (!slow[i]) continue;
    let end = i;
    while (end < s.length && (slow[end] || slow[end + 1])) end++;
    const many = slow.slice(i, end).filter(Boolean).length;
    if (many >= STEADY.least && many >= STEADY.share * (end - i)) out.push([i, end]);
    i = end;
  }
  return out;
}
/** How far beats stray from the usual length, and from the one before, in octaves. */
function wander(r: Rhythm): { off: number; jump: number } {
  const long = r.beats.slice(1).map((t, i) => Math.log2(Math.max(0.05, t - r.beats[i]))), usual = [...long].sort((a, b) => a - b)[long.length >> 1] ?? 0, mean = (x: number[]) => x.reduce((a, v) => a + Math.min(1, Math.abs(v)), 0) / Math.max(1, x.length);
  return { off: mean(long.map((v) => v - usual)), jump: mean(long.slice(1).map((v, i) => v - long[i])) };
}
/** The whole reading after the first pass over the notes. */
export function read(s: Strike[], heard: Placement, notes: Note[], meter?: Meter): Rhythm {
  const first = evenRuns(s, heard);
  const held = heldNotes(first), p = settle(s, first, 1, PHASES, undefined, held);
  let r = finish(s, p, notes, beatTimes(s, p), meter);
  if (meter && !meter.beatsPerBar) return r;
  for (let k = 0; k < 2; k++) r = refine(s, p, r, notes, held);
  return r;
}

/**
 * Rhythm from beats the player tapped while listening back. Taps are allowed to be a little early or
 * late: the usual lag is removed, then each tap moves to a strike close by.
 */
export function rhythmFromTaps(notes: Note[], taps: number[], meter?: Meter): Rhythm | undefined {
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
  /** Places the strikes within each beat, on whichever of the grids fits that beat best. */
  const fit = (grids: number[][], price: (c: number) => number): Placement & { total: number } => {
    const ticks = new Array<number>(s.length), cost = new Array<number>(s.length).fill(0), period = new Array<number>(s.length);
    const lengths = beats.slice(1).map((t, b) => t - beats[b]);
    let total = 0;
    for (let b = 0, i = 0; b < beats.length; b++) {
      const len = b + 1 < beats.length ? beats[b + 1] - beats[b] : tail, mine: number[] = [];
      while (i < s.length && (b + 1 === beats.length || s[i].time < beats[b + 1] - 0.02)) mine.push(i++);
      let pick = { v: Infinity, at: [] as number[], each: [] as number[] };
      // A beat much longer than those around it may hold a stop before the next one, with its notes at the usual pace.
      const near = lengths.slice(Math.max(0, b - 4), b + 5).sort((x, y) => x - y), usual = near[near.length >> 1] ?? len;
      for (const beat of len > usual * 1.3 ? [usual, len] : [len]) for (const grid of grids) {
        const at: number[] = [], each: number[] = [];
        for (const k of mine) {
          const x = ((s[k].time - beats[b]) / beat) * TICKS;
          let g = grid[0], v = Infinity;
          for (const c of grid) { const e = ((x - c) / 1.3) ** 2 + price(c); if (e < v) { v = e; g = c; } }
          at.push(g); each.push(v);
        }
        const v = each.reduce((a, c) => a + c, 0);
        if (v < pick.v) pick = { v, at, each };
      }
      total += pick.v;
      mine.forEach((k, j) => { ticks[k] = b * TICKS + pick.at[j]; cost[k] = pick.each[j]; period[k] = len; });
    }
    return { ticks, period, cost, total };
  };
  // Sixteenths or triplets, whichever fits the beat.
  const even = (c: number) => (c % 12 === 0 ? 0 : c === 6 ? 0.4 : 1), plain = fit([[0, 3, 6, 9, 12], [0, 4, 8, 12]], even);
  if (meter?.compound && 60 / lead <= 130) {
    // In 6/8 a tapped beat splits in three, and each of those in two. If the beats split in two instead, it is not 6/8.
    const threes = fit([[0, 2, 4, 6, 8, 10, 12]], (c) => (c % 12 === 0 ? 0 : c % 4 ? 1 : 0.2));
    // Dotted rhythms, with a note three quarters through the beat, are as common as anything in simple meters.
    return threes.total <= fit([[0, 3, 6, 9, 12]], (c) => (c === 9 ? 0.5 : even(c))).total ? finish(s, threes, notes, beats, meter, true) : finish(s, plain, notes, beats, undefined, true);
  }
  return finish(s, plain, notes, beats, meter, true);
}

/** Corrections a player can make with one tap when the beat was read wrongly. */
export function retime(r: Rhythm, change: 'double' | 'halve' | 'shift'): Rhythm {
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

/** Counts the music in another meter. Going to or from 6/8 also changes which notes the beats fall on. */
export function setMeter(r: Rhythm, notes: Note[], meter: Meter): Rhythm {
  const { beatsPerBar } = meter, { compound, ...rest } = r, same = { beatsPerBar, firstDownbeat: r.firstDownbeat % beatsPerBar };
  if (!compound === !meter.compound) return { ...r, ...same };
  if (meter.compound) {
    const s = strikes(notes), ticks = s.map((x) => r.position[x.notes[0]]);
    return counted(r, notes, findCompound(countings(s, ticks, notes, r.beats), 0, beatsPerBar));
  }
  if (beatsPerBar !== 3 || r.beatsPerBar === 3) return { ...rest, ...same };
  // 3/4 has the same eighths as 6/8. They become quarters if that is a likely speed, as in a waltz, and otherwise stay eighths.
  const pace = ((r.beats.length - 1) * 60) / (r.beats[r.beats.length - 1] - r.beats[0]), size = pace * 3 <= 225 ? TICKS / 3 : (TICKS * 2) / 3;
  const down = r.firstDownbeat * TICKS, first = Math.min(...r.position), from = down - Math.ceil((down - first) / size) * size, lead = Math.round((down - from) / size);
  return regroup(rest, notes, size, from, { beatsPerBar: 3, firstDownbeat: ((lead % 3) + 3) % 3 });
}
