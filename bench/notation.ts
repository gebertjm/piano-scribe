/** Scores hands, key and note lengths on known pieces played loosely.  npm run bench:notation -- [--seeds 6] [--out dir] [--errors] */
import { mkdirSync, writeFileSync } from 'node:fs';
import { toMusicXml } from '../src/notation/musicxml';
import { writeScore } from '../src/notation/score';
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { compoundPieces, repertoire } from '../src/sim/repertoire';
import { TICKS, findRhythm } from '../src/timing/beats';

const at = (k: string) => { const i = process.argv.indexOf(k); return i < 0 ? undefined : process.argv[i + 1]; };
const seeds = Number(at('--seeds') ?? 6), out = at('--out'), errors = process.argv.includes('--errors');
if (out) mkdirSync(out, { recursive: true });
console.log('percent right'.padEnd(26), ' hands    key  lengths  symbols per note');
for (let k = 0; k < 14; k++) {
  const sum = [0, 0, 0, 0];
  let name = '';
  for (let seed = 1; seed <= seeds; seed++) {
    const w = [...repertoire(seed), ...compoundPieces(seed)][k], p = performWithBeats(w.notes, seed * 7 + k, LOOSE, w.bpm), r = new Random(seed), notes = errors ? p.notes.filter(() => r.next() > 0.05) : p.notes;
    name = w.name;
    // Judge notation by itself: the rhythm is given, as it would be after correction.
    const s = writeScore({ notes, pedals: [] }, { beats: p.beats, beatsPerBar: w.beatsPerBar, compound: w.compound, firstDownbeat: 0, position: notes.map((n) => Math.round(n.beat * TICKS)), confidence: p.beats.map(() => 1) });
    const long = new Map<string, number>();
    let symbols = 0;
    s.bars.forEach((b) => b.voices.forEach((v) => v.pieces.forEach((x) => { symbols++; for (const h of x.heads) {
      const now = b.beat * 24 + x.at, key = `${h.pitch}@`;
      if (!h.tieFrom) { long.set(key + now, x.length); if (h.tieTo) long.set(key + 'open', now); } else { const o = long.get(key + 'open')!; long.set(key + o, long.get(key + o)! + x.length); }
    } })));
    const right = notes.filter((n) => Math.abs((long.get(`${n.pitch}@${Math.round(n.beat * 24)}`) ?? 0) - n.beats * 24) < 6).length;
    [s.hands.filter((h, i) => h === notes[i].writtenHand).length / notes.length, Number(s.keys.length === 1 && s.keys[0].fifths === w.fifths), right / notes.length, symbols / notes.length / 100].forEach((v, i) => (sum[i] += v / seeds));
    if (out) {
      writeFileSync(`${out}/${k}-${seed}.musicxml`, toMusicXml(s, `${w.name} & <${seed}>`));
      const f = findRhythm(notes); if (f) writeFileSync(`${out}/${k}-${seed}-auto.musicxml`, toMusicXml(writeScore({ notes, pedals: [] }, f), w.name));
    }
  }
  console.log(name.padEnd(26), sum.map((v, i) => (100 * v).toFixed(i === 3 ? 2 : 0).padStart(6)).join('  '));
}
