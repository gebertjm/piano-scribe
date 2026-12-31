import { describe, expect, test } from 'vitest';
import { findKey, spell } from '../src/notation/key';
import { toMusicXml } from '../src/notation/musicxml';
import { BEAT, symbols, writeScore } from '../src/notation/score';
import { LOOSE, performWithBeats } from '../src/sim/piece';
import { compoundPieces, repertoire } from '../src/sim/repertoire';
import { findRhythm, retime, setMeter, TICKS, type Rhythm } from '../src/timing/beats';

const all = [61, 62, 63].flatMap((seed) => [...repertoire(seed), ...compoundPieces(seed)].map((w, k) => ({ w, ...performWithBeats(w.notes, seed * 7 + k, LOOSE, w.bpm) })));
const known = (p: (typeof all)[number]): Rhythm => ({ beats: p.beats, beatsPerBar: p.w.beatsPerBar, compound: p.w.compound, firstDownbeat: 0, position: p.notes.map((n) => Math.round(n.beat * TICKS)), confidence: p.beats.map(() => 1) });
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

test('gives notes to the hand that played them', () => {
  expect(mean(all.map((p) => { const { hands } = writeScore({ notes: p.notes, pedals: [] }, known(p)); return hands.filter((h, i) => h === p.notes[i].writtenHand).length / hands.length; }))).toBeGreaterThan(0.95);
});
test('finds the key signature', () => {
  expect(mean(all.map((p) => Number(writeScore({ notes: p.notes, pedals: [] }, known(p)).keys.map((k) => k.fifths).join() === String(p.w.fifths))))).toBeGreaterThan(0.85);
});
test('spells notes to suit the key', () => {
  const name = (p: number, fifths: number, minor = false) => { const s = spell(p, { fifths, minor }); return s.step + (['bb', 'b', '', '#', '##'][s.alter + 2]) + s.octave; };
  expect([name(66, 1), name(66, -5), name(61, 2), name(68, 0, true), name(70, -1), name(60, 7), name(71, -6), name(60, 0)]).toEqual(['F#4', 'Gb4', 'C#4', 'G#4', 'Bb4', 'B#3', 'Cb5', 'C4']);
});

