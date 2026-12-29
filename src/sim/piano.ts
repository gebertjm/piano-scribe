import { FFT } from '../engine/fft';
import { RATE, type Note } from '../engine/types';
import { Random } from './random';

export interface Sample { pitch: number; data: Float32Array }

const NAMES: Record<string, number> = { C: 0, Ds: 3, Fs: 6, A: 9 };
/** File names of the bundled samples with the key each was recorded from. */
export const SAMPLE_FILES: { file: string; pitch: number }[] = [
  { file: 'A0', pitch: 21 },
  ...[1, 2, 3, 4, 5, 6, 7].flatMap((o) => Object.entries(NAMES).map(([n, s]) => ({ file: n + o, pitch: 12 * (o + 1) + s }))),
  { file: 'C8', pitch: 108 },
];

/** Drops the silence before the hammer strike so notes start on time. */
export function trimSample(data: Float32Array): Float32Array {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  let i = 0;
  while (i < data.length && Math.abs(data[i]) < peak * 0.05) i++;
  return data.subarray(Math.max(0, i - 100));
}

export interface PianoCondition {
  /** Whole piano sharp (+) or flat (-), in cents. */
  offset: number;
  /** Typical size of each key's own error, in cents. */
  uneven: number;
}

/** Tuning error in cents for each MIDI key. */
export function detune(c: PianoCondition, seed: number): number[] {
  const r = new Random(seed + 77);
  return Array.from({ length: 128 }, () => c.offset + c.uneven * r.normal());
}

export function renderPiano(notes: Note[], samples: Sample[], cents: number[], seconds?: number): Float32Array {
  const len = seconds ?? Math.max(1, ...notes.map((n) => n.end)) + 1.2;
  const out = new Float32Array(Math.ceil(len * RATE)), release = 0.15 * RATE;
  for (const n of notes) {
    const s = samples.reduce((p, c) => (Math.abs(c.pitch - n.pitch) < Math.abs(p.pitch - n.pitch) ? c : p));
    const step = 2 ** ((n.pitch - s.pitch + cents[n.pitch] / 100) / 12), at = Math.round(n.start * RATE), hold = (n.end - n.start) * RATE;
    const gain = (n.velocity / 100) ** 1.7;
    for (let i = 0; i < hold + release && at + i < out.length; i++) {
      const p = i * step, k = Math.floor(p);
      if (k + 1 >= s.data.length) break;
      out[at + i] += (s.data[k] + (s.data[k + 1] - s.data[k]) * (p - k)) * gain * (i < hold ? 1 : 1 - (i - hold) / release);
    }
  }
  return out;
}

export interface Room {
  /** Seconds for the echo to die away. */
  reverb: number;
  /** Echo level relative to the direct sound. */
  wet: number;
  /** How far the music stands above background noise, in dB. */
  snr: number;
  /** Above 1 overloads the microphone. */
  drive: number;
}
export const ROOMS: Record<'studio' | 'typical' | 'harsh', Room | null> = {
  studio: null,
  typical: { reverb: 0.6, wet: 0.5, snr: 22, drive: 1 },
  harsh: { reverb: 1, wet: 0.9, snr: 12, drive: 1.8 },
};

function onePole(x: Float32Array, hz: number, high: boolean): void {
  // Two passes of a second-order Butterworth section would be overkill: this only has to colour the sound.
  const w = (2 * Math.PI * hz) / RATE, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2;
  const b1 = high ? -(1 + c) : 1 - c, b0 = Math.abs(b1) / 2, a0 = 1 + al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b0 * x2 + 2 * c * y1 - (1 - al) * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
}

const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };

/** Makes a clean render sound like a phone recording it from across the room. */
export function phoneRecording(dry: Float32Array, room: Room | null, seed: number): Float32Array {
  const r = new Random(seed + 5);
  let x: Float32Array = dry.slice();
  if (room) {
    const h = new Float32Array(Math.round(room.reverb * RATE));
    h[0] = 1;
    for (let i = Math.round(0.004 * RATE); i < h.length; i++) h[i] = (room.wet * r.normal() * Math.exp((-6.9 * i) / h.length)) / Math.sqrt(0.05 * RATE);
    x = convolve(x, h);
    onePole(x, 150, true); onePole(x, 9000, false);
    const noise = Float32Array.from(x, () => r.normal());
    onePole(noise, 1500, false);
    const k = rms(x) / 10 ** (room.snr / 20) / rms(noise);
    for (let i = 0; i < x.length; i++) x[i] += noise[i] * k;
  }
  let peak = 1e-9;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const g = (0.8 * (room?.drive ?? 1)) / peak;
  for (let i = 0; i < x.length; i++) x[i] = Math.max(-0.98, Math.min(0.98, x[i] * g));
  return x;
}

/** Overlap-add convolution, so long takes do not need one enormous transform. */
function convolve(x: Float32Array, h: Float32Array): Float32Array {
  let n = 2;
  while (n < h.length * 2) n *= 2;
  const fft = new FFT(n), hop = n - h.length + 1, hr = new Float64Array(n), hi = new Float64Array(n);
  hr.set(h); fft.forward(hr, hi);
  const out = new Float32Array(x.length), re = new Float64Array(n), im = new Float64Array(n);
  for (let at = 0; at < x.length; at += hop) {
    re.fill(0); im.fill(0); re.set(x.subarray(at, Math.min(x.length, at + hop)));
    fft.forward(re, im);
    for (let i = 0; i < n; i++) { const a = re[i] * hr[i] - im[i] * hi[i]; im[i] = re[i] * hi[i] + im[i] * hr[i]; re[i] = a; }
    fft.inverse(re, im);
    for (let i = 0; i < n && at + i < out.length; i++) out[at + i] += re[i];
  }
  return out;
}
