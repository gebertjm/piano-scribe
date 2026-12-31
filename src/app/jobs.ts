import { signal } from '@preact/signals';
import type { Transcription } from '../engine/types';
import { getTake, loadAudio, saveTake, type Take } from './db';
import { engine, ensureEngine } from './engine';
import type { Progress, Tuning } from './protocol';

export interface Job { takeId: string; processed: number; result?: Transcription; tuning?: { cents: number; source: 'piano' | 'estimated' }; error?: string; segments: Progress[] }

/** The take being written down right now. Only one runs at a time; others wait until opened. */
export const job = signal<Job | undefined>();
export const finished = signal(0);

export interface Feed { push(pcm: Int16Array): void; end(): void }

/** Starts writing down a take. Audio may keep arriving, and may arrive before the transcriber has loaded. */
export function startJob(takeId: string, tuning: Tuning | undefined, closely = false): Feed {
  const old = job.value;
  if (old) engine.cancel(old.takeId);
  job.value = { takeId, processed: 0, segments: [] };
  const mine = () => job.value?.takeId === takeId;
  const waiting: Int16Array[] = [];
  let live = false, ended = false;
  const fail = (message: string) => { if (mine()) job.value = { ...job.value!, error: message }; };
  ensureEngine().then(() => {
    if (!mine()) return;
    engine.begin(takeId, tuning, (p) => void update(p, tuning !== undefined), fail, closely);
    live = true;
    for (const b of waiting) engine.audio(takeId, b);
    if (ended) engine.end(takeId);
  }, (e: Error) => fail(e.message));
  return {
    push(pcm) { if (live) engine.audio(takeId, pcm); else waiting.push(pcm); },
    end() { ended = true; if (live) engine.end(takeId); },
  };
}

async function update(p: Progress, calibrated: boolean): Promise<void> {
  if (job.value?.takeId !== p.id) return;
  const tuning = { cents: p.tuning, source: calibrated ? 'piano' as const : 'estimated' as const };
  job.value = { takeId: p.id, processed: p.processed, result: p.result, tuning, segments: p.segmentMs ? [...job.value.segments, p] : job.value.segments };
  if (!p.final) return;
  // The recorder saves the take when it stops, which may still be in flight.
  for (let i = 0; i < 50; i++) {
    const t = await getTake(p.id);
    if (t && t.status !== 'recording') { await saveTake({ ...t, status: 'done', result: p.result, tuning }); break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (job.value?.takeId === p.id) job.value = undefined;
  finished.value++;
}

export async function resume(take: Take, tuning: Tuning | undefined): Promise<void> {
  const feed = startJob(take.id, tuning, take.closely);
  feed.push(await loadAudio(take.id));
  feed.end();
}
