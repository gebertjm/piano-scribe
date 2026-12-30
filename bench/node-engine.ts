import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-node';
import { Checker } from '../src/engine/checker';
import { Frontend } from '../src/engine/frontend';
import { wrapSessions } from '../src/engine/networks';

export async function loadEngine(threads = 4, net = 'net.int8.onnx') {
  const dir = new URL('../public/models/', import.meta.url).pathname;
  const manifest = JSON.parse(readFileSync(dir + 'manifest.json', 'utf8')) as Record<string, { parts: string[] }>;
  const read = (n: string) => n.startsWith('/') ? new Uint8Array(readFileSync(n)) : new Uint8Array(Buffer.concat(manifest[n].parts.map((p) => readFileSync(dir + p))));
  const f = read('frontend.bin');
  const open = (n: string) => ort.InferenceSession.create(read(n), { intraOpNumThreads: threads });
  const [n, s, a] = await Promise.all([open(net), open('score.onnx'), open('attr.onnx')]);
  const w = readFileSync(new URL('../src/engine/checker.bin', import.meta.url));
  return { checker: new Checker(new Uint8Array(w).buffer), frontend: new Frontend(f.buffer as ArrayBuffer), nets: wrapSessions(ort as never, { net: n, score: s, attr: a } as never) };
}

export function readWav(path: string): Int16Array {
  const b = readFileSync(path);
  let at = 12;
  while (b.toString('ascii', at, at + 4) !== 'data') at += 8 + b.readUInt32LE(at + 4);
  const n = b.readUInt32LE(at + 4);
  return new Int16Array(b.buffer.slice(b.byteOffset + at + 8, b.byteOffset + at + 8 + n));
}
