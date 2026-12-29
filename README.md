# Piano Scribe

An installable web app that listens to an acoustic piano through a phone's microphone and writes down the notes. Everything runs on the phone; no audio leaves it.

## Working now
- Records with the phone's speech filters off, and saves audio as it arrives so an interrupted take can be recovered.
- Writes down notes, loudness and pedal in 16-second segments while you are still playing.
- Calibrates a piano from 17 single keys. Without calibration, overall tuning is judged from the music (up to 50 cents either way).
- Plays back the recording or the written notes, and exports MIDI and WAV.
- Works offline after first use.
- Phone test: measures transcription speed, and scores the app against a simulated piano.

## Not built yet
Rhythm, bars and sheet music. The MIDI export keeps the timing exactly as played.

## Run
```
npm install
npm run dev        # http://localhost:5173 (the microphone works on localhost or https only)
npm run build      # output in dist/
npm test           # includes a note-for-note check against the original Python model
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
- `src/calibration` key-by-key tuning measurement and piano profiles
- `src/sim` simulated piano, room, phone microphone and loose playing, plus scoring
- `src/app` screens, recording, storage, workers
- `tools` exports and compresses the model (only needed to change it)

## Credits
- Transkun piano transcription model by Yujia Yan, MIT (`public/licenses/transkun.txt`). Trained on the MAESTRO dataset, which is licensed for non-commercial use (CC BY-NC-SA 4.0): take advice before selling anything built on it.
- Salamander Grand Piano samples by Alexander Holm, from the Tone.js audio collection. Check the current license terms before publishing.