describe('every bar', () => {
  const sound = (p: (typeof all)[number], r: Rhythm) => {
    const s = writeScore({ notes: p.notes, pedals: [] }, r);
    let started = 0;
    for (const b of s.bars) for (const v of b.voices) {
      let at = 0;
      for (const x of v.pieces) { expect(x.at).toBe(at); expect(x.length).toBeGreaterThan(0); at += x.length; started += x.heads.filter((h) => !h.tieFrom).length + x.graces.length; }
      expect(at).toBe(b.length);
    }
    // Ties always join two halves.
    const xml = toMusicXml(s, 'a & b');
    expect(xml.split('<tie type="start"/>').length).toBe(xml.split('<tie type="stop"/>').length);
    expect(xml).not.toMatch(/undefined|NaN/);
    expect(started).toBeGreaterThan(p.notes.length * 0.97);
  };
  test('adds up, and keeps the notes, with the rhythm found', () => { for (const p of all) sound(p, findRhythm(p.notes)!); });
  test('adds up after every correction', () => {
    for (const p of all.slice(0, 14)) for (const c of ['halve', 'double', 'shift', { beatsPerBar: 2 }, { beatsPerBar: 3 }, { beatsPerBar: 2, compound: true }, { beatsPerBar: 4, compound: true }] as const) { const f = findRhythm(p.notes)!, r = typeof c === 'string' ? retime(f, c) : setMeter(f, p.notes, c); sound(p, r); sound(p, retime(r, 'halve')); }
  });
});
test('lengths always split into symbols that exist', () => {
  for (const unit of [3, 4]) for (let at = 0; at < 96; at += unit) for (let n = unit; at + n <= 96; n += unit) for (const rest of [false, true]) {
    if (unit === 3 || (at % BEAT) % 8 === 0) for (const d of symbols(at, n, rest)) expect([96, 72, 48, 36, 24, 18, 12, 9, 6, 3, 16, 8, 4]).toContain(d);
    expect(symbols(at, n, rest).reduce((a, b) => a + b, 0)).toBe(n);
  }
});
test('6/8 lengths always split into symbols that exist, without crossing a beat unseen', () => {
  for (let at = 0; at < 96; at += 2) for (let n = 2; at + n <= 96; n += 2) for (const rest of [false, true]) {
    let t = at;
    for (const d of symbols(at, n, rest, true)) { expect([96, 48, 24, 16, 12, 8, 6, 4, 2]).toContain(d); if (t % BEAT) expect((t % BEAT) + d).toBeLessThanOrEqual(BEAT); if (rest) expect(d).not.toBe(12); t += d; }
    expect(t).toBe(at + n);
  }
  expect([symbols(0, 16, false, true), symbols(16, 8, true, true), symbols(0, 48, false, true), symbols(0, 12, false, true), symbols(8, 16, true, true), symbols(12, 12, false, true)]).toEqual([[16], [8], [48], [12], [8, 8], [12]]);
});
test('notes held by the pedal are not written as held', () => {
  const notes = Array.from({ length: 16 }, (_, i) => ({ start: 0.5 + i * 0.3, end: 0.5 + (Math.floor(i / 8) + 1) * 2.4, pitch: 48 + [0, 4, 7, 12, 16, 12, 7, 4][i % 8], velocity: 60 }));
  const r: Rhythm = { beats: Array.from({ length: 10 }, (_, i) => 0.5 + i * 0.6), beatsPerBar: 4, firstDownbeat: 0, position: notes.map((_, i) => i * 6), confidence: [] };
  const s = writeScore({ notes, pedals: [0, 1].map((k) => ({ start: 0.55 + k * 2.4, end: 2.9 + k * 2.4, kind: 'sustain' as const })) }, r);
  expect(s.bars.every((b) => b.voices.every((v) => v.voice === 0))).toBe(true);
});

test('a song on four plain chords gets the signature its notes fit', () => {
  // F, G, A minor, G with full low chords, under a melody that dwells on E and B. It has no F sharp, so it is not in E minor.
  const chords = [[29, 33, 36, 41], [31, 35, 38, 43], [33, 40, 45, 48], [31, 35, 38, 43]];
  for (let up = 0; up < 12; up++) {
    const notes = Array.from({ length: 25 }, (_, b) => [...chords[Math.floor(b / 3) % 4], 52, 64, 59].map((p, k) => ({ start: b * 0.6, end: b * 0.6 + (k > 3 ? 0.6 : 0.3), pitch: p + up, velocity: 70 }))).flat();
    expect((((findKey(notes).fifths - up * 7) % 12) + 12) % 12).toBe(0);
  }
});

