/// <reference lib="webworker" />
import type { Note } from '../engine/types';
import { findRhythm, rhythmFromTaps } from '../timing/beats';

declare const self: DedicatedWorkerGlobalScope;
self.onmessage = ({ data }: MessageEvent<{ notes: Note[]; taps?: number[]; beatsPerBar?: number }>) =>
  self.postMessage(data.taps ? rhythmFromTaps(data.notes, data.taps, data.beatsPerBar) : findRhythm(data.notes, data.beatsPerBar));
