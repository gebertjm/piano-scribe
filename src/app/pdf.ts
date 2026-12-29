/** Draws the score on A4 pages, as vector graphics that print sharply. */
export async function toPdf(xml: string, title: string): Promise<Blob> {
  const [{ OpenSheetMusicDisplay }, { jsPDF }] = await Promise.all([import('opensheetmusicdisplay'), import('jspdf'), import('svg2pdf.js')]);
  const el = document.createElement('div');
  el.style.cssText = 'position:absolute;left:-9999px;top:0;width:1000px';
  document.body.append(el);
  try {
    const d = new OpenSheetMusicDisplay(el, { autoResize: false, backend: 'svg', drawTitle: false, drawPartNames: false, pageFormat: 'A4_P', drawMeasureNumbersOnlyAtSystemStart: true });
    d.EngravingRules.PageTopMargin = 14;
    await d.load(xml);
    d.zoom = 0.9; d.render();
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true }), pages = [...el.querySelectorAll('svg')];
    for (const [i, svg] of pages.entries()) {
      if (i) pdf.addPage();
      // The PDF writer ignores transparency, which is how hidden rests are drawn, and only knows its own fonts.
      svg.querySelectorAll('[fill="#00000000"], [stroke="#00000000"]').forEach((e) => e.remove());
      svg.querySelectorAll('text').forEach((e) => { const size = e.getAttribute('font-size') ?? ''; e.setAttribute('font-family', 'times'); e.removeAttribute('xml:space'); e.removeAttribute('stroke-width'); if (size.endsWith('pt')) e.setAttribute('font-size', `${(parseFloat(size) * 4) / 3}px`); });
      const w = svg.width.baseVal.value, h = svg.height.baseVal.value;
      if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      await pdf.svg(svg, { x: 0, y: 0, width: 210, height: (210 * h) / w });
      if (!i) heading(pdf, title);
      pdf.setFont('times', 'normal').setFontSize(9);
      if (pages.length > 1) pdf.text(`${i + 1}`, 105, 290, { align: 'center' });
    }
    return pdf.output('blob');
  } finally { el.remove(); }
}

function heading(pdf: import('jspdf').jsPDF, title: string): void {
  // The PDF's built-in fonts only cover Western European letters, so other titles are drawn as a picture.
  if (/^[\u0020-\u00ff]*$/.test(title)) {
    let size = 22;
    pdf.setFont('times', 'normal').setFontSize(size);
    while (size > 10 && pdf.getTextWidth(title) > 180) pdf.setFontSize(--size);
    pdf.text(title, 105, 17, { align: 'center' });
    return;
  }
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = 2160; c.height = 144; g.fillStyle = '#000'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '93px serif';
  g.fillText(title, 1080, 72, 2140);
  pdf.addImage(c.toDataURL('image/png'), 'PNG', 15, 9, 180, 12);
}
