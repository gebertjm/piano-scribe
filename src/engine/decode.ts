/**
 * Best set of non-overlapping intervals for one key (semi-CRF Viterbi, run backwards in time).
 * `score[at + begin * T + end]` is how strongly the network believes in a note spanning begin..end.
 * `bias` is added to every interval: above zero finds fainter notes at the risk of false ones.
 */
export function decodeIntervals(score: Float32Array, at: number, T: number, from: number, bias = 0): [number, number][] {
  const best = new Float64Array(T), next = new Int32Array(T);
  best[T - 1] = Math.max(0, score[at + (T - 1) * T + T - 1]);
  for (let b = T - 2; b >= 0; b--) {
    const row = at + b * T;
    let v = best[b + 1], sel = -1;
    for (let e = b + 1; e < T; e++) {
      const c = best[e] + score[row + e] + bias;
      if (c > v) { v = c; sel = e; }
    }
    best[b] = v + Math.max(0, score[row + b]);
    next[b] = sel;
  }
  const out: [number, number][] = [];
  let j = from;
  while (j < T - 1) {
    if (score[at + j * T + j] > 0) out.push([j, j]);
    if (next[j] < 0) j++;
    else { out.push([j, next[j]]); j = next[j]; }
  }
  if (score[at + (T - 1) * T + T - 1] > 0) out.push([T - 1, T - 1]);
  return out;
}

/** Mean of a continuous Bernoulli distribution, as used for sub-frame onset and offset timing. */
export function continuousBernoulliMean(logit: number): number {
  const p = Math.min(1 - 1e-7, Math.max(1e-7, 1 / (1 + Math.exp(-logit)))), x = p - 0.5;
  if (Math.abs(x) < 0.001) return 0.5 + (1 / 3 + (16 / 45) * x * x) * x;
  return p / (2 * p - 1) + 1 / (Math.log1p(-p) - Math.log(p));
}
