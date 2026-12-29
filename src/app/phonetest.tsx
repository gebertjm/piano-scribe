import { useEffect, useState } from 'preact/hooks';
import { LOOSE } from '../sim/piece';
import { RATE, type Note } from '../engine/types';
import { loadPiano } from './audio';
import { getSetting, saveAudio, saveTake } from './db';
import { engine, Engine, useGpu } from './engine';
import type { Progress } from './protocol';
import type { SimRequest } from './sim.worker';
import { Bar, go } from './ui';
import { VersionCheck } from './update';

async function simulate(s: Omit<SimRequest, 'samples'>): Promise<{ pcm: Int16Array; truth: Note[] }> {
  const samples = await loadPiano(), w = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((ok, no) => { w.onmessage = (e) => { ok(e.data); w.terminate(); }; w.onerror = () => { no(new Error('The simulated piano could not be created.')); w.terminate(); }; w.postMessage({ samples, ...s } satisfies SimRequest); });
}

interface Speed { segment: number; ratio: number; threads: number; parts: string }

/** Times a few segments of real work. The first one includes warming up, so it is not counted. */
async function measure(gpu: boolean, pcm: Int16Array): Promise<Speed> {
  const e = new Engine();
  try {
    await e.load(gpu);
    const st = e.state.value, runs = await new Promise<Progress[]>((ok, no) => {
      const all: Progress[] = [];
      e.begin('speed', 0, (p) => { if (p.segmentMs) all.push(p); if (p.final) ok(all); }, (m) => no(new Error(m)));
      e.audio('speed', pcm); e.end('speed');
    });
    const last = runs[runs.length - 1], full = runs.slice(1), ms = full.reduce((n, r) => n + r.segmentMs, 0) / full.length, t = last.timings, n = runs.length;
    return { segment: ms / 1000, ratio: (last.stepSeconds * 1000) / ms, threads: st.status === 'ready' ? st.threads : 1, parts: `listen ${(t.frontend / n / 1000).toFixed(2)} s, network ${(t.net / n / 1000).toFixed(2)} s, decide ${((t.score + t.attr) / n / 1000).toFixed(2)} s` };
  } finally { e.close(); }
}
const canGpu = () => 'gpu' in navigator && 'Suspending' in WebAssembly;

