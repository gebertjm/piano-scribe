import { openDB, type DBSchema } from 'idb';
import type { PianoProfile } from '../calibration/profile';
import type { Touch } from '../calibration/touch';
import type { Note, Transcription } from '../engine/types';
import type { LoudMark } from '../notation/dynamics';
import type { KeyMark } from '../notation/key';
import type { PedalMark } from '../notation/pedal';
import type { Rhythm } from '../timing/beats';

export interface Take {
  id: string;
  title: string;
  created: number;
  seconds: number;
  /** `recording` survives a crash or closed tab: the audio is saved as it arrives. */
  status: 'recording' | 'recorded' | 'done';
  pianoId?: string;
  /** Whether the phone said it was filtering the microphone for speech, for live recordings. */
  filtered?: boolean;
  /** Listened to several times, for fewer mistakes. */
  closely?: boolean;
  /** Tuning that was corrected for, and where the figure came from. */
  tuning?: { cents: number; source: 'piano' | 'estimated' };
  result?: Transcription;
  /** Beats and bars, once worked out or corrected by the player. */
  rhythm?: Rhythm;
  /** Key signature chosen by the player, as sharps (positive) or flats (negative), or several with where they begin. */
  fifths?: number | KeyMark[];
  /** How loud the recording is over time (engine/level.ts). */
  level?: number[];
  /** How loud the piano was measured to be from where the phone sat, for live recordings. */
  touch?: Touch;
  /** Loudness marks chosen by the player. */
  loud?: LoudMark[];
  /** Pedal marks chosen by the player. */
  pedal?: PedalMark[];
  /** Leaves pedal marks out of the sheet music. */
  dry?: boolean;
  /** Leaves loudness marks out of the sheet music. */
  plain?: boolean;
  /** For simulated takes: the notes that were really played. */
  truth?: Note[];
}

interface Schema extends DBSchema {
  takes: { key: string; value: Take };
  audio: { key: [string, number]; value: Int16Array };
  pianos: { key: string; value: PianoProfile };
  settings: { key: string; value: unknown };
}

const db = openDB<Schema>('piano-scribe', 1, {
  upgrade(d) {
    d.createObjectStore('takes', { keyPath: 'id' });
    d.createObjectStore('audio');
    d.createObjectStore('pianos', { keyPath: 'id' });
    d.createObjectStore('settings');
  },
});

export const listTakes = async () => (await (await db).getAll('takes')).sort((a, b) => b.created - a.created);
export const getTake = async (id: string) => (await db).get('takes', id);
export const saveTake = async (t: Take) => { await (await db).put('takes', t); };
export async function deleteTake(id: string): Promise<void> {
  const tx = (await db).transaction(['takes', 'audio'], 'readwrite');
  await Promise.all([tx.objectStore('takes').delete(id), tx.objectStore('audio').delete(range(id)), tx.done]);
}

const range = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity]);
export const saveAudio = async (id: string, index: number, pcm: Int16Array) => { await (await db).put('audio', pcm, [id, index]); };
/** Reads the audio of a recording piece by piece. */
export const audioParts = async (id: string): Promise<Int16Array[]> => (await db).getAll('audio', range(id));
export async function loadAudio(id: string): Promise<Int16Array> {
  const parts = await audioParts(id);
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const listPianos = async () => (await (await db).getAll('pianos')).sort((a, b) => b.created - a.created);
export const savePiano = async (p: PianoProfile) => { await (await db).put('pianos', p); };
export const deletePiano = async (id: string) => { await (await db).delete('pianos', id); };
export const getSetting = async <T,>(k: string) => (await (await db).get('settings', k)) as T | undefined;
export const setSetting = async (k: string, v: unknown) => { await (await db).put('settings', v, k); };
