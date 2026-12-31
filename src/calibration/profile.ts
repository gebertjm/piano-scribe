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

/** The keys in between, and every third one further out, for a piano whose keys disagree. */
export const OTHER_KEYS: number[] = Array.from({ length: 76 }, (_, i) => 24 + i).filter((k) => !CALIBRATION_KEYS.includes(k) && ((k >= 36 && k <= 84) || k % 3 === 0));

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** What a piano in good order reads: tuners stretch the bass down and the treble up. Measured on a well-kept grand, as `readKey` hears it. */
const HEALTHY: [number, number][] = [[21, -23], [28, -15], [36, -8], [45, -1], [63, -0.5], [72, 3], [84, 8], [92, 14.5], [98, 19.5], [104, 30]];
export function healthy(key: number): number {
  const i = Math.max(1, Math.min(HEALTHY.length - 1, HEALTHY.findIndex(([k]) => k >= key))), [a, x] = HEALTHY[i - 1], [b, y] = HEALTHY[key > 104 ? HEALTHY.length - 1 : i];
  return key <= 21 ? HEALTHY[0][1] : key >= 104 ? 30 : x + ((y - x) * (key - a)) / (b - a);
}

/** Differences of a few cents are found on every good piano and do no harm, so they are left alone. Larger ones count in full. */
const worthwhile = (cents: number): number => cents ** 3 / (cents * cents + 36);
/** Further from the rest than this, a reading is more likely a mistake than a key. */
const FURTHEST = 90;
/**
 * How far each key is from the overall tuning, beyond what is healthy, in cents. A key that was not measured takes
 * after its neighbours, but only as far as neighbours on this piano agree: guessing wrongly is worse than not at all.
 */
export function keyCents(p: Pick<PianoProfile, 'offset' | 'keys'>): number[] {
  const known = Object.entries(p.keys).map(([k, c]) => [Number(k), c - healthy(Number(k)) - p.offset] as const).filter(([, c]) => Math.abs(c) < FURTHEST), at = new Map(known);
  // The part of the differences that a key shares with the keys within a third of it.
  let shared = 0, all = 0, pairs = 0;
  for (const [k, c] of known) for (let d = 1; d <= 3; d++) { const o = at.get(k + d); if (o !== undefined) { shared += c * o; all += (c * c + o * o) / 2; pairs++; } }
  const trust = pairs >= 8 && all > 0 ? Math.max(0, Math.min(1, shared / all)) : 0;
  return Array.from({ length: 128 }, (_, k) => {
    const own = at.get(k);
    if (own !== undefined) return worthwhile(own);
    let sum = 0, of = 0, near = 0;
    for (const [o, c] of known) { const w = Math.exp(-0.5 * ((k - o) / NEAR) ** 2); sum += w * c; of += w; near = Math.max(near, w); }
    // Past the last measured key the guess fades out.
    return of ? worthwhile((trust * near ** 0.25 * sum) / of) : 0;
  });
}
/** What the engine needs to know of a piano. */
export const tuningOf = (p: Pick<PianoProfile, 'offset' | 'keys'>): { overall: number; keys: number[] } => ({ overall: p.offset, keys: keyCents(p) });
/** How many keys away a neighbour still tells something. */
const NEAR = 3;

export function summarise(keys: Record<number, number>): { offset: number; uneven: number } {
  const all = Object.entries(keys).map(([k, c]) => c - healthy(Number(k)));
  if (!all.length) return { offset: 0, uneven: 0 };
  const offset = median(all);
  return { offset, uneven: median(all.map((c) => Math.abs(c - offset))) * 1.48 };
}

/** Keys that stand out from the rest of the piano. */
export function outliers(keys: Record<number, number>): number[] {
  const { offset, uneven } = summarise(keys), limit = Math.max(12, uneven * 2.5);
  return Object.entries(keys).filter(([k, c]) => Math.abs(c - healthy(Number(k)) - offset) > limit).map(([k]) => Number(k));
}

/**
 * A reading far from the other keys usually means a neighbouring key was pressed.
 * It is worth asking once more before believing it.
 */
export function looksLikeWrongKey(key: number, cents: number, soFar: Record<number, number>): boolean {
  const n = Object.keys(soFar).length;
  return n >= 2 && Math.abs(cents - healthy(key) - summarise(soFar).offset) > 55;
}

export function describeTuning(p: Pick<PianoProfile, 'offset' | 'uneven'>): string {
  const c = Math.round(p.offset), size = Math.abs(c);
  const overall = size < 5 ? 'At standard pitch' : `${size} cents ${c < 0 ? 'flat' : 'sharp'}`;
  return `${overall}, ${p.uneven < 5 ? 'keys agree with each other' : p.uneven < 10 ? 'keys slightly uneven' : 'keys noticeably uneven'}`;
}
