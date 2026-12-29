import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import type { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import type { Score } from '../notation/score';
import type { Rhythm } from '../timing/beats';

interface Box { x: number; y: number; w: number; h: number }
type Engraver = typeof import('opensheetmusicdisplay');

/** Where each bar was drawn, in pixels. */
function boxes(d: OpenSheetMusicDisplay): Box[] {
  const unit = 10 * d.zoom;
  return d.GraphicSheet.MeasureList.map((staves) => {
    const a = staves[0].PositionAndShape, z = staves[staves.length - 1].PositionAndShape;
    return { x: a.AbsolutePosition.x * unit, y: (a.AbsolutePosition.y - 3) * unit, w: a.Size.width * unit, h: (z.AbsolutePosition.y - a.AbsolutePosition.y + 10) * unit };
  });
}

/** Sheet music that follows playback. Touching a bar moves playback there. */
export function Sheet({ xml, score, rhythm, zoom, pos, playing, onSeek }: { xml: string; score: Score; rhythm: Rhythm; zoom: number; pos: RefObject<number>; playing: boolean; onSeek(t: number): void }) {
  const page = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), mark = useRef<HTMLDivElement>(null), bars = useRef<Box[]>([]), lib = useRef<Engraver | undefined>(undefined);
  const [state, setState] = useState<'busy' | 'ready' | 'failed'>('busy'), [width, setWidth] = useState(0);

  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    o.observe(scroll.current!);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!width) return;
    let live = true;
    void (async () => {
      try {
        lib.current ??= await import('opensheetmusicdisplay');
        // Let the screen paint first: a long piece takes a moment to engrave.
        await new Promise((ok) => setTimeout(ok, 30));
        if (!live) return;
        const el = document.createElement('div');
        el.style.cssText = `width:${width}px;position:absolute;visibility:hidden`;
        document.body.append(el);
        try {
          const d = new lib.current.OpenSheetMusicDisplay(el, { autoResize: false, backend: 'svg', drawTitle: false, drawPartNames: false, drawingParameters: 'compacttight' });
          await d.load(xml);
          d.zoom = zoom; d.render();
          if (!live) return;
          bars.current = boxes(d); el.style.cssText = '';
          page.current!.replaceChildren(el);
        } finally { if (el.parentElement === document.body) el.remove(); }
        setState('ready');
      } catch (e) { console.error(e); if (live) setState('failed'); }
    })();
    return () => { live = false; };
  }, [xml, width, zoom]);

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
      const i = bars.current.findIndex((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
      if (i >= 0) onSeek(Math.max(0, rhythm.beats[score.bars[i].beat]));
    }}>
      {state === 'ready' && <div class="mark" ref={mark} />}
      <div ref={page} class="page" />
      {state === 'busy' && <p class="wait">Setting the music…</p>}
      {state === 'failed' && <p class="wait" role="alert">The sheet music could not be drawn. The piano roll still works, and you can save the MIDI file.</p>}
    </div>
  );
}
