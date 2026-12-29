/** Random search over the weights that tell pauses from long notes.  npx tsx bench/tune-pauses.ts <worker> <seconds> [show] */
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { compoundPieces, madeUp, repertoire, waltzes } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { FLOW, place, read, strikes } from '../src/timing/beats';

const r = new Random(Number(process.argv[2]) + 1900), until = Date.now() + Number(process.argv[3]) * 1000;
const STEADY = { drift: 0.03, jitter: 0.01, hesitation: 0 }, FREE = { drift: 0.09, jitter: 0.02, hesitation: 0.05 }, LEVELS = [LOOSE, FREE, STEADY, { ...LOOSE, hesitation: 0.05 }];
const set = [1, 2, 3, 4].flatMap((seed) => [...repertoire(seed), ...waltzes(seed), ...compoundPieces(seed), ...madeUp(seed, 8)].map((w, k) => {
  const level = (seed + k) % 4, e = new Random(seed * 31 + k), p = performWithBeats(w.notes, seed * 7 + k, LEVELS[level], w.bpm * (0.9 + 0.2 * e.next())), notes = p.notes.filter(() => e.next() > 0.04), s = strikes(notes);
  return { w, level, beats: p.beats, notes, s, first: place(s) };
}));
/** Pieces that are read whole, without one slip that moves the rest, matter most. */
const value = (x: (typeof set)[number]) => { const v = rhythmScore(x.notes, x.beats, x.w.beatsPerBar, read(x.s, x.first, x.notes)); return [v.steady, v.bars]; };
const judge = () => set.reduce((n, x) => { const [steady, bars] = value(x); return n + 2 * steady + bars; }, 0) / set.length;
let best = { ...FLOW }, top = judge(), tried = 0;
const begin = top;
while (Date.now() < until) {
  Object.assign(FLOW, best);
  const wide = r.next() < 0.3 ? 2 : 0.6;
  for (const k of Object.keys(FLOW) as (keyof typeof FLOW)[]) if (r.next() < 0.35) FLOW[k] = best[k] * Math.exp(0.35 * wide * r.normal());
  const v = judge(); tried++;
  if (v > top) { top = v; best = { ...FLOW }; }
}
if (process.argv[4]) { Object.assign(FLOW, best); ['relaxed', 'free', 'no pauses', 'many pauses'].forEach((n, l) => { const g = set.filter((x) => x.level === l).map(value); console.log(n.padEnd(14), [0, 1].map((k) => (100 * g.reduce((a, v) => a + v[k], 0) / g.length).toFixed(1)).join('  ')); }); }
console.log(top.toFixed(4), 'from', begin.toFixed(4), tried, JSON.stringify(best, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(3)) : v)));