describe('arpeggios', () => {
  /** Up and down again over F, G, A minor and G, twice each, with the hand that plays each note. */
  const play = (left: number[], right: number[], from = 29) => {
    const hands: number[] = [], pitches: number[] = [];
    for (const [root, third] of [[0, 4], [2, 4], [4, 3], [2, 4]]) for (let k = 0; k < 2; k++) {
      const up = [...left.map((d) => [d, 1]), ...right.map((d) => [d, 0])], all = [...up, ...up.slice(1, -1).reverse()];
      for (const [d, h] of all) { pitches.push(from + root + (d % 12 === 4 ? d - 4 + third : d)); hands.push(h); }
    }
    const notes = pitches.map((pitch, i) => ({ start: 0.5 + i * 0.17, end: 0.5 + i * 0.17 + 0.4, pitch, velocity: 70 }));
    const r: Rhythm = { beats: Array.from({ length: Math.ceil(notes.length / 4) + 1 }, (_, i) => 0.5 + i * 0.68), beatsPerBar: 3, firstDownbeat: 0, position: notes.map((_, i) => i * 3), confidence: [] };
    return { hands, notes, r, s: writeScore({ notes, pedals: [] }, r) };
  };
  const both = play([0, 4, 7, 12], [16, 23, 28]);

  test('pass from hand to hand, an octave each', () => {
    expect(both.s.hands).toEqual(both.hands);
    expect(play([0, 4, 7, 12], [16, 19, 24, 28]).s.hands).toEqual(play([0, 4, 7, 12], [16, 19, 24, 28]).hands);
  });
  test('stay in one hand when one hand can play them', () => {
    expect(new Set(play([0, 7, 12, 16], []).s.hands)).toEqual(new Set([1]));
    expect(new Set(play([], [0, 7, 12, 16], 65).s.hands)).toEqual(new Set([0]));
  });
  test('keep the hand a player chose for a note', () => {
    const notes = both.notes.map((n, i) => (i === 4 ? { ...n, hand: 1 as const } : n)), { hands } = writeScore({ notes, pedals: [] }, both.r);
    expect(hands).toEqual(both.hands.map((h, i) => (i === 4 ? 1 : h)));
  });
  test('are written as one line, without notes held over the other hand', () => {
    for (const b of both.s.bars) for (const v of b.voices) { expect(v.voice).toBe(0); for (const p of v.pieces) if (p.heads.length) expect(p.length).toBe(6); }
  });
  test('are written the same way played slowly, also with the pedal down', () => {
    const slowly = both.notes.map((n) => ({ ...n, start: 0.5 + (n.start - 0.5) * 2.3, end: 0.5 + (n.start - 0.5) * 2.3 + 0.36 })), r = { ...both.r, beats: both.r.beats.map((t) => 0.5 + (t - 0.5) * 2.3) };
    for (const pedals of [[], [{ start: 0.4, end: 60, kind: 'sustain' as const }]]) {
      const s = writeScore({ notes: slowly, pedals }, r);
      expect(s.hands).toEqual(both.hands);
      for (const b of s.bars) for (const v of b.voices) { expect(v.voice).toBe(0); for (const p of v.pieces) if (p.heads.length) expect(p.length).toBe(6); }
    }
  });
  test('put the upper staff in the bass clef for as long as it is low, and no longer', () => {
    expect(both.s.bars.every((b) => b.clefs.join('') === 'FF')).toBe(true);
    const tune = Array.from({ length: 24 }, (_, i) => ({ start: 40 + (i >> 1) * 0.68, end: 40.6 + (i >> 1) * 0.68, pitch: i % 2 ? 48 : 72 + ((i >> 1) % 5), velocity: 70 })), beats = Math.ceil(both.notes.length / 12) * 3;
    const s = writeScore({ notes: [...both.notes, ...tune], pedals: [] }, { ...both.r, beats: Array.from({ length: beats + 13 }, (_, i) => 0.5 + i * 0.68), position: [...both.r.position, ...tune.map((_, i) => (beats + (i >> 1)) * TICKS)] });
    const upper = s.bars.map((b) => b.clefs[0]).join('');
    expect(s.hands.slice(both.notes.length)).toEqual(tune.map((n) => (n.pitch < 60 ? 1 : 0)));
    expect(upper).toMatch(/^F+GGGG$/);
    const xml = toMusicXml(s, 'x').split('</measure>');
    expect(xml.map((m) => (m.match(/<clef number="1"><sign>(.)/) ?? [])[1] ?? '').join('')).toBe('FG');
    expect(xml.filter((m) => m.includes('<clef number="2">')).length).toBe(1);
  });
  test('ordinary pieces keep their usual clefs', () => {
    for (const p of all) expect(writeScore({ notes: p.notes, pedals: [] }, known(p)).bars.every((b) => b.clefs.join('') === 'GF')).toBe(true);
  });
});
test('a rest after a sixteenth fills the half beat first', () => {
  expect(symbols(6, 18, true)).toEqual([6, 12]);
  expect(symbols(0, 18, true)).toEqual([12, 6]);
});
