import type { AudioSource } from './types';

const TAPS = 32, PHASES = 512;
let table: Float32Array | undefined;

function kernel(): Float32Array {
  if (table) return table;
  table = new Float32Array((PHASES + 1) * TAPS);
  for (let p = 0; p <= PHASES; p++) {
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
      const x = i - TAPS / 2 + 1 - p / PHASES;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS / 2));
      const v = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * (Math.abs(x) < TAPS / 2 ? w : 0);
      table[p * TAPS + i] = v; sum += v;
    }
    for (let i = 0; i < TAPS; i++) table[p * TAPS + i] /= sum;
  }
  return table;
}

/** Views a recording as if it had been played back at `ratio` times the speed, which also shifts its pitch. */
export class RetunedSource implements AudioSource {
  readonly length: number;
  private buf = new Float32Array(0);
  constructor(private readonly src: AudioSource, readonly ratio: number) { this.length = Math.floor(src.length / ratio); }

  read(from: number, out: Float32Array): void {
    if (this.ratio === 1) return this.src.read(from, out);
    const k = kernel(), first = Math.floor(from * this.ratio) - TAPS, need = Math.ceil(out.length * this.ratio) + 2 * TAPS + 2;
    if (this.buf.length !== need) this.buf = new Float32Array(need);
    this.src.read(first, this.buf);
    for (let i = 0; i < out.length; i++) {
      const pos = (from + i) * this.ratio - first, n = Math.floor(pos), ph = Math.round((pos - n) * PHASES) * TAPS;
      let s = 0;
      for (let j = 0, at = n - TAPS / 2 + 1; j < TAPS; j++) s += this.buf[at + j] * k[ph + j];
      out[i] = s;
    }
  }
}

/** Playback ratio that brings a piano sounding `cents` away from standard pitch back to standard. */
export const ratioForCents = (cents: number): number => 2 ** (-cents / 1200);

export class MemorySource implements AudioSource {
  constructor(private readonly data: Float32Array | Int16Array) {}
  get length(): number { return this.data.length; }
  read(from: number, out: Float32Array): void {
    const scale = this.data instanceof Int16Array ? 1 / 32768 : 1;
    for (let i = 0; i < out.length; i++) { const j = from + i; out[i] = j >= 0 && j < this.data.length ? this.data[j] * scale : 0; }
  }
}
