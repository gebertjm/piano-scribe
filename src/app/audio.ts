import { SAMPLE_FILES, trimSample, type Sample } from '../sim/piano';
import { RATE, type Note, type Transcription } from '../engine/types';

export interface Mic { onBlock?: (pcm: Int16Array) => void; analyser: AnalyserNode; label: string; processed: boolean; close(): void }

/** Opens the microphone with every speech filter off: they fade out held piano notes, or remove the piano altogether. */
export async function openMic(): Promise<Mic> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This page cannot use the microphone. It has to be opened over https.');
  let stream: MediaStream;
  try {
    const open = (echoCancellation: ConstrainBoolean) => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: 1 } as MediaTrackConstraints });
    // Demanded, so that a phone cannot quietly ignore it. One that has no such choice is asked again, politely.
    stream = await open({ exact: false }).catch((e: DOMException) => { if (e.name !== 'OverconstrainedError') throw e; return open(false); });
  } catch (e) {
    throw new Error((e as DOMException).name === 'NotAllowedError' ? 'Microphone access is blocked. Allow it in the site settings, then try again.' : 'No microphone was found.');
  }
  const ctx = new AudioContext({ sampleRate: RATE });
  await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}capture-worklet.js`);
  await ctx.resume();
  const source = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  const analyser = new AnalyserNode(ctx, { fftSize: 16384, smoothingTimeConstant: 0.5, minDecibels: -100, maxDecibels: -10 });
  source.connect(node); source.connect(analyser);
  const track = stream.getAudioTracks()[0], s = track.getSettings();
  const mic: Mic = { analyser, label: track.label, processed: !!(s.echoCancellation || s.noiseSuppression || s.autoGainControl), close() { stream.getTracks().forEach((t) => t.stop()); void ctx.close(); } };
  node.port.onmessage = (e: MessageEvent<Int16Array>) => mic.onBlock?.(e.data);
  return mic;
}

export function levelDb(pcm: Int16Array): { rms: number; peak: number } {
  let s = 0, p = 0;
  for (const v of pcm) { s += v * v; p = Math.max(p, Math.abs(v)); }
  const db = (v: number) => 20 * Math.log10(Math.max(1, v) / 32768);
  return { rms: db(Math.sqrt(s / pcm.length)), peak: db(p) };
}

let samples: Promise<Sample[]> | undefined;
export function loadPiano(): Promise<Sample[]> {
  return (samples ??= (async () => {
    const ctx = new OfflineAudioContext(1, 1, RATE);
    return Promise.all(SAMPLE_FILES.map(async ({ file, pitch }) => {
      const b = await ctx.decodeAudioData(await (await fetch(`${import.meta.env.BASE_URL}samples/${file}.mp3`)).arrayBuffer());
      const l = b.getChannelData(0), r = b.getChannelData(b.numberOfChannels - 1);
      return { pitch, data: trimSample(l.map((v, i) => (v + r[i]) / 2)) };
    }));
  })().catch((e) => { samples = undefined; throw e; }));
}

const nearest = <T extends { pitch: number }>(all: T[], pitch: number): T => all.reduce((p, c) => (Math.abs(c.pitch - pitch) < Math.abs(p.pitch - pitch) ? c : p));

/** Plays either the recording itself or the written notes on a sampled piano. */
export class Player {
  private readonly ctx = new AudioContext({ sampleRate: RATE });
  private stopNow: () => void = () => {};
  private origin = 0;
  private bank: Promise<{ pitch: number; b: AudioBuffer }[]> | undefined;
  playing = false;
  get time(): number { return this.playing ? this.ctx.currentTime - this.origin : 0; }

  async playRecording(pcm: Int16Array, from: number): Promise<void> {
    this.stop();
    await this.ctx.resume();
    const b = this.ctx.createBuffer(1, Math.max(1, pcm.length), RATE), d = b.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) d[i] = pcm[i] / 32768;
    const s = new AudioBufferSourceNode(this.ctx, { buffer: b });
    s.connect(this.ctx.destination);
    s.start(0, from);
    this.origin = this.ctx.currentTime - from; this.playing = true;
    this.stopNow = () => s.stop();
  }

  private buffers(): Promise<{ pitch: number; b: AudioBuffer }[]> {
    return (this.bank ??= loadPiano().then((piano) => piano.map((s) => { const b = this.ctx.createBuffer(1, s.data.length, RATE); b.copyToChannel(s.data as Float32Array<ArrayBuffer>, 0); return { pitch: s.pitch, b }; })).catch((e) => { this.bank = undefined; throw e; }));
  }

  /** Sounds one key briefly, to check a note by ear. */
  async strike(pitch: number): Promise<void> {
    const buffers = await this.buffers();
    await this.ctx.resume();
    const s = nearest(buffers, pitch), at = this.ctx.currentTime, g = new GainNode(this.ctx, { gain: 0.5 });
    g.gain.setTargetAtTime(0, at + 0.7, 0.1);
    const src = new AudioBufferSourceNode(this.ctx, { buffer: s.b, playbackRate: 2 ** ((pitch - s.pitch) / 12) });
    src.connect(g).connect(this.ctx.destination); src.start(at); src.stop(at + 1.3);
  }

  async playNotes(t: Transcription, from: number): Promise<void> {
    const buffers = await this.buffers();
    this.stop();
    await this.ctx.resume();
    const out = new GainNode(this.ctx, { gain: 0.8 }), limit = new DynamicsCompressorNode(this.ctx, { threshold: -12, ratio: 6 });
    out.connect(limit).connect(this.ctx.destination);
    // Notes moved to another beat can be out of order.
    const notes = [...t.notes].sort((a, b) => a.start - b.start);
    const sustain = t.pedals.filter((p) => p.kind === 'sustain');
    const ring = (n: Note) => { const p = sustain.find((x) => x.start <= n.end && x.end > n.end); return p ? p.end : n.end; };
    this.origin = this.ctx.currentTime + 0.1 - from; this.playing = true;
    let i = notes.findIndex((n) => n.start >= from);
    if (i < 0) i = notes.length;
    const schedule = () => {
      for (; i < notes.length && notes[i].start < this.time + 0.5; i++) {
        const n = notes[i], s = nearest(buffers, n.pitch);
        const at = Math.max(this.ctx.currentTime, this.origin + n.start), end = Math.max(at + 0.05, this.origin + ring(n));
        const src = new AudioBufferSourceNode(this.ctx, { buffer: s.b, playbackRate: 2 ** ((n.pitch - s.pitch) / 12) }), g = new GainNode(this.ctx, { gain: (n.velocity / 100) ** 1.7 });
        g.gain.setTargetAtTime(0, end, 0.08);
        src.connect(g).connect(out); src.start(at); src.stop(end + 0.6);
      }
    };
    schedule();
    const timer = setInterval(schedule, 150);
    this.stopNow = () => { clearInterval(timer); out.disconnect(); };
  }
  stop(): void { if (this.playing) { this.playing = false; this.stopNow(); } }
  close(): void { this.stop(); void this.ctx.close(); }
}
