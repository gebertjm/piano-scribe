import { SAME } from './transcriber';
import type { Note, Strike } from './types';

/**
 * Listening closely: the recording is heard several times, each time as if the piano were tuned this
 * many cents higher. The network makes different mistakes in another key, so a note is kept when
 * the listens together find it likely. One that did not hear it at all counts against it.
 */
export const LISTENS = [0, 100, -100, -200];
const UNHEARD = 0.05;

/** Puts the notes of one listen back in the key that was played. */
export const restore = <N extends Note>(notes: N[], cents: number): N[] => notes.map((n) => ({ ...n, pitch: n.pitch + Math.round(cents / 100) })).filter((n) => n.pitch >= 21 && n.pitch <= 108);

const middle = (x: number[]): number => { const s = x.sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };

/** The notes that the listens agree on. */
export function agree(listens: Strike[][]): Note[] {
  const keys = new Map<number, { by: Set<number>; notes: Strike[] }[]>();
  listens.forEach((l, i) => {
    for (const n of l) {
      let groups = keys.get(n.pitch);
      if (!groups) keys.set(n.pitch, (groups = []));
      const far = (g: { notes: Strike[] }) => Math.abs(g.notes[0].start - n.start);
      const near = groups.filter((g) => !g.by.has(i) && far(g) < SAME).sort((a, b) => far(a) - far(b))[0];
      if (near) { near.by.add(i); near.notes.push(n); } else groups.push({ by: new Set([i]), notes: [n] });
    }
  });
  const notes: Note[] = [];
  for (const [pitch, groups] of keys) {
    const kept = groups.filter((g) => g.notes.reduce((a, n) => a + n.belief, UNHEARD * (listens.length - g.by.size)) >= listens.length / 2).map((g) => ({ start: middle(g.notes.map((n) => n.start)), end: middle(g.notes.map((n) => n.end)), pitch, velocity: Math.round(middle(g.notes.map((n) => n.velocity))) })).sort((a, b) => a.start - b.start);
    // One key cannot sound twice at once, and two groups this close are one stroke.
    for (const n of kept) { const p = notes[notes.length - 1]; if (p?.pitch === pitch) { if (n.start - p.start < 0.08) { p.end = Math.max(p.end, n.end); continue; } p.end = Math.min(p.end, n.start); } notes.push(n); }
  }
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
