import { useMemo } from 'preact/hooks';
import type { Note, Pedal } from '../engine/types';
import { BEAT, places, tickAt, timeAt, writeScore, written, type Score } from '../notation/score';
import { TICKS, type Rhythm } from '../timing/beats';
import { Step } from './beat';

export interface Edited { notes: Note[]; rhythm: Rhythm; picked?: number }
const LOWEST = 21, HIGHEST = 108;

/** Each fix returns new notes and rhythm, which stay in step: every note has a place in the bar. */
export function movePitch(notes: Note[], rhythm: Rhythm, i: number, by: number): Edited {
  const pitch = notes[i].pitch + by;
  return pitch < LOWEST || pitch > HIGHEST ? { notes, rhythm, picked: i } : { notes: notes.map((n, k) => (k === i ? { ...n, pitch } : n)), rhythm, picked: i };
}
export const moveHand = (notes: Note[], rhythm: Rhythm, i: number, hand: 0 | 1): Edited => ({ notes: notes.map((n, k) => (k === i ? { ...n, hand } : n)), rhythm, picked: i });
export const removeNote = (notes: Note[], rhythm: Rhythm, i: number): Edited => ({ notes: notes.filter((_, k) => k !== i), rhythm: { ...rhythm, position: rhythm.position.filter((_, k) => k !== i) } });
/** Adds a note struck together with this one, a third higher or the nearest free key above that. */
export function addNote(notes: Note[], rhythm: Rhythm, i: number): Edited {
  const together = new Set(notes.filter((_, k) => rhythm.position[k] === rhythm.position[i]).map((n) => n.pitch));
  let pitch = notes[i].pitch + 4;
  while (together.has(pitch)) pitch++;
  if (pitch > HIGHEST) return { notes, rhythm, picked: i };
  const insert = <T,>(a: T[], x: T) => [...a.slice(0, i + 1), x, ...a.slice(i + 1)];
  return { notes: insert(notes, { ...notes[i], pitch }), rhythm: { ...rhythm, position: insert(rhythm.position, rhythm.position[i]) }, picked: i + 1 };
}
const NAMES: Record<number, string> = { 3: '32nd', 4: '16th triplet', 6: '16th', 8: 'eighth triplet', 9: 'dotted 16th', 12: 'eighth', 16: 'quarter triplet', 18: 'dotted eighth', 24: 'quarter', 36: 'dotted quarter', 48: 'half', 72: 'dotted half', 96: 'whole' };
const NAMES_68: Record<number, string> = { 2: '32nd', 4: '16th', 6: 'dotted 16th', 8: 'eighth', 12: 'dotted eighth', 16: 'quarter', 24: 'dotted quarter', 32: 'half', 48: 'dotted half', 72: '9 eighths', 96: 'dotted whole' };
export const lengthName = (ticks: number, compound = false): string => (compound ? NAMES_68[ticks] ?? `${Number((ticks / 8).toFixed(2))} eighths` : NAMES[ticks]) ?? `${Number((ticks / BEAT).toFixed(2))} beats`;
const PLAIN = [6, 12, 18, 24, 36, 48, 72, 96], TRIPLET = [4, 8, 16, 24, 48, 72, 96], COMPOUND = [4, 8, 12, 16, 24, 32, 40, 48, 72, 96];

/**
 * Makes a note one step longer or shorter. Notes on the same stem share a length, so they change
 * together. Returns nothing when the page has no room for a longer note.
 */
export function changeLength(notes: Note[], pedals: Pedal[], rhythm: Rhythm, score: Score, i: number, by: 1 | -1): Edited | undefined {
  const now = written(score, i);
  if (!now) return undefined;
  const beat = Math.floor(now.at / BEAT), triplet = now.at % 3 !== 0 || rhythm.position.some((p) => Math.floor((p * 2) / BEAT) === beat && (p * 2) % BEAT % 8 === 0 && (p * 2) % BEAT !== 0);
  const steps = (rhythm.compound ? COMPOUND : triplet ? TRIPLET : PLAIN).filter((x) => (by > 0 ? x > now.length : x < now.length));
  for (const x of by > 0 ? steps : steps.reverse()) {
    const end = timeAt(rhythm, now.at + x), next = notes.map((n, k) => (now.together.includes(k) ? { ...n, end: Math.max(n.start + 0.05, end), fixedEnd: true as const } : n));
    const got = written(writeScore({ notes: next, pedals }, rhythm, score.key.fifths), i);
    if (got && (got.length - now.length) * by > 0) return { notes: next, rhythm, picked: i };
  }
  return undefined;
}

/** Where a note is written, in ticks of the rhythm. */
const placeOf = (rhythm: Rhythm, score: Score, i: number): number => ((written(score, i)?.at ?? rhythm.position[i] * 2) * TICKS) / BEAT;
const lastPlace = (rhythm: Rhythm): number => (rhythm.beats.length - 1) * TICKS;

/**
 * Moves one note to the next place it can be written: a sixteenth away, or a triplet eighth where the
 * beat is in triplets. It keeps its length and its hand, and sounds where it is written. Returns
 * nothing at either end of the music.
 */
