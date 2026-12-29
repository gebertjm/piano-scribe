import { useEffect, useRef, useState } from 'preact/hooks';
import { noteName, readKey } from '../calibration/pitch';
import { CALIBRATION_KEYS, describeTuning, looksLikeWrongKey, outliers, summarise, type PianoProfile } from '../calibration/profile';
import { RATE } from '../engine/types';
import { levelDb, openMic, type Mic } from './audio';
import { deletePiano, listPianos, savePiano, setSetting } from './db';
import { drawKeyboard, INK, layout, prepare } from './roll';
import { Bar, go } from './ui';

const LISTEN = Math.round(1.4 * RATE), SKIP = Math.round(0.08 * RATE);

/** Reads keys one at a time from the live microphone. */
class KeyListener {
  private quiet: number[] = [];
  private take: Int16Array[] | undefined;
  private rest = 0;
  noise = -90; peak = -90;
  constructor(mic: Mic, private readonly on: { noise(db: number): void; hearing(): void; key(x: Float32Array): void }) { mic.onBlock = (b) => this.block(b); }
  private block(b: Int16Array): void {
    const { rms, peak } = levelDb(b);
    if (this.quiet.length < 20) {
      this.quiet.push(rms);
      if (this.quiet.length === 20) { this.noise = [...this.quiet].sort((x, y) => x - y)[10]; this.on.noise(this.noise); }
      return;
    }
    if (this.take) {
      this.take.push(b); this.peak = Math.max(this.peak, peak);
      if (this.take.reduce((n, p) => n + p.length, 0) < LISTEN) return;
      const x = new Float32Array(LISTEN - SKIP);
      let at = -SKIP;
      for (const p of this.take) for (const v of p) { if (at >= 0 && at < x.length) x[at] = v / 32768; at++; }
      this.take = undefined; this.rest = 3;
      this.on.key(x);
    } else if (this.rest > 0) this.rest--;
    else if (rms > Math.max(this.noise + 14, -52) && rms > this.last + 6) { this.take = [b]; this.on.hearing(); }
    this.last = this.take ? -90 : rms;
  }
  private last = -90;
}

function Curve({ keys }: { keys: Record<number, number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const { g, w, h } = prepare(ref.current!), pts = Object.entries(keys).map(([k, c]) => [Number(k), c] as const);
    if (!pts.length) return;
    const all = pts.map((p) => p[1]).concat(0), hi = Math.max(20, ...all) + 8, lo = Math.min(-20, ...all) - 8, odd = new Set(outliers(keys));
    const x = (m: number) => 34 + ((m - 36) / 48) * (w - 48), y = (c: number) => ((hi - c) / (hi - lo)) * (h - 22) + 4;
    g.clearRect(0, 0, w, h); g.font = '11px "Instrument Sans Variable", sans-serif'; g.fillStyle = INK.text; g.textAlign = 'right';
    const step = hi - lo > 90 ? 50 : 20;
    for (let c = Math.ceil(lo / step) * step; c <= hi; c += step) { g.fillStyle = c === 0 ? '#5a5d62' : INK.line; g.fillRect(34, y(c), w - 40, 1); g.fillStyle = INK.text; g.fillText(c > 0 ? `+${c}` : String(c).replace('-', '−'), 28, y(c) + 4); }
    g.textAlign = 'center';
    for (const m of [36, 48, 60, 72, 84]) g.fillText(noteName(m), x(m), h - 3);
    for (const [m, c] of pts) { g.fillStyle = odd.has(m) ? INK.missed : INK.brass; g.beginPath(); g.arc(x(m), y(c), 4, 0, 7); g.fill(); }
  }, [keys]);
  return <canvas class="curve" ref={ref} aria-label="Tuning of each measured key, in cents" />;
}

function KeyMap({ target, done, hearing }: { target: number; done: Record<number, number>; hearing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const { g, w, h } = prepare(ref.current!); g.clearRect(0, 0, w, h); drawKeyboard(g, layout(36, 84, w), 0, h, w, (m) => (m === target ? (hearing ? 1 : 0.85) : m in done ? 0.25 : 0)); }, [target, done, hearing]);
  return <canvas class="keys" ref={ref} aria-hidden="true" />;
}

