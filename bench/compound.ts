/** Scores telling 6/8 from other meters, and reading it.  npx tsx bench/compound.ts [--seeds 6] [--from 1] [--errors] [--unseen | --made-up] */
import type { Note } from '../src/engine/types';
import { LOOSE, performWithBeats, type Looseness } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { compoundPieces, madeUp, repertoire, waltzes } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { findRhythm, type Rhythm } from '../src/timing/beats';

const at = (k: string, d: number) => { const i = process.argv.indexOf(k); return i < 0 ? d : Number(process.argv[i + 1]); };
const has = (k: string) => process.argv.includes(k), seeds = at('--seeds', 6), first = at('--from', 1), unseen = has('--unseen');
const LEVELS: [string, Looseness][] = [['steady', { drift: 0.02, jitter: 0.008, hesitation: 0 }], ['relaxed', LOOSE], ['very free', { drift: 0.09, jitter: 0.02, hesitation: 0.05 }]];
const spoil = <T extends Note>(notes: T[], r: Random): T[] => notes.flatMap((n) => (r.next() < 0.05 ? [] : r.next() < 0.02 ? [n, { ...n, start: n.start + 0.3 * r.next(), pitch: n.pitch + 12 }] : [n]));
const pieces = (seed: number) => has('--made-up') ? madeUp(seed, 16) : [...compoundPieces(seed, unseen), ...waltzes(seed, unseen), ...(unseen ? [] : repertoire(seed))];
for (const [level, loose] of LEVELS) {
  console.log(`\n${level}`.padEnd(30), ' meter  rhythm  steady   bars   found');
  const groups = { compound: [0, 0, 0, 0, 0], simple: [0, 0, 0, 0, 0] };
  pieces(1).forEach((_, k) => {
    const sum = [0, 0, 0, 0], seen = new Map<string, number>();
    let w = pieces(1)[k];
    for (let seed = first; seed < first + seeds; seed++) {
      w = pieces(seed)[k];
      const r = new Random(seed * 31 + k), p = performWithBeats(w.notes, seed * 7 + k, loose, w.bpm * (0.9 + 0.2 * r.next())), notes = has('--errors') ? spoil(p.notes, r) : p.notes;
      const f = findRhythm(notes)! as Rhythm & { compound?: true }, s = rhythmScore(notes, p.beats, w.beatsPerBar, f), name = f.compound ? `${f.beatsPerBar * 3}/8` : `${f.beatsPerBar}/4`;
      seen.set(name, (seen.get(name) ?? 0) + 1);
      [Number(!!f.compound === !!w.compound), s.rhythm, s.steady, s.bars].forEach((v, i) => (sum[i] += v / seeds));
    }
    const g = groups[w.compound ? 'compound' : 'simple'];
    sum.forEach((v, i) => (g[i] += v)); g[4]++;
    console.log(w.name.padEnd(29), sum.map((v) => (100 * v).toFixed(0).padStart(5)).join('   '), '  ', [...seen].map(([n, c]) => `${n} x${c}`).join(', '));
  });
  for (const [n, g] of Object.entries(groups)) console.log(`${n} average`.padEnd(29), g.slice(0, 4).map((v) => ((100 * v) / g[4]).toFixed(0).padStart(5)).join('   '));
}