export function moveNote(notes: Note[], pedals: Pedal[], rhythm: Rhythm, score: Score, i: number, by: 1 | -1): Edited | undefined {
  const from = placeOf(rhythm, score, i), others = notes.map((_, k) => k).filter((k) => k !== i), before = places(score);
  const inBeat = (b: number) => others.map((k) => rhythm.position[k] - b * TICKS).filter((p) => p > 0 && p < TICKS);
  for (let at = from + by, tried = 0; at >= 0 && at <= lastPlace(rhythm) && tried < 8; at += by) {
    const place = by > 0 ? Math.floor(at + 1e-6) : Math.ceil(at - 1e-6), spots = inBeat(Math.floor(place / TICKS)), triplets = !rhythm.compound && spots.length > 0 && spots.every((p) => p % 4 === 0);
    if (place % (rhythm.compound ? 2 : triplets ? 4 : 3)) continue;
    // The same key cannot be struck twice at once.
    if (others.some((k) => rhythm.position[k] === place && notes[k].pitch === notes[i].pitch)) continue;
    tried++;
    const same = others.filter((k) => rhythm.position[k] === place).map((k) => notes[k].start).sort((a, b) => a - b), tick = (place * BEAT) / TICKS;
    const start = same.length ? same[same.length >> 1] : timeAt(rhythm, tick), end = Math.max(start + 0.05, timeAt(rhythm, tickAt(rhythm, notes[i].end) + tick - (from * BEAT) / TICKS));
    const next = notes.map((n, k) => (k === i ? { ...n, start, end, hand: n.hand ?? (score.hands[i] as 0 | 1) } : n)), moved = { ...rhythm, position: rhythm.position.map((p, k) => (k === i ? place : p)) };
    // Only if the page can show it there without shifting its neighbours.
    const after = places(writeScore({ notes: next, pedals }, moved, score.key.fifths));
    if (after.get(i) === tick && others.every((k) => !before.has(k) || (after.get(k) ?? before.get(k)) === before.get(k))) return { notes: next, rhythm: moved, picked: i };
  }
  return undefined;
}

const PARTS: Record<number, string> = { 0: '', 0.25: '¼', 0.33: '⅓', 0.5: '½', 0.67: '⅔', 0.75: '¾' };
/** Where in its bar a note starts, counted the way musicians count: 1 to 3 in 3/4, 1 to 6 in 6/8. */
export function placeName(rhythm: Rhythm, score: Score, i: number): string {
  const per = rhythm.beatsPerBar * TICKS, x = (((placeOf(rhythm, score, i) - rhythm.firstDownbeat * TICKS) % per) + per) % per, count = x / (rhythm.compound ? 4 : TICKS), whole = Math.floor(count + 1e-6);
  return `Beat ${whole + 1}${PARTS[Number((count - whole).toFixed(2))] ?? '+'}`;
}

/** Steps through the notes in reading order. */
export function neighbour(notes: Note[], rhythm: Rhythm, i: number | undefined, by: 1 | -1): number {
  const order = notes.map((_, k) => k).sort((a, b) => rhythm.position[a] - rhythm.position[b] || notes[a].pitch - notes[b].pitch);
  return i === undefined ? order[0] : order[Math.min(order.length - 1, Math.max(0, order.indexOf(i) + by))];
}

export function NoteTools({ notes, pedals, rhythm, score, picked, hand, name, onPick, onEdit }: { notes: Note[]; pedals: Pedal[]; rhythm: Rhythm; score: Score; picked?: number; hand: number; name: string; onPick(i: number): void; onEdit(e: Edited): void }) {
  const none = picked === undefined, i = picked ?? 0, now = none ? undefined : written(score, i);
  const longer = useMemo(() => (now ? changeLength(notes, pedals, rhythm, score, i, 1) : undefined), [notes, score, picked]), shorter = useMemo(() => (now ? changeLength(notes, pedals, rhythm, score, i, -1) : undefined), [notes, score, picked]);
  const move = (by: 1 | -1) => { const e = moveNote(notes, pedals, rhythm, score, i, by); if (e) onEdit(e); };
  return (
    <>
      <Step label={none ? 'Touch a note in the music' : `${name}, ${hand ? 'left' : 'right'}, ${now ? lengthName(now.length, score.compound) : 'ornament'}`} less="Previous note" more="Next note" onLess={() => onPick(neighbour(notes, rhythm, picked, -1))} onMore={() => onPick(neighbour(notes, rhythm, picked, 1))} />
      <div class="row">
        <Step label="Pitch" signs={['−', '+']} less="Lower by a semitone" more="Higher by a semitone" disabled={none} onLess={() => onEdit(movePitch(notes, rhythm, i, -1))} onMore={() => onEdit(movePitch(notes, rhythm, i, 1))} />
        <Step label="Octave" signs={['−', '+']} less="Lower by an octave" more="Higher by an octave" disabled={none} onLess={() => onEdit(movePitch(notes, rhythm, i, -12))} onMore={() => onEdit(movePitch(notes, rhythm, i, 12))} />
      </div>
      <div class="row tight">
        <div class="wide"><Step label="Length" signs={['−', '+']} less="Shorter" more="Longer" noLess={!shorter} noMore={!longer} onLess={() => onEdit(shorter!)} onMore={() => onEdit(longer!)} /></div>
        <div class="wide"><Step label={none ? 'Beat' : placeName(rhythm, score, i)} less="Earlier" more="Later" disabled={none} noLess={!none && placeOf(rhythm, score, i) <= 0} noMore={!none && placeOf(rhythm, score, i) >= lastPlace(rhythm)} onLess={() => move(-1)} onMore={() => move(1)} /></div>
      </div>
      <div class="row tight">
        <button class="btn" aria-label={hand ? 'Move to the right hand' : 'Move to the left hand'} disabled={none} onClick={() => onEdit(moveHand(notes, rhythm, i, hand ? 0 : 1))}>{hand ? 'To right' : 'To left'}</button>
        <button class="btn" aria-label="Add a note above" disabled={none} onClick={() => onEdit(addNote(notes, rhythm, i))}>Add</button>
        <button class="btn" disabled={none || notes.length < 5} onClick={() => onEdit(removeNote(notes, rhythm, i))}>Delete</button>
      </div>
    </>
  );
}
