/** Keys struck softly, normally and loudly, to learn how loud this piano is where the phone sits. */
export const TOUCH_KEYS = [48, 60, 72];
export const TOUCHES = ['soft', 'normal', 'loud'] as const;
/** The loudness each of those stands for, as MIDI counts it. */
export const TOUCH_LOUDNESS = [38, 66, 94];

/** What single notes sound like from the phone's place, in decibels. */
export interface Touch { /** Soft, normal and loud. */ levels: [number, number, number]; /** How much louder than the others each key comes out. */ lean: Record<number, number> }

const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;

/** Sums up the strikes, given in decibels for every touch and key. Gives nothing if soft and loud hardly differ, which would say nothing. */
export function summariseTouch(strikes: Record<number, number>[]): Touch | undefined {
  if (strikes.length < 3 || strikes.some((s) => !Object.keys(s).length)) return undefined;
  const levels = strikes.map((s) => mean(Object.values(s))) as [number, number, number];
  if (levels[1] - levels[0] < 3 || levels[2] - levels[1] < 3) return undefined;
  const lean: Record<number, number> = {};
  for (const k of Object.keys(strikes[0]).map(Number)) { const d = strikes.flatMap((s, i) => (k in s ? [s[k] - levels[i]] : [])); lean[k] = mean(d); }
  return { levels, lean };
}

/** How loud a single note of this pitch and loudness is, in decibels. */
export function levelOf({ levels, lean }: Touch, pitch: number, loudness: number): number {
  const [a, b, c] = TOUCH_LOUDNESS, i = loudness < b ? 0 : 1, from = i ? b : a, to = i ? c : b;
  const at = Object.keys(lean).map(Number).sort((x, y) => x - y), up = at.find((k) => k >= pitch) ?? at[at.length - 1], down = [...at].reverse().find((k) => k <= pitch) ?? at[0];
  const own = up === down ? lean[up] : lean[down] + ((lean[up] - lean[down]) * (pitch - down)) / (up - down);
  return levels[i] + ((levels[i + 1] - levels[i]) * (loudness - from)) / (to - from) + own;
}
