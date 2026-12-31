import type { Checker } from './checker';
import { continuousBernoulliMean, decodeIntervals } from './decode';
import type { Frontend } from './frontend';
import { LEVEL_STEP, soundLevel } from './level';
import { findPedal, pedalBelief } from './pedal';
import { RetunedSource, ratioForCents } from './resample';
import { RATE, type AudioSource, type Networks, type Note, type Pedal, type Strike, type Transcription } from './types';

/** Model output slots: soft-pedal and sustain-pedal tracks first, then the 88 keys. */
const TRACKS = [-64, -67, ...Array.from({ length: 88 }, (_, i) => 21 + i)];
const DIM = 256, SEGMENT_SECONDS = 16, SCORE_BLOCK = 6;

export interface TranscribeOptions {
  /** How far each 16 s segment advances. Larger is faster; smaller gives each note more context. */
  stepSeconds: number;
  /** Overall tuning of the piano relative to A440, in cents. */
  tuningCents: number;
  /** How far each key is from the overall tuning, in cents. */
  cents?: (key: number) => number;
  /** Raises (above 0) or lowers how readily faint notes are accepted. */
  bias: number;
  /** Looks at every note once more before it is written. */
  checker?: Checker;
}
/** Strikes of one key closer than this, in seconds, are one. */
export const SAME = 0.07;
/** With a checker the network may propose more, as wrong ones are taken out afterwards. */
const PROPOSE = 5;
/** The push towards presses of the second opinion on the pedal. */
const KEEN = 2;
/** Belief from which a strike is kept even if the next segment did not see it. */
const CERTAIN = 0.8;
/** Fainter than any key a player can sound. The network gives such a loudness only to notes that were not played. */
export const FAINTEST = 12;
export const DEFAULTS: TranscribeOptions = { stepSeconds: 14, tuningCents: 0, bias: 2 };

/** `belief` is how sure the checker is that the key was struck. */
interface Event extends Note { belief?: number; hasOnset: boolean; hasOffset: boolean }

export interface Timings { frontend: number; net: number; score: number; attr: number }

/** Transcribes a recording segment by segment, so work can start while the music is still being played. */
export class Transcriber {
  readonly options: TranscribeOptions;
  readonly timings: Timings = { frontend: 0, net: 0, score: 0, attr: 0 };
  private readonly ratio: number;
  private readonly pad: number;
  private readonly step: number;
  private readonly segment = SEGMENT_SECONDS * RATE;
  private startAt: number[];
  private readonly events = new Map<number, Event[]>();
  /** Strikes the checker did not believe. */
  private readonly doubts: Event[] = [];
  /** What the network made of the sustain pedal at every frame, where segments overlap weighed towards their middle, and how loud the recording is. */
  private readonly pedal = { plain: [] as number[], keen: [] as number[], weight: [] as number[] };
  private readonly level: number[] = [];
  private index = 0;
  /** Seconds of sound there were to read, as nothing rings on after that. */
  private length = 0;

  private readonly frontend: Frontend;

  constructor(frontend: Frontend, private readonly nets: Networks, options: Partial<TranscribeOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.frontend = this.options.cents ? frontend.tuned(this.options.cents) : frontend;
    const hop = frontend.head.hop, padSeconds = SEGMENT_SECONDS - this.options.stepSeconds;
    this.pad = Math.ceil(padSeconds * RATE);
    this.step = Math.ceil((this.options.stepSeconds * RATE) / hop) * hop;
    this.startAt = TRACKS.map(() => Math.floor((padSeconds * RATE) / hop));
    this.ratio = ratioForCents(this.options.tuningCents);
  }

  /** Whether the next segment can run with `recorded` samples of a take that is still going. */
  ready(recorded: number): boolean {
    return Math.floor(recorded / this.ratio) >= this.index * this.step - this.pad + this.segment;
  }

  /** Whether any audio is left to process once the take has ended at `recorded` samples. */
  done(recorded: number): boolean { return this.index * this.step - this.pad >= Math.floor(recorded / this.ratio); }

  /** Seconds of the recording covered so far. */
  get processedSeconds(): number {
    return this.index === 0 ? 0 : (((this.index - 1) * this.step - this.pad + this.segment) / RATE) * this.ratio;
  }

