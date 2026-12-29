import { continuousBernoulliMean, decodeIntervals } from './decode';
import type { Frontend } from './frontend';
import { RetunedSource, ratioForCents } from './resample';
import { RATE, type AudioSource, type Networks, type Note, type Pedal, type Transcription } from './types';

/** Model output slots: soft-pedal and sustain-pedal tracks first, then the 88 keys. */
const TRACKS = [-64, -67, ...Array.from({ length: 88 }, (_, i) => 21 + i)];
const DIM = 256, SEGMENT_SECONDS = 16, SCORE_BLOCK = 6;

export interface TranscribeOptions {
  /** How far each 16 s segment advances. Larger is faster; smaller gives each note more context. */
  stepSeconds: number;
  /** Overall tuning of the piano relative to A440, in cents. */
  tuningCents: number;
  /** Raises (above 0) or lowers how readily faint notes are accepted. */
  bias: number;
}
/** Fainter than any key a player can sound. The network gives such a loudness only to notes that were not played. */
export const FAINTEST = 12;
export const DEFAULTS: TranscribeOptions = { stepSeconds: 14, tuningCents: 0, bias: 2 };

interface Event extends Note { hasOnset: boolean; hasOffset: boolean }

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
  private index = 0;

  constructor(private readonly frontend: Frontend, private readonly nets: Networks, options: Partial<TranscribeOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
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
    const audio = new Float32Array(this.segment);
    new RetunedSource(source, this.ratio).read(from, audio);
    this.index++;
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
      for (let i = 0; i < count; i++) {
        for (const [begin, end] of decodeIntervals(s, i * T * T, T, this.startAt[p + i], this.options.bias)) spans.push({ track: p + i, begin, end });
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
    }
    lap('attr');
    this.advance(resume);
    this.merge(found);
  }

  /** Notes so far. While recording, notes still sounding at the edge of the processed audio are included. */
  result(): Transcription {
    const all: Event[] = [];
    for (const [pitch, every] of this.events) {
      const list = pitch > 0 ? every.filter((e) => e.velocity >= FAINTEST) : every;
      let prev: Event | undefined;
      list.forEach((e, i) => {
        if (!e.hasOffset && i !== list.length - 1) return;
        const c = { ...e };
        if (prev && prev.end > c.start) prev.end = c.start;
        all.push(c); prev = c;
      });
    }
    all.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    const notes: Note[] = [], pedals: Pedal[] = [];
    for (const e of all) {
      const start = e.start * this.ratio, end = e.end * this.ratio;
      if (e.pitch > 0) notes.push({ start, end, pitch: e.pitch, velocity: e.velocity });
      else pedals.push({ start, end, kind: e.pitch === -64 ? 'sustain' : 'soft' });
    }
    return { notes, pedals };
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
      if (last && e.start < last.end) {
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
