import { describe, expect, test } from 'vitest';
import { keyFrom, loudFrom, markAt } from '../src/app/marks';
import { LEVEL_STEP, soundLevel } from '../src/engine/level';
import { RATE } from '../src/engine/types';
import { findMarks, findStretches, LEVELS, trueLoudness } from '../src/notation/dynamics';
import { toMusicXml } from '../src/notation/musicxml';
import { writeScore } from '../src/notation/score';
import { LOOSE, performWithBeats, type ScoreNote } from '../src/sim/piece';
import { compoundPieces, repertoire, waltzes, type Written } from '../src/sim/repertoire';
import { TICKS, type Rhythm } from '../src/timing/beats';

const wrap = (f: number) => (((f + 5) % 12) + 12) % 12 - 5;
const pieces = [71, 72, 73].flatMap((seed) => [...repertoire(seed), ...waltzes(seed), ...compoundPieces(seed)]);
const play = (w: Written, notes: ScoreNote[] = w.notes, seed = 1) => {
  const p = performWithBeats(notes, seed, LOOSE, w.bpm), r: Rhythm = { beats: p.beats, beatsPerBar: w.beatsPerBar, compound: w.compound, firstDownbeat: 0, position: p.notes.map((n) => Math.round(n.beat * TICKS)), confidence: [] };
  return { notes: p.notes, r };
};
const long = (w: Written) => Math.ceil(Math.max(...w.notes.map((n) => n.beat + 0.01)) / w.beatsPerBar);
/** The piece twice, the second time higher. */
const lifted = (w: Written, up: number) => [...w.notes, ...w.notes.map((n) => ({ ...n, beat: n.beat + long(w) * w.beatsPerBar, pitch: n.pitch + up }))];

describe('key changes', () => {
  test('are not seen where there are none', () => { for (const w of pieces) { const p = play(w); expect(writeScore({ notes: p.notes, pedals: [] }, p.r).keys.length, w.name).toBe(1); } });
  test('are found at the right bar when the music moves up', () => {
    let right = 0;
    for (const [i, w] of pieces.entries()) {
      const up = [1, 2, 3, -3][i % 4], p = play(w, lifted(w, up)), s = writeScore({ notes: p.notes, pedals: [] }, p.r), at = s.bars.findIndex((b) => b.key.fifths !== s.bars[0].key.fifths);
      if (s.keys.length === 2 && s.keys[1].fifths === wrap(w.fifths + up * 7) && Math.abs(at - long(w)) <= 1) right++;
    }
    expect(right / pieces.length).toBeGreaterThan(0.8);
  });
  const w = pieces.find((x) => x.name === 'broken chords (Alberti)')!, p = play(w, lifted(w, 2)), s = writeScore({ notes: p.notes, pedals: [] }, p.r);
  test('are written where they happen, and once', () => {
    expect(s.keys.length).toBe(2);
    const signs = toMusicXml(s, 'x').split('</measure>').map((m) => m.match(/<fifths>(-?\d+)/)?.[1]);
    expect(signs.filter((x) => x !== undefined)).toEqual(s.keys.map((k) => String(k.fifths)));
    expect(signs[long(w)]).toBe(String(s.keys[1].fifths));
  });
  test('can be set and taken away from any note', () => {
    const note = p.notes.findIndex((n) => n.beat >= 4 * w.beatsPerBar + 1), set = keyFrom(s, p.r, note, -4), t = writeScore({ notes: p.notes, pedals: [] }, p.r, { keys: set });
    expect(t.bars.slice(3, 6).map((b) => b.key.fifths)).toEqual([s.keys[0].fifths, -4, -4]);
    expect(t.bars[long(w)].key.fifths).toBe(s.keys[1].fifths);
    // Choosing the key of the bar before removes the change.
    expect(keyFrom(t, p.r, note, s.keys[0].fifths)).toEqual(s.keys);
    expect(writeScore({ notes: p.notes, pedals: [] }, p.r, { keys: 3 }).bars.every((b) => b.key.fifths === 3)).toBe(true);
  });
});