export function PhoneTest() {
  const [cpu, setCpu] = useState<Speed>(), [gpu, setGpu] = useState<Speed | string>(), [busy, setBusy] = useState<string>(), [error, setError] = useState<string>(), [usingGpu, setUsingGpu] = useState(false), [copied, setCopied] = useState(false);
  const [offset, setOffset] = useState(-30), [uneven, setUneven] = useState(5), [drift, setDrift] = useState(5), [room, setRoom] = useState<SimRequest['room']>('typical'), [adapter, setAdapter] = useState('');
  useEffect(() => {
    void getSetting<boolean>('gpu').then((v) => setUsingGpu(!!v));
    void (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ info?: { vendor: string; architecture: string } } | null> } }).gpu?.requestAdapter().then((a) => setAdapter(a ? `${a.info?.vendor ?? ''} ${a.info?.architecture ?? ''}`.trim() || 'available' : ''), () => {});
  }, []);
  const run = async (label: string, f: () => Promise<void>) => { setBusy(label); setError(undefined); try { await f(); } catch (e) { setError((e as Error).message); } setBusy(undefined); };
  const clip = async () => { const { pcm } = await simulate({ seed: 1, bars: 16, offset: 0, uneven: 0, room: 'typical', loose: LOOSE }); return pcm.subarray(0, 40 * RATE); };
  const testCpu = () => run('cpu', async () => { engine.close(); setCpu(await measure(false, await clip())); });
  const testGpu = () => run('gpu', async () => {
    engine.close();
    try { const s = await measure(true, await clip()); setGpu(s); if (cpu) { const g = s.ratio > cpu.ratio * 1.1; await useGpu(g); setUsingGpu(g); } }
    catch (e) { setGpu((e as Error).message); }
  });
  const sim = () => run('sim', async () => {
    const id = crypto.randomUUID(), { pcm, truth } = await simulate({ seed: 1 + Math.floor(Math.random() * 1e6), bars: 12, offset, uneven, room, loose: { ...LOOSE, drift: drift / 100 } });
    await saveAudio(id, 0, pcm);
    await saveTake({ id, title: 'Simulated piano', created: Date.now(), seconds: pcm.length / RATE, status: 'recorded', truth });
    go(`/take/${id}`);
  });
  const verdict = (s: Speed) => (s.ratio >= 1.3 ? 'Keeps up while you play' : s.ratio >= 1 ? 'Just keeps up while you play' : `Finishes after you stop: about ${Math.max(1, Math.round((1 / s.ratio - 1) * 60))} s extra per minute played`);
  const show = (s: Speed) => `${s.ratio.toFixed(1)}× playing speed`;
  const report = [navigator.userAgent, `cores ${navigator.hardwareConcurrency}, multi-threading ${crossOriginIsolated}, gpu ${adapter || 'none'}, jspi ${'Suspending' in WebAssembly}`, cpu && `processor: ${show(cpu)} (${cpu.segment.toFixed(1)} s per segment, ${cpu.threads} threads; ${cpu.parts})`, gpu && (typeof gpu === 'string' ? `graphics chip failed: ${gpu}` : `graphics chip: ${show(gpu)} (${gpu.segment.toFixed(1)} s per segment; ${gpu.parts})`)].filter(Boolean).join('\n');
  return (
    <main class="screen">
      <Bar title="Phone test" />
      {error && <p class="note bad" role="alert">{error}</p>}
      <section class="stack">
        <h2>Speed</h2>
        <ul class="checks">
          <li><span>Multi-threading</span><b class={crossOriginIsolated ? 'good' : 'warn'}>{crossOriginIsolated ? 'On' : 'Off, so transcription is slow'}</b></li>
          <li><span>Processor</span><b class="num">{cpu ? show(cpu) : busy === 'cpu' ? 'Testing…' : 'Not tested'}</b></li>
          <li><span>Graphics chip</span><b class="num">{!canGpu() ? 'Not supported here' : gpu ? (typeof gpu === 'string' ? 'Did not work' : show(gpu)) : busy === 'gpu' ? 'Testing…' : 'Not tested'}</b></li>
          {(cpu || usingGpu) && <li><span>Using</span><b>{usingGpu ? 'Graphics chip' : 'Processor'}</b></li>}
        </ul>
        {cpu && <p class={cpu.ratio >= 1 ? 'good' : 'warn'}>{verdict(usingGpu && gpu && typeof gpu !== 'string' ? gpu : cpu)}</p>}
        <button class="btn" disabled={!!busy} onClick={() => void testCpu()}>{busy === 'cpu' ? 'Testing. The first run downloads 45 MB…' : 'Test the processor'}</button>
        {cpu && canGpu() && <button class="btn" disabled={!!busy} onClick={() => void testGpu()}>{busy === 'gpu' ? 'Testing. The first run downloads 70 MB…' : 'Test the graphics chip (70 MB download)'}</button>}
        {cpu && <button class="btn quiet" onClick={() => void navigator.clipboard.writeText(report).then(() => setCopied(true), () => setError('Copying is blocked in this browser.'))}>{copied ? 'Report copied' : 'Copy report'}</button>}
      </section>
      <section class="stack">
        <h2>Simulated piano</h2>
        <p class="soft">Creates a recording of a made-up piece, writes it down and marks the result against the notes that were really played.</p>
        <label class="field"><span>Overall tuning <b class="num">{offset === 0 ? 'in tune' : `${Math.abs(offset)} cents ${offset < 0 ? 'flat' : 'sharp'}`}</b></span><input type="range" min={-45} max={45} step={5} value={offset} onInput={(e) => setOffset(Number(e.currentTarget.value))} /></label>
        <label class="field"><span>Unevenness between keys <b class="num">{uneven} cents</b></span><input type="range" min={0} max={20} step={1} value={uneven} onInput={(e) => setUneven(Number(e.currentTarget.value))} /></label>
        <label class="field"><span>Loose timing <b class="num">{drift === 0 ? 'metronome' : drift < 5 ? 'steady' : drift < 9 ? 'relaxed' : 'very free'}</b></span><input type="range" min={0} max={12} step={1} value={drift} onInput={(e) => setDrift(Number(e.currentTarget.value))} /></label>
        <label class="field"><span>Room</span><select value={room} onChange={(e) => setRoom(e.currentTarget.value as SimRequest['room'])}><option value="studio">Studio, silent</option><option value="typical">Living room</option><option value="harsh">Echoey and noisy</option></select></label>
        <button class="btn main" disabled={!!busy} onClick={() => void sim()}>{busy === 'sim' ? 'Playing the simulated piano…' : 'Play and write down'}</button>
      </section>
      <VersionCheck />
    </main>
  );
}
