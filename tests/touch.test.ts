import { describe, expect, test } from 'vitest';
import { loadSamples } from '../bench/samples';
import { levelOf, summariseTouch, TOUCH_KEYS, TOUCH_LOUDNESS } from '../src/calibration/touch';
import { soundLevel, strikeLevel } from '../src/engine/level';
import { trueLoudness } from '../src/notation/dynamics';
import { detune, renderPiano } from '../src/sim/piano';

const samples = await loadSamples(), cents = detune({ offset: 0, uneven: 0 }, 1);
const strike = (pitch: number, velocity: number) => strikeLevel(renderPiano([{ start: 0.1, end: 1.4, pitch, velocity }], samples, cents, 1.4), 1);
const touch = summariseTouch(TOUCH_LOUDNESS.map((v) => Object.fromEntries(TOUCH_KEYS.map((k) => [k, strike(k, v)]))))!;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

describe('loudness calibration', () => {
  test('knows how loud each calibrated strike was', () => {
    for (const k of TOUCH_KEYS) for (const v of TOUCH_LOUDNESS) expect(Math.abs(levelOf(touch, k, v) - strike(k, v))).toBeLessThan(1);
  });
  test('gives nothing when soft and loud come out alike, or something is missing', () => {
    const same = Object.fromEntries(TOUCH_KEYS.map((k) => [k, -30]));
    expect(summariseTouch([same, same, same])).toBeUndefined();
    expect(summariseTouch([same])).toBeUndefined();
    expect(summariseTouch([])).toBeUndefined();
  });
  // However loud it was played, the transcriber hears it as medium.
  test.each([38, 55, 72, 90])('a whole piece played at %i is heard as such', (velocity) => {
    const notes = Array.from({ length: 24 }, (_, i) => ({ start: 0.5 + i * 0.5, end: 0.95 + i * 0.5, pitch: [48, 60, 64, 67][i % 4], velocity }));
    const level = soundLevel([renderPiano(notes, samples, cents)], 1), heard = notes.map((n) => ({ ...n, velocity: 62 }));
    expect(Math.abs(mean(trueLoudness(heard, level, touch)) - velocity)).toBeLessThan(7);
    expect(Math.abs(mean(trueLoudness(heard, level)) - 62)).toBeLessThan(5);
    // The phone was moved a long way off: the calibration no longer says anything.
    expect(Math.abs(mean(trueLoudness(heard, level.map((d) => d - 45), touch)) - 62)).toBeLessThan(5);
  });
});
