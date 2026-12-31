import { useMemo, useState } from 'preact/hooks';
import type { Note, Pedal } from '../engine/types';
import { BEAT, places, tickAt, timeAt, writeScore, written, type Score } from '../notation/score';
import { TICKS, type Rhythm } from '../timing/beats';
import { LEVELS, type LoudMark } from '../notation/dynamics';
import type { KeyMark } from '../notation/key';
import type { PedalMark } from '../notation/pedal';
import { KEYS, signature, Step } from './beat';
import { barOfNote, keyFrom, loudFrom, markAt, pedalAt, pedalFrom } from './marks';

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
    const got = written(writeScore({ notes: next, pedals }, rhythm, { keys: score.keys }), i);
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
    const after = places(writeScore({ notes: next, pedals }, moved, { keys: score.keys }));
    if (after.get(i) === tick && others.every((k) => !before.has(k) || (after.get(k) ?? before.get(k)) === before.get(k))) return { notes: next, rhythm: moved, picked: i };
  }
  return undefined;
}

/** The finest place a passage moves by: a sixteenth, or a triplet eighth where the notes from here on are mostly those. */
function gridFrom(rhythm: Rhythm, from: number): number {
  if (rhythm.compound) return 2;
  const off = rhythm.position.filter((p) => p >= from && p % TICKS);
  return off.filter((p) => p % 4 === 0).length > off.length / 2 ? 4 : 3;
}

/**
 * Moves a note and everything after it, so that the note falls at `to`, in ticks. What was played stays as
 * it was: only the beats are counted anew. Returns nothing if the note would not come after the one before it.
 */
export function moveRest(notes: Note[], rhythm: Rhythm, i: number, to: number): Edited | undefined {
  const from = rhythm.position[i], by = to - from, earlier = rhythm.position.filter((p) => p < from), before = earlier.length ? Math.max(...earlier) : undefined;
  if (!by || to < (before === undefined ? 0 : before + gridFrom(rhythm, from))) return undefined;
  const position = rhythm.position.map((p) => (p >= from ? p + by : p)), old = rhythm.beats, last = old.length - 1;
  // Where the beats fall is read off the notes that moved, with the note before them as it was.
  const struck = new Map<number, number[]>();
  notes.forEach((n, k) => { if (position[k] >= to) struck.set(position[k], [...(struck.get(position[k]) ?? []), n.start]); });
  const marks: [number, number][] = before === undefined ? [] : [[before, timeAt(rhythm, (before * BEAT) / TICKS)]];
  for (const [p, times] of [...struck].sort((a, b) => a[0] - b[0])) { const t = times.sort((a, b) => a - b)[times.length >> 1]; if (!marks.length || t > marks[marks.length - 1][1] + 0.005) marks.push([p, t]); }
  const [head, tail] = [marks[0], marks[marks.length - 1]];
  const time = (p: number): number => {
    if (p <= head[0]) return head[1] - ((head[0] - p) / TICKS) * (old[1] - old[0]);
    if (p >= tail[0]) return tail[1] + ((p - tail[0]) / TICKS) * (old[last] - old[last - 1]);
    const k = marks.findIndex((m) => m[0] > p), [a, b] = [marks[k - 1], marks[k]];
    return a[1] + ((b[1] - a[1]) * (p - a[0])) / (b[0] - a[0]);
  };
  const reach = (ps: number[]) => Math.ceil(Math.max(...ps) / TICKS), count = Math.max(1, reach(position) + Math.max(0, last - reach(rhythm.position))) + 1, beats: number[] = [], confidence: number[] = [];
  for (let b = 0; b < count; b++) {
    const p = b * TICKS, was = b - by / TICKS, t = before !== undefined && p <= before ? old[b] : p >= to && Number.isInteger(was) && was <= last ? old[was] : time(p);
    beats.push(b ? Math.max(t, beats[b - 1] + 0.01) : t);
    confidence.push(rhythm.confidence[Math.min(last, Math.max(0, p >= to ? Math.round(was) : b))] ?? 1);
  }
  const next: Rhythm = { ...rhythm, beats, confidence, position };
  // Lengths the player chose stay as they are written.
  const chosen = notes.some((n) => n.fixedEnd) ? notes.map((n, k) => (n.fixedEnd ? { ...n, end: Math.max(n.start + 0.05, timeAt(next, tickAt(rhythm, n.end) + (rhythm.position[k] >= from ? (by * BEAT) / TICKS : 0))) } : n)) : notes;
  return { notes: chosen, rhythm: next, picked: i };
}
/** The next place earlier or later that everything from a note on can move to, by a small step or to a bar line. */
export function restTo(rhythm: Rhythm, i: number, by: 1 | -1, bar = false): number {
  const from = rhythm.position[i], size = bar ? rhythm.beatsPerBar * TICKS : gridFrom(rhythm, from), lead = bar ? rhythm.firstDownbeat * TICKS : 0, x = (from - lead) / size;
  return lead + (by > 0 ? Math.floor(x + 1e-6) + 1 : Math.ceil(x - 1e-6) - 1) * size;
}

