import { LEVEL_STEP } from './level';
import type { Note } from './types';

/** Something from `a` up to, but not including, `b`. */
type Span = [a: number, b: number];

/**
 * How sure the network is, from 0 to 1, that the pedal is down at each frame: over every way to lay out presses, each as likely as its score says.
 * `score[begin * T + end]` is the score of one press. `bias` is added to every press.
 */
export function pedalBelief(score: Float32Array, T: number, bias: number): Float64Array {
  const before = new Float64Array(T), after = new Float64Array(T), out = new Float64Array(T);
  const add = (terms: Float64Array, n: number): number => { let m = -Infinity; for (let i = 0; i < n; i++) if (terms[i] > m) m = terms[i]; if (m === -Infinity) return m; let s = 0; for (let i = 0; i < n; i++) if (terms[i] > m - 40) s += Math.exp(terms[i] - m); return m + Math.log(s); };
  const terms = new Float64Array(T + 1);
  for (let b = T - 2; b >= 0; b--) { let n = 0; terms[n++] = after[b + 1]; for (let e = b + 1; e < T; e++) terms[n++] = score[b * T + e] + bias + after[e]; after[b] = add(terms, n); }
  for (let e = 1; e < T; e++) { let n = 0; terms[n++] = before[e - 1]; for (let b = 0; b < e; b++) terms[n++] = score[b * T + e] + bias + before[b]; before[e] = add(terms, n); }
  const all = after[0];
  for (let b = 0; b < T; b++) for (let e = b + 1; e < T; e++) { const v = before[b] + score[b * T + e] + bias + after[e] - all; if (v > -20) { const p = Math.exp(v); out[b] += p; out[e] -= p; } }
  let s = 0;
  for (let i = 0; i < T; i++) out[i] = Math.min(1, Math.max(0, (s += out[i])));
  return out;
}

/** What is known about the pedal over time. `plain` and `keen` are the network's belief without and with a push towards presses. */
export interface PedalTrack { step: number; plain: Float64Array; keen: Float64Array }

/** How notes and belief together speak for the pedal. Fitted to simulated pianos that do not resonate, and to recordings of real ones from MAESTRO. */
const SAYS = { base: -3.71, belief: 0.147, keen: 1.74, nearby: 0.462, around: 1.104, ring: 0.259, many: 1.597, held: 0.259, reach: 0.081 };
/** The same for a piano whose notes show the pedal, fitted to the simulated ones alone. */
const SHOWS: typeof SAYS = { base: -3.92, belief: 0.12, keen: 0.53, nearby: 1.15, around: -0.5, ring: 0.1, many: 3.21, held: 0.91, reach: 0.03 };
/**
 * On some pianos, notes held by the pedal are heard to pile up. If they do in at least `some` of the busy moments when the network is certain of the pedal,
 * and fully if in `most`, then busy moments when they do not are without it, whatever the network says. `busy` is in strikes a second,
 * `dry` and `piled` are how many notes ring on, and `own` is what the network's presses are then worth.
 */
const SHOWN = { certain: 0.9, busy: 1.5, some: 0.28, most: 0.42, least: 60, strikes: 1.3, dry: 0.3, piled: 1, own: 0.2 };
/** Belief at which the network is taken at its word (log odds), what its own presses are worth, the price of a change, how much of it is asked where the network has one too, and the shortest press that counts, in seconds, and how far up from the quietest to the usual loudness silence reaches. A lift of the network's up to `lift` seconds is kept where its belief drops below `doubt`. */
const RULE = { sure: 3.9, own: 0.75, change: 4, shared: 0.2, press: 0.12, silence: 0.21, lift: 0.5, doubt: 0.8 };

/** Middling of what lies within `k` frames either way. */
function around(x: Float64Array, k: number): Float64Array {
  const sum = new Float64Array(x.length + 1), n = x.length;
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + x[i];
  return x.map((_, i) => { const a = Math.max(0, i - k), b = Math.min(n, i + k + 1); return (sum[b] - sum[a]) / (b - a); });
}

/**
 * When the sustain pedal was down. A piano whose strings do not ring along, as many digital ones, leaves the network unsure.
 * Some even make it certain of a pedal that is not there. On those, notes that sound on while later ones are struck speak for the pedal, and notes that stop as the next begins against it.
 * Nor is there a pedal to write where nothing sounds, for which `level` is how loud the recording is over time.
 */
