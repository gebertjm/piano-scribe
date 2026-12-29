/// <reference lib="webworker" />
import { detune, phoneRecording, renderPiano, ROOMS, type Sample } from '../sim/piano';
import { composePiece, perform, type Looseness } from '../sim/piece';

export interface SimRequest { samples: Sample[]; seed: number; bars: number; offset: number; uneven: number; room: keyof typeof ROOMS; loose: Looseness }
declare const self: DedicatedWorkerGlobalScope;
self.onmessage = ({ data: r }: MessageEvent<SimRequest>) => {
  const truth = perform(composePiece(r.seed, r.bars), r.seed, r.loose);
  const audio = phoneRecording(renderPiano(truth, r.samples, detune(r, r.seed)), ROOMS[r.room], r.seed);
  const pcm = Int16Array.from(audio, (v) => v * 32767);
  self.postMessage({ truth, pcm }, [pcm.buffer]);
};
