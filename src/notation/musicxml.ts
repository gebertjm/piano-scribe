import { LEVELS } from './dynamics';
import { BEAT, quarterOf, type Bar, type Piece, type Cue, type Score, type Voice } from './score';

const TYPES: Record<number, [type: string, dots: number, flags: number]> = {
  96: ['whole', 0, 0], 72: ['half', 1, 0], 48: ['half', 0, 0], 36: ['quarter', 1, 0], 24: ['quarter', 0, 0], 18: ['eighth', 1, 1], 12: ['eighth', 0, 1], 9: ['16th', 1, 2], 6: ['16th', 0, 2], 3: ['32nd', 0, 3],
  16: ['quarter', 0, 0], 8: ['eighth', 0, 1], 4: ['16th', 0, 2],
};
/** In 6/8, where a beat is a dotted quarter. Nothing needs a triplet sign. */
const COMPOUND: typeof TYPES = {
  96: ['whole', 1, 0], 48: ['half', 1, 0], 24: ['quarter', 1, 0], 16: ['quarter', 0, 0], 12: ['eighth', 1, 1], 8: ['eighth', 0, 1], 6: ['16th', 1, 2], 4: ['16th', 0, 2], 2: ['32nd', 0, 3],
};
const triplet = (d: number): boolean => d % 3 !== 0;
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[^\t\n\r\u0020-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
const pitchXml = (h: { step: string; alter: number; octave: number }): string => `<pitch><step>${h.step}</step>${h.alter ? `<alter>${h.alter}</alter>` : ''}<octave>${h.octave}</octave></pitch>`;

/** Runs of pieces that belong together, within one beat (or half a beat for sixteenth triplets). */
function groups(pieces: Piece[], want: (p: Piece) => boolean, halves: boolean): number[][] {
  const out: number[][] = [];
  let key = -1;
  pieces.forEach((p, i) => {
    if (!want(p)) { key = -1; return; }
    const beat = Math.floor(p.at / BEAT), split = halves && pieces.some((q) => q.length === 4 && Math.floor(q.at / BEAT) === beat) && pieces.some((q) => q.at === beat * BEAT + 12);
    const k = beat * 2 + (split && p.at % BEAT >= 12 ? 1 : 0);
    if (k === key) out[out.length - 1].push(i); else out.push([i]);
    key = k;
  });
  return out;
}

/** Loudness marks go between the staves, pedal marks under both. */
const cueXml = (c: Cue): string => c.pedal ? `<direction placement="below"><direction-type><pedal type="${c.pedal}" line="yes" sign="no"/></direction-type><staff>2</staff></direction>` : `<direction placement="below"><direction-type>${c.level !== undefined ? `<dynamics><${LEVELS[c.level]}/></dynamics>` : `<wedge type="${c.stop ? 'stop' : c.swell === 1 ? 'crescendo' : 'diminuendo'}" number="1"/>`}</direction-type><staff>1</staff></direction>`;

function voiceXml(v: Voice, bar: Bar, two: boolean, compound: boolean, cues: Map<number, string>): string {
  const { pieces } = v, TYPE = compound ? COMPOUND : TYPES, tuplet = new Map<number, string>(), beams = new Map<number, string>();
  for (const g of groups(pieces, (p) => !compound && triplet(p.length), true)) {
    tuplet.set(g[0], '<tuplet type="start" number="1" bracket="yes"/>');
    const end = g[g.length - 1];
    tuplet.set(end, (end === g[0] ? tuplet.get(end)! : '') + '<tuplet type="stop" number="1"/>');
  }
  for (const g of groups(pieces, (p) => p.heads.length > 0 && TYPE[p.length][2] > 0, false)) {
    if (g.length < 2) continue;
    const flags = g.map((i) => TYPE[pieces[i].length][2]);
    g.forEach((i, k) => {
      let s = '';
      for (let level = 1; level <= flags[k]; level++) {
        const left = k > 0 && flags[k - 1] >= level, right = k + 1 < g.length && flags[k + 1] >= level;
        s += `<beam number="${level}">${left && right ? 'continue' : right ? 'begin' : left ? 'end' : k + 1 < g.length ? 'forward hook' : 'backward hook'}</beam>`;
      }
      beams.set(i, s);
    });
  }
  const voice = `<voice>${v.staff * 4 + v.voice + 1}</voice>`, staff = `<staff>${v.staff + 1}</staff>`, stem = two ? `<stem>${v.voice ? 'down' : 'up'}</stem>` : '';
  // Each mark is written once, by the first voice with something at that moment.
  const cue = (at: number) => { const x = cues.get(at) ?? ''; cues.delete(at); return x; };
  return pieces.map((p, i) => cue(p.at) + note(p, i)).join('') + cue(bar.length);
  function note(p: Piece, i: number): string {
    if (!p.heads.length && p.length === bar.length) return `<note${p.hidden ? ' print-object="no"' : ''}><rest measure="yes"/><duration>${p.length}</duration>${voice}${staff}</note>`;
    const [type, dots] = TYPE[p.length], mod = !compound && triplet(p.length) ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '';
    const look = `${voice}<type>${type}</type>${'<dot/>'.repeat(dots)}${mod}`, tup = tuplet.get(i) ?? '';
    if (!p.heads.length) return `<note${p.hidden ? ' print-object="no"' : ''}><rest/><duration>${p.length}</duration>${look}${staff}${tup ? `<notations>${tup}</notations>` : ''}</note>`;
    const grace = p.graces.map((g) => `<note><grace slash="yes"/>${pitchXml(g)}${voice}<type>eighth</type>${stem}${staff}</note>`).join('');
    return grace + p.heads.map((h, k) => {
      const tie = (h.tieFrom ? '<tie type="stop"/>' : '') + (h.tieTo ? '<tie type="start"/>' : ''), marks = tie.replace(/tie /g, 'tied ') + (k ? '' : tup);
      return `<note>${k ? '<chord/>' : ''}${pitchXml(h)}<duration>${p.length}</duration>${tie}${look}${stem}${staff}${k ? '' : beams.get(i) ?? ''}${marks ? `<notations>${marks}</notations>` : ''}</note>`;
    }).join('');
  }
}

/** MusicXML, which MuseScore, Dorico, Sibelius and Finale can all open. */
export function toMusicXml(s: Score, title: string): string {
  const bars = s.bars.map((bar, i) => {
    const clefs = bar.clefs.map((c, k) => (i && s.bars[i - 1].clefs[k] === c ? '' : `<clef number="${k + 1}"><sign>${c}</sign><line>${c === 'G' ? 2 : 4}</line></clef>`)).join('');
    const key = i && s.bars[i - 1].key.fifths === bar.key.fifths ? '' : `<key><fifths>${bar.key.fifths}</fifths><mode>${bar.key.minor ? 'minor' : 'major'}</mode></key>`;
    const head = i ? (key || clefs ? `<attributes>${key}${clefs}</attributes>` : '') : `<attributes><divisions>${quarterOf(s.compound)}</divisions>${key}<time><beats>${s.compound ? s.beatsPerBar * 3 : s.beatsPerBar}</beats><beat-type>${s.compound ? 8 : 4}</beat-type></time><staves>2</staves>${clefs}</attributes><direction placement="above"><direction-type><metronome parentheses="no"><beat-unit>quarter</beat-unit>${s.compound ? '<beat-unit-dot/>' : ''}<per-minute>${s.bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${s.compound ? s.bpm * 1.5 : s.bpm}"/></direction>`;
    const cues = new Map<number, string>();
    // A hairpin ends before the next mark begins.
    for (const c of [...bar.cues].sort((a, b) => a.at - b.at || Number(!!b.stop) - Number(!!a.stop))) cues.set(c.at, (cues.get(c.at) ?? '') + cueXml(c));
    const body = bar.voices.map((v) => voiceXml(v, bar, bar.voices.filter((w) => w.staff === v.staff).length > 1, s.compound, cues)).join(`<backup><duration>${bar.length}</duration></backup>`);
    return `<measure number="${bar.number}"${bar.pickup ? ' implicit="yes"' : ''}>${head}${body}${i === s.bars.length - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : ''}</measure>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${esc(title)}</work-title></work><identification><encoding><software>Piano Scribe</software></encoding></identification><part-list><score-part id="P1"><part-name print-object="no">Piano</part-name></score-part></part-list><part id="P1">
${bars}
</part></score-partwise>
`;
}
