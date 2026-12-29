import { expect, test } from 'vitest';
import { toMidi } from '../src/engine/midi';

test('writes a well-formed file', () => {
  const m = toMidi({ notes: [{ start: 0.5, end: 1, pitch: 60, velocity: 80 }, { start: 1, end: 3.5, pitch: 60, velocity: 0 }], pedals: [{ start: 0.4, end: 2, kind: 'sustain' }] }, 'Tést');
  const v = new DataView(m.buffer);
  expect(String.fromCharCode(...m.subarray(0, 4))).toBe('MThd');
  expect(v.getUint32(18)).toBe(m.length - 22);
  expect([...m.subarray(-3)]).toEqual([0xff, 0x2f, 0]);
  const hex = [...m].map((b) => b.toString(16).padStart(2, '0')).join('');
  expect(hex).toContain('903c50'); // first note on
  expect(hex.indexOf('803c00')).toBeLessThan(hex.indexOf('903c01')); // repeated key is released before it is struck again
});