export function findPedal({ step, plain, keen }: PedalTrack, notes: Note[], presses: Span[], level: number[]): Span[] {
  const N = plain.length, sorted = [...notes].sort((a, b) => a.start - b.start), frame = (t: number) => Math.min(N, Math.max(0, Math.floor(t / step)));
  if (!N || !sorted.length) return [];
  const strikes: number[] = [];
  for (const n of sorted) if (!strikes.length || n.start - strikes[strikes.length - 1] > 0.06) strikes.push(n.start);
  const upTo = (t: number) => { let a = 0, b = strikes.length; while (a < b) { const m = (a + b) >> 1; if (strikes[m] > t) b = m; else a = m + 1; } return a; };
  const sounding = new Float64Array(N), ring = new Float64Array(N), reach = new Float64Array(N), own = new Uint8Array(N);
  // How many later strikes each note sounds through.
  const through = sorted.map((n) => {
    const next = upTo(n.start + 0.06), count = Math.max(0, upTo(n.end - 0.03) - next), a = frame(n.start), b = frame(n.end), late = next + 1 < strikes.length ? Math.max(a, frame(strikes[next + 1])) : N;
    for (let i = a; i < b; i++) { sounding[i]++; reach[i] += Math.min(count, 8); if (i >= late) ring[i]++; }
    return count;
  });
  for (const [a, b] of presses) own.fill(1, frame(a), frame(b));
  const wide = (s: number) => Math.floor(s / step), nearby = around(plain, wide(0.6)), long = around(plain, wide(2)), many = around(sounding.map((n) => Number(n >= 3)), wide(2));
  const ranked = [...level].sort((a, b) => a - b), floor = ranked[Math.floor(ranked.length * 0.02)], silent = floor + RULE.silence * (ranked[Math.floor(ranked.length * 0.8)] - floor);
  // Whether the pedal shows in the notes of this piano at all.
  const struck = new Float64Array(N);
  for (const n of sorted) struck[Math.min(N - 1, frame(n.start))]++;
  const rate = around(struck, wide(1)).map((x) => x / step), piling = around(ring.map((x) => Math.min(x, 4)), wide(0.5));
  let certain = 0, piled = 0;
  for (let i = 0; i < N; i++) if (nearby[i] > SHOWN.certain && rate[i] > SHOWN.busy) { certain++; if (piling[i] >= 1) piled++; }
  const shown = certain > SHOWN.least ? Math.min(1, Math.max(0, (piled / certain - SHOWN.some) / (SHOWN.most - SHOWN.some))) : 0;
  const change = new Float64Array(N).fill(RULE.change);
  for (let i = 1; i < N; i++) if (own[i] !== own[i - 1]) for (let k = Math.max(0, i - 1); k < Math.min(N, i + 2); k++) change[k] = RULE.change * RULE.shared;
  // The cheapest story of presses and lifts that fits what every moment says.
  const from = [new Uint8Array(N), new Uint8Array(N)];
  let up = 0, down = 0, j = 0;
  for (let i = 0; i < N; i++) {
    while (j < sorted.length && sorted[j].start <= i * step) j++;
    const lately = through.slice(Math.max(0, j - 6), j + 6), held = lately.reduce((x, y) => x + Math.min(y, 6), 0) / lately.length;
    const odds = Math.max(-5, Math.min(5, Math.log(plain[i] + 1e-6) - Math.log(1 - plain[i] + 1e-6)));
    const say = (w: typeof SAYS) => Math.max(-4.6, Math.min(4.6, w.base + w.belief * odds + w.keen * keen[i] + w.nearby * nearby[i] + w.around * long[i] + w.ring * Math.min(ring[i], 4) + w.many * many[i] + w.held * held + w.reach * reach[i]));
    const sure = Math.abs(odds) >= RULE.sure, denied = odds > 0 ? piling[i] < SHOWN.dry && rate[i] > SHOWN.strikes : piling[i] > SHOWN.piled;
    let y = sure ? odds : say(SAYS);
    if (shown && (!sure || denied)) y = (1 - shown) * y + shown * say(SHOWS);
    const worth = RULE.own + (SHOWN.own - RULE.own) * shown;
    y += own[i] ? worth : -worth;
    if (!sounding[i] && level[Math.min(level.length - 1, Math.round((i * step) / LEVEL_STEP))] < silent) y = -6;
    const u = down - change[i], d = up - change[i];
    from[0][i] = Number(up < u); from[1][i] = Number(down >= d);
    [up, down] = [Math.max(up, u) - y / 2, Math.max(down, d) + y / 2];
  }
  const out: Span[] = [];
  for (let i = N - 1, s = Number(down > up), end = N; i >= -1; i--) {
    const was = i < 0 ? 0 : s;
    if (i < 0) { if (s) out.unshift([0, end * step]); break; }
    const next = from[was][i];
    if (next !== s) { if (s) out.unshift([i * step, end * step]); else end = i; }
    s = next;
  }
  // Quick lifts, as at a change of chord, are lost in all this weighing. The network hears those best.
  const lifts = presses.slice(1).flatMap(([b], i): Span[] => { const a = presses[i][1]; return b - a <= RULE.lift && plain.subarray(frame(a), frame(b) + 1).some((p) => p < RULE.doubt) ? [[a, b]] : []; });
  return out.filter(([a, b]) => b - a > RULE.press).flatMap(([a, b]) => {
    const parts: Span[] = [];
    for (const [x, y] of lifts) if (x > a + 0.15 && y < b - 0.1) { parts.push([a, x]); a = y; }
    return [...parts, [a, b] as Span];
  });
}
