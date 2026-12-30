import { describe, expect, test } from 'vitest';
import { addNote, barAt, changeLength, lengthName, moveHand, moveNote, movePitch, moveRest, placeName, neighbour, removeNote, restTo, type Edited } from '../src/app/notes';
import { toMusicXml } from '../src/notation/musicxml';
import { writeScore, written } from '../src/notation/score';
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { Random } from '../src/sim/random';
import { compoundPieces, repertoire } from '../src/sim/repertoire';
import type { Note, Pedal } from '../src/engine/types';
import { findRhythm, retime, setMeter, type Rhythm } from '../src/timing/beats';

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

describe('lengths', () => {
  const p0: Pedal[] = [], page = (e: { notes: Note[]; rhythm: Rhythm }) => writeScore({ notes: e.notes, pedals: p0 }, e.rhythm);
  const whole = (e: { notes: Note[]; rhythm: Rhythm }) => { const s = page(e); for (const b of s.bars) for (const v of b.voices) expect(v.pieces.reduce((a, p) => a + p.length, 0)).toBe(b.length); return s; };
  test('longer and shorter always do what they say, or are not offered', () => {
    let offered = 0;
    for (const w of [...repertoire(72), ...compoundPieces(72)]) {
      const { notes } = performWithBeats(w.notes, 5, LOOSE, w.bpm), rhythm = findRhythm(notes)!, s = page({ notes, rhythm });
      for (let i = 0; i < notes.length; i += 9) for (const by of [1, -1] as const) {
        const e = changeLength(notes, p0, rhythm, s, i, by), was = written(s, i);
        if (!e) continue;
        offered++;
        const after = whole(e), now = written(after, i)!;
        expect((now.length - was!.length) * by).toBeGreaterThan(0);
        expect(lengthName(now.length, rhythm.compound)).not.toMatch(/beats|\./);
        // Nothing disappears, and no other note starts elsewhere.
        for (const k of [i - 1, i + 1]) if (written(s, k)) expect(written(after, k)?.at).toBe(written(s, k)!.at);
      }
    }
    expect(offered).toBeGreaterThan(100);
  });
  test('a chosen length survives doubling the beats, and undoing that', () => {
    const s = page({ notes, rhythm }), i = notes.findIndex((_, k) => written(s, k)?.length === 24 && changeLength(notes, p0, rhythm, s, k, -1)), e = changeLength(notes, p0, rhythm, s, i, -1)!;
    const len = written(page(e), i)!.length, twice = retime(rhythm, 'double');
    expect(written(whole({ notes: e.notes, rhythm: twice }), i)!.length).toBe(len * 2);
    expect(written(whole({ notes: e.notes, rhythm: retime(twice, 'halve') }), i)!.length).toBe(len);
  });
  test('a note can be held under moving ones', () => {
    const n: Note[] = [...[0, 1, 2, 3].map((k) => ({ start: 0.5 + k * 0.5, end: 0.95 + k * 0.5, pitch: 72 + k, velocity: 70 })), { start: 0.5, end: 0.95, pitch: 64, velocity: 70, hand: 0 as const }].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    const r: Rhythm = { beats: [0.5, 1, 1.5, 2, 2.5], beatsPerBar: 4, firstDownbeat: 0, position: n.map((x) => Math.round((x.start - 0.5) * 24)), confidence: [1, 1, 1, 1, 1] };
    let e: Edited = { notes: n, rhythm: r };
    for (let k = 0; k < 6; k++) e = changeLength(e.notes, p0, r, page(e), 0, 1) ?? e;
    expect(written(whole(e), 0)!.length).toBe(96);
    expect(page(e).bars[0].voices.filter((v) => v.staff === 0).length).toBe(2);
  });
  test('many random length changes still give sound bars', () => {
    const r = new Random(8);
    let e: Edited = { notes, rhythm };
    for (let n = 0; n < 150; n++) { e = changeLength(e.notes, p0, e.rhythm, whole(e), Math.floor(r.next() * notes.length), r.pick([1, 1, -1])) ?? e; expect(toMusicXml(page(e), 'x')).not.toMatch(/undefined|NaN/); }
  });
});

