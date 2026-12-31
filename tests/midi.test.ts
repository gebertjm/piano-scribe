import { expect, test } from 'vitest';
import { toBarMidi, toMidi } from '../src/engine/midi';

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

test('carries the sustain pedal but not the soft pedal, which is often heard where there is none', () => {
  const take = { notes: [{ start: 0.5, end: 1, pitch: 60, velocity: 80 }], pedals: [{ start: 0.4, end: 2, kind: 'sustain' as const }, { start: 0.2, end: 3, kind: 'soft' as const }] };
  const bars = toBarMidi(take, { beats: [0.5, 1, 1.5, 2, 2.5, 3], beatsPerBar: 4, firstDownbeat: 0, position: [0], confidence: [] }, 'x');
  for (const m of [toMidi(take, 'x'), bars]) {
    const hex = Buffer.from(m).toString('hex');
    expect(hex).toContain('b0407f');
    expect(hex).not.toContain('b043');
  }
});
