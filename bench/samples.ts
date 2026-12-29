import { readFileSync } from 'node:fs';
import { MPEGDecoder } from 'mpg123-decoder';
import { SAMPLE_FILES, trimSample, type Sample } from '../src/sim/piano';

export async function loadSamples(): Promise<Sample[]> {
  const dec = new MPEGDecoder(), dir = new URL('../public/samples/', import.meta.url).pathname, out: Sample[] = [];
  await dec.ready;
  for (const { file, pitch } of SAMPLE_FILES) {
    const { channelData: [l, r], sampleRate } = dec.decode(readFileSync(`${dir}${file}.mp3`));
    if (sampleRate !== 44100) throw new Error(`${file}: ${sampleRate}`);
    out.push({ pitch, data: trimSample(l.map((v, i) => (v + (r ? r[i] : v)) / 2)) });
    await dec.reset();
  }
  dec.free();
  return out;
}
