import type { Note } from '../engine/types';
import { keyName } from '../notation/key';
import { retime, type Rhythm } from '../timing/beats';

/** Reads the rhythm away from the interface, which can take a few seconds for a long take. */
export function readRhythm(notes: Note[], taps?: number[], beatsPerBar?: number): Promise<Rhythm | undefined> {
  const w = new Worker(new URL('./rhythm.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((ok, no) => {
    w.onmessage = (e) => { ok(e.data); w.terminate(); };
    w.onerror = () => { no(new Error('The beat could not be worked out.')); w.terminate(); };
    w.postMessage({ notes, taps, beatsPerBar });
  });
}

const signature = (f: number) => (f ? `${Math.abs(f)} ${f > 0 ? 'sharp' : 'flat'}${Math.abs(f) > 1 ? 's' : ''}` : 'No sharps or flats');

export function BeatPanel({ rhythm, busy, fifths, found, onKey, onChange, onTap, onAuto, onClose }: { rhythm: Rhythm; busy: boolean; fifths?: number; found: number; onKey(f?: number): void; onChange(r: Rhythm): void; onTap(): void; onAuto(): void; onClose(): void }) {
  return (
    <div class="under" style="background:var(--panel)">
      <div class="bar" style="padding:0;min-height:32px"><h2 style="flex:1">Beat and key</h2><button class="btn quiet" style="min-height:44px;padding:8px 0" onClick={onClose}>Done</button></div>
      <div class="toggle" role="group" aria-label="Beats in a bar" style="background:var(--ground)">{[2, 3, 4].map((n) => <button key={n} aria-pressed={rhythm.beatsPerBar === n} onClick={() => onChange(retime(rhythm, { beatsPerBar: n }))}>{n} in a bar</button>)}</div>
      <button class="btn" onClick={() => onChange(retime(rhythm, 'shift'))}>Move bar lines one beat later</button>
      <div class="row"><button class="btn" onClick={() => onChange(retime(rhythm, 'halve'))}>Half as many beats</button><button class="btn" onClick={() => onChange(retime(rhythm, 'double'))}>Twice as many</button></div>
      <label class="field"><span class="soft small">Key signature</span>
        <select value={fifths ?? 'auto'} onChange={(e) => onKey(e.currentTarget.value === 'auto' ? undefined : Number(e.currentTarget.value))}>
          <option value="auto">Judged from the music: {signature(found)}</option>
          {[0, 1, 2, 3, 4, 5, 6, -1, -2, -3, -4, -5, -6].map((f) => <option key={f} value={f}>{signature(f)} ({keyName(f)})</option>)}
        </select></label>
      <button class="btn main" disabled={busy} onClick={onTap}>Tap the beat yourself</button>
      <button class="btn quiet" disabled={busy} onClick={onAuto}>{busy ? 'Working out the beat…' : 'Work it out again'}</button>
    </div>
  );
}
