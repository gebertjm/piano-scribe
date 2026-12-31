import { RATE } from './types';

/** Length of one step of the sound level, in seconds. */
export const LEVEL_STEP = 0.05;

/** How loud the recording is over time, in decibels below full scale, one value every `LEVEL_STEP`. Rumble is left out. */
export function soundLevel(parts: ArrayLike<number>[], full = 32768): number[] {
  const size = Math.round(LEVEL_STEP * RATE), out: number[] = [], keep = Math.exp((-2 * Math.PI * 80) / RATE);
  let last = 0, high = 0, sum = 0, count = 0;
  for (const pcm of parts) for (let i = 0; i < pcm.length; i++) {
    const x = pcm[i] / full;
    high = keep * (high + x - last); last = x; sum += high * high;
    if (++count === size) { out.push(Math.round(10 * Math.log10(sum / size + 1e-10) * 10) / 10); sum = 0; count = 0; }
  }
  return out;
}

/** How loud one strike came out, in decibels: its strongest stretch of 0.3 seconds. */
export function strikeLevel(pcm: ArrayLike<number>, full = 32768): number {
  const level = soundLevel([pcm], full).map((d) => 10 ** (d / 10)), span = Math.min(level.length, Math.round(0.3 / LEVEL_STEP));
  let best = 0;
  for (let i = 0; i + span <= level.length; i++) best = Math.max(best, level.slice(i, i + span).reduce((a, b) => a + b, 0) / span);
  return 10 * Math.log10(best + 1e-10);
}
