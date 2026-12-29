/** Scores rhythm reading on known pieces played loosely.  npm run bench:rhythm -- [--seeds 6] [--errors] */
import type { Note } from '../src/engine/types';
import { LOOSE, performWithBeats, type Looseness } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { repertoire } from '../src/sim/repertoire';
import { rhythmScore } from '../src/sim/rhythm-score';
import { findRhythm, rhythmFromTaps, TUNE } from '../src/timing/beats';

const at = (k: string, d: number) => { const i = process.argv.indexOf(k); return i < 0 ? d : Number(process.argv[i + 1]); };
const has = (k: string) => process.argv.includes(k), seeds = at('--seeds', 6), first = at('--from', 1);
const tune = process.argv.indexOf('--tune');
if (tune > 0) Object.assign(TUNE, JSON.parse(process.argv[tune + 1]));
const LEVELS: [string, Looseness][] = [['steady', { drift: 0.02, jitter: 0.008, hesitation: 0 }], ['relaxed', LOOSE], ['very free', { drift: 0.09, jitter: 0.02, hesitation: 0.05 }]];
/** The kinds of mistake note detection makes. */
const spoil = <T extends Note>(notes: T[], r: Random): T[] => notes.flatMap((n) => (r.next() < 0.05 ? [] : r.next() < 0.02 ? [n, { ...n, start: n.start + 0.3 * r.next(), pitch: n.pitch + 12 }] : [n]));
for (const [level, loose] of LEVELS) {
  console.log(`\n${level}`.padEnd(30), 'rhythm  steady   bars | tapped: rhythm  bars');
  let all = [0, 0, 0, 0, 0], count = 0, ms = 0;
  for (let k = 0; k < 7; k++) {
    const sum = [0, 0, 0, 0, 0];
    let name = '';
    for (let seed = first; seed < first + seeds; seed++) {
      const w = repertoire(seed)[k], r = new Random(seed * 31 + k), p = performWithBeats(w.notes, seed * 7 + k, loose, w.bpm * (0.9 + 0.2 * r.next()));
      name = w.name;
      const notes = has('--errors') ? spoil(p.notes, r) : p.notes;
      const t = performance.now(), found = findRhythm(notes);
      ms += performance.now() - t;
      const a = rhythmScore(notes, p.beats, w.beatsPerBar, found!);
      // Taps lag the music and wobble, as real ones do.
      const last = Math.max(...notes.map((n) => n.beat)), b = rhythmScore(notes, p.beats, w.beatsPerBar, rhythmFromTaps(notes, p.beats.slice(0, Math.ceil(last) + 1).map((x) => x + 0.04 + 0.035 * r.normal()))!);
      [a.rhythm, a.steady, a.bars, b.rhythm, b.bars].forEach((v, i) => (sum[i] += v / seeds));
    }
    console.log(name.padEnd(29), sum.map((v) => (100 * v).toFixed(0).padStart(5)).join('    '));
    all = all.map((v, i) => v + sum[i]); count++;
  }
  console.log('average'.padEnd(29), all.map((v) => ((100 * v) / count).toFixed(0).padStart(5)).join('    '), `  (${(ms / count / seeds).toFixed(0)} ms each)`);
}
