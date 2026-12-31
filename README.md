# Piano Scribe

An installable web app that listens to an acoustic piano through a phone's microphone and writes down the notes. Everything runs on the phone; no audio leaves it.

## Working now
- Records with the phone's speech filters off, and saves audio as it arrives so an interrupted take can be recovered.
- Writes down notes, loudness and pedal in 16-second segments while you are still playing.
- Calibrates a piano from 17 single keys, or from every key if they turn out to disagree. Then each key is listened for where it really sounds. Without calibration, overall tuning is judged from the music (up to 50 cents either way).
- Opens sound files (M4A, WAV, MP3), such as those made in Voice Memos. On an iPhone, Safari opens the microphone as it does for a video call, which can filter the piano out. The app demands an unfiltered microphone, which seems to have cured it on the one iPhone where it happened, and says what to try when it hears no piano.
- Lets the player fix single notes in the sheet music: pitch, length, beat, hand, adding and deleting, with undo. Everything from a note on can be moved to another beat or bar line, without changing how it sounds.
- Finds beats and bars in unevenly timed playing. The player can correct them, or tap the beat while listening back.
- Recognises 6/8, 9/8 and 12/8 as well as 2/4, 3/4 and 4/4. The time signature can be changed with one tap.
- Writes sheet music for both hands, with key signatures, voices, ties and loudness marks. A change of key gets a new signature. Loudness is judged from the notes and from the level of the recording together, and shown as pp to ff and hairpins. Calibration can measure how loud the piano is from where the phone sits, with three keys played softly, normally and loudly.
- Writes the sustain pedal under the staves. Where the network is unsure of it, as on many digital pianos, whether notes ring on over later ones decides. Arpeggios that pass from hand to hand are shared out, about an octave each, and a staff changes clef while it stays low or high. It follows playback, and saves as PDF or MusicXML.
- Plays back the recording or the written notes, and exports WAV and MIDI (as played, or with bars for notation apps).
- Can write an older recording down again from its audio, after the app has improved.
- Looks at every note a second time before writing it. A small network, trained on simulated playing, tells keys that were struck from keys only ringing on and from echoes an octave up (`src/engine/checker.ts`; rebuilt with `bench/practice.ts` and `bench/train-checker.py`).
- Listens more closely on request: four times, each in another key, and weighs how sure it was each time.
- Offers updates with a button, and never restarts during a recording.
- Works offline after first use.
- Settings: checks for updates and opens the phone test.
- Phone test: measures transcription speed, and scores the app against a simulated piano.

## Not built yet
Swing, and passages without a pulse. Some hesitations are still written as extra time. See `TODO.md`.

## Run
```
npm install
npm run dev        # http://localhost:5173 (the microphone works on localhost or https only)
npm run build      # output in dist/
npm test           # includes a note-for-note check against the original Python model
npm run bench:rhythm -- --errors   # rhythm reading on known pieces
npm run bench:notation             # hands, key and note lengths
npx tsx bench/compound.ts --errors --unseen   # telling 6/8 from other meters, on tunes not used for tuning
npm run bench      # accuracy on simulated phone recordings; see bench/bench.ts for options
```

## Deploy (Cloudflare, free)
A Worker with static assets, set up by `wrangler.jsonc`. In Cloudflare: Workers & Pages → Create → import this repository, with

| Setting | Value |
| --- | --- |
| Project name | `piano-scribe` (must match `wrangler.jsonc`) |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Production branch | `main` |

`public/_headers` sets the two headers browsers require for multi-threaded WebAssembly. A host that cannot set headers (such as GitHub Pages) still works, but on a single thread. Every file is under Cloudflare's 25 MiB limit.

## Layout
- `src/engine` transcription, free of browser code: audio features, note decoding, segment joining
- `src/timing` beats, bars and written rhythm
- `src/notation` hands, key, voices, note lengths and MusicXML
- `src/calibration` tuning and loudness measurement, and piano profiles
- `src/sim` simulated piano, room, phone microphone and loose playing, plus scoring
- `src/app` screens, recording, storage, workers
- `tools` exports and compresses the model (only needed to change it)

## Credits
- Transkun piano transcription model by Yujia Yan, MIT (`public/licenses/transkun.txt`). Trained on the MAESTRO dataset, which is licensed for non-commercial use (CC BY-NC-SA 4.0). A few weights for hearing the pedal were fitted on excerpts of it too: take advice before selling anything built on it.
- Salamander Grand Piano samples by Alexander Holm, from the Tone.js audio collection. Check the current license terms before publishing.
