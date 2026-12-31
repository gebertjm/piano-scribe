import { useEffect, useRef, useState } from 'preact/hooks';
import { hz } from '../calibration/pitch';
import { tuningOf } from '../calibration/profile';
import { RATE } from '../engine/types';
import { levelDb, openMic, type Mic } from './audio';
import { saveAudio, saveTake, type Take } from './db';
import { job, startJob, type Feed } from './jobs';
import { currentPiano } from './main';
import { NoPiano } from './open';
import { drawKeyboard, drawNotes, INK, layout, prepare } from './roll';
import { clock, go, Icon, when } from './ui';

const SHOWN = 40, FRAME_MS = 50;

/** Which keys seem to be sounding right now. Instant but rough: only for the glow, never written down. */
function keyEnergy(a: AnalyserNode, buf: Float32Array<ArrayBuffer>, cents: number): Float32Array {
  a.getFloatFrequencyData(buf);
  const bin = RATE / a.fftSize, tune = 2 ** (cents / 1200), out = new Float32Array(109);
  const amp = (f: number) => { const k = Math.round((f * tune) / bin); return 10 ** (Math.max(buf[k - 1] ?? -200, buf[k] ?? -200, buf[k + 1] ?? -200) / 20); };
  let max = 0.002;
  for (let m = 28; m <= 100; m++) {
    const f = hz(m), v = amp(f);
    // An overtone of a lower key is not a key of its own.
    out[m] = Math.max(0, v - 0.8 * Math.max(amp(f / 2), amp(f / 3)));
    max = Math.max(max, out[m]);
  }
  for (let m = 0; m < 109; m++) out[m] = out[m] > max * 0.25 ? (out[m] / max) ** 0.7 : 0;
  return out;
}

