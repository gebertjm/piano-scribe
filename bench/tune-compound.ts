/** Random search over the weights that tell 6/8 from other meters.  npx tsx bench/tune-compound.ts <worker> <seconds> */
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { compoundPieces, madeUp, repertoire, waltzes } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { counted, countings, EIGHTHS, findBars, findCompound, findRhythm, strikes, type Regrouping } from '../src/timing/beats';

const r = new Random(Number(process.argv[2]) + 900), until = Date.now() + Number(process.argv[3]) * 1000;
const FREE = { drift: 0.09, jitter: 0.02, hesitation: 0.05 }, STEADY = { drift: 0.02, jitter: 0.008, hesitation: 0 };
const set = Array.from({ length: 12 }, (_, i) => i + 1).flatMap((seed) => [...(seed > 7 ? [] : [...compoundPieces(seed), ...waltzes(seed), ...repertoire(seed)]), ...madeUp(seed, 12)].map((w, k) => {
  const e = new Random(seed * 31 + k), p = performWithBeats(w.notes, seed * 7 + k, [LOOSE, STEADY, FREE][(seed + k) % 3], w.bpm * (0.9 + 0.2 * e.next())), notes = p.notes.filter(() => e.next() > 0.04);
  const plain = findRhythm(notes, { beatsPerBar: 0 })!, s = strikes(notes), ticks = s.map((x) => plain.position[x.notes[0]]), { clear, ...bars } = findBars(s, ticks, notes, plain.beats.length), ways = countings(s, ticks, notes, plain.beats), rhythm = { ...plain, ...bars };
  const score = (x: typeof rhythm) => { const v = rhythmScore(notes, p.beats, w.beatsPerBar, x); return 0.6 * v.bars + 0.4 * v.rhythm; };
  // Triplets throughout can fairly be written either way.
  const known = new Map<string, number>();
  const value = (g: Regrouping) => { const k = [g.eighth, g.from, g.beatsPerBar, g.firstDownbeat].join(); if (!known.has(k)) known.set(k, score(counted(rhythm, notes, g))); return known.get(k)!; };
  return { w, ways, value, clear, asIs: score(rhythm), either: w.name.startsWith('nocturne') };
}));
const judge = () => { let sum = 0, of = 0; for (const x of set) {
  const g = findCompound(x.ways, x.clear), yes = g.score > 0, weight = x.w.compound ? 1 : 3;
  sum += weight * ((yes ? x.value(g) : x.asIs) + (x.either || yes === !!x.w.compound ? 0.6 : 0)); of += weight * 1.6;
} return sum / of; };
let best = { ...EIGHTHS }, top = judge(), tried = 0;
const begin = top;
while (Date.now() < until && tried < 1e6) {
  Object.assign(EIGHTHS, best);
  const wide = r.next() < 0.3 ? 2 : 0.5;
  for (const k of Object.keys(EIGHTHS) as (keyof typeof EIGHTHS)[]) if (k !== 'nine' && r.next() < 0.25) EIGHTHS[k] = k === 'centre' ? best[k] * Math.exp(0.1 * wide * r.normal()) : best[k] + wide * r.normal() * (0.1 + 0.3 * Math.abs(best[k]));
  const v = judge(); tried++;
  if (v > top) { top = v; best = { ...EIGHTHS }; }
}
if (process.argv[4]) { Object.assign(EIGHTHS, best); const by = new Map<string, number[]>(); for (const x of set) { const g = findCompound(x.ways, x.clear), l = by.get(x.w.name) ?? [0, 0, 0]; l[0]++; l[1] += Number(g.score > 0); l[2] += g.score > 0 ? x.value(g) : x.asIs; by.set(x.w.name, l); } for (const [n, l] of by) console.log(n.padEnd(28), 'read as 6/8', `${l[1]}/${l[0]}`, ' score', (l[2] / l[0]).toFixed(2)); }
console.log(top.toFixed(4), 'from', begin.toFixed(4), tried, JSON.stringify(best, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(3)) : v)));