  async processNext(source: AudioSource): Promise<void> {
    const from = this.index * this.step - this.pad;
    const audio = new Float32Array(this.segment), { checker, bias } = this.options, retuned = new RetunedSource(source, this.ratio);
    retuned.read(from, audio);
    this.index++;
    this.length = source.length / RATE;
    this.measure(source);
    if (!audio.some((v) => v !== 0)) { this.advance(TRACKS.map(() => 0)); return; }

    const hop = this.frontend.head.hop, T = this.frontend.frames(this.segment), lastFrame = Math.round(this.segment / hop);
    let t = performance.now();
    const lap = (k: keyof Timings) => { const n = performance.now(); this.timings[k] += n - t; t = n; };
    const features = this.frontend.compute(audio);
    lap('frontend');
    const ctx = await this.nets.net(features);
    lap('net');

    const spans: { track: number; begin: number; end: number }[] = [];
    for (let p = 0; p < TRACKS.length; p += SCORE_BLOCK) {
      const count = Math.min(SCORE_BLOCK, TRACKS.length - p);
      const s = await this.nets.score(ctx.subarray(p * T * DIM, (p + count) * T * DIM), count);
      if (!p) this.believe(s, T, Math.round(from / hop));
      for (let i = 0; i < count; i++) {
        for (const [begin, end] of decodeIntervals(s, i * T * T, T, this.startAt[p + i], checker && TRACKS[p + i] > 0 ? PROPOSE : bias)) spans.push({ track: p + i, begin, end });
      }
    }
    lap('score');

    const resume = TRACKS.map(() => 0), found: Event[] = [];
    if (spans.length) {
      const x = new Float32Array(spans.length * DIM * 3);
      spans.forEach((s, n) => {
        const a = (s.track * T + s.begin) * DIM, b = (s.track * T + s.end) * DIM, o = n * DIM * 3;
        for (let d = 0; d < DIM; d++) {
          x[o + d] = ctx[a + d]; x[o + DIM + d] = ctx[b + d]; x[o + 2 * DIM + d] = ctx[a + d] * ctx[b + d];
        }
      });
      const { velocity, bounds } = await this.nets.attr(x, spans.length);
      const base = from / RATE, shift = (l: number) => Math.min(0.5, Math.max(-0.5, (continuousBernoulliMean(l) - 0.5) / 0.99));
      let lastEnd = 0;
      spans.forEach((s, n) => {
        if (n === 0 || spans[n - 1].track !== s.track) lastEnd = 0;
        const start = Math.max(((s.begin + shift(bounds[n * 4])) * hop) / RATE, lastEnd);
        const end = Math.max(((s.end + shift(bounds[n * 4 + 1])) * hop) / RATE, start + 1e-8);
        lastEnd = end;
        const hasOnset = s.begin > 0 || bounds[n * 4 + 2] > 0, hasOffset = s.end < lastFrame || bounds[n * 4 + 3] > 0;
        if (hasOffset) resume[s.track] = s.end;
        let v = 0;
        for (let i = 1; i < 128; i++) if (velocity[n * 128 + i] > velocity[n * 128 + v]) v = i;
        const s0 = Math.max(start + base, 0);
        found.push({ start: s0, end: Math.max(end + base, s0), pitch: TRACKS[s.track], velocity: v, hasOnset, hasOffset });
      });
      if (checker) this.check(checker, found, x, retuned);
    }
    lap('attr');
    this.advance(resume);
    this.merge(found);
  }

  /** Adds the network's belief in the pedal for a segment that starts at frame `at`. */
  private believe(score: Float32Array, T: number, at: number): void {
    const { plain, keen, weight } = this.pedal, a = pedalBelief(score, T, 0), b = pedalBelief(score, T, KEEN);
    while (weight.length < at + T) { plain.push(0); keen.push(0); weight.push(0); }
    for (let i = Math.max(0, -at); i < T; i++) { const w = Math.min(i, T - 1 - i) + 1, k = at + i; plain[k] += a[i] * w; keen[k] += b[i] * w; weight[k] += w; }
  }

  /** Follows how loud the recording is as far as it has been read. */
  private measure(source: AudioSource): void {
    const size = Math.round(LEVEL_STEP * RATE), end = Math.min(source.length, Math.round(((this.index * this.step - this.pad + this.segment) * this.ratio))), from = this.level.length * size, count = Math.floor((end - from) / size);
    if (count <= 0) return;
    // A little of what came before settles the filter.
    const lead = Math.min(4, this.level.length), x = new Float32Array((lead + count) * size);
    source.read(from - lead * size, x);
    this.level.push(...soundLevel([x], 1).slice(lead));
  }

  /** Every strike the checker looked at, also those it turned down, for weighing several listens together. */
  strikes(): Strike[] {
    const out: Strike[] = this.result().notes.map((n) => ({ ...n, belief: n.belief ?? 1 }));
    // Where segments overlap, the same strike was judged twice.
    for (const d of [...this.doubts].sort((a, b) => b.belief! - a.belief!)) {
      const start = d.start * this.ratio;
      if (d.velocity >= FAINTEST && !out.some((o) => o.pitch === d.pitch && Math.abs(o.start - start) < SAME)) out.push({ start, end: d.end * this.ratio, pitch: d.pitch, velocity: d.velocity, belief: d.belief! });
    }
    return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  }

