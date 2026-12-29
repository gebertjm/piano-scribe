import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { RATE, type Transcription } from '../engine/types';
import { toBarMidi, toMidi, toWav } from '../engine/midi';
import type { Rhythm } from '../timing/beats';
import { compare, f1 } from '../sim/score';
import { Player } from './audio';
import { BeatPanel, readRhythm } from './beat';
import { deleteTake, getTake, listPianos, loadAudio, saveTake, type Take } from './db';
import { finished, job, resume } from './jobs';
import { findKey } from '../notation/key';
import { toMusicXml } from '../notation/musicxml';
import { writeScore } from '../notation/score';
import { Sheet } from './sheet';
import { drawBars, drawKeyboard, drawNotes, INK, layout, prepare, rangeOf } from './roll';
import { clock, go, Icon, save } from './ui';

const AHEAD = 6;

export function TakeScreen({ id }: { id: string }) {
  const [take, setTake] = useState<Take | null>(), [notesMode, setNotesMode] = useState(false), [playing, setPlaying] = useState(false), [menu, setMenu] = useState(false), [shown, setShown] = useState(0), [problem, setProblem] = useState<string>();
  const [beatOpen, setBeatOpen] = useState(false), [beatBusy, setBeatBusy] = useState(false), [tapping, setTapping] = useState(false), [tapCount, setTapCount] = useState(0);
  const taps = useRef<number[]>([]), endTaps = useRef<(() => void) | undefined>(undefined);
  const [view, setView] = useState<'sheet' | 'roll'>('sheet'), [zoom, setZoom] = useState(0.62), [making, setMaking] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null), player = useRef<Player | undefined>(undefined), pcm = useRef<Int16Array | undefined>(undefined), pos = useRef(0);
  const running = job.value?.takeId === id ? job.value : undefined;

  useEffect(() => { void getTake(id).then((t) => setTake(t ?? null)); }, [id, finished.value]);
  useEffect(() => () => player.current?.close(), []);
  useEffect(() => {
    if (!take || take.status === 'done' || (job.value?.takeId === id && !job.value.error)) return;
    void (async () => {
      let t = take;
      if (t.status === 'recording') { const a = await loadAudio(id); t = { ...t, status: 'recorded', seconds: a.length / RATE }; await saveTake(t); setTake(t); if (!a.length) { setProblem('Nothing was saved before this recording was interrupted.'); return; } }
      await write(t);
    })();
  }, [take?.id, take?.status]);

  const setRhythm = (rhythm: Rhythm) => { const t = { ...take!, rhythm }; setTake(t); void saveTake(t); };
  const work = async (tapped?: number[]) => {
    setBeatBusy(true);
    try {
      const r = await readRhythm(take!.result!.notes, tapped, tapped ? take!.rhythm?.beatsPerBar : undefined);
      if (r) setRhythm(r); else if (tapped) setProblem('There were too few taps to follow.');
    } catch (e) { setProblem((e as Error).message); }
    setBeatBusy(false);
  };
  useEffect(() => { if (take?.status === 'done' && take.result && !take.rhythm) void work(); }, [take?.status]);
  const startTapping = async () => {
    pause(); seek(0); taps.current = []; setTapCount(0); setProblem(undefined); setNotesMode(false); setBeatOpen(false); setTapping(true);
    await play(false);
  };
  const stopTapping = (use: boolean) => {
    const last = take!.result!.notes[take!.result!.notes.length - 1]?.start ?? 0, t = taps.current, gap = t.length > 1 ? (t[t.length - 1] - t[0]) / (t.length - 1) : 0;
    pause(); seek(0); setTapping(false); setBeatOpen(true);
    if (!use) return;
    if (t.length < 4 || t[t.length - 1] < last - 5 * gap) setProblem('Your taps stopped before the music did, so the beat was left as it was. Tap through to the end.');
    else void work(t);
  };
  endTaps.current = tapping ? () => stopTapping(true) : undefined;
  const write = async (t: Take) => resume(t, t.pianoId ? (await listPianos()).find((p) => p.id === t.pianoId)?.offset : undefined);
  const result: Transcription | undefined = take?.result ?? running?.result;
  const score = useMemo(() => (take?.truth && take.result ? compare(take.truth, take.result.notes) : undefined), [take]);
  const sheet = useMemo(() => (take?.rhythm && take.result ? writeScore(take.result, take.rhythm, take.fifths) : undefined), [take?.rhythm, take?.result, take?.fifths]);
  const xml = useMemo(() => (sheet ? toMusicXml(sheet, take!.title) : ''), [sheet, take?.title]);
  const missed = useMemo(() => (take?.truth && take.result ? take.truth.filter((p) => !take.result!.notes.some((n) => n.pitch === p.pitch && Math.abs(n.start - p.start) < 0.06)) : undefined), [take]);
  const seconds = take?.seconds ?? 0;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current, p = player.current;
      if (p?.playing) {
        pos.current = Math.max(0, p.time);
        if (pos.current >= seconds) { p.stop(); pos.current = 0; setPlaying(false); endTaps.current?.(); }
        setShown(Math.floor(pos.current));
      }
      // The clock above also drives the sheet music, which has no canvas.
      if (!c) return;
      const { g, w, h } = prepare(c), t = pos.current, kh = 96, height = h - kh;
      g.clearRect(0, 0, w, h);
      const notes = result?.notes ?? [], keys = layout(...rangeOf(notes), w);
      if (take?.rhythm) drawBars(g, take.rhythm, { yOf: (s) => height - ((s - t) / AHEAD) * height, from: t, to: t + AHEAD, width: w, height });
      drawNotes(g, { notes, pedals: result?.pedals ?? [], missed, keys, yOf: (s) => height - ((s - t) / AHEAD) * height, from: t, to: t + AHEAD, width: w, height });
      const on = new Map<number, number>();
      for (const n of notes) if (n.start <= t && n.end > t) on.set(n.pitch, 0.5 + Math.min(0.5, n.velocity / 160));
      drawKeyboard(g, keys, height, kh, w, (m) => on.get(m) ?? 0);
      if (seconds) { g.fillStyle = INK.brass; g.fillRect(0, 0, (t / seconds) * w, 2); }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [result, missed, seconds, take?.rhythm]);

  const seek = (t: number) => { pos.current = Math.min(Math.max(0, t), Math.max(0, seconds - 0.05)); setShown(Math.floor(pos.current)); };
  const play = async (withNotes = notesMode) => {
    try {
      player.current ??= new Player();
      if (withNotes) await player.current.playNotes(result!, pos.current);
      else { pcm.current ??= await loadAudio(id); await player.current.playRecording(pcm.current, pos.current); }
      setPlaying(true); setProblem(undefined);
    } catch { setProblem('Playback could not start. Check the connection and try again.'); }
  };
  const savePdf = async () => {
    setMaking(true); setProblem(undefined);
    try { save(await (await import('./pdf')).toPdf(xml, take!.title), `${name}.pdf`); } catch (e) { console.error(e); setProblem('The PDF could not be made. The MusicXML file can be printed from a notation app instead.'); }
    setMaking(false);
  };
  const pause = () => { player.current?.stop(); setPlaying(false); };
  const drag = useRef<{ y: number; t: number; was: boolean } | undefined>(undefined);

  const name = (take?.title ?? '').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'piano';
  if (take === null) return <main class="screen"><header class="bar"><h1>Recording not found</h1></header><button class="btn" onClick={() => go('/')}>Back to recordings</button></main>;
  if (!take) return <main class="screen" />;
  const cents = Math.round((take.tuning ?? running?.tuning)?.cents ?? 0), source = (take.tuning ?? running?.tuning)?.source;
  return (
    <main class="screen full">
      <header class="bar">
        <button class="icon" aria-label="Back to recordings" style="margin-left:0" onClick={() => go('/')}><Icon name="back" /></button>
        <input class="title" aria-label="Title" value={take.title} onChange={(e) => { const t = { ...take, title: e.currentTarget.value.trim() || take.title }; setTake(t); void saveTake(t); }} />
        <button class="icon" aria-label="More" aria-expanded={menu} style="margin-left:0" onClick={() => { setMenu(!menu); setBeatOpen(false); }}><Icon name="more" /></button>
      </header>
      <div class="small soft num" style="padding:0 20px 12px">
        {problem ? <p style="color:var(--bad)" role="alert">{problem}</p>
          : running?.error ? <div class="stack"><p style="color:var(--bad)" role="alert">Writing down stopped: {running.error} Your recording is safe.</p><button class="btn" onClick={() => void write(take)}>Try again</button></div>
          : take.status !== 'done' ? <><p style="margin-bottom:8px">{running?.processed ? `Writing down: ${clock(running.processed)} of ${clock(seconds)}` : 'Getting ready to write this down…'}</p><div class="meter"><i style={{ transform: `scaleX(${seconds ? Math.min(1, (running?.processed ?? 0) / seconds) : 0})` }} /></div></>
          : <p>{result!.notes.length} notes{Math.abs(cents) >= 3 ? `, corrected for ${Math.abs(cents)} cents ${cents < 0 ? 'flat' : 'sharp'}${source === 'estimated' ? ' (judged from the music)' : ''}` : ''}</p>}
        {score && <p class="warn">Simulated take: accuracy {f1(score).toFixed(0)}. Missed {score.played - score.correct} of {score.played} notes, added {score.written - score.correct}.</p>}
      </div>
      {beatOpen && take.rhythm && <BeatPanel rhythm={take.rhythm} busy={beatBusy} fifths={take.fifths} found={findKey(result!.notes).fifths} onKey={(fifths) => { const t = { ...take, fifths }; setTake(t); void saveTake(t); }} onChange={setRhythm} onTap={() => void startTapping()} onAuto={() => void work()} onClose={() => setBeatOpen(false)} />}
      {menu && <div class="under" style="background:var(--panel)">
        <button class="btn main" disabled={!sheet || making} onClick={() => void savePdf()}>{making ? 'Making the PDF…' : 'Save sheet music as PDF'}</button>
        <button class="btn" disabled={!sheet} onClick={() => save(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${name}.musicxml`)}>Save MusicXML, to edit in a notation app</button>
        <button class="btn" disabled={!take.rhythm} onClick={() => save(new Blob([toBarMidi(result!, take.rhythm!, take.title) as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }), `${name} with bars.mid`)}>Save MIDI with bars</button>
        <button class="btn" disabled={take.status !== 'done'} onClick={() => save(new Blob([toMidi(result!, take.title) as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }), `${name}.mid`)}>Save MIDI exactly as played</button>
        <button class="btn" onClick={() => void loadAudio(id).then((a) => save(toWav(a, RATE), `${name}.wav`))}>Save audio (WAV)</button>
        <button class="btn quiet" onClick={() => { if (confirm(`Delete “${take.title}” and its audio?`)) void deleteTake(id).then(() => go('/', true)); }}>Delete recording</button>
      </div>}
      {sheet && take.rhythm && view === 'sheet' && !tapping ? <Sheet xml={xml} score={sheet} rhythm={take.rhythm} zoom={zoom} pos={pos} playing={playing} onSeek={(t) => { const was = playing; if (was) pause(); seek(t); if (was) void play(); }} /> : <div class="stage"
        onPointerDown={(e) => { if (tapping) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, t: pos.current, was: playing }; if (playing) pause(); }}
        onPointerMove={(e) => { const d = drag.current; if (d) seek(d.t + ((e.clientY - d.y) / (e.currentTarget.clientHeight - 96)) * AHEAD); }}
        onPointerUp={() => { if (drag.current?.was) void play(); drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}>
        <canvas ref={canvas} aria-label="Written notes falling onto the keyboard" />
      </div>}
      {tapping ? <div class="under">
        <button class="btn main tap" onPointerDown={() => { if (player.current?.playing) { taps.current.push(player.current.time); setTapCount(taps.current.length); } }}>Tap here on every beat<span class="small num">{tapCount ? `${tapCount} taps` : 'Start with the first beat you feel'}</span></button>
        <button class="btn quiet" onClick={() => stopTapping(false)}>Cancel</button>
      </div> : <div class="under">
        {take.rhythm && !beatOpen && !menu && <div class="row tools">
          <div class="toggle" role="group" aria-label="View"><button aria-pressed={view === 'sheet'} onClick={() => setView('sheet')}>Sheet</button><button aria-pressed={view === 'roll'} onClick={() => setView('roll')}>Keys</button></div>
          {view === 'sheet' && <><button class="btn size" aria-label="Smaller music" disabled={zoom < 0.45} onClick={() => setZoom(zoom / 1.2)}>−</button><button class="btn size" aria-label="Larger music" disabled={zoom > 1.2} onClick={() => setZoom(zoom * 1.2)}>+</button></>}
          <button class="btn" onClick={() => setBeatOpen(true)}>Fix the beat</button>
        </div>}
        <input type="range" aria-label="Position" min={0} max={Math.max(1, seconds)} step={0.1} value={playing ? shown : pos.current} onInput={(e) => { const was = playing; if (was) pause(); seek(Number(e.currentTarget.value)); }} />
        {!beatOpen && <div class="toggle"><button aria-pressed={!notesMode} onClick={() => { setNotesMode(false); if (playing) void play(false); }}>Your recording</button><button aria-pressed={notesMode} disabled={!result} onClick={() => { setNotesMode(true); if (playing) void play(true); }}>Written notes</button></div>}
        <button class="btn main num" onClick={() => (playing ? pause() : void play())}>{playing ? 'Pause' : 'Play'} · {clock(shown)} / {clock(seconds)}</button>
      </div>}
    </main>
  );
}
