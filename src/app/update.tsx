import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { job } from './jobs';
import { route } from './ui';

/** A newer version has been downloaded and is waiting for the player to accept it. */
export const updateReady = signal(false);
const OFTEN = 5 * 60_000, REGULAR = 30 * 60_000;
let registration: ServiceWorkerRegistration | undefined, accepted = false, checked = 0;

/** Anywhere but the first screen, something may be in progress that a restart would interrupt. */
const busy = (): boolean => route.value !== '/' || writing();

export function watchForUpdates(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  let had = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    // The first visit gains its saved copy here, which is not an update.
    if (!had) { had = true; return; }
    // Accepted here, or in another tab. A busy tab restarts when the player chooses.
    if (accepted || !busy()) location.reload(); else updateReady.value = true;
  });
  const start = async () => {
    try { registration = await sw.register(`${import.meta.env.BASE_URL}sw.js`); } catch { return; }
    const r = registration;
    checked = Date.now();
    const follow = (w: ServiceWorker | null) => w?.addEventListener('statechange', () => { if (w.state === 'installed' && sw.controller) updateReady.value = true; });
    if (r.waiting && sw.controller) updateReady.value = true;
    follow(r.installing);
    r.addEventListener('updatefound', () => follow(r.installing));
    const look = (every: number) => { if (document.visibilityState === 'visible' && !busy() && Date.now() - checked > every) void check(); };
    document.addEventListener('visibilitychange', () => look(OFTEN));
    addEventListener('hashchange', () => look(OFTEN));
    addEventListener('online', () => look(OFTEN));
    setInterval(() => look(REGULAR), 60_000);
  };
  if (document.readyState === 'complete') void start(); else addEventListener('load', () => void start());
}

/** Asks the server for a newer version and waits for it to download. */
async function check(): Promise<'ready' | 'latest' | 'failed'> {
  const r = registration;
  if (!r) return 'failed';
  try { await r.update(); } catch { return 'failed'; }
  checked = Date.now();
  const w = r.installing;
  if (w) await new Promise<void>((ok) => { const done = () => { if (w.state !== 'installing') ok(); }; w.addEventListener('statechange', done); done(); });
  if (w?.state === 'redundant') return 'failed';
  return r.waiting ? 'ready' : 'latest';
}

function accept(): void {
  accepted = true;
  const w = registration?.waiting;
  if (!w) { location.reload(); return; }
  w.postMessage({ type: 'SKIP_WAITING' });
  // Restart even if the browser never reports the change.
  setTimeout(() => location.reload(), 8000);
}

export function UpdateButton() {
  const [going, setGoing] = useState(false);
  return <button class="btn main" disabled={going} onClick={() => { setGoing(true); accept(); }}>{going ? 'Updating…' : 'Update'}</button>;
}

/** Restarting now would cut off the recording being written down. */
const writing = (): boolean => !!job.value && !job.value.error;

/** Shown on the first screen only, and never while a recording is being written down. */
export function UpdateCard() {
  if (!updateReady.value || writing()) return null;
  return <section class="note update" role="status"><div><strong>An update is ready</strong><p class="small soft">Your recordings stay as they are.</p></div><UpdateButton /></section>;
}

export function VersionCheck() {
  const [state, setState] = useState<'idle' | 'checking' | 'ready' | 'latest' | 'failed'>('idle');
  const say = { idle: 'The app also checks by itself.', checking: 'Checking…', ready: writing() ? 'An update is ready. You can install it once your recording is written down.' : 'An update is ready.', latest: 'You have the latest version.', failed: 'Could not check. Try again when you are online.' }[updateReady.value ? 'ready' : state];
  return (
    <section class="stack">
      <h2>Updates</h2>
      <p class="soft" role="status">{say}</p>
      {updateReady.value ? !writing() && <UpdateButton /> : <button class="btn" disabled={state === 'checking'} onClick={() => { setState('checking'); void check().then(setState); }}>Check for updates</button>}
    </section>
  );
}