  /** Asks the checker about every strike in a segment. A key that was only ringing on belongs to the note before. */
  private check(checker: Checker, found: Event[], seen: Float32Array, audio: AudioSource): void {
    const mine = found.map((_, i) => i).filter((i) => found[i].pitch > 0 && found[i].hasOnset), size = DIM * 3, x = new Float32Array(mine.length * size);
    mine.forEach((i, k) => x.set(seen.subarray(i * size, (i + 1) * size), k * size));
    const belief = checker.judge(mine.map((i) => found[i]), x, audio, this.options.cents);
    mine.forEach((i, k) => { found[i].belief = belief[k]; });
  }

  /** Notes so far. While recording, notes still sounding at the edge of the processed audio are included. */
  result(): { notes: (Note & { belief?: number })[]; pedals: Pedal[] } {
    const all: Event[] = [];
    for (const [pitch, every] of this.events) {
      const list = pitch > 0 ? every.filter((e) => e.velocity >= FAINTEST) : every;
      let prev: Event | undefined;
      list.forEach((e, i) => {
        // Its end was lost where two segments meet. Only a note that was certainly struck is kept all the same.
        if (!e.hasOffset && i !== list.length - 1 && !(e.belief! >= CERTAIN)) return;
        const c = { ...e };
        if (prev && prev.end > c.start) prev.end = c.start;
        all.push(c); prev = c;
      });
    }
    all.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    const notes: (Note & { belief?: number })[] = [], pedals: Pedal[] = [];
    for (const e of all) {
      const start = e.start * this.ratio, end = Math.max(start + 0.01, Math.min(e.end * this.ratio, this.length || Infinity));
      if (e.pitch > 0) notes.push({ start, end, pitch: e.pitch, velocity: e.velocity, ...(e.belief === undefined ? {} : { belief: e.belief }) });
      else pedals.push({ start, end, kind: e.pitch === -64 ? 'sustain' : 'soft' });
    }
    const { plain, keen, weight } = this.pedal, step = (this.frontend.head.hop / RATE) * this.ratio, count = Math.min(weight.length, Math.floor(this.length / step) + 1), mean = (x: number[]) => Float64Array.from({ length: count }, (_, i) => (weight[i] ? x[i] / weight[i] : 0));
    const sustain = findPedal({ step, plain: mean(plain), keen: mean(keen) }, notes, pedals.flatMap((p) => (p.kind === 'sustain' ? [[p.start, p.end]] : [])), this.level);
    return { notes, pedals: [...pedals.filter((p) => p.kind === 'soft'), ...sustain.map(([start, end]) => ({ start, end, kind: 'sustain' as const }))].sort((a, b) => a.start - b.start) };
  }

  private advance(resume: number[]): void {
    const frames = this.step / this.frontend.head.hop;
    this.startAt = resume.map((k) => Math.max(k - frames, 0));
  }

  /** Joins notes that cross a segment boundary, and prefers the newer segment where both saw the same note. */
  private merge(found: Event[]): void {
    found.sort((a, b) => a.start - b.start || a.end - b.end || a.pitch - b.pitch);
    for (const e of found) {
      let list = this.events.get(e.pitch);
      if (!list) this.events.set(e.pitch, (list = []));
      const last = list[list.length - 1];
      if (e.belief !== undefined && e.belief < 0.5) {
        this.doubts.push(e);
        // Still the sound of the note before it, if that reached this far.
        if (last && e.start < last.end + 0.1) { last.end = Math.max(last.end, e.end); last.hasOffset = e.hasOffset; }
        continue;
      }
      // Proposed twice over, but one stroke of the key.
      if (e.belief !== undefined && last?.belief !== undefined && e.hasOnset && Math.abs(e.start - last.start) < SAME) {
        Object.assign(last, { end: Math.max(last.end, e.end), hasOffset: e.hasOffset, belief: Math.max(last.belief, e.belief), velocity: Math.max(last.velocity, e.velocity) });
      } else if (last && e.start < last.end) {
        if (e.hasOnset) list[list.length - 1] = e;
        else { last.hasOffset = e.hasOffset; last.end = Math.max(last.end, e.end); }
      } else if (e.hasOnset) list.push(e);
    }
  }
}

export async function transcribe(frontend: Frontend, nets: Networks, source: AudioSource, options?: Partial<TranscribeOptions>): Promise<Transcription> {
  const t = new Transcriber(frontend, nets, options);
  while (!t.done(source.length)) await t.processNext(source);
  return t.result();
}
