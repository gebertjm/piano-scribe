/**
 * Makes practice material for the checker: simulated playing with known answers, and what the checker
 * would see at every note the network proposes.
 *   npx tsx bench/practice.ts out/a 4000 400     name, first seed, seconds to spend
 * Run several side by side with seeds a few hundred apart, then bench/train-checker.py.
 */
import { closeSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { describe, type Checker } from '../src/engine/checker';
import { MemorySource } from '../src/engine/resample';
import { transcribe } from '../src/engine/transcriber';
import type { Note } from '../src/engine/types';
import { composePiece, LOOSE, perform, performWithBeats } from '../src/sim/piece';
import { detune, phoneRecording, renderPiano } from '../src/sim/piano';
import { Random } from '../src/sim/random';
import { compoundPieces, repertoire } from '../src/sim/repertoire';
import { loadEngine } from './node-engine';
import { loadSamples } from './samples';

const [out, first, seconds] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4] ?? 60)];
const engine = await loadEngine(1), samples = await loadSamples(), LENGTH = 30;

/** Chords broken and struck in many patterns, mostly with the pedal down: the thick, ringing music that is hardest to hear. */
function texture(seed: number): Note[] {
  const r = new Random(seed * 7919 + 3), u = (a: number, b: number) => a + (b - a) * r.next(), int = (a: number, b: number) => Math.floor(u(a, b));
  const key = int(0, 12), scale = r.next() < 0.5 ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11], base = 26 + int(0, 12), hits: Note[] = [];
  for (let t = 0.4; t < LENGTH; ) {
    const eighth = u(0.2, 0.55), left = int(0, 9), right = int(0, 5), beats = [3, 4, 6, 2][int(0, 4)], low = u(45, 85), high = u(50, 95), repeat = 1 + int(0, 3), chords = 1 + int(1, 4), pedal = r.next() < 0.8;
    for (let c = 0; c < chords && t < LENGTH; c++) {
      const degree = int(0, 7), tone = (k: number, from: number) => { const i = degree + k, o = Math.floor(i / 7); return from + key + scale[((i % 7) + 7) % 7] + 12 * o; };
      let b = base - (base % 12);
      if (tone(0, b) < 26) b += 12;
      while (tone(0, b) > 43) b -= 12;
      const triad = [0, 2, 4].map((k) => tone(k, b)), chord = [...triad, ...triad.map((p) => p + 12)], end = t + beats * repeat * eighth * 2;
      const hit = (pitch: number, at: number, v: number, held: number) => { const start = at + Math.abs(r.normal()) * 0.012; hits.push({ pitch, start, velocity: Math.max(22, Math.min(115, v + r.normal() * 7)), end: pedal ? Math.max(end + u(-0.05, 0.03), at + 0.1) : at + held }); };
      for (let k = 0; k < beats * repeat; k++) {
        const on = t + k * 2 * eighth + r.normal() * 0.01, off = on + eighth;
        if (left === 0) { chord.slice(1, 4).forEach((p) => hit(p, on, low, eighth)); hit(chord[0], off, low + 4, eighth); }
        else if (left === 1) { hit(chord[0], on, low + 5, eighth); chord.slice(1, 4).forEach((p) => hit(p, off, low - 4, eighth)); }
        else if (left === 2) { [0, 2, 3].forEach((q) => hit(chord[q], on, low, eighth * 2)); if (k % 2) hit(chord[0], off, low, eighth); }
        else if (left === 3) { hit(chord[0], on, low, eighth); hit(chord[3], off, low, eighth); }
        else if (left === 4) for (let q = 0; q < 4; q++) hit(chord[[0, 2, 3, 4, 5, 4, 3, 2][(k * 4 + q) % 8]], on + (q * eighth) / 2, low, eighth);
        else if (left === 5) chord.slice(0, 4).forEach((p) => hit(p, on, low, eighth * 2));
        else if (left === 6) { if (k % beats) chord.slice(1, 4).forEach((p) => hit(p, on, low - 3, eighth)); else hit(chord[0], on, low + 6, eighth); }
        else if (left === 7) { [2, 3].forEach((q) => hit(chord[q], on, low, eighth)); [0, 1].forEach((q) => hit(chord[q], off, low, eighth)); }
        else { if (k === 0) [0, 3].forEach((q) => hit(chord[q], on, low + 5, eighth * 3)); if (r.next() < 0.5) hit(chord[2 + int(0, 3)], off, low, eighth); }
        const turn = (k % 3) + 2;
        if (right === 0) [0, 1, 2].forEach((q) => hit(tone([0, 2, 4][(turn + q) % 3] + 7 * Math.floor((turn + q) / 3), b + 12), on, high, eighth * 2));
        else if (right === 1) { hit(tone(int(0, 10), b + 24), on, high + 8, eighth * 2); if (r.next() < 0.5) hit(tone(int(0, 10), b + 24), off, high, eighth); }
        else if (right === 2) { const m = tone(int(0, 8), b + 24); hit(m, on, high, eighth * 2); if (r.next() < 0.5) hit(m + 12, on, high, eighth * 2); }
        else if (right === 3) { if (k % 2 === 0) [0, 2, 4].forEach((q) => hit(tone(q, b + 24), on, high, eighth * 3)); }
        else if (r.next() < 0.6) hit(tone(int(0, 8), b + 24), on, high, eighth * 2);
      }
      t = end;
      if (r.next() < 0.1) t += u(0.2, 1);
    }
  }
  // A key cannot be struck twice at once, and sounds until it is struck again.
  const notes: Note[] = [], last = new Map<number, Note>();
  for (const h of hits.sort((a, b) => a.start - b.start)) {
    const p = last.get(h.pitch);
    if (p && h.start - p.start < 0.09) continue;
    if (p && p.end > h.start) p.end = h.start;
    const n = { ...h, end: Math.max(h.end, h.start + 0.08), velocity: Math.round(h.velocity) };
    last.set(h.pitch, n); notes.push(n);
  }
  return notes;
}

