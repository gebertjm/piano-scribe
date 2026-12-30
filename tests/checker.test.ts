import { expect, test } from 'vitest';
import { loadEngine } from '../bench/node-engine';
import { loadSamples } from '../bench/samples';
import { surroundings, type Checker } from '../src/engine/checker';
import { MemorySource } from '../src/engine/resample';
import { transcribe, Transcriber } from '../src/engine/transcriber';
import type { Note } from '../src/engine/types';
import { detune, phoneRecording, renderPiano, ROOMS } from '../src/sim/piano';
import { compare } from '../src/sim/score';

test('a note is described by the keys around it and by when its own key last sounded', () => {
  const n = (start: number, end: number, pitch: number, velocity: number) => ({ start, end, pitch, velocity });
  const [, x] = surroundings([n(1, 1.8, 40, 80), n(2, 3, 40, 60), n(2.02, 3, 52, 50), n(2.5, 3, 41, 90), n(9, 10, 40, 60)]);
  expect(x[3 + 12 + 24]).toBeCloseTo(0.5);
  expect(x[3 + 1 + 24]).toBe(0);
  expect(x[3 + 49 + 24]).toBeCloseTo(0.8 * Math.exp(-1));
  expect([...x.slice(-4)].map((v) => +v.toFixed(2))).toEqual([0, 0.2, +Math.log(7).toFixed(2), 0.2]);
});

test('a strike the checker turns down belongs to the note before it, and one stroke is written once', async () => {
  const { frontend, nets } = await loadEngine(), t = new Transcriber(frontend, nets);
  const e = (start: number, end: number, belief: number) => ({ start, end, belief, velocity: 60, pitch: 31, hasOnset: true, hasOffset: true });
  (t as unknown as { merge(e: object[]): void }).merge([e(1, 2, 0.9), e(2, 3, 0.1), e(3, 3.02, 0.8), e(3.02, 4, 0.9), e(6, 7, 0.2)]);
  expect(t.result().notes.map((n) => [n.start, n.end])).toEqual([[1, 3], [3, 4]]);
  expect(t.strikes().map((n) => [n.start, n.belief])).toEqual([[1, 0.9], [2, 0.1], [3, 0.9], [6, 0.2]]);
}, 60000);

// A low root between the beats rings on under the next chord. That is easily heard as another strike.
test('a ringing bass note is not written as struck again', async () => {
  const { frontend, nets, checker } = await loadEngine(), samples = await loadSamples(), played: Note[] = [];
  const roots = [29, 31, 33, 31], beat = 0.67;
  for (let b = 0; b < 24; b++) {
    const root = roots[Math.floor(b / 6)], start = 0.5 + b * beat, stop = 0.5 + (Math.floor(b / 6) + 1) * 6 * beat;
    for (const k of [7, 12, 19, 24, 31]) played.push({ start, end: Math.min(stop, start + beat), pitch: root + k, velocity: 70 });
    played.push({ start: start + beat / 2, end: Math.min(stop, start + beat * 1.5), pitch: root, velocity: 68 });
  }
  const audio = new MemorySource(phoneRecording(renderPiano(played, samples, detune({ offset: 0, uneven: 2 }, 1)), ROOMS.typical, 1));
  const wrong = async (c?: Checker) => {
    const { notes } = await transcribe(frontend, nets, audio, { checker: c }), s = compare(played, notes);
    expect(Math.max(...notes.map((n) => n.end))).toBeLessThanOrEqual(audio.length / 44100);
    return s.played + s.written - 2 * s.correct;
  };
  const [before, after] = [await wrong(), await wrong(checker)];
  expect(before).toBeGreaterThan(10);
  expect(after).toBeLessThan(before / 2);
}, 60000);
