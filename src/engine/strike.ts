import { RATE, type AudioSource } from './types';

/** Overtones looked at, and windows in seconds from the moment of the strike. */
const PARTIALS = 24, BETWEEN = 8, WINDOWS = [[-0.115, -0.015], [0.05, 0.15], [-0.215, -0.015], [0.06, 0.26]];
export const EVIDENCE = PARTIALS * 3 + BETWEEN * 2;
const FROM = Math.round(-0.215 * RATE), SIZE = Math.round(0.475 * RATE), THIN = 4;

const hann = new Map<number, Float32Array>();
const window = (n: number): Float32Array => { let w = hann.get(n); if (!w) hann.set(n, (w = Float32Array.from({ length: n }, (_, i) => (1 - Math.cos((2 * Math.PI * (i + 0.5)) / n)) / n))); return w; };

/**
 * What the sound says about one strike: how much each overtone of the key grew. Other keys landing make a
 * thump that touches every frequency, so the sound is compared before it and just after it, not during.
 * A key that is only ringing on fades across the gap.
 */
export class Evidence {
  private readonly raw = new Float32Array(SIZE + 64);
  private readonly x = new Float32Array(Math.ceil(SIZE / THIN));
  private at = NaN;
  constructor(private readonly audio: AudioSource) {}

  /** Moves to a strike, `start` in seconds. */
  private load(start: number): void {
    if (start === this.at) return;
    this.at = start;
    this.audio.read(Math.round(start * RATE) + FROM - 32, this.raw);
    // A plain average of neighbours is filter enough below 4 kHz.
    for (let i = 0; i < this.x.length; i++) { const j = i * THIN + 32; let s = 0; for (let k = -6; k <= 6; k++) s += this.raw[j + k] * (7 - Math.abs(k)); this.x[i] = s / 49; }
  }
  private level(f: number, [a, b]: number[]): number {
    const rate = RATE / THIN, from = Math.round(a * rate - FROM / THIN), n = Math.round((b - a) * rate), w = window(n), c = 2 * Math.cos((2 * Math.PI * f) / rate);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < n; i++) { const s = this.x[from + i] * w[i] + c * s1 - s2; s2 = s1; s1 = s; }
    return 10 * Math.log10(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2) + 1e-10);
  }
  of(start: number, pitch: number, out: Float32Array, at = 0): void {
    this.load(start);
    const f0 = 440 * 2 ** ((pitch - 69) / 12), stiff = pitch < 45 ? 1e-4 : 1e-4 * 2 ** ((pitch - 45) / 10), top = RATE / THIN / 2 - 200;
    let most = -100;
    for (let k = 1; k <= PARTIALS; k++) {
      const f = f0 * k * Math.sqrt(1 + stiff * k * k), o = at + (k - 1) * 3;
      if (f > top) { out[o] = out[o + 1] = 0; out[o + 2] = -100; continue; }
      out[o] = this.level(f, WINDOWS[1]) - this.level(f, WINDOWS[0]);
      const l = this.level(f, WINDOWS[3]);
      out[o + 1] = l - this.level(f, WINDOWS[2]); out[o + 2] = l; most = Math.max(most, l);
    }
    for (let k = 0; k < PARTIALS; k++) out[at + k * 3 + 2] = Math.max(-60, out[at + k * 3 + 2] - most);
    for (let k = 0; k < BETWEEN; k++) {
      const f = f0 * (k + 1.5), o = at + PARTIALS * 3 + k * 2;
      out[o] = f > top ? 0 : this.level(f, WINDOWS[3]) - this.level(f, WINDOWS[2]); out[o + 1] = f > top ? -60 : Math.max(-60, this.level(f, WINDOWS[3]) - most);
    }
  }
}
