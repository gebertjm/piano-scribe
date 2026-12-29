import { expect, test } from 'vitest';
import { loadEngine } from '../bench/node-engine';
import { loadSamples } from '../bench/samples';
import { MemorySource } from '../src/engine/resample';
import { transcribe } from '../src/engine/transcriber';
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
