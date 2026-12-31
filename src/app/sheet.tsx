import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import type { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import { quarterOf, type Score } from '../notation/score';
import type { Rhythm } from '../timing/beats';

interface Box { x: number; y: number; w: number; h: number; /** When the bar starts. */ t: number }
/** Limits on the size of the music. */
export const SMALL = 0.4, LARGE = 1.3;
type Engraver = typeof import('opensheetmusicdisplay');

/** Where each bar was drawn, in pixels. */
function boxes(d: OpenSheetMusicDisplay, starts: number[]): Box[] {
  const unit = 10 * d.zoom;
  return d.GraphicSheet.MeasureList.map((staves, i) => {
    const a = staves[0].PositionAndShape, z = staves[staves.length - 1].PositionAndShape;
    return { x: a.AbsolutePosition.x * unit, y: (a.AbsolutePosition.y - 3) * unit, w: a.Size.width * unit, h: (z.AbsolutePosition.y - a.AbsolutePosition.y + 10) * unit, t: starts[i] };
  });
}

interface Spot { x: number; y: number; note: number }

/** Where each note head was drawn, matched to the note it stands for. A tied note has several. */
function spots(d: OpenSheetMusicDisplay, score: Score): Spot[] {
  const names = new Map<string, number>(), out: Spot[] = [];
  score.bars.forEach((b, i) => b.voices.forEach((v) => v.pieces.forEach((p) => { for (const h of [...p.graces, ...p.heads]) names.set(`${i}|${v.staff}|${p.at}|${h.pitch}`, h.note); })));
  d.GraphicSheet.MeasureList.forEach((staves, bar) => staves.forEach((m, staff) => m.staffEntries.forEach((e) => e.graphicalVoiceEntries.forEach((v) => {
    const at = Math.round(v.parentVoiceEntry.Timestamp.RealValue * 4 * quarterOf(score.compound));
    for (const n of v.notes) {
      const note = n.sourceNote.isRest() ? undefined : names.get(`${bar}|${staff}|${at}|${n.sourceNote.halfTone + 12}`);
      const [stave, k] = (n as unknown as { vfnote: [{ note_heads?: { getAbsoluteX(): number; y: number; getWidth(): number }[] }, number] }).vfnote ?? [], head = stave?.note_heads?.[k];
      if (note !== undefined && head) out.push({ x: (head.getAbsoluteX() + head.getWidth() / 2) * d.zoom, y: head.y * d.zoom, note });
    }
  }))));
  return out;
}

const place = (m: HTMLElement) => new DOMMatrix(getComputedStyle(m).transform).m42;

/** Sheet music that follows playback. Touching a bar moves playback there, or selects a note while notes are being fixed. */
export function Sheet({ xml, score, rhythm, zoom, onZoom, pos, playing, onSeek, picking, picked, onPick }: { picking: boolean; picked?: number; onPick(note: number): void; xml: string; score: Score; rhythm: Rhythm; zoom: number; onZoom(z: number): void; pos: RefObject<number>; playing: boolean; onSeek(t: number): void }) {
  const page = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), mark = useRef<HTMLDivElement>(null), bars = useRef<Box[]>([]), lib = useRef<Engraver | undefined>(undefined);
  const pinch = useRef<{ from: number; scale: number } | undefined>(undefined);
  const drawn = useRef<{ spots: Spot[]; count: number }>({ spots: [], count: 0 }), [version, setVersion] = useState(0);
  const [state, setState] = useState<'busy' | 'ready' | 'failed'>('busy'), [width, setWidth] = useState(0);

  useEffect(() => {
    const o = new ResizeObserver(([e]) => {
      setWidth(Math.round(e.contentRect.width));
      // Opening the beat panel makes this shorter: keep the current bar in sight.
      const s = scroll.current, m = mark.current;
      if (s && m && (m.offsetHeight ? place(m) + m.offsetHeight > s.scrollTop + s.clientHeight || place(m) < s.scrollTop : false)) s.scrollTop = Math.max(0, place(m) - 12);
    });
    o.observe(scroll.current!);
    return () => o.disconnect();
  }, []);
  // Two fingers change the size. The page is stretched while they move and engraved again when they lift.
  useEffect(() => {
    const s = scroll.current!, apart = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const start = (e: TouchEvent) => { if (e.touches.length === 2) pinch.current = { from: apart(e), scale: 1 }; };
    const move = (e: TouchEvent) => {
      const p = pinch.current;
      if (!p || e.touches.length !== 2) return;
      e.preventDefault();
      p.scale = Math.min(LARGE / zoom, Math.max(SMALL / zoom, apart(e) / p.from));
      page.current!.style.cssText = `transform-origin:0 ${s.scrollTop}px;transform:scale(${p.scale})`;
    };
    const end = () => { const p = pinch.current; pinch.current = undefined; if (!p) return; if (Math.abs(p.scale - 1) > 0.04) onZoom(zoom * p.scale); else page.current!.style.cssText = ''; };
    s.addEventListener('touchstart', start, { passive: true }); s.addEventListener('touchmove', move, { passive: false }); s.addEventListener('touchend', end); s.addEventListener('touchcancel', end);
    return () => { s.removeEventListener('touchstart', start); s.removeEventListener('touchmove', move); s.removeEventListener('touchend', end); s.removeEventListener('touchcancel', end); };
  }, [zoom, onZoom]);
  useEffect(() => {
    if (!width) return;
    let live = true;
    void (async () => {
      try {
        lib.current ??= await import('opensheetmusicdisplay');
        // Let the screen paint first: a long piece takes a moment to engrave. It also gathers quick taps into one.
        await new Promise((ok) => setTimeout(ok, bars.current.length ? 160 : 30));
        if (!live) return;
        const el = document.createElement('div');
        el.style.cssText = `width:${width}px;position:absolute;visibility:hidden`;
        document.body.append(el);
        try {
          const d = new lib.current.OpenSheetMusicDisplay(el, { autoResize: false, backend: 'svg', drawTitle: false, drawPartNames: false, drawingParameters: 'compacttight' });
          // Room for the pedal line under the last staff.
          d.EngravingRules.PageBottomMargin = 3;
          await d.load(xml);
          d.zoom = zoom; d.render();
          // The player may have left the piece in the meantime.
          if (!live || !scroll.current || !page.current) return;
          // Stay at the same moment in the music, wherever it is now drawn: the current bar if it was in view, else the top line.
          const s = scroll.current, old = bars.current, seen = old.filter((b) => b.y + b.h / 2 > s.scrollTop && b.y + b.h / 2 < s.scrollTop + s.clientHeight);
          const now = pos.current ?? 0, playingBar = [...seen].reverse().find((b) => b.t <= now + 0.03), keep = playingBar && playingBar === [...old].reverse().find((b) => b.t <= now + 0.03) ? playingBar : seen[0];
          bars.current = boxes(d, score.bars.map((b) => rhythm.beats[b.beat] ?? 0)); drawn.current = { spots: spots(d, score), count: score.hands.length }; el.style.cssText = '';
          page.current.style.cssText = ''; page.current.replaceChildren(el);
          const again = keep && [...bars.current].reverse().find((b) => b.t <= keep.t + 0.03);
          if (again) s.scrollTop = Math.max(0, again.y - Math.max(12, Math.min(keep.y - s.scrollTop, s.clientHeight - again.h - 12)));
        } finally { if (el.parentElement === document.body) el.remove(); }
        setState('ready'); setVersion((v) => v + 1);
      } catch (e) { console.error(e); if (live) setState('failed'); }
    })();
    return () => { live = false; };
  }, [xml, width, zoom]);
  // After adding or deleting, the old drawing no longer matches the notes until it is redrawn.
  const rings = useMemo(() => (picking && picked !== undefined && drawn.current.count === score.hands.length ? drawn.current.spots.filter((s) => s.note === picked) : []), [picking, picked, version, score]);
  useEffect(() => {
    const s = scroll.current, r = rings[0];
    // Only when it is out of sight: a note just touched must not move away from the finger.
    if (s && r && (r.y < s.scrollTop || r.y > s.scrollTop + s.clientHeight)) s.scrollTo({ top: Math.max(0, r.y - s.clientHeight / 2) });
  }, [rings]);

  useEffect(() => {
    let raf = 0, shown = -1;
    const follow = () => {
      raf = requestAnimationFrame(follow);
      const t = pos.current ?? 0;
      let i = score.bars.length - 1;
      while (i > 0 && (rhythm.beats[score.bars[i].beat] ?? Infinity) > t + 0.03) i--;
      const b = bars.current[i], m = mark.current, s = scroll.current;
      if (!b || !m || !s) return;
      m.style.transform = `translate(${b.x}px, ${b.y}px)`; m.style.width = `${b.w}px`; m.style.height = `${b.h}px`;
      if (i !== shown && playing && (b.y < s.scrollTop || b.y + b.h > s.scrollTop + s.clientHeight)) s.scrollTo({ top: Math.max(0, b.y - 12), behavior: 'smooth' });
      shown = i;
    };
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, [score, rhythm, playing]);

  return (
    <div class="sheet" ref={scroll} aria-label="Sheet music" onClick={(e) => {
      const r = page.current!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (picking) {
        if (drawn.current.count !== score.hands.length) return;
        // The nearest note within a fingertip.
        const near = drawn.current.spots.map((q) => ({ q, far: Math.hypot(q.x - x, q.y - y) })).filter((q) => q.far < 28).sort((a, b) => a.far - b.far)[0];
        if (near) onPick(near.q.note);
        return;
      }
      const i = bars.current.findIndex((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
      if (i >= 0) onSeek(Math.max(0, rhythm.beats[score.bars[i].beat]));
    }}>
      {state === 'ready' && <div class="mark" ref={mark} />}
      <div ref={page} class="page" />
      {rings.map((r, i) => <i key={i} class="ring" style={{ left: `${r.x}px`, top: `${r.y}px`, width: `${Math.max(20, 26 * zoom)}px`, height: `${Math.max(20, 26 * zoom)}px` }} />)}
      {state === 'busy' && <p class="wait">Setting the music…</p>}
      {state === 'failed' && <p class="wait" role="alert">The sheet music could not be drawn. The piano roll still works, and you can save the MIDI file.</p>}
    </div>
  );
}