export function Record() {
  const canvas = useRef<HTMLCanvasElement>(null), stop = useRef<(() => Promise<void>) | undefined>(undefined);
  const [error, setError] = useState<string>(), [secs, setSecs] = useState(0), [level, setLevel] = useState(-90), [clip, setClip] = useState(false), [live, setLive] = useState(false), [filtered, setFiltered] = useState<boolean>();

  useEffect(() => {
    let mic: Mic | undefined, feed: Feed | undefined, lock: WakeLockSentinel | undefined, raf = 0, gone = false, count = 0, saved = 0, cents = 0;
    let pending: Int16Array[] = [];
    const id = crypto.randomUUID(), created = Date.now(), glow: { t: number; e: Float32Array }[] = [];
    const take: Take = { id, title: when(created), created, seconds: 0, status: 'recording' };
    const flush = () => {
      if (!pending.length) return Promise.resolve();
      const all = new Int16Array(pending.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of pending) { all.set(p, at); at += p.length; }
      pending = [];
      return saveAudio(id, saved++, all);
    };
    const holdScreen = async () => { try { if (document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); } catch { /* the screen may time out */ } };

    (async () => {
      const piano = await currentPiano();
      cents = piano?.offset ?? 0;
      const m = await openMic();
      if (gone) { m.close(); return; }
      mic = m;
      take.pianoId = piano?.id; take.touch = piano?.touch; take.filtered = m.processed; setFiltered(m.processed);
      await saveTake(take);
      void navigator.storage?.persist?.();
      void holdScreen(); document.addEventListener('visibilitychange', holdScreen);
      feed = startJob(id, piano && tuningOf(piano));
      mic.onBlock = (pcm) => {
        count += pcm.length; pending.push(pcm); feed!.push(pcm);
        if (pending.length >= 10) void flush().catch(() => setError('The phone is out of storage. Stop now to keep what was recorded.'));
        const l = levelDb(pcm);
        setSecs(count / RATE); setLevel(l.rms); if (l.peak > -0.3) setClip(true);
      };
      setLive(true);
      const buf = new Float32Array(mic.analyser.frequencyBinCount);
      let last = 0;
      const draw = (now: number) => {
        raf = requestAnimationFrame(draw);
        if (now - last < FRAME_MS || !canvas.current) return;
        last = now;
        const { g, w, h } = prepare(canvas.current), keys = layout(28, 100, w), kh = 84, height = h - kh, t = count / RATE;
        const e = keyEnergy(mic!.analyser, buf, cents), yOf = (s: number) => height - ((t - s) / SHOWN) * height;
        glow.push({ t, e });
        while (glow.length && glow[0].t < t - SHOWN) glow.shift();
        g.clearRect(0, 0, w, h);
        const written = job.value?.takeId === id ? job.value.processed : 0, step = Math.max(1.5, (height / SHOWN) * (FRAME_MS / 1000) + 0.5);
        g.fillStyle = INK.dim;
        for (const s of glow) if (s.t > written) for (const k of keys) if (s.e[k.midi] > 0.3) { g.globalAlpha = s.e[k.midi] * 0.5; g.fillRect(k.x + k.w * 0.25, yOf(s.t), k.w * 0.5, step); }
        g.globalAlpha = 1;
        const r = job.value?.result;
        if (r) drawNotes(g, { notes: r.notes, pedals: r.pedals, keys, yOf, from: t - SHOWN, to: t, width: w, height });
        if (written > 0 && written > t - SHOWN) { g.fillStyle = INK.brass; g.globalAlpha = 0.6; g.fillRect(0, yOf(written), w, 1); g.globalAlpha = 1; }
        drawKeyboard(g, keys, height, kh, w, (m) => e[m]);
      };
      raf = requestAnimationFrame(draw);
    })().catch((e: Error) => setError(e.message));

    const release = () => { gone = true; cancelAnimationFrame(raf); mic?.close(); mic = undefined; void lock?.release(); document.removeEventListener('visibilitychange', holdScreen); };
    let finishing: Promise<void> | undefined;
    const finish = () => (finishing ??= (async () => {
      const started = !!mic;
      if (mic) mic.onBlock = undefined;
      release();
      if (!started) return;
      await flush();
      await saveTake({ ...take, seconds: count / RATE, status: 'recorded' });
      feed?.end();
    })());
    stop.current = async () => { await finish(); go(count > RATE / 2 ? `/take/${id}` : '/', true); };
    return () => void finish();
  }, []);

  // Judged only once there has been time to play something.
  const silent = live && (job.value?.processed ?? 0) >= 12 && (job.value?.result?.notes.length ?? 0) < 3;
  const j = job.value, meter = Math.min(1, Math.max(0, (level + 60) / 55));
  return (
    <main class="screen full">
      <header class="bar"><button class="icon" aria-label="Stop and go back" onClick={() => go('/')} style="margin-left:0"><Icon name="back" /></button><h1 class="soft" style="font-size:1rem;font-weight:500">{live ? 'Listening' : error ? 'Not recording' : 'Opening the microphone…'}</h1></header>
      <div style="padding:4px 20px 14px" class="stack">
        <p class="clock num" role="timer">{clock(secs)}</p>
        <div class={`meter ${clip ? 'hot' : ''}`} aria-hidden="true"><i style={{ transform: `scaleX(${meter})` }} /></div>
        <p class="small soft num">{clip ? 'Too loud for the microphone. Move the phone further away.' : j?.error ? `Still recording, but writing down stopped: ${j.error}` : j?.processed ? `Written down to ${clock(j.processed)}` : 'Notes appear about 15 seconds behind you.'}</p>
        {silent && !error && <NoPiano live filtered={filtered} />}
      </div>
      {error ? <div class="screen"><p class="note bad" role="alert">{error}</p></div> : <div class="stage"><canvas ref={canvas} aria-label="Notes as they are heard" /></div>}
      <div class="under">{error && !live ? <button class="btn" onClick={() => go('/')}>Back to recordings</button> : <button class="btn main" disabled={!live} onClick={() => void stop.current?.()}>Stop</button>}</div>
    </main>
  );
}
