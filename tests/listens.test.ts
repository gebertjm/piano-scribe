import { expect, test } from 'vitest';
import { agree, restore } from '../src/engine/listens';
import type { Note, Transcription } from '../src/engine/types';

const n = (start: number, pitch: number, end = start + 0.5, velocity = 60): Note => ({ start, end, pitch, velocity });
const t = (...notes: Note[]): Transcription => ({ notes, pedals: [] });

test('keeps what two listens agree on', () => {
  const r = agree([t(n(1, 60), n(2, 62)), t(n(1.02, 60), n(3, 64)), t(n(3.01, 64), n(5, 70)), t()]);
  expect(r.notes.map((x) => x.pitch)).toEqual([60, 64]);
  expect(r.notes[0].start).toBeCloseTo(1.01);
});
test('a key struck again stays two notes that do not overlap, and one stroke stays one', () => {
  const again = agree([t(n(1, 40, 1.4), n(1.3, 40, 2)), t(n(1.01, 40, 1.45), n(1.31, 40, 2))]).notes;
  expect(again.length).toBe(2);
  expect(again[0].end).toBeLessThanOrEqual(again[1].start);
  expect(agree([t(n(1, 40)), t(n(1.05, 40)), t(n(1.07, 40)), t(n(1.1, 40))]).notes.length).toBe(1);
});
test('puts a listen in another key back, within the keyboard', () => {
  expect(restore(t(n(1, 60), n(1, 22)), -200).notes.map((x) => x.pitch)).toEqual([58]);
  expect(restore(t(n(1, 60)), 100).notes[0].pitch).toBe(61);
});
