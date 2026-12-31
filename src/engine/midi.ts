import { TICKS as GRID, type Rhythm } from '../timing/beats';
import type { Transcription } from './types';

const TICKS = 480, BPM = 120, PER_SECOND = (TICKS * BPM) / 60;

/** Standard MIDI file with the timing exactly as performed. */
export function toMidi({ notes, pedals }: Transcription, title: string): Uint8Array {
  const ev: { t: number; order: number; bytes: number[] }[] = [];
  const at = (s: number) => Math.max(0, Math.round(s * PER_SECOND));
  for (const n of notes) {
    const on = at(n.start), off = Math.max(on + 1, at(n.end));
    ev.push({ t: on, order: 2, bytes: [0x90, n.pitch, Math.min(127, Math.max(1, n.velocity))] }, { t: off, order: 0, bytes: [0x80, n.pitch, 0] });
  }
  // Not the soft pedal: it is often heard where there is none.
  for (const p of pedals) if (p.kind === 'sustain') ev.push({ t: at(p.start), order: 1, bytes: [0xb0, 64, 127] }, { t: Math.max(at(p.start) + 1, at(p.end)), order: 1, bytes: [0xb0, 64, 0] });
  const tempo = Math.round(60e6 / BPM);
  return track(ev, title, [0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255]);
}

function track(ev: { t: number; order: number; bytes: number[] }[], title: string, head: number[]): Uint8Array {
  ev.sort((a, b) => a.t - b.t || a.order - b.order);
  const name = [...new TextEncoder().encode(title)], track = [0, 0xff, 3, ...varint(name.length), ...name, ...head];
  let last = 0;
  for (const e of ev) { track.push(...varint(e.t - last)); track.push(...e.bytes); last = e.t; }
  track.push(0, 0xff, 0x2f, 0);
  const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  return Uint8Array.from([...ascii('MThd'), ...u32(6), 0, 0, 0, 1, TICKS >> 8, TICKS & 255, ...ascii('MTrk'), ...u32(track.length), ...track]);
}
/**
 * MIDI with bar lines, for notation apps: notes sit on the written beat, and the tempo changes
 * at every beat so that playback still breathes the way it was played.
 */
export function toBarMidi({ notes, pedals }: Transcription, r: Rhythm, title: string): Uint8Array {
  const lead = (r.beatsPerBar - r.firstDownbeat) % r.beatsPerBar, quarters = r.compound ? 1.5 : 1, unit = (TICKS * quarters) / GRID;
  const beatAt = (t: number) => {
    let i = 0;
    while (i < r.beats.length - 2 && r.beats[i + 1] <= t) i++;
    return Math.max(0, i + (t - r.beats[i]) / (r.beats[i + 1] - r.beats[i]));
  };
  const ev: { t: number; order: number; bytes: number[] }[] = [];
  const tick = (grid: number) => Math.round((grid + lead * GRID) * unit);
  notes.forEach((n, i) => {
    const on = r.position[i], g = r.compound ? 2 : on % 1 ? 1.5 : on % 3 ? 4 : 3, end = Math.max(on + g, on + Math.round((beatAt(n.end) * GRID - on) / g) * g);
    ev.push({ t: tick(on), order: 3, bytes: [0x90, n.pitch, Math.min(127, Math.max(1, n.velocity))] }, { t: tick(end) - 1, order: 1, bytes: [0x80, n.pitch, 0] });
  });
  for (const p of pedals) if (p.kind === 'sustain') ev.push({ t: tick(beatAt(p.start) * GRID), order: 2, bytes: [0xb0, 64, 127] }, { t: tick(beatAt(p.end) * GRID), order: 2, bytes: [0xb0, 64, 0] });
  for (let i = 0; i + 1 < r.beats.length; i++) {
    const us = Math.min(0xffffff, Math.max(1, Math.round(((r.beats[i + 1] - r.beats[i]) * 1e6) / quarters)));
    ev.push({ t: i ? tick(i * GRID) : 0, order: 0, bytes: [0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255] });
  }
  return track(ev, title, [0, 0xff, 0x58, 4, ...(r.compound ? [r.beatsPerBar * 3, 3, 36] : [r.beatsPerBar, 2, 24]), 8]);
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
function varint(n: number): number[] {
  const out = [n & 127];
  while ((n >>= 7)) out.unshift((n & 127) | 128);
  return out;
}

/** 16-bit mono WAV. */
export function toWav(pcm: Int16Array, rate: number): Blob {
  const h = new DataView(new ArrayBuffer(44));
  const text = (o: number, s: string) => ascii(s).forEach((c, i) => h.setUint8(o + i, c));
  text(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); text(8, 'WAVEfmt '); h.setUint32(16, 16, true);
  h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true);
  h.setUint16(32, 2, true); h.setUint16(34, 16, true); text(36, 'data'); h.setUint32(40, pcm.byteLength, true);
  return new Blob([h.buffer, pcm as Int16Array<ArrayBuffer>], { type: 'audio/wav' });
}
