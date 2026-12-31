import '@fontsource-variable/instrument-sans';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { describeTuning, type PianoProfile } from '../calibration/profile';
import { Calibrate } from './calibrate';
import { getSetting, listPianos, listTakes, setSetting, type Take } from './db';
import { finished, job } from './jobs';
import { APPLE, OpenSound } from './open';
import { PhoneTest } from './phonetest';
import { Record } from './record';
import { drawNotes, layout, prepare, rangeOf } from './roll';
import { Settings } from './settings';
import './style.css';
import { TakeScreen } from './take';
import { clock, go, route } from './ui';
import { UpdateCard, watchForUpdates } from './update';

/** The piano whose tuning new recordings are corrected for. */
export async function currentPiano(): Promise<PianoProfile | undefined> {
  const id = await getSetting<string>('piano');
  return id === 'none' ? undefined : (await listPianos()).find((p) => p.id === id);
}

function Thumb({ take }: { take: Take }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current || !take.result) return;
    const { g, w, h } = prepare(ref.current);
    g.clearRect(0, 0, w, h);
    // Drawn sideways, left to right, like a line of music.
    g.save(); g.translate(0, h); g.rotate(-Math.PI / 2);
    drawNotes(g, { notes: take.result.notes, pedals: [], keys: layout(...rangeOf(take.result.notes), h), yOf: (t) => (t / take.seconds) * w, from: 0, to: take.seconds, width: h, height: w });
    g.restore();
  }, [take]);
  return <canvas ref={ref} aria-hidden="true" />;
}

function Home() {
  const [takes, setTakes] = useState<Take[]>(), [pianos, setPianos] = useState<PianoProfile[]>([]), [piano, setPiano] = useState<PianoProfile>(), [problem, setProblem] = useState<string>();
  useEffect(() => { void listTakes().then(setTakes); }, [finished.value]);
  useEffect(() => { void listPianos().then(setPianos); void currentPiano().then(setPiano); }, []);
  const choose = async (id: string) => { await setSetting('piano', id); setPiano(await currentPiano()); };
  const status = (t: Take) => t.id === job.value?.takeId && !job.value.error ? 'Writing down…' : t.status === 'done' ? `${t.result!.notes.length} notes` : t.status === 'recording' ? 'Interrupted, open to recover' : 'Not written down yet';
  return (
    <main class="screen">
      <header class="bar"><h1>Piano Scribe</h1><button class="btn quiet" onClick={() => go('/settings')}>Settings</button></header>
      <UpdateCard />
      {pianos.length ? (
        <section class="stack">
          <button class="piano" onClick={() => go(piano ? `/piano/${piano.id}` : '/calibrate')}>
            <div><strong>{piano?.name ?? 'No piano selected'}</strong><p class="small soft">{piano ? describeTuning(piano) : 'Tuning will be judged from the music'}</p></div>
          </button>
          <div class="row small">
            <label class="field" style="flex:1"><select aria-label="Piano" value={piano?.id ?? 'none'} onChange={(e) => void choose(e.currentTarget.value)}>
              {pianos.map((p) => <option value={p.id}>{p.name}</option>)}<option value="none">Another piano</option>
            </select></label>
            <button class="btn" onClick={() => go('/calibrate')}>Add a piano</button>
          </div>
        </section>
      ) : (
        <button class="piano" onClick={() => go('/calibrate')}><div><strong>Calibrate your piano</strong><p class="small soft">Two minutes at the keys, for its tuning and its loudness.</p></div></button>
      )}
      {takes && (takes.length ? (
        <ul class="takes">{takes.map((t) => (
          <li key={t.id}><button onClick={() => go(`/take/${t.id}`)}><strong>{t.title}</strong><Thumb take={t} /><span class="small soft num">{t.status === 'recording' ? '' : `${clock(t.seconds)} · `}{status(t)}</span></button></li>
        ))}</ul>
      ) : (
        <div class="empty"><h2>Nothing recorded yet</h2><p class="soft">Put the phone near the piano, press Record and play. {APPLE ? 'If the piano does not come through, record it in Voice Memos and open the file here.' : 'No piano nearby? The phone test in Settings can play a simulated one.'}</p></div>
      ))}
      {problem && <p class="note bad" role="alert">{problem}</p>}
      <div class="dock"><OpenSound onError={setProblem} /><button class="btn main" onClick={() => go('/record')}>Record</button></div>
    </main>
  );
}

function App() {
  const [, page, id] = route.value.split('/');
  if (page === 'record') return <Record />;
  if (page === 'take') return <TakeScreen key={id} id={id} />;
  if (page === 'calibrate') return <Calibrate />;
  if (page === 'piano') return <Calibrate key={id} view={id} />;
  if (page === 'settings') return <Settings />;
  if (page === 'phone') return <PhoneTest />;
  return <Home />;
}
watchForUpdates();
render(<App />, document.getElementById('app')!);
