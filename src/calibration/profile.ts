import type { Touch } from './touch';

export interface PianoProfile {
  id: string;
  name: string;
  created: number;
  /** Overall tuning in cents. This is what transcription corrects for. */
  offset: number;
  /** Typical distance of a key from the overall tuning, in cents. */
  uneven: number;
  /** Measured tuning of each calibrated key, by MIDI number. */
  keys: Record<number, number>;
  /** Background noise and loudest peak, in dB below full scale. */
  noiseDb: number;
  peakDb: number;
  /** How loud the piano is from the phone's place, if that was measured. */
  touch?: Touch;
}

/** Every third key over four octaves: enough to see the overall tuning and how it varies. */
export const CALIBRATION_KEYS: number[] = Array.from({ length: 17 }, (_, i) => 36 + i * 3);

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function summarise(keys: Record<number, number>): { offset: number; uneven: number } {
  const all = Object.values(keys);
  if (!all.length) return { offset: 0, uneven: 0 };
  const offset = median(all);
  return { offset, uneven: median(all.map((c) => Math.abs(c - offset))) * 1.48 };
}

/** Keys that stand out from the rest of the piano. */
export function outliers(keys: Record<number, number>): number[] {
  const { offset, uneven } = summarise(keys), limit = Math.max(12, uneven * 2.5);
  return Object.entries(keys).filter(([, c]) => Math.abs(c - offset) > limit).map(([k]) => Number(k));
}

/**
 * A reading far from the other keys usually means a neighbouring key was pressed.
 * It is worth asking once more before believing it.
 */
export function looksLikeWrongKey(cents: number, soFar: Record<number, number>): boolean {
  const n = Object.keys(soFar).length;
  return n >= 2 && Math.abs(cents - summarise(soFar).offset) > 55;
}

export function describeTuning(p: Pick<PianoProfile, 'offset' | 'uneven'>): string {
  const c = Math.round(p.offset), size = Math.abs(c);
  const overall = size < 5 ? 'At standard pitch' : `${size} cents ${c < 0 ? 'flat' : 'sharp'}`;
  return `${overall}, ${p.uneven < 5 ? 'keys agree with each other' : p.uneven < 10 ? 'keys slightly uneven' : 'keys noticeably uneven'}`;
}