describe('moving', () => {
  const none: Pedal[] = [], page = (e: { notes: Note[]; rhythm: Rhythm }) => writeScore({ notes: e.notes, pedals: none }, e.rhythm);
  const sound = (e: Edited) => { const s = page(e); for (const b of s.bars) for (const v of b.voices) expect(v.pieces.reduce((a, p) => a + p.length, 0)).toBe(b.length); expect(toMusicXml(s, 'x')).not.toMatch(/undefined|NaN/); return s; };
  test('puts one note where it says, leaves the others, and it sounds there', () => {
    let moves = 0;
    for (const w of [...repertoire(73), ...compoundPieces(73)]) {
      const { notes } = performWithBeats(w.notes, 6, LOOSE, w.bpm), rhythm = findRhythm(notes)!, s = page({ notes, rhythm });
      for (let i = 2; i < notes.length; i += 11) for (const by of [1, -1] as const) {
        const was = written(s, i), e = moveNote(notes, none, rhythm, s, i, by);
        if (!was || !e) continue;
        moves++;
        const after = sound(e), now = written(after, i)!;
        expect((now.at - was.at) * by).toBeGreaterThan(0);
        expect(e.notes.filter((n, k) => n !== notes[k]).length).toBe(1);
        expect(after.hands[i]).toBe(s.hands[i]);
        // In step with the notes it now shares a place with, or on the beat as drawn.
        const mates = e.rhythm.position.map((p, k) => (k !== i && p === e.rhythm.position[i] ? e.notes[k].start : NaN)).filter((t) => !Number.isNaN(t));
        if (mates.length) expect(mates).toContain(e.notes[i].start);
        expect(e.notes[i].end).toBeGreaterThan(e.notes[i].start);
      }
    }
    expect(moves).toBeGreaterThan(100);
  });
  test('there and back again', () => {
    const s = page({ notes, rhythm }), i = 12, there = moveNote(notes, none, rhythm, s, i, 1)!, back = moveNote(there.notes, none, there.rhythm, page(there), i, -1)!;
    expect(back.rhythm.position).toEqual(rhythm.position);
  });
  test('a chosen length goes with the note', () => {
    const n: Note[] = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ start: 0.5 + k * 0.5, end: 0.95 + k * 0.5, pitch: 60 + k, velocity: 70 })), r: Rhythm = { beats: n.map((x) => x.start).concat(4.5), beatsPerBar: 4, firstDownbeat: 0, position: n.map((_, k) => k * 12), confidence: n.map(() => 1).concat(1) };
    const short = changeLength(n, none, r, page({ notes: n, rhythm: r }), 2, -1)!, len = written(page(short), 2)!.length;
    const e = moveNote(short.notes, none, short.rhythm, page(short), 2, -1)!;
    expect(written(sound(e), 2)).toMatchObject({ at: 42, length: len });
    expect(len).toBeLessThan(24);
    expect(placeName(e.rhythm, page(e), 2)).toBe('Beat 2¾');
  });
  test('stops at both ends, and counts 6/8 in eighths', () => {
    const s = page({ notes, rhythm }), first = rhythm.position.indexOf(0);
    if (first >= 0) expect(moveNote(notes, none, rhythm, s, first, -1)).toBeUndefined();
    const n: Note[] = [0, 1, 2, 3, 4, 5].map((k) => ({ start: k * 0.25, end: k * 0.25 + 0.2, pitch: 60 + k, velocity: 70 })), r: Rhythm = { beats: [0, 0.75, 1.5], beatsPerBar: 2, compound: true, firstDownbeat: 0, position: n.map((_, k) => k * 4), confidence: [1, 1, 1] }, p = page({ notes: n, rhythm: r });
    expect([0, 3, 5].map((i) => placeName(r, p, i))).toEqual(['Beat 1', 'Beat 4', 'Beat 6']);
    const e = moveNote(n, none, r, p, 3, 1)!;
    expect(placeName(e.rhythm, page(e), 3)).toBe('Beat 4½');
  });
  test('hundreds of random moves mixed with other fixes still give sound bars', () => {
    const r = new Random(12);
    let e: Edited = { notes, rhythm };
    for (let n = 0; n < 200; n++) {
      const i = Math.floor(r.next() * e.notes.length), s = page(e), k = r.next();
      e = (k < 0.7 ? moveNote(e.notes, none, e.rhythm, s, i, r.pick([1, -1])) : k < 0.85 ? changeLength(e.notes, none, e.rhythm, s, i, r.pick([1, -1])) : addNote(e.notes, e.rhythm, i)) ?? e;
      sound(e);
    }
    for (const c of ['double', 'halve'] as const) sound({ notes: e.notes, rhythm: retime(e.rhythm, c) });
    for (const m of [{ beatsPerBar: 2, compound: true }, { beatsPerBar: 3 }]) sound({ notes: e.notes, rhythm: setMeter(e.rhythm, e.notes, m) });
  });
});

