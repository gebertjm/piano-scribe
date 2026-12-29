import { expect, test } from 'vitest';
import { addNote, moveHand, movePitch, neighbour, removeNote, type Edited } from '../src/app/notes';
import { toMusicXml } from '../src/notation/musicxml';
import { writeScore } from '../src/notation/score';
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { repertoire } from '../src/sim/repertoire';
import { findRhythm } from '../src/timing/beats';

const w = repertoire(71)[1], { notes } = performWithBeats(w.notes, 3, LOOSE, w.bpm), rhythm = findRhythm(notes)!;
const heads = (e: Edited) => writeScore({ notes: e.notes, pedals: [] }, e.rhythm).bars.flatMap((b) => b.voices.flatMap((v) => v.pieces.flatMap((p) => p.heads.map((h) => ({ ...h, staff: v.staff })))));

test('each fix changes the one note it should', () => {
  const i = 10, up = movePitch(notes, rhythm, i, 1);
  expect(heads(up).find((h) => h.note === i)!.pitch).toBe(notes[i].pitch + 1);
  expect(up.notes.filter((n, k) => n !== notes[k]).length).toBe(1);
  for (const hand of [0, 1] as const) expect(heads(moveHand(notes, rhythm, i, hand)).filter((h) => h.note === i).every((h) => h.staff === hand)).toBe(true);
  const gone = removeNote(notes, rhythm, i);
  expect(gone.notes).not.toContain(notes[i]);
  expect(gone.rhythm.position.length).toBe(gone.notes.length);
  const more = addNote(notes, rhythm, i);
  expect(more.rhythm.position[more.picked!]).toBe(rhythm.position[i]);
  expect(heads(more).some((h) => h.note === more.picked)).toBe(true);
});
test('stepping visits every note once, in order', () => {
  const seen = [neighbour(notes, rhythm, undefined, 1)];
  while (seen.length < notes.length) seen.push(neighbour(notes, rhythm, seen[seen.length - 1], 1));
  expect(new Set(seen).size).toBe(notes.length);
  expect(seen.every((k, i) => !i || rhythm.position[k] >= rhythm.position[seen[i - 1]])).toBe(true);
  expect(neighbour(notes, rhythm, seen[seen.length - 1], 1)).toBe(seen[seen.length - 1]);
});
test('hundreds of random fixes still give sound bars', () => {
  const r = new Random(5);
  let e: Edited = { notes, rhythm };
  for (let n = 0; n < 300; n++) {
    const i = Math.floor(r.next() * e.notes.length), k = Math.floor(r.next() * 5);
    e = k === 0 ? movePitch(e.notes, e.rhythm, i, r.pick([-12, -1, 1, 12])) : k === 1 ? moveHand(e.notes, e.rhythm, i, r.pick([0, 1])) : k === 2 && e.notes.length > 20 ? removeNote(e.notes, e.rhythm, i) : k === 3 ? addNote(e.notes, e.rhythm, i) : e;
    expect(e.rhythm.position.length).toBe(e.notes.length);
    if (n % 10) continue;
    const s = writeScore({ notes: e.notes, pedals: [] }, e.rhythm), xml = toMusicXml(s, 'x');
    for (const b of s.bars) for (const v of b.voices) expect(v.pieces.reduce((a, p) => a + p.length, 0)).toBe(b.length);
    expect(xml).not.toMatch(/undefined|NaN/);
  }
});
