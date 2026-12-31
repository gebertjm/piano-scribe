/// <reference lib="webworker" />
import { estimateTuning } from '../calibration/pitch';
import { Checker } from '../engine/checker';
import weights from '../engine/checker.bin?url';
import { Frontend } from '../engine/frontend';
import { wrapSessions } from '../engine/networks';
import { agree, LISTENS, restore } from '../engine/listens';
import { Transcriber } from '../engine/transcriber';
import { RATE, type AudioSource, type Networks, type Note, type Pedal, type Strike } from '../engine/types';
import type { FromEngine, ToEngine } from './protocol';

declare const self: DedicatedWorkerGlobalScope;
const send = (m: FromEngine) => self.postMessage(m);
const root = new URL(/* @vite-ignore */ import.meta.env.BASE_URL, self.location.origin).href;

/** Audio that grows while it is being read. */
class LiveAudio implements AudioSource {
  private readonly parts: { at: number; pcm: Int16Array }[] = [];
  length = 0;
  push(pcm: Int16Array): void { this.parts.push({ at: this.length, pcm }); this.length += pcm.length; }
  read(from: number, out: Float32Array): void {
    out.fill(0);
    for (const { at, pcm } of this.parts) {
      const a = Math.max(from, at), b = Math.min(from + out.length, at + pcm.length);
      for (let i = a; i < b; i++) out[i - from] = pcm[i - at] / 32768;
    }
  }
}

interface Job { id: string; audio: LiveAudio; ended: boolean; tuning?: number; /** How far each key is from that. */ keys?: number[]; estimated: boolean; transcriber?: Transcriber; /** How often to listen, and what was heard so far. */ times: number; heard: Strike[][]; first?: Heard }
interface Heard { notes: Note[]; pedals: Pedal[] }
let engine: { frontend: Frontend; nets: Networks; checker: Checker } | undefined;
let job: Job | undefined, running = false;

async function fetchModel(names: string[]): Promise<ArrayBuffer[]> {
  const manifest = (await (await fetch(`${root}models/manifest.json`, { cache: 'no-cache' }).catch(() => cachedManifest())).json()) as Record<string, { bytes: number; parts: string[]; hash: string }>;
  const cache = await caches.open('models-v1');
  await cache.put(`${root}models/manifest.json`, new Response(JSON.stringify(manifest)));
  const total = names.reduce((n, k) => n + manifest[k].bytes, 0);
  let done = 0;
  const out: ArrayBuffer[] = [];
  for (const name of names) {
    const { bytes, parts, hash } = manifest[name], buf = new Uint8Array(bytes);
    let at = 0;
    for (const part of parts) {
      const key = `${root}models/${part}?v=${hash}`;
      let res = await cache.match(key);
      if (!res) {
        res = await fetch(key);
        if (!res.ok) throw new Error(`Could not download ${part} (${res.status})`);
        const reader = res.body!.getReader(), chunks: Uint8Array[] = [];
        for (;;) {
          const r = await reader.read();
          if (r.done) break;
          chunks.push(r.value); done += r.value.length; send({ type: 'loading', done, total });
        }
        res = new Response(new Blob(chunks as BlobPart[]));
        await cache.put(key, res.clone());
      } else done += Number(bytes / parts.length);
      const data = new Uint8Array(await res.arrayBuffer());
      buf.set(data, at); at += data.length;
      send({ type: 'loading', done: Math.min(done, total), total });
    }
    out.push(buf.buffer);
  }
  return out;
}
const cachedManifest = async () => (await (await caches.open('models-v1')).match(`${root}models/manifest.json`)) ?? Promise.reject(new Error('The transcriber has not been downloaded yet, and there is no connection.'));

async function load(gpu: boolean, threads: number): Promise<void> {
  const ort = gpu ? await import('onnxruntime-web/jspi') : await import('onnxruntime-web/wasm');
  ort.env.wasm.wasmPaths = `${root}ort/`;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1;
  const [front, net, score, attr] = await fetchModel(['frontend.bin', gpu ? 'net.onnx' : 'net.int8.onnx', 'score.onnx', 'attr.onnx']);
  const checker = new Checker(await (await fetch(weights)).arrayBuffer());
  const providers = gpu ? ['webgpu'] : ['wasm'];
  const open = (b: ArrayBuffer, p = providers) => ort.InferenceSession.create(b, { executionProviders: p });
  engine = { checker, frontend: new Frontend(front), nets: wrapSessions(ort, { net: await open(net), score: await open(score), attr: await open(attr, ['wasm']) }) };
  send({ type: 'ready', threads: ort.env.wasm.numThreads ?? 1, gpu });
}

async function pump(): Promise<void> {
  if (running || !engine) return;
  running = true;
  try {
    while (job) {
      const j: Job = job;
      if (!j.transcriber) {
        // Without a calibrated piano, the tuning is judged from the first stretch of music.
        if (j.tuning === undefined) {
          if (!j.ended && j.audio.length < 12 * RATE) break;
          const e = estimateTuning((f, o) => j.audio.read(f, o), Math.min(j.audio.length, 30 * RATE));
          j.tuning = e.confidence > 0.25 ? e.cents : 0;
          j.estimated = true;
        }
        // In another key the network calls every note by another name.
        const shift = LISTENS[j.heard.length], keys = j.keys;
        j.transcriber = new Transcriber(engine.frontend, engine.nets, { tuningCents: j.tuning + shift, cents: keys && ((k) => keys[k + Math.round(shift / 100)] ?? 0), checker: engine.checker });
      }
      const t = j.transcriber, finished = j.ended && t.done(j.audio.length), secs = j.audio.length / RATE;
      const report = (segmentMs: number) => {
        const last = j.ended && t.done(j.audio.length), before = j.heard.length;
        // The first listen is shown until all are done, and the pedals are always its own.
        if (!before) { const r = t.result(); j.first = { notes: r.notes.map(({ start, end, pitch, velocity }) => ({ start, end, pitch, velocity })), pedals: r.pedals }; }
        if (last) j.heard.push(restore(t.strikes(), LISTENS[before]));
        const final = last && j.heard.length === j.times;
        send({ type: 'progress', id: j.id, processed: final ? secs : (before * secs + Math.min(last ? secs : t.processedSeconds, secs)) / j.times, result: final && j.times > 1 ? { notes: agree(j.heard), pedals: j.first!.pedals } : j.first!, tuning: j.tuning!, estimated: j.estimated, segmentMs, stepSeconds: t.options.stepSeconds, timings: { ...t.timings }, final });
        if (final) job = undefined; else if (last) j.transcriber = undefined;
      };
      if (!finished) {
        if (!j.ended && !t.ready(j.audio.length)) break;
        const began = performance.now();
        await t.processNext(j.audio);
        if (job !== j) continue;
        report(performance.now() - began);
      } else report(0);
    }
  } finally { running = false; }
}

self.onmessage = async ({ data: m }: MessageEvent<ToEngine>) => {
  try {
    if (m.type === 'load') await load(m.gpu, m.threads);
    else if (m.type === 'begin') job = { id: m.id, audio: new LiveAudio(), ended: false, tuning: m.tuning?.overall, keys: m.tuning?.keys, estimated: false, times: m.closely ? LISTENS.length : 1, heard: [] };
    else if (m.type === 'audio') { if (job?.id === m.id) job.audio.push(m.pcm); }
    else if (m.type === 'end') { if (job?.id === m.id) job.ended = true; }
    else if (m.type === 'cancel') { if (job?.id === m.id) job = undefined; }
    await pump();
  } catch (e) { job = undefined; send({ type: 'error', message: e instanceof Error ? e.message : String(e) }); }
};
