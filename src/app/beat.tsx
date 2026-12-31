import type { Note } from '../engine/types';
import { keyName, type KeyMark } from '../notation/key';
import { meterName, retime, setMeter, type Meter, type Rhythm } from '../timing/beats';

/** Reads the rhythm away from the interface, which can take a few seconds for a long take. */
export function readRhythm(notes: Note[], taps?: number[], meter?: Meter): Promise<Rhythm | undefined> {
  const w = new Worker(new URL('./rhythm.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((ok, no) => {
    w.onmessage = (e) => { ok(e.data); w.terminate(); };
    w.onerror = () => { no(new Error('The beat could not be worked out.')); w.terminate(); };
    w.postMessage({ notes, taps, meter });
  });
}

const METERS: Meter[] = [false, true].flatMap((compound) => [2, 3, 4].map((beatsPerBar) => ({ beatsPerBar, compound })));
export const KEYS = [0, 1, 2, 3, 4, 5, 6, -1, -2, -3, -4, -5, -6];
export const signature = (f: number) => (f ? `${Math.abs(f)} ${f > 0 ? 'sharp' : 'flat'}${Math.abs(f) > 1 ? 's' : ''}` : 'no sharps or flats');

interface Props { notes: Note[]; rhythm: Rhythm; busy: boolean; fifths?: number | KeyMark[]; found: KeyMark[]; onKey(f?: number): void; onChange(r: Rhythm): void; onTap(): void; onAuto(): void }

export function BeatTools({ notes, rhythm, busy, fifths, found, onKey, onChange, onTap, onAuto }: Props) {
  const shift = (times: number) => { let r = rhythm; for (let i = 0; i < times; i++) r = retime(r, 'shift'); onChange(r); };
  return (
    <>
      <div class="toggle" role="group" aria-label="Time signature">{METERS.map((m) => { const on = meterName(rhythm) === meterName(m); return <button key={meterName(m)} aria-pressed={on} onClick={() => { if (!on) onChange(setMeter(rhythm, notes, m)); }}>{meterName(m)}</button>; })}</div>
      <div class="row">
        <Step label="Bar lines" less="Bar lines one beat earlier" more="Bar lines one beat later" onLess={() => shift(rhythm.beatsPerBar - 1)} onMore={() => shift(1)} />
        <select aria-label="Key signature" value={typeof fifths === 'object' ? 'marked' : fifths ?? 'auto'} onChange={(e) => onKey(e.currentTarget.value === 'auto' ? undefined : Number(e.currentTarget.value))}>
          <option value="auto">Key: {found.length > 1 ? `${found.length} found` : signature(found[0].fifths)}</option>
          {typeof fifths === 'object' && <option value="marked">Key: as you set it</option>}
          {KEYS.map((f) => <option key={f} value={f}>{signature(f)} ({keyName(f)})</option>)}
        </select>
      </div>
      <div class="row tight">
        <button class="btn" aria-label="Half as many beats" onClick={() => onChange(retime(rhythm, 'halve'))}>Beats ÷ 2</button>
        <button class="btn" aria-label="Twice as many beats" onClick={() => onChange(retime(rhythm, 'double'))}>Beats × 2</button>
        <button class="btn" disabled={busy} onClick={onTap}>Tap along</button>
        <button class="btn" aria-label="Work out the beat automatically" disabled={busy} onClick={onAuto}>{busy ? 'Wait…' : 'Auto'}</button>
      </div>
    </>
  );
}

export function Step({ label, less, more, disabled, noLess, noMore, onLess, onMore, signs = ['‹', '›'] }: { label: string; less: string; more: string; disabled?: boolean; noLess?: boolean; noMore?: boolean; onLess(): void; onMore(): void; signs?: string[] }) {
  return <div class="step" role="group" aria-label={label}><button aria-label={less} disabled={disabled || noLess} onClick={onLess}>{signs[0]}</button><span>{label}</span><button aria-label={more} disabled={disabled || noMore} onClick={onMore}>{signs[1]}</button></div>;
}
