import { expect, test } from 'vitest';
import { loadEngine } from '../bench/node-engine';
import { loadSamples } from '../bench/samples';
import { MemorySource } from '../src/engine/resample';
import { FAINTEST, transcribe, Transcriber } from '../src/engine/transcriber';
import { detune, phoneRecording, renderPiano, ROOMS } from '../src/sim/piano';
import { composePiece, perform } from '../src/sim/piece';
import { compare, f1 } from '../src/sim/score';

// Out-of-tune pianos are where a compressed network fails first, so the check is made there.
test('the shipped network copes with a flat, uneven piano in a live room', async () => {
  const { frontend, nets } = await loadEngine(), samples = await loadSamples();
  const played = perform(composePiece(21, 9), 21), cents = detune({ offset: -35, uneven: 6 }, 4);
  const audio = new MemorySource(phoneRecording(renderPiano(played, samples, cents), ROOMS.typical, 2));
  const score = compare(played, (await transcribe(frontend, nets, audio, { tuningCents: -35 })).notes);
  expect(f1(score)).toBeGreaterThan(92);
}, 60000);

test('a loudness no key can make is not a note, and does not cut short the note before it', async () => {
  const { frontend, nets } = await loadEngine(), t = new Transcriber(frontend, nets);
  const e = (start: number, end: number, velocity: number) => ({ start, end, velocity, pitch: 38, hasOnset: true, hasOffset: true });
  (t as unknown as { events: Map<number, unknown[]> }).events.set(38, [e(1, 2, 60), e(1.9, 2.4, 3), e(3, 4, FAINTEST)]);
  expect(t.result().notes.map((n) => [n.start, n.end, n.velocity])).toEqual([[1, 2, 60], [3, 4, FAINTEST]]);
}, 60000);