/** A room and a loudspeaker favour some pitches, so random peaks and dips are put in the sound. */
function colour(a: Float32Array, r: Random): Float32Array {
  for (let q = 0; q < 7; q++) {
    const w = (2 * Math.PI * 80 * 2 ** (r.next() * 5.5)) / 44100, gain = 10 ** ((r.normal() * 6) / 40), al = Math.sin(w) / (2 * (1 + r.next() * 8)), c = Math.cos(w), n = 1 + al / gain;
    const b0 = (1 + al * gain) / n, b1 = (-2 * c) / n, b2 = (1 - al * gain) / n, a2 = (1 - al / gain) / n;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i], y = b0 * x + b1 * x1 + b2 * x2 - b1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y; }
  }
  let most = 1e-9;
  for (const x of a) most = Math.max(most, Math.abs(x));
  const level = (0.15 + r.next() * 0.7) / most;
  return a.map((x) => x * level);
}
/** Pianos that ring for longer or shorter than the sampled one. */
function piano(r: Random): typeof samples {
  const slower = r.next() < 0.5 ? 0 : r.next() * 1.2 - 0.5;
  return slower ? samples.map((s) => ({ ...s, data: s.data.map((v, i) => v * Math.min(6, Math.exp((slower * i) / 44100))) })) : samples;
}

const rows = openSync(`${out}.bin`, 'w'), about: { clip: number; right: number }[] = [], began = performance.now();
for (let seed = first; (performance.now() - began) / 1000 < seconds; seed++) {
  const r = new Random(seed * 31 + 7), songs = [...repertoire(seed), ...compoundPieces(seed)], song = songs[seed % songs.length];
  const played = seed % 4 < 3 ? texture(seed) : seed % 8 === 3 ? perform(composePiece(seed), seed) : performWithBeats(song.notes, seed, LOOSE, song.bpm).notes.filter((n) => n.start < LENGTH);
  const room = r.next() < 0.15 ? null : { reverb: 0.2 + r.next() * 0.9, wet: 0.1 + r.next() * 0.8, snr: 12 + r.next() * 24, drive: r.next() < 0.2 ? 1.6 : 1 };
  const audio = colour(phoneRecording(renderPiano(played, piano(r), detune({ offset: r.normal() * 4, uneven: r.next() * 5 }, seed)), room, seed), r);
  // Stands in for the checker, believes everything and writes down what it was shown.
  const judge: Checker['judge'] = (notes, seen, source) => {
    writeSync(rows, new Uint8Array(describe(notes, seen, source).buffer));
    for (const n of notes) about.push({ clip: seed, right: Number(played.some((p) => p.pitch === n.pitch && Math.abs(p.start - n.start) < 0.06)) });
    return notes.map(() => 1);
  };
  await transcribe(engine.frontend, engine.nets, new MemorySource(audio), { checker: { judge } as Checker });
}
closeSync(rows);
writeFileSync(`${out}.json`, JSON.stringify(about));
console.log(`${out}: ${about.length} notes proposed, ${about.filter((x) => x.right).length} of them right`);
