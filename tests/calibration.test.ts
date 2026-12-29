import { describe, expect, test } from 'vitest';
import { loadSamples } from '../bench/samples';
import { estimateTuning, readKey } from '../src/calibration/pitch';
import { CALIBRATION_KEYS, looksLikeWrongKey, summarise } from '../src/calibration/profile';
import { MemorySource } from '../src/engine/resample';
import { detune, phoneRecording, renderPiano, ROOMS } from '../src/sim/piano';
import { composePiece, perform } from '../src/sim/piece';

const samples = await loadSamples();
const key = (midi: number, cents: number[], seed: number) =>
  phoneRecording(renderPiano([{ start: 0, end: 1.6, pitch: midi, velocity: 80 }], samples, cents, 1.6), ROOMS.typical, seed).subarray(4410);

describe('key by key', () => {
  const natural = Object.fromEntries(CALIBRATION_KEYS.map((m) => [m, readKey(key(m, detune({ offset: 0, uneven: 0 }, 1), m), m).cents]));
  test.each([[0, 0], [-30, 5], [-60, 0], [-100, 8], [35, 5]])('offset %i, uneven %i', (offset, uneven) => {
    const cents = detune({ offset, uneven }, 3), got: Record<number, number> = {};
    for (const m of CALIBRATION_KEYS) got[m] = readKey(key(m, cents, m), m).cents;
    const errors = CALIBRATION_KEYS.map((m) => Math.abs(got[m] - natural[m] - cents[m]));
    expect(Math.max(...errors)).toBeLessThan(6);
    expect(Math.abs(summarise(got).offset - offset)).toBeLessThan(6);
  });
  test('notices the neighbouring key being pressed', () => {
    const cents = detune({ offset: -20, uneven: 4 }, 3), soFar = { 48: -20, 51: -17, 54: -24 };
    expect(looksLikeWrongKey(readKey(key(56, cents, 2), 57).cents, soFar)).toBe(true);
    expect(looksLikeWrongKey(readKey(key(57, cents, 2), 57).cents, soFar)).toBe(false);
  });
  test('low confidence when a distant key is pressed', () => {
    const cents = detune({ offset: 0, uneven: 0 }, 3);
    expect(readKey(key(65, cents, 2), 60).confidence).toBeLessThan(0.3);
    expect(readKey(key(60, cents, 2), 60).confidence).toBeGreaterThan(0.6);
  });
});

test.each([-40, -20, 0, 25])('overall tuning from the music alone: %i cents', (offset) => {
  const notes = perform(composePiece(2, 4), 2);
  const s = new MemorySource(phoneRecording(renderPiano(notes, samples, detune({ offset, uneven: 5 }, 2)), ROOMS.typical, 2));
  expect(Math.abs(estimateTuning((f, o) => s.read(f, o), s.length).cents - offset)).toBeLessThan(7);
});
