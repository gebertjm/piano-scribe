import { useEffect, useRef, useState } from 'preact/hooks';
import { noteName, readKey } from '../calibration/pitch';
import { CALIBRATION_KEYS, describeTuning, healthy, looksLikeWrongKey, OTHER_KEYS, outliers, summarise, type PianoProfile } from '../calibration/profile';
import { summariseTouch, TOUCH_KEYS, TOUCHES, type Touch } from '../calibration/touch';
import { strikeLevel } from '../engine/level';
import { RATE } from '../engine/types';
import { levelDb, openMic, type Mic } from './audio';
import { deletePiano, listPianos, savePiano, setSetting } from './db';
import { drawKeyboard, INK, layout, prepare } from './roll';
import { Bar, go } from './ui';

const NONE = {};
const LISTEN = Math.round(1.4 * RATE), SKIP = Math.round(0.08 * RATE);

/** Reads keys one at a time from the live microphone. */
class KeyListener {
  private quiet: number[] = [];
  private take: Int16Array[] | undefined;
  private rest = 0;
  noise = -90; peak = -90;
  /** Expecting a soft strike, which stands out less. */
  soft = false;
  constructor(mic: Mic, private readonly on: { noise(db: number): void; hearing(): void; key(x: Float32Array, all: Int16Array): void }) { mic.onBlock = (b) => this.block(b); }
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
      const x = new Float32Array(LISTEN - SKIP), all = new Int16Array(this.take.reduce((n, p) => n + p.length, 0));
      let at = -SKIP;
      for (const p of this.take) for (const v of p) { all[at + SKIP] = v; if (at >= 0 && at < x.length) x[at] = v / 32768; at++; }
      this.take = undefined; this.rest = 3;
      this.on.key(x, all);
    } else if (this.rest > 0) this.rest--;
    else if (rms > (this.soft ? Math.max(this.noise + 8, -62) : Math.max(this.noise + 14, -52)) && rms > this.last + 6) { this.take = [b]; this.on.hearing(); }
    this.last = this.take ? -90 : rms;
  }
  private last = -90;
}

function Curve({ keys }: { keys: Record<number, number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const { g, w, h } = prepare(ref.current!), pts = Object.entries(keys).map(([k, c]) => [Number(k), c - healthy(Number(k))] as const), low = Math.min(36, ...pts.map((p) => p[0])), high = Math.max(84, ...pts.map((p) => p[0]));
    if (!pts.length) return;
    const all = pts.map((p) => p[1]).concat(0), hi = Math.max(20, ...all) + 8, lo = Math.min(-20, ...all) - 8, odd = new Set(outliers(keys));
    const x = (m: number) => 34 + ((m - low) / (high - low)) * (w - 48), y = (c: number) => ((hi - c) / (hi - lo)) * (h - 22) + 4;
    g.clearRect(0, 0, w, h); g.font = '11px "Instrument Sans Variable", sans-serif'; g.fillStyle = INK.text; g.textAlign = 'right';
    const step = hi - lo > 90 ? 50 : 20;
    for (let c = Math.ceil(lo / step) * step; c <= hi; c += step) { g.fillStyle = c === 0 ? '#5a5d62' : INK.line; g.fillRect(34, y(c), w - 40, 1); g.fillStyle = INK.text; g.fillText(c > 0 ? `+${c}` : String(c).replace('-', '−'), 28, y(c) + 4); }
    g.textAlign = 'center';
    for (const m of [24, 36, 48, 60, 72, 84, 96]) if (m >= low && m <= high) g.fillText(noteName(m), x(m), h - 3);
    for (const [m, c] of pts) { g.fillStyle = odd.has(m) ? INK.missed : INK.brass; g.beginPath(); g.arc(x(m), y(c), pts.length > 30 ? 2.5 : 4, 0, 7); g.fill(); }
  }, [keys]);
  return <canvas class="curve" ref={ref} aria-label="Tuning of each measured key, in cents" />;
}

function KeyMap({ target, done, hearing }: { target: number; done: Record<number, number>; hearing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const { g, w, h } = prepare(ref.current!); g.clearRect(0, 0, w, h); drawKeyboard(g, layout(target < 36 ? 24 : target > 84 ? 48 : 36, target < 36 ? 72 : target > 84 ? 99 : 84, w), 0, h, w, (m) => (m === target ? (hearing ? 1 : 0.85) : m in done ? 0.25 : 0)); }, [target, done, hearing]);
  return <canvas class="keys" ref={ref} aria-hidden="true" />;
}

