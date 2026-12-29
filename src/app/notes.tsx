import type { Note } from '../engine/types';
import type { Rhythm } from '../timing/beats';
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
/** Steps through the notes in reading order. */
export function neighbour(notes: Note[], rhythm: Rhythm, i: number | undefined, by: 1 | -1): number {
  const order = notes.map((_, k) => k).sort((a, b) => rhythm.position[a] - rhythm.position[b] || notes[a].pitch - notes[b].pitch);
  return i === undefined ? order[0] : order[Math.min(order.length - 1, Math.max(0, order.indexOf(i) + by))];
}

export function NoteTools({ notes, rhythm, picked, hand, name, onPick, onEdit }: { notes: Note[]; rhythm: Rhythm; picked?: number; hand: number; name: string; onPick(i: number): void; onEdit(e: Edited): void }) {
  const none = picked === undefined, i = picked ?? 0;
  return (
    <>
      <Step label={none ? 'Touch a note in the music' : `${name}, ${hand ? 'left' : 'right'} hand`} less="Previous note" more="Next note" onLess={() => onPick(neighbour(notes, rhythm, picked, -1))} onMore={() => onPick(neighbour(notes, rhythm, picked, 1))} />
      <div class="row">
        <Step label="Pitch" signs={['−', '+']} less="Lower by a semitone" more="Higher by a semitone" disabled={none} onLess={() => onEdit(movePitch(notes, rhythm, i, -1))} onMore={() => onEdit(movePitch(notes, rhythm, i, 1))} />
        <Step label="Octave" signs={['−', '+']} less="Lower by an octave" more="Higher by an octave" disabled={none} onLess={() => onEdit(movePitch(notes, rhythm, i, -12))} onMore={() => onEdit(movePitch(notes, rhythm, i, 12))} />
      </div>
      <div class="row">
        <button class="btn" disabled={none} onClick={() => onEdit(moveHand(notes, rhythm, i, hand ? 0 : 1))}>{hand ? 'To right hand' : 'To left hand'}</button>
        <button class="btn" disabled={none} onClick={() => onEdit(addNote(notes, rhythm, i))}>Add above</button>
        <button class="btn" disabled={none || notes.length < 5} onClick={() => onEdit(removeNote(notes, rhythm, i))}>Delete</button>
      </div>
    </>
  );
}
