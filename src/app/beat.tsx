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

const signature = (f: number) => (f ? `${Math.abs(f)} ${f > 0 ? 'sharp' : 'flat'}${Math.abs(f) > 1 ? 's' : ''}` : 'no sharps or flats');

interface Props { rhythm: Rhythm; busy: boolean; fifths?: number; found: number; canUndo: boolean; onKey(f?: number): void; onChange(r: Rhythm): void; onTap(): void; onAuto(): void; onUndo(): void; onClose(): void }

/** Kept low, so the music stays in sight while it is being corrected. */
export function BeatPanel({ rhythm, busy, fifths, found, canUndo, onKey, onChange, onTap, onAuto, onUndo, onClose }: Props) {
  const shift = (times: number) => { let r = rhythm; for (let i = 0; i < times; i++) r = retime(r, 'shift'); onChange(r); };
  return (
    <section class="fix" aria-label="Beat and key">
      <div class="row head">
        <button class="btn quiet" disabled={!canUndo || busy} onClick={onUndo}>Undo</button>
        <button class="btn quiet" disabled={busy} onClick={onAuto}>{busy ? 'Working…' : 'Automatic'}</button>
        <button class="btn quiet strong" onClick={onClose}>Done</button>
      </div>
      <div class="toggle" role="group" aria-label="Beats in a bar">{[2, 3, 4].map((n) => <button key={n} aria-pressed={rhythm.beatsPerBar === n} onClick={() => onChange(retime(rhythm, { beatsPerBar: n }))}>{n} in a bar</button>)}</div>
      <div class="row">
        <div class="step" role="group" aria-label="Move bar lines"><button aria-label="Bar lines one beat earlier" onClick={() => shift(rhythm.beatsPerBar - 1)}>‹</button><span>Bar lines</span><button aria-label="Bar lines one beat later" onClick={() => shift(1)}>›</button></div>
        <select aria-label="Key signature" value={fifths ?? 'auto'} onChange={(e) => onKey(e.currentTarget.value === 'auto' ? undefined : Number(e.currentTarget.value))}>
          <option value="auto">Key: {signature(found)}</option>
          {[0, 1, 2, 3, 4, 5, 6, -1, -2, -3, -4, -5, -6].map((f) => <option key={f} value={f}>{signature(f)} ({keyName(f)})</option>)}
        </select>
      </div>
      <div class="row">
        <button class="btn" onClick={() => onChange(retime(rhythm, 'halve'))} aria-label="Half as many beats">Beats ÷ 2</button>
        <button class="btn" onClick={() => onChange(retime(rhythm, 'double'))} aria-label="Twice as many beats">Beats × 2</button>
        <button class="btn" disabled={busy} onClick={onTap}>Tap along</button>
      </div>
    </section>
  );
}
