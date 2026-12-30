import { expect, test } from 'vitest';
import { agree, restore } from '../src/engine/listens';
import type { Strike } from '../src/engine/types';

const n = (start: number, pitch: number, end = start + 0.5, belief = 1): Strike => ({ start, end, pitch, velocity: 60, belief });
const t = (...notes: Strike[]) => notes;

test('keeps what the listens together find likely', () => {
  const r = agree([t(n(1, 60), n(2, 62)), t(n(1.02, 60), n(3, 64)), t(n(3.01, 64), n(5, 70)), t()]);
  expect(r.map((x) => x.pitch)).toEqual([60, 64]);
  expect(r[0].start).toBeCloseTo(1.01);
  // Nearly sure twice and doubtful twice is kept. Doubtful all round is not, however often it was heard.
  expect(agree([0.9, 0.9, 0.2, 0.2].map((b) => t(n(1, 60, 2, b)))).length).toBe(1);
  expect(agree([0.4, 0.4, 0.4, 0.4].map((b) => t(n(1, 60, 2, b)))).length).toBe(0);
});
test('a key struck again stays two notes that do not overlap, and one stroke stays one', () => {
  const again = agree([t(n(1, 40, 1.4), n(1.3, 40, 2)), t(n(1.01, 40, 1.45), n(1.31, 40, 2))]);
  expect(again.length).toBe(2);
  expect(again[0].end).toBeLessThanOrEqual(again[1].start);
  expect(agree([t(n(1, 40)), t(n(1.05, 40)), t(n(1.07, 40)), t(n(1.1, 40))]).length).toBe(1);
});
test('puts a listen in another key back, within the keyboard', () => {
  expect(restore(t(n(1, 60), n(1, 22)), -200).map((x) => x.pitch)).toEqual([58]);
  expect(restore(t(n(1, 60)), 100)[0].pitch).toBe(61);
});
