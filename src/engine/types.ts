/** Sample rate the model works at. Recordings are captured at this rate. */
export const RATE = 44100;

export interface Note {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  /** MIDI number of the key that was pressed. */
  pitch: number;
  velocity: number;
  /** Hand chosen by the player: 0 right, 1 left. Otherwise it is worked out. */
  hand?: 0 | 1;
  /** The player chose where it ends, so it is written exactly that long. */
  fixedEnd?: true;
}

export interface Pedal { start: number; end: number; kind: 'sustain' | 'soft' }

export interface Transcription { notes: Note[]; pedals: Pedal[] }

/** A strike and how sure the checker is of it, from 0 to 1. */
export interface Strike extends Note { belief: number }

/** Random access to mono audio at RATE. Reads outside the recording return silence. */
export interface AudioSource {
  readonly length: number;
  read(from: number, out: Float32Array): void;
}

/** The three exported networks, independent of which runtime executes them. */
export interface Networks {
  net(features: Float32Array): Promise<Float32Array>;
  score(ctx: Float32Array, pitches: number): Promise<Float32Array>;
  attr(x: Float32Array, count: number): Promise<{ velocity: Float32Array; bounds: Float32Array }>;
}
