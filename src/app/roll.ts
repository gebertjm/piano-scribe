import type { Note, Pedal } from '../engine/types';
import type { Rhythm } from '../timing/beats';

export const INK = { ground: '#101113', line: '#24262a', white: '#e9e6df', black: '#1a1b1e', brass: '#d9a648', dim: '#7d6231', felt: '#b3202e', missed: '#ff6b6b', pedal: '#4f9a94', text: '#9a9c9f' };

export interface Key { midi: number; x: number; w: number; black: boolean }
const BLACK = new Set([1, 3, 6, 8, 10]);
export const isBlack = (m: number): boolean => BLACK.has(m % 12);

/** Lays out the keys from lo to hi (widened to white keys) across a width. */
export function layout(lo: number, hi: number, width: number): Key[] {
  while (isBlack(lo)) lo--;
  while (isBlack(hi)) hi++;
  let whites = 0;
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites++;
  const w = width / whites, keys: Key[] = [];
  let x = 0;
  for (let m = lo; m <= hi; m++) {
    if (isBlack(m)) keys.push({ midi: m, x: x - w * 0.3, w: w * 0.6, black: true });
    else { keys.push({ midi: m, x, w, black: false }); x += w; }
  }
  return keys;
}

/** The part of the keyboard a piece uses, never narrower than three octaves. */
export function rangeOf(notes: Note[]): [number, number] {
  let lo = 60, hi = 72;
  for (const n of notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
  while (hi - lo < 36) { if (lo > 21) lo--; if (hi < 108) hi++; }
  return [Math.max(21, lo - 1), Math.min(108, hi + 1)];
}

/** Sizes a canvas to its box and returns a context in CSS pixels. */
export function prepare(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number } {
  const r = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const g = c.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0);
  return { g, w, h };
}

/** Draws the keyboard with its strip of felt. `lit` gives each key's glow from 0 to 1. */
export function drawKeyboard(g: CanvasRenderingContext2D, keys: Key[], top: number, h: number, width: number, lit: (midi: number) => number, colour = INK.brass): void {
  g.fillStyle = INK.felt; g.fillRect(0, top, width, 4);
  const y = top + 4, kh = h - 4;
  for (const black of [false, true]) for (const k of keys) {
    if (k.black !== black) continue;
    const kw = black ? k.w : k.w - 1, hh = black ? kh * 0.62 : kh, v = lit(k.midi);
    g.fillStyle = black ? INK.black : INK.white;
    g.beginPath(); g.roundRect(k.x, y, kw, hh, [0, 0, 3, 3]); g.fill();
    if (v > 0.02) { g.globalAlpha = Math.min(1, v); g.fillStyle = colour; g.fill(); g.globalAlpha = 1; }
    if (!black && k.midi % 12 === 0 && k.w > 13) {
      g.fillStyle = '#77736a'; g.font = '9px "Instrument Sans Variable", sans-serif'; g.textAlign = 'center';
      g.fillText('C' + (k.midi / 12 - 1), k.x + kw / 2, y + kh - 5);
    }
  }
}

/** Beat and bar lines, with stretches where the beat is doubtful shaded. */
export function drawBars(g: CanvasRenderingContext2D, r: Rhythm, v: Pick<RollView, 'yOf' | 'from' | 'to' | 'width' | 'height'>): void {
  g.save(); g.beginPath(); g.rect(0, 0, v.width, v.height); g.clip(); g.textAlign = 'left'; g.font = '600 12px "Instrument Sans Variable", sans-serif';
  r.beats.forEach((t, i) => {
    const next = r.beats[i + 1] ?? t;
    if (next < v.from || t > v.to) return;
    const y = v.yOf(t), k = i - r.firstDownbeat, bar = ((k % r.beatsPerBar) + r.beatsPerBar) % r.beatsPerBar === 0;
    if (r.confidence[i] < 0.45) { g.fillStyle = 'rgba(179, 32, 46, 0.13)'; g.fillRect(0, v.yOf(next), v.width, y - v.yOf(next)); }
    g.fillStyle = bar ? '#7b7e84' : INK.line; g.fillRect(0, y - (bar ? 1 : 0), v.width, bar ? 1.5 : 1);
    if (bar) { g.fillStyle = INK.text; g.fillText(String(Math.floor(k / r.beatsPerBar) + 1 + (r.firstDownbeat ? 1 : 0)), 8, y - 6); }
  });
  g.restore();
}

export interface RollView { notes: Note[]; pedals: Pedal[]; missed?: Note[]; keys: Key[]; yOf(t: number): number; from: number; to: number; height: number; width: number }

export function drawNotes(g: CanvasRenderingContext2D, v: RollView): void {
  g.save(); g.beginPath(); g.rect(0, 0, v.width, v.height); g.clip();
  g.fillStyle = INK.line;
  for (const k of v.keys) if (k.midi % 12 === 0) g.fillRect(k.x, 0, 1, v.height);
  const span = (a: number, b: number): [number, number] => { const p = v.yOf(a), q = v.yOf(b); return [Math.min(p, q), Math.max(2.5, Math.abs(p - q))]; };
  g.fillStyle = INK.pedal;
  for (const p of v.pedals) if (p.kind === 'sustain' && p.end > v.from && p.start < v.to) { const [y, h] = span(p.start, p.end); g.fillRect(0, y, 3, h); }
  const at = new Map(v.keys.map((k) => [k.midi, k]));
  const bar = (n: Note) => { const k = at.get(n.pitch); if (!k) return false; const [y, h] = span(n.start, n.end), w = Math.max(3, k.w - (k.black ? 0 : 2)); g.beginPath(); g.roundRect(k.x + (k.w - w) / 2, y, w, h, Math.min(3, w / 2)); return true; };
  for (const n of v.notes) {
    if (n.end < v.from || n.start > v.to || !bar(n)) continue;
    g.globalAlpha = 0.4 + 0.6 * Math.min(1, n.velocity / 90); g.fillStyle = INK.brass; g.fill();
  }
  g.globalAlpha = 1; g.strokeStyle = INK.missed; g.lineWidth = 1.5;
  for (const n of v.missed ?? []) if (n.end >= v.from && n.start <= v.to && bar(n)) g.stroke();
  g.restore();
}
