import { describe, expect, test } from 'vitest';
import { loadSamples } from '../bench/samples';
import { estimateTuning, readKey } from '../src/calibration/pitch';
import { CALIBRATION_KEYS, healthy, keyCents, looksLikeWrongKey, OTHER_KEYS, summarise } from '../src/calibration/profile';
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
    expect(looksLikeWrongKey(57, readKey(key(56, cents, 2), 57).cents, soFar)).toBe(true);
    expect(looksLikeWrongKey(57, readKey(key(57, cents, 2), 57).cents, soFar)).toBe(false);
  });
  test('low confidence when a distant key is pressed', () => {
    const cents = detune({ offset: 0, uneven: 0 }, 3);
    expect(readKey(key(65, cents, 2), 60).confidence).toBeLessThan(0.3);
    expect(readKey(key(60, cents, 2), 60).confidence).toBeGreaterThan(0.6);
  });
});

describe('what is corrected for each key', () => {
  const off = (cents: (k: number) => number, keys = CALIBRATION_KEYS) => { const read = Object.fromEntries(keys.map((k) => [k, healthy(k) + cents(k)])); return keyCents({ keys: read, ...summarise(read) }); };
  const uneven = detune({ offset: 0, uneven: 15 }, 9), every = [...CALIBRATION_KEYS, ...OTHER_KEYS];
  test('nothing on a healthy piano, however flat', () => {
    expect(Math.max(...off(() => -30).slice(21, 109).map(Math.abs))).toBeLessThan(0.01);
    const cents = detune({ offset: -30, uneven: 0 }, 1), keys = Object.fromEntries(CALIBRATION_KEYS.map((m) => [m, readKey(key(m, cents, m), m).cents]));
    expect(Math.max(...keyCents({ keys, ...summarise(keys) }).slice(21, 109).map(Math.abs))).toBeLessThan(4);
  });
  test('keys in between follow a piano that drifted', () => {
    const drift = (k: number) => 20 * Math.sin((k - 60) / 9), got = off(drift), middle = summarise(Object.fromEntries(CALIBRATION_KEYS.map((k) => [k, healthy(k) + drift(k)]))).offset;
    for (let k = 38; k <= 82; k++) expect(Math.abs(got[k] - (drift(k) - middle)), `key ${k}`).toBeLessThan(9);
  });
  test('keys in between are left alone when neighbours disagree', () => {
    const got = off((k) => uneven[k]), between = OTHER_KEYS.filter((k) => k >= 36 && k <= 84);
    expect(between.reduce((a, k) => a + Math.abs(got[k]), 0) / between.length).toBeLessThan(5);
  });
  test('its own reading, once every key was played', () => {
    const got = off((k) => uneven[k], every), middle = summarise(Object.fromEntries(every.map((k) => [k, healthy(k) + uneven[k]]))).offset;
    for (const k of every) expect(Math.abs(got[k] - (uneven[k] - middle)), `key ${k}`).toBeLessThan(3.1);
  });
});

test.each([-40, -20, 0, 25])('overall tuning from the music alone: %i cents', (offset) => {
  const notes = perform(composePiece(2, 4), 2);
  const s = new MemorySource(phoneRecording(renderPiano(notes, samples, detune({ offset, uneven: 5 }, 2)), ROOMS.typical, 2));
  expect(Math.abs(estimateTuning((f, o) => s.read(f, o), s.length).cents - offset)).toBeLessThan(7);
});
