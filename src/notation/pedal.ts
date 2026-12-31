import type { Pedal } from '../engine/types';

/** The pedal goes down, up, or up and straight down again, at this moment. Kept in seconds, so that it stays put when the beat is corrected. */
export interface PedalMark { time: number; kind: 'down' | 'change' | 'up' }

/** How far from a strike a lift may be to belong to it, how long the pedal may be up in a change, how short a lift is no more than a slip, and how long a last press has to be, in seconds. */
const NEAR = { lift: 0.25, change: 0.6, slip: 0.35, last: 1.5 };

/**
 * What to write for the pedal. Players lift it as a new chord comes and press it again just after, so both are written at the chord.
 * `strikes` are the moments something was struck, and whether that is on a beat, which is where a change is likeliest.
 */
export function findPedalMarks(pedals: Pedal[], strikes: { time: number; beat: boolean }[]): PedalMark[] {
  const all = [...strikes].sort((a, b) => a.time - b.time), hits: { time: number; beat: boolean }[] = [];
  for (const s of all) { const last = hits[hits.length - 1]; if (last && s.time - last.time < 0.06) last.beat ||= s.beat; else hits.push({ ...s }); }
  if (!hits.length) return [];
  const out: PedalMark[] = [];
  let lifted = -Infinity;
  for (const p of pedals.filter((x) => x.kind === 'sustain').sort((a, b) => a.start - b.start)) {
    const before = hits.findLast((h) => h.time <= p.start + 0.08), after = hits.find((h) => h.time > p.start + 0.08), last = out[out.length - 1];
    // Pressed a little late, it still catches the chord before. Pressed long after, it is ready for the next one.
    const late = before ? p.start - before.time : Infinity, at = before && (!after || late <= Math.min(0.5, 0.6 * (after.time - before.time))) ? before.time : after?.time;
    if (at === undefined || at >= p.end) continue;
    const gap = p.start - lifted, chord = last && hits.some((h) => h.time === last.time);
    if (last?.kind === 'up' && gap <= NEAR.change && chord) last.kind = 'change';
    else if (last?.kind === 'up' && gap <= NEAR.slip) out.pop();
    else if (last?.kind === 'up' && at <= last.time) last.kind = 'change';
    else out.push({ time: at, kind: 'down' });
    const from = out[out.length - 1]?.time ?? at, near = hits.filter((h) => h.time > from && Math.abs(h.time - p.end) <= NEAR.lift).sort((a, b) => Math.abs(a.time - p.end) + (a.beat ? 0 : 0.1) - Math.abs(b.time - p.end) - (b.beat ? 0 : 0.1))[0];
    out.push({ time: near?.time ?? p.end, kind: 'up' });
    lifted = p.end;
  }
  // Up and down again just before it comes up for good says nothing.
  return out.filter((m, i) => !(m.kind === 'change' && out[i + 1]?.kind === 'up' && out[i + 1].time - m.time < NEAR.last));
}

/** The presses that marks chosen by the player stand for. In a change the pedal is up for a moment. */
export function pressesOf(marks: PedalMark[], end: number): Pedal[] {
  const out: Pedal[] = [];
  let from: number | undefined;
  for (const m of [...marks].sort((a, b) => a.time - b.time)) {
    if (from !== undefined && m.time > from) out.push({ start: from, end: m.time, kind: 'sustain' });
    from = m.kind === 'up' ? undefined : m.time + (from === undefined ? 0 : 0.1);
  }
  if (from !== undefined && end > from) out.push({ start: from, end, kind: 'sustain' });
  return out;
}
