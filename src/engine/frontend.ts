import { FFT } from './fft';

interface Header { window: number; hop: number; fs: number; nWin: number; nMel: number; eps: number; bands: [number, number][] }

/** How far from an overtone it still counts, in cents, how many overtones a key has, and what pulls sound far from any key back to no change. */
const WARP = { width: 20, overtones: 16, stay: 0.02 };

/** Turns a 16 s audio segment into the log-mel features Transkun was trained on. */
export class Frontend {
  head: Header;
  private readonly windows: Float32Array[] = [];
  private mel: Float32Array;
  private readonly fft: FFT;

  constructor(bin: ArrayBuffer) {
    const n = new DataView(bin).getUint32(0, true);
    this.head = JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, n)));
    const data = new Float32Array(bin.slice(4 + n));
    const w = this.head.window;
    for (let i = 0; i < this.head.nWin; i++) this.windows.push(data.subarray(i * w, (i + 1) * w));
    this.mel = data.subarray(this.head.nWin * w);
    this.fft = new FFT(w);
  }

  /**
   * The same ears for a piano whose keys disagree. `cents` is how far each key is from the overall tuning. Every
   * band is moved to where the overtones of the keys it is meant for really are, which costs no time while listening.
   */
  tuned(cents: (key: number) => number): Frontend {
    const { window: W, fs, bands } = this.head, half = W >> 1, peaks: { at: number; weight: number; cents: number }[] = [];
    // Pitches are in cents above MIDI key 0. A key counts for less at its higher overtones.
    for (let k = 21; k <= 108; k++) for (let n = 1; n <= WARP.overtones; n++) peaks.push({ at: 100 * k + 1200 * Math.log2(n) + cents(k), weight: 1 / n, cents: cents(k) });
    peaks.sort((a, b) => a.at - b.at);
    let from = 0;
    /** Where the network would expect to find what sounds in each bin, in bins. */
    const to = Float64Array.from({ length: half + 1 }, (_, bin) => {
      if (!bin) return 0;
      const at = 6900 + 1200 * Math.log2((bin * fs) / W / 440), reach = 4 * WARP.width;
      while (from < peaks.length && peaks[from].at < at - reach) from++;
      let sum = 0, of = WARP.stay;
      for (let i = from; i < peaks.length && peaks[i].at < at + reach; i++) { const g = peaks[i].weight * Math.exp(-0.5 * ((at - peaks[i].at) / WARP.width) ** 2); sum += g * peaks[i].cents; of += g; }
      return bin * 2 ** (-sum / of / 1200);
    });
    const moved: [number, number][] = [], mel: number[] = [];
    let o = 0;
    for (const [lo, hi] of bands) {
      const row = this.mel.subarray(o, o + hi - lo), value = (x: number) => { const i = Math.floor(x), r = x - i, w = (j: number) => (j >= lo && j < hi ? row[j - lo] : 0); return w(i) * (1 - r) + w(i + 1) * r; };
      o += hi - lo;
      let a = Infinity, b = -1;
      for (let k = Math.max(0, Math.floor(lo * 0.94) - 2); k <= Math.min(half, Math.ceil(hi * 1.06) + 2); k++) if (value(to[k]) > 0) { a = Math.min(a, k); b = k + 1; }
      if (b < 0) { a = lo; b = hi; }
      moved.push([a, b]);
      // Bins squeezed together or spread out count for as much as the music they hold.
      for (let k = a; k < b; k++) mel.push(value(to[k]) * (k > 0 && k < half ? Math.max(0.3, Math.min(3, (to[k + 1] - to[k - 1]) / 2)) : 1));
    }
    const out: Frontend = Object.assign(Object.create(Frontend.prototype), this);
    out.head = { ...this.head, bands: moved }; out.mel = Float32Array.from(mel);
    return out;
  }

  frames(samples: number): number { return Math.ceil(samples / this.head.hop) + 1; }

  /** Returns [frames, mel, window] in row-major order. */
  compute(x: Float32Array): Float32Array {
    const { window: W, hop, nWin, nMel, eps, bands } = this.head;
    const T = this.frames(x.length), half = W >> 1, bins = half + 1;

    // Gain is normalised over every windowed sample, so overlapping frames count several times.
    let sum = 0, sq = 0;
    for (let i = 0; i < x.length; i++) {
      const c = Math.min(T - 1, Math.floor((i + half) / hop)) - Math.max(0, Math.ceil((i + half - W + 1) / hop)) + 1;
      sum += c * x[i]; sq += c * x[i] * x[i];
    }
    const n = T * W, mean = sum / n;
    const gain = 1 / (Math.sqrt(Math.max(0, (sq - n * mean * mean) / (n - 1))) + 1e-8);

    const out = new Float32Array(T * nMel * nWin);
    const re = new Float64Array(W), im = new Float64Array(W), pa = new Float64Array(bins), pb = new Float64Array(bins);
    const frame = new Float64Array(W), logEps = Math.log(eps);
    for (let t = 0; t < T; t++) {
      const at = t * hop - half;
      for (let i = 0; i < W; i++) {
        const j = at + i;
        frame[i] = ((j >= 0 && j < x.length ? x[j] : 0) - mean) * gain;
      }
      // Two real windows share one complex FFT.
      for (let w = 0; w < nWin; w += 2) {
        const a = this.windows[w], b = this.windows[w + 1];
        for (let i = 0; i < W; i++) { re[i] = frame[i] * a[i]; im[i] = b ? frame[i] * b[i] : 0; }
        this.fft.forward(re, im);
        for (let k = 0; k < bins; k++) {
          const m = (W - k) & (W - 1);
          const ar = re[k] + re[m], ai = im[k] - im[m], br = im[k] + im[m], bi = re[m] - re[k];
          pa[k] = (ar * ar + ai * ai) / (4 * W);
          pb[k] = (br * br + bi * bi) / (4 * W);
        }
        for (let m = 0, c = 0; m < nMel; m++) {
          const [lo, hi] = bands[m];
          let sa = 0, sb = 0;
          for (let k = lo; k < hi; k++, c++) { sa += pa[k] * this.mel[c]; sb += pb[k] * this.mel[c]; }
          const o = (t * nMel + m) * nWin + w;
          out[o] = (Math.log(sa + eps) - logEps) / -logEps;
          if (b) out[o + 1] = (Math.log(sb + eps) - logEps) / -logEps;
        }
      }
    }
    return out;
  }
}