describe('loudness', () => {
  const bar = (loud: number) => ({ loud, weight: 1 }), told = (bars: number[]) => findStretches(bars.map(bar)).map((s) => (s.start === s.end ? LEVELS[s.start] : s.end > s.start ? '<' : '>') + `${s.from}-${s.to}`);
  test('gets one mark while it stays the same, however uneven the playing', () => expect(told([70, 75, 68, 73, 77, 69, 72, 71])).toEqual(['mf0-8']));
  test('gets a new mark where it jumps, and a hairpin where it grows', () => {
    expect(told([48, 50, 47, 49, 84, 85, 82, 86])).toEqual(['p0-4', 'f4-8']);
    const grown = told([48, 48, 48, 48, 52, 58, 64, 70, 76, 82, 84, 84, 84, 84]);
    expect(grown.map((x) => x.replace(/\d.*/, ''))).toEqual(['p', '<', 'f']);
  });
  test('of a soft passage is told by the level of the recording', () => {
    // The transcriber hears both halves alike, though the first is recorded 14 decibels fainter.
    const notes = Array.from({ length: 80 }, (_, i) => ({ start: 0.5 + i * 0.4, end: 0.8 + i * 0.4, pitch: 60 + (i % 5), velocity: 62 }));
    const level = Array.from({ length: Math.round(34 / LEVEL_STEP) }, (_, i) => { const t = i * LEVEL_STEP, since = (t - 0.5) % 0.4; return (t < 16.5 ? -44 : -30) - 25 * (since < 0 ? 0 : since); });
    const v = trueLoudness(notes, level), half = (a: number, b: number) => v.slice(a, b).reduce((x, y) => x + y, 0) / (b - a);
    expect(half(45, 80) - half(0, 35)).toBeGreaterThan(20);
    expect(trueLoudness(notes)).toEqual(notes.map((n) => n.velocity));
  });
  test('level is measured in steps, over the joints between parts', () => {
    const tone = Int16Array.from({ length: RATE }, (_, i) => 16384 * Math.sin((2 * Math.PI * 440 * i) / RATE)), whole = soundLevel([tone]), split = soundLevel([tone.subarray(0, 12345), tone.subarray(12345)]);
    expect(whole.length).toBe(20); expect(split).toEqual(whole);
    expect(whole[10]).toBeCloseTo(-9.2, 0);
  });
  const w = pieces[0], p = play(w), marked = p.notes.map((n) => { const b = Math.floor(n.beat / 4); return { start: n.start, loud: b < 4 ? 48 : b < 8 ? 48 + 9 * (b - 3.5) : 84 }; });
  const bars = Array.from({ length: long(w) }, (_, b) => marked.filter((_, i) => Math.floor(p.notes[i].beat / 4) === b)), s = writeScore({ notes: p.notes, pedals: [] }, p.r, { loud: findMarks(bars) });
  const count = (xml: string, x: string) => xml.split(x).length - 1;
  test('marks reach the page, and every hairpin ends', () => {
    const xml = toMusicXml(s, 'x');
    expect([count(xml, '<p/>'), count(xml, '<f/>'), count(xml, 'type="crescendo"'), count(xml, '<wedge type="stop"')]).toEqual([1, 1, 1, 1]);
    expect(xml.indexOf('type="crescendo"')).toBeLessThan(xml.indexOf('<wedge type="stop"')); expect(xml.indexOf('<wedge type="stop"')).toBeLessThan(xml.indexOf('<f/>'));
    expect(toMusicXml(writeScore({ notes: p.notes, pedals: [] }, p.r), 'x')).not.toMatch(/<dynamics|<wedge/);
  });
  test('marks can be set and taken away at any note', () => {
    for (const i of p.notes.keys()) for (const mark of [{ level: 5 }, { swell: -1 as const }, undefined]) {
      const loud = loudFrom(s, p.notes, i, mark), t = writeScore({ notes: p.notes, pedals: [] }, p.r, { loud }), xml = toMusicXml(t, 'x');
      expect(markAt(t, p.notes, i)).toEqual(mark && { time: p.notes[i].start, ...mark });
      expect(count(xml, '<wedge type="stop"')).toBe(count(xml, 'type="crescendo"') + count(xml, 'type="diminuendo"'));
      if (mark?.level) expect(count(xml, '<ff/>')).toBe(1);
    }
  });
});
