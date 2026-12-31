import { useRef, useState } from 'preact/hooks';
import { RATE } from '../engine/types';
import { saveAudio, saveTake } from './db';
import { currentPiano } from './main';
import { go } from './ui';

/** Safari opens the microphone the way a video call does. Demanding no echo cancellation gets around the filter, as far as is known (audio.ts). */
export const APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Turns a sound file into a recording of its own, ready to be written down. Gives its id. */
export async function openSound(file: File): Promise<string> {
  let sound: AudioBuffer;
  try { sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer()); } catch { throw new Error(`“${file.name}” could not be opened. Choose a sound file, such as M4A, WAV or MP3.`); }
  const seconds = sound.length / RATE, id = crypto.randomUUID(), created = Date.now(), channels = Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c));
  if (seconds < 1) throw new Error(`“${file.name}” is too short to write down.`);
  try {
    for (let part = 0, at = 0; at < sound.length; part++, at += 10 * RATE) {
      const pcm = new Int16Array(Math.min(10 * RATE, sound.length - at));
      for (let i = 0; i < pcm.length; i++) { let v = 0; for (const c of channels) v += c[at + i]; pcm[i] = Math.max(-1, Math.min(1, v / channels.length)) * 32767; }
      await saveAudio(id, part, pcm);
    }
    await saveTake({ id, title: file.name.replace(/\.[^.]+$/, '').trim() || 'Sound file', created, seconds, status: 'recorded', pianoId: (await currentPiano())?.id });
  } catch { throw new Error('There is no room left on this phone for the recording.'); }
  void navigator.storage?.persist?.();
  return id;
}

/** A button that opens a sound file, such as one made in Voice Memos. */
export function OpenSound({ onError }: { onError(message?: string): void }) {
  const input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  const open = async (file?: File) => {
    if (!file) return;
    onError(undefined); setBusy(true);
    try { go(`/take/${await openSound(file)}`); } catch (e) { onError((e as Error).message); }
    setBusy(false);
  };
  return (
    <>
      <input ref={input} type="file" hidden aria-label="Sound file" accept="audio/*,.m4a,.wav,.mp3,.aac,.caf,.flac" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void open(f); }} />
      <button class="btn" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Opening…' : 'Open a file'}</button>
    </>
  );
}

/** What to try when a recording holds no piano. */
export function NoPiano({ live, filtered }: { live?: boolean; /** What the phone said about its own speech filter, if this came from its microphone. */ filtered?: boolean }) {
  return (
    <div class="note stack small" role="alert">
      <p><strong>{live ? 'No piano heard so far.' : 'No piano was heard in this recording.'}</strong>{APPLE ? ' The iPhone may be filtering it out, as it does for calls.' : ' Put the phone closer, and check that no headset is connected.'}</p>
      {filtered !== undefined && <p class="soft">The phone says its call filter is {filtered ? 'on, although the app asked for it to be off' : 'off'}.{APPLE && !filtered ? ' Mic Mode is separate, and the app cannot see it.' : ''}</p>}
      {APPLE && <p class="soft">{live ? 'If you are playing, open Control Center and set Mic Mode to Standard. If that does not help, record' : 'Record'} in Voice Memos instead. Share the recording to Files, then choose Open a file here.</p>}
    </div>
  );
}
