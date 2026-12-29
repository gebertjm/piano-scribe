import { FFT } from '../engine/fft';
import { RATE } from '../engine/types';

const N = 1 << 16;
let fft: FFT | undefined;

/** Magnitude spectrum of a Hann-windowed, zero-padded slice. Bin width is RATE / 65536 (0.67 Hz). */
export function spectrum(x: Float32Array): Float32Array {
  fft ??= new FFT(N);
  const re = new Float64Array(N), im = new Float64Array(N), n = Math.min(N, x.length);
  for (let i = 0; i < n; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft.forward(re, im);
  return Float32Array.from({ length: N / 2 }, (_, k) => Math.hypot(re[k], im[k]));
}

export const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (midi: number): string => NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

export interface KeyReading {
  /** Cents sharp (+) or flat (-) of standard tuning. */
  cents: number;
  /** 0 to 1: how much of the sound is explained by this key. */
  confidence: number;
}

/**
 * Measures how far one known key is from standard pitch, using the first few partials together.
 * Searches well past a semitone either way, because an old piano can be that flat.
 */
export function readKey(x: Float32Array, midi: number, range = 150): KeyReading {
  const mag = spectrum(x), f0 = hz(midi), bin = RATE / N;
  // A phone microphone barely hears the lowest fundamentals, so low keys are read from their overtones.
  const partials = midi < 48 ? [2, 3, 4] : midi < 72 ? [1, 2, 3] : [1, 2];
  const at = (f: number) => { const p = f / bin, i = Math.floor(p); return i + 1 < mag.length ? mag[i] + (mag[i + 1] - mag[i]) * (p - i) : 0; };
  const score = (c: number) => { let s = 0; for (const h of partials) s += Math.log1p(at(f0 * h * 2 ** (c / 1200)) * 4); return s; };
  let best = 0, top = -1;
  for (let c = -range; c <= range; c += 2) { const s = score(c); if (s > top) { top = s; best = c; } }

  // Refine on the strongest partial, whose peak is the cleanest.
  let lead = partials[0], peak = 0;
  for (const h of partials) {
    const v = at(f0 * h * 2 ** (best / 1200));
    if (v > peak) { peak = v; lead = h; }
  }
  const centre = f0 * lead * 2 ** (best / 1200), span = centre * (2 ** (12 / 1200) - 1);
  let k = Math.round(centre / bin);
  for (let i = Math.floor((centre - span) / bin); i <= Math.ceil((centre + span) / bin); i++) if (mag[i] > mag[k]) k = i;
  const a = Math.log(mag[k - 1] + 1e-9), b = Math.log(mag[k] + 1e-9), c = Math.log(mag[k + 1] + 1e-9);
  const freq = (k + (0.5 * (a - c)) / (a - 2 * b + c || 1)) * bin;

  let total = 0, own = 0;
  for (let i = Math.floor(55 / bin); i < Math.min(mag.length, 5000 / bin); i++) total += mag[i] ** 2;
  for (let h = 1; h <= 8; h++) {
    const f = f0 * h * 2 ** (best / 1200), w = Math.max(3 * RATE / Math.max(x.length, 1), f * 0.012);
    for (let i = Math.floor((f - w) / bin); i <= (f + w) / bin && i < mag.length; i++) own += mag[i] ** 2;
  }
  return { cents: 1200 * Math.log2(freq / (f0 * lead)), confidence: total ? Math.min(1, own / total) : 0 };
}

/**
 * Overall tuning of a piece of music, without knowing the notes. Only the distance to the nearest
 * semitone can be seen this way, so the answer is always between -50 and +50 cents.
 */
export function estimateTuning(read: (from: number, out: Float32Array) => void, length: number): { cents: number; confidence: number } {
  const win = Math.floor(RATE * 0.5), slice = new Float32Array(win), bin = RATE / N, count = Math.min(24, Math.floor(length / win));
  let x = 0, y = 0, w = 0;
  for (let s = 0; s < count; s++) {
    read(Math.floor(((s + 0.5) / count) * (length - win)), slice);
    const mag = spectrum(slice);
    let max = 0;
    const lo = Math.floor(200 / bin), hi = Math.floor(1500 / bin);
    for (let k = lo; k < hi; k++) max = Math.max(max, mag[k]);
    if (max < 0.5) continue;
    for (let k = lo; k < hi; k++) {
      if (mag[k] < max * 0.12 || mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const a = Math.log(mag[k - 1] + 1e-9), b = Math.log(mag[k]), c = Math.log(mag[k + 1] + 1e-9);
      const f = (k + (0.5 * (a - c)) / (a - 2 * b + c || 1)) * bin, semis = 69 + 12 * Math.log2(f / 440);
      const angle = 2 * Math.PI * semis, g = mag[k] / max;
      x += g * Math.cos(angle); y += g * Math.sin(angle); w += g;
    }
  }
  return w ? { cents: (Math.atan2(y, x) / (2 * Math.PI)) * 100, confidence: Math.hypot(x, y) / w } : { cents: 0, confidence: 0 };
}
