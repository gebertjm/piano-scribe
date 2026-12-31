import { EVIDENCE, Evidence } from './strike';
import type { AudioSource } from './types';

/** A note the network proposes, in seconds of the audio it was heard in. */
export interface Proposal { start: number; end: number; pitch: number; velocity: number }

const SEEN = 768, REACH = 24, KEYS = 2 * REACH + 1, ABOUT = 3 + KEYS * 2 + 4;
export const TOTAL = SEEN + EVIDENCE + ABOUT;
const TOGETHER = 0.07, RECENT = 1.5;

/** What else is going on around each note: how long it is, which keys land with it or just before it, and when its own key sounded. */
export function surroundings(notes: Proposal[]): Float32Array[] {
  return notes.map((n) => {
    const out = new Float32Array(ABOUT), together = 3, before = 3 + KEYS, own = 3 + KEYS * 2, v = n.velocity / 100;
    out[0] = n.pitch / 60 - 1; out[1] = n.velocity / 64 - 1; out[2] = Math.log(Math.max(0.03, n.end - n.start));
    let last: Proposal | undefined, next = Infinity;
    for (const o of notes) {
      const d = o.start - n.start, k = o.pitch - n.pitch, w = o.velocity / 100;
      if (Math.abs(k) > REACH) continue;
      if (Math.abs(d) < TOGETHER && k) out[together + k + REACH] = Math.max(out[together + k + REACH], w);
      if (d < -TOGETHER && d > -RECENT) out[before + k + REACH] = Math.max(out[before + k + REACH], w * Math.exp(d));
      if (k) continue;
      if (d < -TOGETHER && (!last || o.start > last.start)) last = o;
      if (d > TOGETHER) next = Math.min(next, d);
    }
    out[own] = last ? Math.log(Math.max(0.05, n.start - last.start)) : 2;
    out[own + 1] = last ? last.velocity / 100 - v : 0;
    out[own + 2] = next < Infinity ? Math.log(Math.max(0.05, next)) : 2;
    out[own + 3] = last ? n.start - last.end : 2;
    return out;
  });
}

/** Everything the checker looks at, one row of numbers for each note. `seen` holds the network's view of them, one after another, and `cents` how far each key is from the overall tuning. */
export function describe(notes: Proposal[], seen: Float32Array, audio: AudioSource, cents: (key: number) => number = () => 0): Float32Array {
  const out = new Float32Array(notes.length * TOTAL), sound = new Evidence(audio);
  surroundings(notes).forEach((around, i) => {
    out.set(seen.subarray(i * SEEN, (i + 1) * SEEN), i * TOTAL);
    sound.of(notes[i].start, notes[i].pitch + cents(notes[i].pitch) / 100, out, i * TOTAL + SEEN);
    out.set(around, i * TOTAL + SEEN + EVIDENCE);
  });
  return out;
}

/**
 * Tells keys that were struck from keys that were only ringing on, or that are an echo of another key.
 * It weighs what the network saw, how the sound itself changed, and the notes around it. Trained on
 * simulated playing by bench/practice.ts and bench/train-checker.py.
 */
export class Checker {
  private readonly hidden: number;
  private readonly w: Float32Array;
  /** Reads the file: the number of hidden units, then middle and scale of every input, then the weights. */
  constructor(data: ArrayBuffer) {
    this.hidden = new Uint32Array(data, 0, 1)[0];
    this.w = new Float32Array(data, 4);
    if (this.w.length !== TOTAL * 3 + this.hidden * (TOTAL + 2) + 1) throw new Error('The checker does not match this version of the app.');
  }

  /** How likely each note was really struck, from 0 to 1. */
  judge(notes: Proposal[], seen: Float32Array, audio: AudioSource, cents?: (key: number) => number): number[] {
    const { hidden: H, w } = this, x = describe(notes, seen, audio, cents), h = new Float32Array(H);
    const scale = TOTAL, direct = TOTAL * 2, inner = TOTAL * 3, offset = inner + TOTAL * H, outer = offset + H, bias = outer + H;
    return notes.map((_, i) => {
      let s = w[bias];
      h.set(w.subarray(offset, offset + H));
      for (let k = 0; k < TOTAL; k++) {
        const v = Math.min(6, Math.max(-6, (x[i * TOTAL + k] - w[k]) / w[scale + k]));
        s += v * w[direct + k];
        for (let j = 0, o = inner + k * H; j < H; j++) h[j] += v * w[o + j];
      }
      for (let j = 0; j < H; j++) if (h[j] > 0) s += h[j] * w[outer + j];
      return 1 / (1 + Math.exp(-s));
    });
  }
}
