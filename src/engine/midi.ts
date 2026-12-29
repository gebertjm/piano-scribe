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
  for (const p of pedals) {
    const cc = p.kind === 'sustain' ? 64 : 67;
    ev.push({ t: at(p.start), order: 1, bytes: [0xb0, cc, 127] }, { t: Math.max(at(p.start) + 1, at(p.end)), order: 1, bytes: [0xb0, cc, 0] });
  }
  ev.sort((a, b) => a.t - b.t || a.order - b.order);
  const name = [...new TextEncoder().encode(title)];
  const tempo = Math.round(60e6 / BPM);
  const track = [0, 0xff, 3, ...varint(name.length), ...name, 0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255];
  let last = 0;
  for (const e of ev) { track.push(...varint(e.t - last), ...e.bytes); last = e.t; }
  track.push(0, 0xff, 0x2f, 0);
  const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  return Uint8Array.from([...ascii('MThd'), ...u32(6), 0, 0, 0, 1, TICKS >> 8, TICKS & 255, ...ascii('MTrk'), ...u32(track.length), ...track]);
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
