import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { loadEngine, readWav } from '../bench/node-engine';
import { MemorySource } from '../src/engine/resample';
import { transcribe } from '../src/engine/transcriber';

test('matches the original Python model note for note', async () => {
  const here = new URL('./fixtures/', import.meta.url).pathname;
  const golden = (JSON.parse(readFileSync(here + 'golden.json', 'utf8')) as number[][]).filter((n) => n[2] > 0);
  const { frontend, nets } = await loadEngine(4, 'net.onnx');
  const { notes } = await transcribe(frontend, nets, new MemorySource(readWav(here + 'golden.wav')), { stepSeconds: 8, bias: 0 });
  const key = (s: number, p: number) => s * 1000 + p / 1000;
  golden.sort((a, b) => key(a[0], a[2]) - key(b[0], b[2]));
  notes.sort((a, b) => key(a.start, a.pitch) - key(b.start, b.pitch));
  expect(notes.length).toBe(golden.length);
  const by = (p: number) => golden.filter((g) => g[2] === p);
  for (const n of notes) {
    const g = by(n.pitch).find((x) => Math.abs(x[0] - n.start) < 0.002);
    expect(g, `pitch ${n.pitch} at ${n.start}`).toBeTruthy();
    expect(Math.abs(g![1] - n.end)).toBeLessThan(0.005);
    expect(Math.abs(g![3] - n.velocity)).toBeLessThanOrEqual(1);
  }
}, 60000);
