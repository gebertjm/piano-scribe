/** Which hand (staff) each note belongs to: 0 right, 1 left. */
const LOW = 43, HIGH = 80, S = HIGH - LOW + 1;
/** A run: this many strikes at least, no further apart than this in seconds, most of them single notes. */
const RUN = { least: 8, gap: 0.5, single: 0.75 };
/** Slower than this, a run has to be nearly all single notes, or it is a tune over a bass. */
const SLOW = { gap: 0.28, single: 0.95 };
/** What a hand covers without a stretch, in semitones, and how many strikes each way it has to cover at once. */
const OCTAVE = 12, REACH = 6;
/** Strikes a hand plays in a row, on average, when a run passes from hand to hand. */
const TURN = 2.5;
/** What one hand can play alone by moving along: this much at a time, and this much in all. */
const ALONE = 16, TRAVEL = 28;
const span = (p: number[]): number => (p.length ? Math.max(...p) - Math.min(...p) : 0);

/** Runs of single notes, such as arpeggios. Gives the notes of each strike, one list for each run. */
export function runsOf(tick: number[], time: number[]): number[][][] {
  const order = tick.map((_, i) => i).sort((a, b) => tick[a] - tick[b] || time[a] - time[b]), onsets: number[][] = [], out: number[][][] = [];
  for (const i of order) { const g = onsets[onsets.length - 1]; if (g && tick[g[0]] === tick[i]) g.push(i); else onsets.push([i]); }
  for (let a = 0, b; a < onsets.length; a = b) {
    b = a + 1;
    while (b < onsets.length && onsets[b].length <= 2 && onsets[b - 1].length <= 2 && time[onsets[b][0]] - time[onsets[b - 1][0]] < RUN.gap) b++;
    const run = onsets.slice(a, b);
    const slow = time[run[run.length - 1][0]] - time[run[0][0]] > SLOW.gap * (run.length - 1);
    if (run.length >= RUN.least && run.filter((o) => o.length === 1).length >= (slow ? SLOW : RUN).single * run.length) out.push(run);
  }
  return out;
}

/**
 * Shares a run between the hands (`hand`, as they were found note by note) so that neither has to cover more than an octave at a time. The
 * dividing pitch may move with the harmony, but not from note to note. Gives nothing where the hands
 * would alternate note by note, as with a melody over a broken chord, which is two lines and not one.
 */
export function shareRun(run: number[][], pitch: number[], hand: number[]): Map<number, number> | undefined {
  const near = (i: number, by: number) => run.slice(Math.max(0, i - by), i + by + 1).flat(), notes = run.flat();
  if (run.filter((_, i) => span(near(i, REACH >> 1).map((k) => pitch[k])) <= ALONE).length >= 0.8 * run.length) {
    // One hand does it all: the one that had most of it.
    const most = notes.filter((k) => hand[k]).length * 2 >= notes.length ? 1 : 0;
    return span(notes.map((k) => pitch[k])) <= TRAVEL ? new Map(notes.map((k) => [k, most])) : undefined;
  }
  const all = notes.map((k) => pitch[k]), low = Math.min(...all) + 1, size = Math.max(...all) - low + 1, back: number[][] = [], out = new Map<number, number>();
  let cost = new Array<number>(size).fill(0);
  run.forEach((_, i) => {
    const around = near(i, REACH).map((k) => pitch[k]), from: number[] = [];
    cost = cost.map((_, s) => {
      let v = Infinity;
      for (let q = 0; q < size; q++) { const c = cost[q] + (i ? 0.5 * Math.abs(q - s) : 0); if (c < v) { v = c; from[s] = q; } }
      const l = around.filter((p) => p < low + s), r = around.filter((p) => p >= low + s);
      for (const h of [l, r]) if (h.length) v += 0.4 * Math.max(0, Math.max(...h) - Math.min(...h) - OCTAVE);
      // Between equals, the hands stay well apart.
      if (l.length && r.length) v -= 0.05 * Math.min(7, Math.min(...r) - Math.max(...l));
      return v;
    });
    back.push(from);
  });
  for (let i = run.length - 1, s = cost.indexOf(Math.min(...cost)); i >= 0; s = back[i][s], i--) for (const k of run[i]) out.set(k, pitch[k] < low + s ? 1 : 0);
  const turns: number[] = [];
  run.forEach((o, i) => { if (i && out.get(o[0]) === out.get(run[i - 1][0])) turns[turns.length - 1]++; else turns.push(1); });
  const easy = run.filter((_, i) => [0, 1].every((h) => span(near(i, REACH >> 1).filter((k) => out.get(k) === h).map((k) => pitch[k])) <= ALONE)).length;
  return run.length / turns.length >= TURN && easy >= 0.8 * run.length ? out : undefined;
}

