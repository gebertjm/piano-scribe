import { signal } from '@preact/signals';
import { getSetting, setSetting } from './db';
import type { FromEngine, Progress, ToEngine, Tuning } from './protocol';

export type EngineState = { status: 'idle' } | { status: 'loading'; fraction: number } | { status: 'ready'; threads: number; gpu: boolean } | { status: 'error'; message: string };

/** The transcriber, running in its own thread so the interface never freezes. */
export class Engine {
  readonly state = signal<EngineState>({ status: 'idle' });
  private worker?: Worker;
  private readonly listeners = new Map<string, { progress(p: Progress): void; fail(message: string): void }>();

  load(gpu: boolean): Promise<void> {
    this.close();
    this.state.value = { status: 'loading', fraction: 0 };
    const w = (this.worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }));
    return new Promise((resolve, reject) => {
      const fail = (message: string) => {
        this.state.value = { status: 'error', message };
        // A graphics driver that fails once is not worth trusting with the next recording.
        if (gpu) void setSetting('gpu', false);
        for (const l of this.listeners.values()) l.fail(message);
        this.listeners.clear();
        reject(new Error(message));
      };
      w.onerror = (e) => fail(e.message || 'The transcriber stopped unexpectedly.');
      w.onmessage = ({ data: m }: MessageEvent<FromEngine>) => {
        if (m.type === 'loading') this.state.value = { status: 'loading', fraction: m.done / m.total };
        else if (m.type === 'ready') { this.state.value = { status: 'ready', threads: m.threads, gpu: m.gpu }; resolve(); }
        else if (m.type === 'error') fail(m.message);
        else { const l = this.listeners.get(m.id); if (m.final) this.listeners.delete(m.id); l?.progress(m); }
      };
      this.send({ type: 'load', gpu, threads: Math.min(4, navigator.hardwareConcurrency || 1) });
    });
  }
  begin(id: string, tuning: Tuning | undefined, progress: (p: Progress) => void, fail: (message: string) => void = () => {}, closely = false): void {
    this.listeners.set(id, { progress, fail });
    this.send({ type: 'begin', id, tuning, closely });
  }
  audio(id: string, pcm: Int16Array): void { this.send({ type: 'audio', id, pcm }); }
  end(id: string): void { this.send({ type: 'end', id }); }
  cancel(id: string): void { this.listeners.delete(id); this.send({ type: 'cancel', id }); }
  close(): void { this.worker?.terminate(); this.worker = undefined; this.state.value = { status: 'idle' }; }
  private send(m: ToEngine): void { this.worker?.postMessage(m); }
}

export const engine = new Engine();
let starting: Promise<void> | undefined;
/** Loads the shared engine once, on whichever processor the phone test found faster. */
export function ensureEngine(): Promise<void> {
  if (engine.state.value.status === 'ready') return Promise.resolve();
  if (engine.state.value.status !== 'loading') starting = getSetting<boolean>('gpu').then((gpu) => (gpu ? engine.load(true).catch(() => engine.load(false)) : engine.load(false)));
  return starting!;
}
export async function useGpu(gpu: boolean): Promise<void> { await setSetting('gpu', gpu); starting = engine.load(gpu); await starting; }
