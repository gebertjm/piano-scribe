/**
 * Scores the transcriber on simulated phone recordings.
 *   npm run bench                       quick check of the main conditions
 *   npm run bench -- --unchecked        the same without the second look at every note
 *   npm run bench -- --step 8,12 --bias 0,2 --cond uneven10 --pieces 3
 */
import { MemorySource } from '../src/engine/resample';
import { DEFAULTS, transcribe } from '../src/engine/transcriber';
import { detune, phoneRecording, renderPiano, ROOMS } from '../src/sim/piano';
import { composePiece, perform } from '../src/sim/piece';
import { add, compare, f1, NONE } from '../src/sim/score';
import { loadEngine } from './node-engine';
import { loadSamples } from './samples';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const list = (k: string, d: string) => arg(k, d).split(',').map(Number);
const CONDITIONS = {
  clean: { offset: 0, uneven: 0, room: ROOMS.studio }, typical: { offset: 0, uneven: 0, room: ROOMS.typical }, harsh: { offset: 0, uneven: 0, room: ROOMS.harsh },
  flat30: { offset: -30, uneven: 0, room: ROOMS.typical }, uneven5: { offset: 0, uneven: 5, room: ROOMS.typical },
  uneven10: { offset: 0, uneven: 10, room: ROOMS.typical }, old: { offset: -40, uneven: 8, room: ROOMS.typical },
};
const names = arg('cond', 'typical,harsh,old').split(',') as (keyof typeof CONDITIONS)[];
const engine = await loadEngine(Number(arg('threads', '4')), arg('net', 'net.int8.onnx')), samples = await loadSamples(), pieces = Number(arg('pieces', '2'));
for (const name of names) {
  const c = CONDITIONS[name];
  const clips = Array.from({ length: pieces }, (_, i) => {
    const notes = perform(composePiece(i + 1), i + 1);
    return { notes, audio: new MemorySource(phoneRecording(renderPiano(notes, samples, detune(c, i)), c.room, i)) };
  });
  for (const stepSeconds of list('step', String(DEFAULTS.stepSeconds))) {
    // The network's view of the audio does not depend on the bias, so it is computed once per clip.
    const cache = clips.map(() => [] as Float32Array[]);
    for (const bias of list('bias', String(DEFAULTS.bias))) {
    let sum = NONE, t = performance.now(), secs = 0;
    for (const [i, clip] of clips.entries()) {
      let call = 0;
      const nets = { ...engine.nets, net: async (x: Float32Array) => (cache[i][call++] ??= await engine.nets.net(x)) };
      sum = add(sum, compare(clip.notes, (await transcribe(engine.frontend, nets, clip.audio, { stepSeconds, bias, tuningCents: c.offset, checker: process.argv.includes('--unchecked') ? undefined : engine.checker })).notes));
      secs += clip.audio.length / 44100;
    }
    t = (performance.now() - t) / 1000;
    console.log(`${name.padEnd(9)} step ${String(stepSeconds).padEnd(3)} bias ${String(bias).padEnd(4)} accuracy ${f1(sum).toFixed(1).padStart(5)}  missed ${sum.played - sum.correct}/${sum.played}  invented ${sum.written - sum.correct}  (${(secs / t).toFixed(1)}x real time)`);
  } }
}
process.exit(0);