export function Calibrate({ view }: { view?: string }) {
  const [saved, setSaved] = useState<PianoProfile>(), [step, setStep] = useState<'intro' | 'quiet' | 'keys' | 'done'>('intro');
  const [keys, setKeys] = useState<Record<number, number>>({}), [index, setIndex] = useState(0), [hint, setHint] = useState<string>(), [hearing, setHearing] = useState(false), [error, setError] = useState<string>(), [name, setName] = useState('My piano'), [levels, setLevels] = useState({ noise: -90, peak: -90 });
  const mic = useRef<Mic | undefined>(undefined), listener = useRef<KeyListener | undefined>(undefined), state = useRef({ keys, index, doubt: undefined as number | undefined });
  state.current.keys = keys; state.current.index = index;
  useEffect(() => { if (view) void listPianos().then((l) => { const p = l.find((x) => x.id === view); if (p) { setSaved(p); setKeys(p.keys); setStep('done'); } }); return () => mic.current?.close(); }, []);

  const next = (k: Record<number, number>) => {
    state.current.doubt = undefined;
    setKeys(k);
    if (state.current.index + 1 < CALIBRATION_KEYS.length) { setIndex(state.current.index + 1); return; }
    setLevels({ noise: listener.current!.noise, peak: listener.current!.peak });
    mic.current?.close(); mic.current = undefined; setStep('done');
  };
  const begin = async () => {
    setError(undefined);
    try {
      mic.current = await openMic();
      setStep('quiet');
      listener.current = new KeyListener(mic.current, {
        noise: () => setStep('keys'),
        hearing: () => { setHearing(true); setHint(undefined); },
        key: (x) => {
          setHearing(false);
          const s = state.current, midi = CALIBRATION_KEYS[s.index], r = readKey(x, midi);
          if (r.confidence < 0.35) { setHint(`That did not sound like ${noteName(midi)}. Try it again.`); return; }
          // A surprising reading is only believed when it comes out the same twice.
          if (looksLikeWrongKey(r.cents, s.keys) && (s.doubt === undefined || Math.abs(s.doubt - r.cents) > 10)) { s.doubt = r.cents; setHint(`Was that ${noteName(midi)}? Check the picture and play it once more.`); return; }
          next({ ...s.keys, [midi]: r.cents });
        },
      });
    } catch (e) { setError((e as Error).message); }
  };
  const store = async () => {
    const p: PianoProfile = { id: crypto.randomUUID(), name: name.trim() || 'My piano', created: Date.now(), keys, ...summarise(keys), noiseDb: levels.noise, peakDb: levels.peak };
    await savePiano(p); await setSetting('piano', p.id); go('/', true);
  };

  const sum = summarise(keys), odd = outliers(keys), midi = CALIBRATION_KEYS[index];
  return (
    <main class="screen">
      <Bar title={saved?.name ?? 'Calibrate a piano'} />
      {error && <p class="note bad" role="alert">{error}</p>}
      {step === 'intro' && <>
        <p>You will play {CALIBRATION_KEYS.length} single keys. The app measures how each one is tuned, so your music is written with the keys you pressed even if the piano has drifted.</p>
        <p class="soft">Put the phone where it will sit when you record, and keep the room quiet.</p>
        <div class="dock"><button class="btn main" onClick={() => void begin()}>Start</button></div>
      </>}
      {step === 'quiet' && <div class="empty"><h2>Quiet, please</h2><p class="soft">Listening to the room for two seconds.</p></div>}
      {step === 'keys' && <>
        <div class="empty" style="gap:14px" aria-live="polite"><p class="soft">Play and hold</p><p class="big">{noteName(midi)}</p><p class={hint ? 'warn' : 'soft'}>{hint ?? (hearing ? 'Listening…' : midi === 60 ? 'This is middle C' : 'The lit key below')}</p></div>
        <KeyMap target={midi} done={keys} hearing={hearing} />
        <p class="small soft num">Key {index + 1} of {CALIBRATION_KEYS.length}</p>
        <button class="btn quiet" onClick={() => next(keys)}>Skip this key</button>
      </>}
      {step === 'done' && <>
        <h2>{Object.keys(keys).length ? describeTuning(sum) : 'No keys were measured'}</h2>
        {Object.keys(keys).length > 0 && <Curve keys={keys} />}
        {odd.length > 0 && <p>{odd.map(noteName).join(', ')} {odd.length > 1 ? 'stand' : 'stands'} out from the rest. Notes there are more likely to need checking.</p>}
        {sum.uneven >= 10 && <p class="note">The overall tuning is corrected. Differences between keys are not, so expect a few more missed notes on this piano.</p>}
        {!saved && levels.peak > -1 && <p class="note">Some keys overloaded the microphone. Move the phone further away before recording.</p>}
        {saved ? <button class="btn quiet" onClick={() => { if (confirm(`Remove ${saved.name}? Recordings stay.`)) void deletePiano(saved.id).then(() => go('/', true)); }}>Remove this piano</button> : <>
          <label class="field"><span>Name</span><input type="text" value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
          <div class="dock"><button class="btn main" disabled={!Object.keys(keys).length} onClick={() => void store()}>Save piano</button></div>
        </>}
      </>}
    </main>
  );
}
