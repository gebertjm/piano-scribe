/// <reference lib="webworker" />
import type { Note } from '../engine/types';
import { findRhythm, rhythmFromTaps, type Meter } from '../timing/beats';

declare const self: DedicatedWorkerGlobalScope;
self.onmessage = ({ data }: MessageEvent<{ notes: Note[]; taps?: number[]; meter?: Meter }>) =>
  self.postMessage(data.taps ? rhythmFromTaps(data.notes, data.taps, data.meter) : findRhythm(data.notes, data.meter));
