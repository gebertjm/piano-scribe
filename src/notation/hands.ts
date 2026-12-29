/** Which hand (staff) each note belongs to: 0 right, 1 left. */
const LOW = 43, HIGH = 80, S = HIGH - LOW + 1;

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