export function Calibrate({ view }: { view?: string }) {
  const [saved, setSaved] = useState<PianoProfile>(), [step, setStep] = useState<'intro' | 'quiet' | 'keys' | 'touch' | 'done'>('intro'), [asked, setAsked] = useState(CALIBRATION_KEYS);
  const [keys, setKeys] = useState<Record<number, number>>({}), [index, setIndex] = useState(0), [hint, setHint] = useState<string>(), [hearing, setHearing] = useState(false), [error, setError] = useState<string>(), [name, setName] = useState('My piano'), [levels, setLevels] = useState({ noise: -90, peak: -90 });
  const [strikes, setStrikes] = useState<Record<number, number>[]>([]), [touch, setTouch] = useState<Touch>(), [flat, setFlat] = useState(false);
  const mic = useRef<Mic | undefined>(undefined), listener = useRef<KeyListener | undefined>(undefined), state = useRef({ keys, index, doubt: undefined as number | undefined, step, strikes, asked });
  Object.assign(state.current, { keys, index, step, strikes, asked });
  useEffect(() => { if (view) void listPianos().then((l) => { const p = l.find((x) => x.id === view); if (p) { setSaved(p); setKeys(p.keys); setTouch(p.touch); setStep('done'); } }); return () => mic.current?.close(); }, []);

  const next = (k: Record<number, number>) => {
    state.current.doubt = undefined;
    setKeys(k);
    if (state.current.index + 1 < state.current.asked.length) { setIndex(state.current.index + 1); return; }
    if (state.current.asked === CALIBRATION_KEYS) startTouch(); else allDone(k);
  };
  const startTouch = () => { state.current.doubt = undefined; setHint(undefined); setStrikes([]); listener.current!.soft = true; setStep('touch'); };
  /** Ends the measuring of every key, whether or not all were played. What was measured is kept. */
  const allDone = (k: Record<number, number>) => {
    if (!saved) setLevels({ noise: listener.current!.noise, peak: Math.max(levels.peak, listener.current!.peak) });
    mic.current?.close(); mic.current = undefined; setHearing(false); setHint(undefined); setStep('done');
    if (saved) { const p = { ...saved, keys: k, ...summarise(k) }; setSaved(p); void savePiano(p); }
  };
  const finish = (all: Record<number, number>[]) => {
    const t = summariseTouch(all);
    setTouch(t ?? saved?.touch); setFlat(all.length > 0 && !t); setLevels({ noise: listener.current!.noise, peak: listener.current!.peak });
    mic.current?.close(); mic.current = undefined; setHearing(false); setStep('done');
    if (saved && t) { const p = { ...saved, touch: t }; setSaved(p); void savePiano(p); }
  };
  const begin = async (only?: 'touch' | 'others') => {
    setError(undefined); setHint(undefined);
    if (only === 'others') { setAsked(left); setIndex(0); state.current.doubt = undefined; }
    try {
      mic.current = await openMic();
      setStep('quiet');
      listener.current = new KeyListener(mic.current, {
        noise: () => (only === 'touch' ? startTouch() : setStep('keys')),
        hearing: () => { setHearing(true); setHint(undefined); },
        key: (x, all) => {
          setHearing(false);
          if (state.current.step === 'touch') { struck(x, all); return; }
          const s = state.current, midi = s.asked[s.index], r = readKey(x, midi);
          if (r.confidence < (midi > 90 ? 0.25 : 0.35)) { setHint(`That did not sound like ${noteName(midi)}. Try it again.`); return; }
          // A surprising reading is only believed when it comes out the same twice.
          if (looksLikeWrongKey(midi, r.cents, s.keys) && (s.doubt === undefined || Math.abs(s.doubt - r.cents) > 10)) { s.doubt = r.cents; setHint(`Was that ${noteName(midi)}? Check the picture and play it once more.`); return; }
          next({ ...s.keys, [midi]: r.cents });
        },
      });
    } catch (e) { setError((e as Error).message); }
  };
  const struck = (x: Float32Array, all: Int16Array) => {
    const s = state.current.strikes, count = s.reduce((n, k) => n + Object.keys(k).length, 0), how = Math.floor(count / TOUCH_KEYS.length), midi = TOUCH_KEYS[count % TOUCH_KEYS.length];
    if (readKey(x, midi).confidence < 0.3) { setHint(how ? `That did not sound like ${noteName(midi)}. Try it again.` : `That was hard to hear. Play ${noteName(midi)} again, a touch louder.`); return; }
    const level = strikeLevel(all), before = s[how - 1]?.[midi];
    // Asked for once more, then believed: some pianos and some phones allow little difference.
    if (before !== undefined && level < before + 2 && state.current.doubt !== count) { state.current.doubt = count; setHint(`That was no louder than your ${TOUCHES[how - 1]} touch. Try it again.`); return; }
    const next = s.slice(); next[how] = { ...next[how], [midi]: level };
    listener.current!.soft = count + 1 < TOUCH_KEYS.length; setStrikes(next);
    if (count + 1 === TOUCH_KEYS.length * TOUCHES.length) finish(next);
  };
  const store = async () => {
    const p: PianoProfile = { id: crypto.randomUUID(), name: name.trim() || 'My piano', created: Date.now(), keys, ...summarise(keys), noiseDb: levels.noise, peakDb: levels.peak, ...(touch ? { touch } : {}) };
    await savePiano(p); await setSetting('piano', p.id); go('/', true);
  };

  const sum = summarise(keys), odd = outliers(keys), midi = asked[index], left = OTHER_KEYS.filter((k) => !(k in keys)), many = Object.keys(keys).length > CALIBRATION_KEYS.length;
  const hits = strikes.reduce((n, k) => n + Object.keys(k).length, 0), how = Math.min(2, Math.floor(hits / TOUCH_KEYS.length)), key = TOUCH_KEYS[hits % TOUCH_KEYS.length];
  return (
    <main class="screen">
      <Bar title={saved?.name ?? 'Calibrate a piano'} />
      {error && <p class="note bad" role="alert">{error}</p>}
      {step === 'intro' && <>
        <p>You will play {CALIBRATION_KEYS.length} single keys. The app measures how each one is tuned, so your music is written with the keys you pressed even if the piano has drifted.</p>
        <p>Then you will play {TOUCH_KEYS.length} keys softly, normally and loudly, so the app can tell <i>p</i> from <i>f</i> on this piano.</p>
        <p class="soft">Put the phone where it will sit when you record, and keep the room quiet. On a digital piano, set the volume you will use.</p>
        <div class="dock"><button class="btn main" onClick={() => void begin()}>Start</button></div>
      </>}
      {step === 'quiet' && <div class="empty"><h2>Quiet, please</h2><p class="soft">Listening to the room for two seconds.</p></div>}
      {step === 'keys' && <>
        <div class="empty" style="gap:14px" aria-live="polite"><p class="soft">Play and hold</p><p class="big">{noteName(midi)}</p><p class={hint ? 'warn' : 'soft'}>{hint ?? (hearing ? 'Listening…' : midi === 60 ? 'This is middle C' : 'The lit key below')}</p></div>
        <KeyMap target={midi} done={keys} hearing={hearing} />
        <p class="small soft num">Key {index + 1} of {asked.length}</p>
        <button class="btn quiet" onClick={() => next(keys)}>Skip this key</button>
        {asked !== CALIBRATION_KEYS && <button class="btn quiet" onClick={() => allDone(keys)}>Stop here and save</button>}
      </>}
      {step === 'touch' && <>
        <div class="empty" style="gap:14px" aria-live="polite"><p class="soft">Play and hold</p><p class="big">{noteName(key)}</p><h2>{['Softly', 'Normally', 'Loudly'][how]}</h2><p class={hint ? 'warn' : 'soft'}>{hint ?? (hearing ? 'Listening…' : ['As soft as you would ever play', 'Your everyday touch', 'As loud as you would ever play'][how])}</p></div>
        <KeyMap target={key} done={strikes[how] ?? NONE} hearing={hearing} />
        <p class="small soft num">Loudness {Math.min(9, hits + 1)} of {TOUCH_KEYS.length * TOUCHES.length}</p>
        <button class="btn quiet" onClick={() => finish([])}>Skip loudness</button>
      </>}
      {step === 'done' && <>
        <h2>{Object.keys(keys).length ? describeTuning(sum) : 'No keys were measured'}</h2>
        {Object.keys(keys).length > 0 && <Curve keys={keys} />}
        {odd.length > 0 && <p>{odd.map(noteName).join(', ')} {odd.length > 1 ? 'stand' : 'stands'} out from the rest. {odd.length > 1 ? 'They are' : 'It is'} corrected for, but notes there are still more likely to need checking.</p>}
        {left.length > 0 && Object.keys(keys).length > 0 && <>
          <p class={sum.uneven >= 6 ? 'note' : 'soft'}>{sum.uneven >= 6 ? 'The keys of this piano disagree. Play the others too, and each will be corrected for. It takes about three minutes, and you can stop at any time.' : many ? `${left.length} keys were not measured.` : 'The keys agree well, so there is no need to play the others.'}</p>
          <button class={sum.uneven >= 6 ? 'btn' : 'btn quiet'} onClick={() => void begin('others')}>Measure {many ? 'the rest' : 'every key'}</button>
        </>}
        {flat ? <p class="note">Soft and loud came out nearly alike, so loudness could not be calibrated. The phone may be evening out the volume.</p>
          : <p>{touch ? `Loudness calibrated: ${Math.round(touch.levels[2] - touch.levels[0])} decibels from soft to loud. It holds while the phone stays in the same place${saved ? '. After moving it, or changing the volume of a digital piano, measure it again' : ''}.` : 'Loudness is not calibrated. Marks from pp to ff will be judged from the music alone.'}</p>}
        {saved && <button class="btn" onClick={() => void begin('touch')}>{touch ? 'Calibrate loudness again' : 'Calibrate loudness'}</button>}
        {levels.peak > -1 && <p class="note">Some keys overloaded the microphone. Move the phone further away before recording.</p>}
        {saved ? <button class="btn quiet" onClick={() => { if (confirm(`Remove ${saved.name}? Recordings stay.`)) void deletePiano(saved.id).then(() => go('/', true)); }}>Remove this piano</button> : <>
          <label class="field"><span>Name</span><input type="text" value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
          <div class="dock"><button class="btn main" disabled={!Object.keys(keys).length} onClick={() => void store()}>Save piano</button></div>
        </>}
      </>}
    </main>
  );
}
