import type { Timings } from '../engine/transcriber';
import type { Transcription } from '../engine/types';

/** The measured tuning of a piano: overall, and how far each key is from that, in cents. */
export interface Tuning { overall: number; keys: number[] }

export type ToEngine =
  | { type: 'load'; gpu: boolean; threads: number }
  | { type: 'begin'; id: string; tuning?: Tuning; closely?: boolean }
  | { type: 'audio'; id: string; pcm: Int16Array }
  | { type: 'end'; id: string }
  | { type: 'cancel'; id: string };

export interface Progress {
  type: 'progress'; id: string;
  /** Seconds of the take written down so far. */
  processed: number;
  result: Transcription; tuning: number; estimated: boolean;
  /** Time spent on the latest segment, which advanced the transcription by `stepSeconds`. */
  segmentMs: number; stepSeconds: number; timings: Timings; final: boolean;
}
export type FromEngine =
  | { type: 'loading'; done: number; total: number }
  | { type: 'ready'; threads: number; gpu: boolean }
  | Progress
  | { type: 'error'; message: string };
