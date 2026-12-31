import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { tuningOf } from '../calibration/profile';
import { RATE, type Transcription } from '../engine/types';
import { toBarMidi, toMidi, toWav } from '../engine/midi';
import { compare, f1 } from '../sim/score';
import { Player } from './audio';
import { BeatTools, readRhythm } from './beat';
import { NoPiano } from './open';
import { NoteTools, type Edited } from './notes';
import { audioParts, deleteTake, getSetting, getTake, listPianos, loadAudio, saveTake, setSetting, type Take } from './db';
import { finished, job, resume } from './jobs';
import { soundLevel } from '../engine/level';
import { pitchName } from '../notation/key';
import { barOfNote } from './marks';
import { toMusicXml } from '../notation/musicxml';
import { writeScore } from '../notation/score';
import { trueLoudness } from '../notation/dynamics';
import { pressesOf } from '../notation/pedal';
import { LARGE, Sheet, SMALL } from './sheet';
import { drawBars, drawKeyboard, drawNotes, INK, layout, prepare, rangeOf } from './roll';
import { clock, go, Icon, save } from './ui';

const AHEAD = 6;

export function TakeScreen({ id }: { id: string }) {
  const [take, setTake] = useState<Take | null>(), [notesMode, setNotesMode] = useState(false), [playing, setPlaying] = useState(false), [shown, setShown] = useState(0), [problem, setProblem] = useState<string>();
  const [fixing, setFixing] = useState(false), [tab, setTab] = useState<'beat' | 'notes'>('beat'), [picked, setPicked] = useState<number>(), [beatBusy, setBeatBusy] = useState(false), [tapping, setTapping] = useState(false), [tapCount, setTapCount] = useState(0);
  const taps = useRef<number[]>([]), endTaps = useRef<(() => void) | undefined>(undefined);
  const [view, setView] = useState<'sheet' | 'roll'>('sheet'), [zoom, setZoom] = useState(0.62), [making, setMaking] = useState(false), [undo, setUndo] = useState<Pick<Take, 'rhythm' | 'fifths' | 'loud' | 'pedal' | 'result'>[]>([]);
  const menu = useRef<HTMLDialogElement>(null), latest = useRef(take);
  latest.current = take;
  const canvas = useRef<HTMLCanvasElement>(null), player = useRef<Player | undefined>(undefined), pcm = useRef<Int16Array | undefined>(undefined), pos = useRef(0);
  const running = job.value?.takeId === id ? job.value : undefined;

  useEffect(() => { void getTake(id).then((t) => setTake(t ?? null)); }, [id, finished.value]);
  useEffect(() => () => player.current?.close(), []);
  // Listening closely takes minutes, and a phone that falls asleep would stop it.
  const closely = !!take?.closely && take.status !== 'done';
  useEffect(() => {
    if (!closely) return;
    let lock: WakeLockSentinel | undefined, over = false;
    const hold = async () => { try { if (document.visibilityState !== 'visible') return; const l = await navigator.wakeLock?.request('screen'); if (over) void l?.release(); else lock = l; } catch { /* the screen may time out */ } };
    void hold(); document.addEventListener('visibilitychange', hold);
    return () => { over = true; document.removeEventListener('visibilitychange', hold); void lock?.release(); };
  }, [closely]);
  useEffect(() => {
    if (!take || take.status === 'done' || (job.value?.takeId === id && !job.value.error)) return;
    void (async () => {
      let t = take;
      if (t.status === 'recording') { const a = await loadAudio(id); t = { ...t, status: 'recorded', seconds: a.length / RATE }; await saveTake(t); setTake(t); if (!a.length) { setProblem('Nothing was saved before this recording was interrupted.'); return; } }
      await write(t);
    })();
  }, [take?.id, take?.status]);

  useEffect(() => { void getSetting<number>('zoom').then((z) => { if (z) setZoom(z); }); }, []);
  const resize = (z: number) => { const v = Math.min(LARGE, Math.max(SMALL, z)); setZoom(v); void setSetting('zoom', v); };
  /** Applies a correction to the beat, key or notes, and remembers what it replaced. */
  const change = (c: Partial<Pick<Take, 'rhythm' | 'fifths' | 'loud' | 'pedal' | 'result'>>) => {
    // Read the take as it is now: working out the beat can finish after another change.
    const now = latest.current!, t = { ...now, ...c };
    if (now.rhythm) setUndo((u) => [...u, { rhythm: now.rhythm, fifths: now.fifths, loud: now.loud, pedal: now.pedal, result: now.result }]);
    latest.current = t; setTake(t); void saveTake(t);
  };
  // Loudness marks need the level of the recording, which older recordings have not been measured for.
  const measure = take?.status === 'done' && !take.level;
  useEffect(() => {
    if (!measure) return;
    let live = true;
    void audioParts(id).then((parts) => { const now = latest.current; if (!live || !now) return; const t = { ...now, level: soundLevel(parts) }; latest.current = t; setTake(t); return saveTake(t); }).catch(() => { /* the sheet does without marks */ });
    return () => { live = false; };
  }, [measure, id]);
  const work = async (tapped?: number[]) => {
    setBeatBusy(true);
    try {
      const r = await readRhythm(take!.result!.notes, tapped, tapped ? take!.rhythm : undefined);
      if (r) change({ rhythm: r }); else if (tapped) setProblem('There were too few taps to follow.');
    } catch (e) { setProblem((e as Error).message); }
    setBeatBusy(false);
  };
  useEffect(() => { if (take?.status === 'done' && take.result && !take.rhythm) void work(); }, [take?.status]);
  const startTapping = async () => {
    pause(); seek(0); taps.current = []; setTapCount(0); setProblem(undefined); setNotesMode(false); setFixing(false); setTapping(true);
    await play(false);
  };
  const stopTapping = (use: boolean) => {
    const last = Math.max(0, ...take!.result!.notes.map((n) => n.start)), t = taps.current, gap = t.length > 1 ? (t[t.length - 1] - t[0]) / (t.length - 1) : 0;
    pause(); seek(0); setTapping(false); setFixing(true);
    if (!use) return;
    if (t.length < 4 || t[t.length - 1] < last - 5 * gap) setProblem('Your taps stopped before the music did, so the beat was left as it was. Tap through to the end.');
    else void work(t);
  };
  endTaps.current = tapping ? () => stopTapping(true) : undefined;
  const write = async (t: Take) => { const p = t.pianoId ? (await listPianos()).find((x) => x.id === t.pianoId) : undefined; return resume(t, p && tuningOf(p)); };
  /** Starts over from the audio, either once or listening closely. */
  const again = (closely: boolean) => {
    if (!confirm(`${closely ? 'Listen to this recording four times, for fewer mistakes? It takes about four times as long. Keep the app open.' : 'Write this recording down again from its audio?'} Your corrections to it will be replaced.`)) return;
    const { result: _, rhythm: __, fifths: ___, loud: _____, pedal: ______, tuning: ____, ...rest } = take!, t: Take = { ...rest, closely, status: 'recorded' };
    menu.current?.close(); pause(); setNotesMode(false); setFixing(false); setPicked(undefined); setUndo([]); setProblem(undefined);
    void saveTake(t).then(() => setTake(t));
  };
  const result: Transcription | undefined = take?.result ?? running?.result;
  // As it was played: how loud each note was judged from the recording too, and the pedal as the player put it right.
  const sound = useMemo((): Transcription | undefined => {
    if (!result) return undefined;
    const loud = trueLoudness(result.notes, take?.level, take?.touch);
    return { notes: result.notes.map((n, i) => ({ ...n, velocity: Math.round(loud[i]) })), pedals: take?.pedal ? pressesOf(take.pedal, take.seconds) : result.pedals };
  }, [result, take?.level, take?.touch, take?.pedal, take?.seconds]);
  const score = useMemo(() => (take?.truth && take.result ? compare(take.truth, take.result.notes) : undefined), [take]);
  const sheet = useMemo(() => (take?.rhythm && take.result ? writeScore(take.result, take.rhythm, { keys: take.fifths, ...(take.plain ? {} : { loud: take.loud, level: take.level, touch: take.touch }), pedal: take.dry ? [] : take.pedal }) : undefined), [take?.rhythm, take?.result, take?.fifths, take?.loud, take?.level, take?.touch, take?.plain, take?.pedal, take?.dry]);
  const found = useMemo(() => (!fixing || tab !== 'beat' || !sheet ? undefined : take!.fifths === undefined ? sheet.keys : writeScore(take!.result!, take!.rhythm!).keys), [fixing, tab, sheet]);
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
      if (withNotes) await player.current.playNotes(sound!, pos.current);
      else { pcm.current ??= await loadAudio(id); await player.current.playRecording(pcm.current, pos.current); }
      setPlaying(true); setProblem(undefined);
    } catch { setProblem('Playback could not start. Check the connection and try again.'); }
  };
  const keep = (blob: Blob, file: string) => { save(blob, file); menu.current?.close(); };
  const savePdf = async () => {
    setMaking(true); setProblem(undefined);
    try { save(await (await import('./pdf')).toPdf(xml, take!.title), `${name}.pdf`); } catch (e) { console.error(e); setProblem('The PDF could not be made. The MusicXML file can be printed from a notation app instead.'); }
    setMaking(false); menu.current?.close();
  };
  const pause = () => { player.current?.stop(); setPlaying(false); };
  const drag = useRef<{ y: number; t: number; was: boolean } | undefined>(undefined);

  const name = (take?.title ?? '').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'piano';
  if (take === null) return <main class="screen"><header class="bar"><h1>Recording not found</h1></header><button class="btn" onClick={() => go('/')}>Back to recordings</button></main>;
  if (!take) return <main class="screen" />;
  const cents = Math.round((take.tuning ?? running?.tuning)?.cents ?? 0), source = (take.tuning ?? running?.tuning)?.source;
  const status = problem ? <p style="color:var(--bad)" role="alert">{problem}</p>
    : running?.error ? <div class="stack"><p style="color:var(--bad)" role="alert">Writing down stopped: {running.error} Your recording is safe.</p><button class="btn" onClick={() => void write(take)}>Try again</button></div>
    : take.status !== 'done' ? <><p style="margin-bottom:8px">{running?.processed ? take.closely ? `Listening closely: ${Math.min(99, Math.round((100 * running.processed) / Math.max(1, seconds)))}%` : `Writing down: ${clock(running.processed)} of ${clock(seconds)}` : 'Getting ready to write this down…'}</p><div class="meter"><i style={{ transform: `scaleX(${seconds ? Math.min(1, (running?.processed ?? 0) / seconds) : 0})` }} /></div></>
    : undefined;
  const jump = (t: number) => { const was = playing; if (was) pause(); seek(t); if (was) void play(); };
  const hear = (pitch: number) => { player.current ??= new Player(); void player.current.strike(pitch).catch(() => {}); };
  const pick = (i: number) => { const n = result!.notes[i]; if (playing) pause(); setPicked(i); seek(n.start); hear(n.pitch); };
  const edit = (e: Edited) => {
    if (e.notes === result!.notes && e.rhythm === take!.rhythm) return;
    if (playing) pause();
    change({ result: { ...result!, notes: e.notes }, rhythm: e.rhythm }); setPicked(e.picked);
    if (e.picked !== undefined) hear(e.notes[e.picked].pitch);
  };
  const showSheet = sheet && take.rhythm && view === 'sheet' && !tapping;
  return (
    <main class="screen full">
      <header class="bar">
        <button class="icon" aria-label="Back to recordings" style="margin-left:0" onClick={() => go('/')}><Icon name="back" /></button>
        <input class="title" aria-label="Title" value={take.title} onChange={(e) => { const t = { ...take, title: e.currentTarget.value.trim() || take.title }; setTake(t); void saveTake(t); }} />
        <button class="icon" aria-label="Save and more" aria-haspopup="dialog" style="margin-left:0" onClick={() => menu.current?.showModal()}><Icon name="more" /></button>
      </header>
      {status && <div class="status small soft num">{status}</div>}
      {take.status === 'done' && take.result!.notes.length < 3 && !undo.length && <div class="status"><NoPiano filtered={take.filtered} /></div>}
      {showSheet ? <Sheet xml={xml} score={sheet} rhythm={take.rhythm!} zoom={zoom} onZoom={resize} pos={pos} playing={playing} onSeek={jump} picking={fixing && tab === 'notes'} picked={picked} onPick={pick} /> : <div class="stage"
        onPointerDown={(e) => { if (tapping) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, t: pos.current, was: playing }; if (playing) pause(); }}
        onPointerMove={(e) => { const d = drag.current; if (d) seek(d.t + ((e.clientY - d.y) / (e.currentTarget.clientHeight - 96)) * AHEAD); }}
        onPointerUp={() => { if (drag.current?.was) void play(); drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}>
        <canvas ref={canvas} aria-label="Written notes falling onto the keyboard" />
      </div>}
      {tapping ? <div class="under">
        <button class="btn main tap" onPointerDown={() => { if (player.current?.playing) { taps.current.push(player.current.time); setTapCount(taps.current.length); } }}>Tap here on every beat<span class="small num">{tapCount ? `${tapCount} taps` : 'Start with the first beat you feel'}</span></button>
        <button class="btn quiet" onClick={() => stopTapping(false)}>Cancel</button>
      </div> : <div class="deck">
        {fixing && take.rhythm && <section class="fix" aria-label="Fix the music">
          <div class="row head">
            <button class="btn quiet" disabled={!undo.length || beatBusy} onClick={() => { const t = { ...take, ...undo[undo.length - 1] }; if (t.result!.notes.length !== result!.notes.length) setPicked(undefined); setUndo(undo.slice(0, -1)); setTake(t); void saveTake(t); }}>Undo</button>
            <div class="toggle" role="group" aria-label="What to fix"><button aria-pressed={tab === 'beat'} onClick={() => setTab('beat')}>Beat</button><button aria-pressed={tab === 'notes'} disabled={beatBusy} onClick={() => { setTab('notes'); setView('sheet'); }}>Notes</button></div>
            <button class="btn quiet strong" onClick={() => { setFixing(false); setPicked(undefined); }}>Done</button>
          </div>
          {tab === 'beat' ? <BeatTools notes={result!.notes} rhythm={take.rhythm} busy={beatBusy} fifths={take.fifths} found={found!} onKey={(fifths) => change({ fifths })} onChange={(rhythm) => change({ rhythm })} onTap={() => void startTapping()} onAuto={() => void work()} />
            : <NoteTools notes={result!.notes} pedals={result!.pedals} score={sheet!} rhythm={take.rhythm} picked={picked} hand={picked === undefined ? 0 : sheet!.hands[picked]} name={picked === undefined ? '' : pitchName(result!.notes[picked].pitch, barOfNote(sheet!, picked).key)} onPick={pick} onEdit={edit} onKey={(fifths) => change({ fifths })} onLoud={take.plain ? undefined : (loud) => change({ loud })} onPedal={take.dry ? undefined : (pedal) => change({ pedal })} />}
        </section>}
        <div class="transport">
          <button class="go" aria-label={playing ? 'Pause' : 'Play'} onClick={() => (playing ? pause() : void play())}><Icon name={playing ? 'pause' : 'play'} /></button>
          <input type="range" aria-label="Position" min={0} max={Math.max(1, seconds)} step={0.1} value={playing ? shown : pos.current} onInput={(e) => { if (playing) pause(); seek(Number(e.currentTarget.value)); }} />
          <span class="small soft num">{clock(shown)} / {clock(seconds)}</span>
        </div>
        {take.rhythm && !fixing && <div class="tools">
          <div class="toggle" role="group" aria-label="View"><button aria-pressed={view === 'sheet'} onClick={() => setView('sheet')}>Sheet</button><button aria-pressed={view === 'roll'} onClick={() => setView('roll')}>Keys</button></div>
          <div class="toggle" role="group" aria-label="Sound"><button aria-pressed={!notesMode} onClick={() => { setNotesMode(false); if (playing) void play(false); }}>Recording</button><button aria-pressed={notesMode} disabled={!result} onClick={() => { setNotesMode(true); if (playing) void play(true); }}>Written</button></div>
          <button class="btn" onClick={() => setFixing(true)}>Fix</button>
        </div>}
      </div>}
      <dialog class="menu" ref={menu} aria-label="Save and more" onClick={(e) => { if (e.target === e.currentTarget) menu.current?.close(); }}>
        <div class="stack">
          {result && <p class="small soft num">{result.notes.length} notes{take.closely && take.status === 'done' ? ', heard four times' : ''}{Math.abs(cents) >= 3 ? `, corrected for ${Math.abs(cents)} cents ${cents < 0 ? 'flat' : 'sharp'}${source === 'estimated' ? ' (judged from the music)' : ''}` : ''}</p>}
          {score && <p class="small warn">Simulated take: accuracy {f1(score).toFixed(0)}. Missed {score.played - score.correct} of {score.played} notes, added {score.written - score.correct}.</p>}
          {showSheet && <div class="row"><button class="btn" disabled={zoom <= SMALL} onClick={() => resize(zoom / 1.2)}>Smaller music</button><button class="btn" disabled={zoom >= LARGE} onClick={() => resize(zoom * 1.2)}>Larger music</button></div>}
          {sheet && <div class="row"><button class="btn" aria-label={`${take.plain ? 'Show' : 'Hide'} loudness marks`} onClick={() => { const t = { ...take, plain: !take.plain }; setTake(t); void saveTake(t); }}>{take.plain ? 'Show' : 'Hide'} loudness</button>
            <button class="btn" aria-label={`${take.dry ? 'Show' : 'Hide'} pedal marks`} onClick={() => { const t = { ...take, dry: !take.dry }; setTake(t); void saveTake(t); }}>{take.dry ? 'Show' : 'Hide'} pedal</button></div>}
          <button class="btn main" disabled={!sheet || making} onClick={() => void savePdf()}>{making ? 'Making the PDF…' : 'Save sheet music as PDF'}</button>
          <button class="btn" disabled={!sheet} onClick={() => keep(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${name}.musicxml`)}>MusicXML, for notation apps</button>
          <div class="row"><button class="btn" disabled={!take.rhythm} onClick={() => keep(new Blob([toBarMidi(sound!, take.rhythm!, take.title) as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }), `${name} with bars.mid`)}>MIDI with bars</button>
            <button class="btn" disabled={take.status !== 'done'} onClick={() => keep(new Blob([toMidi(sound!, take.title) as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }), `${name}.mid`)}>MIDI as played</button></div>
          <button class="btn" disabled={take.status !== 'done' || beatBusy || making} onClick={() => again(true)}>Listen more closely</button>
          <div class="row"><button class="btn" onClick={() => void loadAudio(id).then((a) => keep(toWav(a, RATE), `${name}.wav`))}>Save audio</button>
            <button class="btn" disabled={take.status !== 'done' || beatBusy || making} onClick={() => again(false)}>Write it again</button></div>
          <div class="row"><button class="btn quiet" style="color:var(--bad)" onClick={() => { if (confirm(`Delete “${take.title}” and its audio?`)) void deleteTake(id).then(() => go('/', true)); }}>Delete recording</button><button class="btn quiet" onClick={() => menu.current?.close()}>Close</button></div>
        </div>
      </dialog>
    </main>
  );
}
