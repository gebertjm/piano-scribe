import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { RATE, type Transcription } from '../engine/types';
import { toMidi, toWav } from '../engine/midi';
import { compare, f1 } from '../sim/score';
import { Player } from './audio';
import { deleteTake, getTake, listPianos, loadAudio, saveTake, type Take } from './db';
import { finished, job, resume } from './jobs';
import { drawKeyboard, drawNotes, INK, layout, prepare, rangeOf } from './roll';
import { clock, go, Icon, save } from './ui';

const AHEAD = 6;

export function TakeScreen({ id }: { id: string }) {
  const [take, setTake] = useState<Take | null>(), [notesMode, setNotesMode] = useState(false), [playing, setPlaying] = useState(false), [menu, setMenu] = useState(false), [shown, setShown] = useState(0), [problem, setProblem] = useState<string>();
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

  const write = async (t: Take) => resume(t, t.pianoId ? (await listPianos()).find((p) => p.id === t.pianoId)?.offset : undefined);
  const result: Transcription | undefined = take?.result ?? running?.result;
  const score = useMemo(() => (take?.truth && take.result ? compare(take.truth, take.result.notes) : undefined), [take]);
  const missed = useMemo(() => (take?.truth && take.result ? take.truth.filter((p) => !take.result!.notes.some((n) => n.pitch === p.pitch && Math.abs(n.start - p.start) < 0.06)) : undefined), [take]);
  const seconds = take?.seconds ?? 0;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current, p = player.current;
      if (!c) return;
      if (p?.playing) {
        pos.current = Math.max(0, p.time);
        if (pos.current >= seconds) { p.stop(); pos.current = 0; setPlaying(false); }
        setShown(Math.floor(pos.current));
      }
      const { g, w, h } = prepare(c), t = pos.current, kh = 96, height = h - kh;
      g.clearRect(0, 0, w, h);
      const notes = result?.notes ?? [], keys = layout(...rangeOf(notes), w);
      drawNotes(g, { notes, pedals: result?.pedals ?? [], missed, keys, yOf: (s) => height - ((s - t) / AHEAD) * height, from: t, to: t + AHEAD, width: w, height });
      const on = new Map<number, number>();
      for (const n of notes) if (n.start <= t && n.end > t) on.set(n.pitch, 0.5 + Math.min(0.5, n.velocity / 160));
      drawKeyboard(g, keys, height, kh, w, (m) => on.get(m) ?? 0);
      if (seconds) { g.fillStyle = INK.brass; g.fillRect(0, 0, (t / seconds) * w, 2); }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [result, missed, seconds]);

  const seek = (t: number) => { pos.current = Math.min(Math.max(0, t), Math.max(0, seconds - 0.05)); setShown(Math.floor(pos.current)); };
  const play = async (withNotes = notesMode) => {
    try {
      player.current ??= new Player();
      if (withNotes) await player.current.playNotes(result!, pos.current);
      else { pcm.current ??= await loadAudio(id); await player.current.playRecording(pcm.current, pos.current); }
      setPlaying(true); setProblem(undefined);
    } catch { setProblem('Playback could not start. Check the connection and try again.'); }
  };
  const pause = () => { player.current?.stop(); setPlaying(false); };
  const drag = useRef<{ y: number; t: number; was: boolean } | undefined>(undefined);

  if (take === null) return <main class="screen"><header class="bar"><h1>Recording not found</h1></header><button class="btn" onClick={() => go('/')}>Back to recordings</button></main>;
  if (!take) return <main class="screen" />;
  const name = take.title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'piano';
  const cents = Math.round((take.tuning ?? running?.tuning)?.cents ?? 0), source = (take.tuning ?? running?.tuning)?.source;
  return (
    <main class="screen full">
      <header class="bar">
        <button class="icon" aria-label="Back to recordings" style="margin-left:0" onClick={() => go('/')}><Icon name="back" /></button>
        <input class="title" aria-label="Title" value={take.title} onChange={(e) => { const t = { ...take, title: e.currentTarget.value.trim() || take.title }; setTake(t); void saveTake(t); }} />
        <button class="icon" aria-label="More" aria-expanded={menu} style="margin-left:0" onClick={() => setMenu(!menu)}><Icon name="more" /></button>
      </header>
      <div class="small soft num" style="padding:0 20px 12px">
        {problem ? <p style="color:var(--bad)" role="alert">{problem}</p>
          : running?.error ? <div class="stack"><p style="color:var(--bad)" role="alert">Writing down stopped: {running.error} Your recording is safe.</p><button class="btn" onClick={() => void write(take)}>Try again</button></div>
          : take.status !== 'done' ? <><p style="margin-bottom:8px">{running?.processed ? `Writing down: ${clock(running.processed)} of ${clock(seconds)}` : 'Getting ready to write this down…'}</p><div class="meter"><i style={{ transform: `scaleX(${seconds ? Math.min(1, (running?.processed ?? 0) / seconds) : 0})` }} /></div></>
          : <p>{result!.notes.length} notes{Math.abs(cents) >= 3 ? `, corrected for ${Math.abs(cents)} cents ${cents < 0 ? 'flat' : 'sharp'}${source === 'estimated' ? ' (judged from the music)' : ''}` : ''}</p>}
        {score && <p class="warn">Simulated take: accuracy {f1(score).toFixed(0)}. Missed {score.played - score.correct} of {score.played} notes, added {score.written - score.correct}.</p>}
      </div>
      {menu && <div class="under" style="background:var(--panel)">
        <button class="btn" disabled={take.status !== 'done'} onClick={() => save(new Blob([toMidi(result!, take.title) as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }), `${name}.mid`)}>Save MIDI file</button>
        <button class="btn" onClick={() => void loadAudio(id).then((a) => save(toWav(a, RATE), `${name}.wav`))}>Save audio (WAV)</button>
        <button class="btn quiet" onClick={() => { if (confirm(`Delete “${take.title}” and its audio?`)) void deleteTake(id).then(() => go('/', true)); }}>Delete recording</button>
      </div>}
      <div class="stage"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, t: pos.current, was: playing }; if (playing) pause(); }}
        onPointerMove={(e) => { const d = drag.current; if (d) seek(d.t + ((e.clientY - d.y) / (e.currentTarget.clientHeight - 96)) * AHEAD); }}
        onPointerUp={() => { if (drag.current?.was) void play(); drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}>
        <canvas ref={canvas} aria-label="Written notes falling onto the keyboard" />
      </div>
      <div class="under">
        <input type="range" aria-label="Position" min={0} max={Math.max(1, seconds)} step={0.1} value={playing ? shown : pos.current} onInput={(e) => { const was = playing; if (was) pause(); seek(Number(e.currentTarget.value)); }} />
        <div class="toggle"><button aria-pressed={!notesMode} onClick={() => { setNotesMode(false); if (playing) void play(false); }}>Your recording</button><button aria-pressed={notesMode} disabled={!result} onClick={() => { setNotesMode(true); if (playing) void play(true); }}>Written notes</button></div>
        <button class="btn main num" onClick={() => (playing ? pause() : void play())}>{playing ? 'Pause' : 'Play'} · {clock(shown)} / {clock(seconds)}</button>
      </div>
    </main>
  );
}