describe('moving everything from a note on', () => {
  const page = (e: Edited) => writeScore({ notes: e.notes, pedals: [] }, e.rhythm);
  const sound = (e: Edited, moved = true) => {
    const s = page(e);
    for (const b of s.bars) for (const v of b.voices) expect(v.pieces.reduce((a, p) => a + p.length, 0)).toBe(b.length);
    expect(toMusicXml(s, 'x')).not.toMatch(/undefined|NaN/);
    expect(e.rhythm.beats.every((t, i, a) => Number.isFinite(t) && (!i || t > a[i - 1]))).toBe(true);
    expect(e.rhythm.confidence.length).toBe(e.rhythm.beats.length);
    if (moved) expect((e.rhythm.beats.length - 1) * 12).toBeGreaterThanOrEqual(Math.max(...e.rhythm.position));
    return s;
  };
  const step = (e: Edited, i: number, by: 1 | -1, bar = false) => moveRest(e.notes, e.rhythm, i, restTo(e.rhythm, i, by, bar));
  const songs = [...repertoire(74), ...compoundPieces(74)].map((w, k) => { const { notes } = performWithBeats(w.notes, k, LOOSE, w.bpm); return { notes, rhythm: findRhythm(notes)! }; });

  test('shifts what follows by the same amount, leaves what came before, and keeps the playing', () => {
    let moves = 0;
    for (const w of songs) for (let i = 3; i < w.notes.length; i += 13) for (const by of [1, -1] as const) for (const bar of [false, true]) {
      const e = step(w, i, by, bar), from = w.rhythm.position[i];
      if (!e) continue;
      moves++;
      sound(e);
      const shift = e.rhythm.position[i] - from;
      expect(shift * by).toBeGreaterThan(0);
      e.rhythm.position.forEach((p, k) => expect(p - w.rhythm.position[k]).toBeCloseTo(w.rhythm.position[k] >= from ? shift : 0));
      expect(e.notes).toBe(w.notes);
      // The beats still fall where the notes sound.
      for (const k of [i, w.notes.length - 1]) if (e.rhythm.position[k] % 12 === 0) expect(Math.abs(e.rhythm.beats[e.rhythm.position[k] / 12] - w.notes[k].start)).toBeLessThan(0.12);
      if (bar) expect(e.rhythm.position[i] / 12 % 1).toBe(0);
    }
    expect(moves).toBeGreaterThan(300);
  });
  test('a bar line is one press away, and the bar is the one it says', () => {
    const w = songs[0], i = 20, at = restTo(w.rhythm, i, 1, true), e = moveRest(w.notes, w.rhythm, i, at)!, s = sound(e);
    const bar = s.bars.find((b) => b.voices.some((v) => v.pieces[0].heads.some((h) => h.note === i && !h.tieFrom)))!;
    expect(bar.number).toBe(barAt(w.rhythm, at));
    expect(placeName(e.rhythm, s, i)).toBe('Beat 1');
  });
  test('there and back again, many times over, does not wear the beats down', () => {
    const w = songs[1], i = 15;
    let e: Edited = w;
    for (let k = 0; k < 20; k++) e = step(e, i, 1)!;
    for (let k = 0; k < 20; k++) e = step(e, i, -1)!;
    expect(e.rhythm.position).toEqual(w.rhythm.position);
    expect(e.rhythm.beats.length).toBe(w.rhythm.beats.length);
    expect(Math.max(...e.rhythm.beats.map((t, k) => Math.abs(t - w.rhythm.beats[k])))).toBeLessThan(0.1);
  });
  test('does not pass the note before, and keeps lengths that were chosen', () => {
    const n: Note[] = [0, 1, 2, 3, 4, 5].map((k) => ({ start: 0.5 + k * 0.5, end: 0.95 + k * 0.5, pitch: 60 + k, velocity: 70 })), r: Rhythm = { beats: n.map((x) => x.start).concat(3.5), beatsPerBar: 4, firstDownbeat: 0, position: n.map((_, k) => k * 12), confidence: n.map(() => 1).concat(1) };
    expect(moveRest(n, r, 3, 24)).toBeUndefined();
    expect(moveRest(n, r, 0, -3)).toBeUndefined();
    const short = changeLength(n, [], r, writeScore({ notes: n, pedals: [] }, r), 4, -1)!, length = written(page(short), 4)!.length;
    for (const to of [27, 30, 39, 42, 48]) expect(written(sound(moveRest(short.notes, short.rhythm, 3, to)!), 4)).toMatchObject({ at: (to + 12) * 2, length });
  });
  test('hundreds of moves mixed with other fixes still give sound bars', () => {
    const r = new Random(31);
    let e: Edited = { notes, rhythm };
    for (let k = 0; k < 200; k++) {
      const i = Math.floor(r.next() * e.notes.length), s = page(e), x = r.next(), way = r.pick([1, -1] as const);
      e = (x < 0.6 ? step(e, i, way, r.next() < 0.3) : x < 0.75 ? moveNote(e.notes, [], e.rhythm, s, i, way) : x < 0.9 ? changeLength(e.notes, [], e.rhythm, s, i, way) : addNote(e.notes, e.rhythm, i)) ?? e;
      sound(e);
    }
    for (const c of ['double', 'halve'] as const) { const h = { notes: e.notes, rhythm: retime(e.rhythm, c) }; sound(h, false); for (const i of [10, 40]) sound(step(h, i, 1)!); }
    for (const m of [{ beatsPerBar: 2, compound: true }, { beatsPerBar: 3 }]) sound({ notes: e.notes, rhythm: setMeter(e.rhythm, e.notes, m) }, false);
  });
});