const PARTS: Record<number, string> = { 0: '', 0.25: '¼', 0.33: '⅓', 0.5: '½', 0.67: '⅔', 0.75: '¾' };
/** Where in its bar a note starts, counted the way musicians count: 1 to 3 in 3/4, 1 to 6 in 6/8. */
export function placeName(rhythm: Rhythm, score: Score, i: number): string {
  const per = rhythm.beatsPerBar * TICKS, x = (((placeOf(rhythm, score, i) - rhythm.firstDownbeat * TICKS) % per) + per) % per, count = x / (rhythm.compound ? 4 : TICKS), whole = Math.floor(count + 1e-6);
  return `Beat ${whole + 1}${PARTS[Number((count - whole).toFixed(2))] ?? '+'}`;
}
/** The bar a place is in, numbered as on the page. */
export const barAt = (rhythm: Rhythm, at: number): number => Math.floor((at / TICKS - rhythm.firstDownbeat) / rhythm.beatsPerBar + 1e-6) + 1;

/** Steps through the notes in reading order. */
export function neighbour(notes: Note[], rhythm: Rhythm, i: number | undefined, by: 1 | -1): number {
  const order = notes.map((_, k) => k).sort((a, b) => rhythm.position[a] - rhythm.position[b] || notes[a].pitch - notes[b].pitch);
  return i === undefined ? order[0] : order[Math.min(order.length - 1, Math.max(0, order.indexOf(i) + by))];
}

export function NoteTools({ notes, pedals, rhythm, score, picked, hand, name, onPick, onEdit, onKey, onLoud, onPedal }: { /** Not given while the marks are hidden. */ onPedal?: (m: PedalMark[]) => void; onKey(k: KeyMark[]): void; /** Not given while the marks are hidden. */ onLoud?: (m: LoudMark[]) => void; notes: Note[]; pedals: Pedal[]; rhythm: Rhythm; score: Score; picked?: number; hand: number; name: string; onPick(i: number): void; onEdit(e: Edited): void }) {
  const none = picked === undefined, i = picked ?? 0, now = none ? undefined : written(score, i);
  const longer = useMemo(() => (now ? changeLength(notes, pedals, rhythm, score, i, 1) : undefined), [notes, score, picked]), shorter = useMemo(() => (now ? changeLength(notes, pedals, rhythm, score, i, -1) : undefined), [notes, score, picked]);
  const move = (by: 1 | -1) => { const e = moveNote(notes, pedals, rhythm, score, i, by); if (e) onEdit(e); };
  const [rest, setRest] = useState(false);
  if (rest && !none) {
    const to = (by: 1 | -1, bar?: boolean) => { const at = restTo(rhythm, i, by, bar), e = moveRest(notes, rhythm, i, at); return { at, e, go: () => { if (e) onEdit(e); } }; };
    const mark = markAt(score, notes, i), [less, more, lineBefore, lineAfter] = [to(-1), to(1), to(-1, true), to(1, true)], bar = (at: number) => { const b = barAt(rhythm, at); return b < 1 ? 'the pickup' : `bar ${b}`; }, here = `${bar(placeOf(rhythm, score, i))}, ${placeName(rhythm, score, i).toLowerCase()}`;
    return (
      <>
        <p class="small rest">Everything from {name} on</p>
        <Step label={here[0].toUpperCase() + here.slice(1)} less="All earlier" more="All later" noLess={!less.e} noMore={!more.e} onLess={less.go} onMore={more.go} />
        <div class="row tight">
          <button class="btn" disabled={!lineBefore.e} onClick={lineBefore.go}>{lineBefore.e ? `Start of ${bar(lineBefore.at)}` : 'Bar line before'}</button>
          <button class="btn" disabled={!lineAfter.e} onClick={lineAfter.go}>Start of {bar(lineAfter.at)}</button>
        </div>
        <div class="row tight">
          <select aria-label="Key from this bar on" value={barOfNote(score, i).key.fifths} onChange={(e) => onKey(keyFrom(score, rhythm, i, Number(e.currentTarget.value)))}>
            {KEYS.map((f) => <option key={f} value={f}>Key: {signature(f)}</option>)}
          </select>
          {onLoud && <select aria-label="Loudness from here on" value={mark ? mark.level ?? (mark.swell === 1 ? 'up' : 'down') : 'none'} onChange={(e) => { const v = e.currentTarget.value; onLoud(loudFrom(score, notes, i, v === 'none' ? undefined : v === 'up' ? { swell: 1 } : v === 'down' ? { swell: -1 } : { level: Number(v) })); }}>
            <option value="none">Loudness: no mark</option>
            {LEVELS.map((l, k) => <option key={l} value={k}>Loudness: {l}</option>)}
            <option value="up">Getting louder</option><option value="down">Getting softer</option>
          </select>}
        </div>
        <div class="row tight">
          {onPedal && <select aria-label="Pedal here" value={pedalAt(score, notes, i)?.kind ?? 'none'} onChange={(e) => { const v = e.currentTarget.value; onPedal(pedalFrom(score, notes, i, v === 'none' ? undefined : v as PedalMark['kind'])); }}>
            <option value="none">Pedal: no mark</option><option value="down">Pedal: down</option><option value="change">Pedal: change</option><option value="up">Pedal: up</option>
          </select>}
          <button class="btn" onClick={() => setRest(false)}>Back to one note</button>
        </div>
      </>
    );
  }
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
        <button class="btn from" aria-label="Move everything from here" disabled={none} onClick={() => setRest(true)}>From here</button>
      </div>
    </>
  );
}