/**
 * Finds a dividing pitch that moves smoothly through the piece. At each moment it prefers a wide gap
 * between the hands, chords a hand can reach (counting keys it is still holding, up to `until`), and each hand near its usual part of the keyboard.
 */
export function splitHands(pitch: number[], tick: number[], until: number[], beat: number): number[] {
  if (!pitch.length) return [];
  const order = pitch.map((_, i) => i).sort((a, b) => tick[a] - tick[b]), onsets: number[][] = [];
  for (const i of order) { const g = onsets[onsets.length - 1]; if (g && tick[g[0]] === tick[i]) g.push(i); else onsets.push([i]); }
  const back: Uint8Array[] = [];
  let cost = new Float64Array(S), lo = 0, hi = 0;
  onsets.forEach((chord, i) => {
    const now = tick[chord[0]];
    while (tick[onsets[lo][0]] < now - beat) lo++;
    while (hi < onsets.length && tick[onsets[hi][0]] <= now + beat) hi++;
    const around = onsets.slice(lo, hi).flat().map((k) => pitch[k]), mine = chord.map((k) => pitch[k]), next = new Float64Array(S), from = new Uint8Array(S);
    const held = onsets.slice(Math.max(0, i - 24), i).flat().filter((k) => until[k] > now + beat / 3).map((k) => pitch[k]), down = [...held, ...mine];
    for (let s = 0; s < S; s++) {
      const cut = LOW + s;
      let maxL = -Infinity, minL = Infinity, maxR = -Infinity, minR = Infinity, c = 0.02 * Math.abs(cut - 60);
      for (const p of around) if (p < cut) { maxL = Math.max(maxL, p); minL = Math.min(minL, p); } else { maxR = Math.max(maxR, p); minR = Math.min(minR, p); }
      if (maxL > 0 && minR < Infinity) c -= 0.3 * Math.min(12, minR - maxL);
      c += 0.08 * (Math.max(0, maxL - minL - 19) + Math.max(0, maxR - minR - 19));
      const l = mine.filter((p) => p < cut), r = mine.filter((p) => p >= cut);
      for (const h of [down.filter((p) => p < cut), down.filter((p) => p >= cut)]) if (h.length) c += Math.min(9, 0.8 * Math.max(0, Math.max(...h) - Math.min(...h) - 14)) + 3 * Math.max(0, h.length - 5);
      for (const p of l) c += 0.12 * Math.max(0, p - 64);
      for (const p of r) c += 0.12 * Math.max(0, 55 - p);
      let best = Infinity;
      for (let q = 0; q < S; q++) { const v = cost[q] + 0.5 * Math.abs(q - s); if (v < best) { best = v; from[s] = q; } }
      next[s] = best + c;
    }
    if (i) back.push(from);
    cost = next;
  });
  const hand = new Array<number>(pitch.length).fill(0);
  let s = cost.indexOf(Math.min(...cost));
  for (let i = onsets.length - 1; i >= 0; i--) {
    for (const k of onsets[i]) hand[k] = pitch[k] < LOW + s ? 1 : 0;
    if (i) s = back[i - 1][s];
  }
  return hand;
}
