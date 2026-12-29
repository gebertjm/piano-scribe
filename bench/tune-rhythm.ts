/** Random search over the rhythm weights.  npx tsx bench/tune-rhythm.ts <worker> <seconds> */
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { repertoire } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { findRhythm, TUNE } from '../src/timing/beats';

const r = new Random(Number(process.argv[2]) + 500), until = Date.now() + Number(process.argv[3]) * 1000;
const set = [1, 2, 3].flatMap((seed) => [LOOSE, { drift: 0.09, jitter: 0.02, hesitation: 0.05 }].flatMap((loose) => repertoire(seed).map((w, k) => {
  const e = new Random(seed * 31 + k), p = performWithBeats(w.notes, seed * 7 + k, loose, w.bpm * (0.9 + 0.2 * e.next()));
  return { w, beats: p.beats, notes: p.notes.filter(() => e.next() > 0.04) };
})));
const judge = () => set.reduce((n, { w, beats, notes }) => { const s = rhythmScore(notes, beats, w.beatsPerBar, findRhythm(notes)!); return n + 0.35 * s.rhythm + 0.5 * s.steady + 0.15 * s.bars; }, 0) / set.length;
let best = { ...TUNE }, top = judge();
const begin = top;
while (Date.now() < until) {
  Object.assign(TUNE, best);
  for (const k of Object.keys(TUNE) as (keyof typeof TUNE)[]) if (r.next() < 0.35) TUNE[k] = best[k] * Math.exp(0.3 * r.normal());
  const v = judge();
  if (v > top) { top = v; best = { ...TUNE }; }
}
console.log(top.toFixed(4), 'from', begin.toFixed(4), JSON.stringify(best, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(3)) : v)));
