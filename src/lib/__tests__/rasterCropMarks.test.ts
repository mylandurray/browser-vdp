import { describe, expect, it } from 'vitest';
import { PDFDocument, rgb } from 'pdf-lib';
import { addBleedToPdf, findRasterCropMarks, type BoxRect, type CropMarkDiag } from '../pdfBleed';
import { inspectBasePdfBytes } from '../pdfInspect';
import { DEFAULT_BLEED_OPTIONS } from '../../types/vdp';

const MM = 72 / 25.4;

function makeCanvas(wMm: number, hMm: number, dpi = 240) {
  const W = wMm * MM;
  const H = hMm * MM;
  const pxW = Math.round((W / 72) * dpi);
  const pxH = Math.round((H / 72) * dpi);
  const data = new Uint8ClampedArray(pxW * pxH * 4).fill(255);
  const media: BoxRect = { x0: 0, y0: 0, x1: W, y1: H };
  const toPxX = (xPt: number) => (xPt / W) * pxW;
  const toPxY = (yPt: number) => ((H - yPt) / H) * pxH;

  function fillRect(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    [r, g, b, a = 255]: [number, number, number, number?],
  ) {
    const px0 = Math.max(0, Math.floor(toPxX(x0)));
    const px1 = Math.min(pxW, Math.ceil(toPxX(x1)));
    const py0 = Math.max(0, Math.floor(toPxY(y1)));
    const py1 = Math.min(pxH, Math.ceil(toPxY(y0)));
    for (let y = py0; y < py1; y++) {
      for (let x = px0; x < px1; x++) {
        const i = (y * pxW + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
  }

  function strokeLine(
    vert: boolean,
    pPt: number,
    aPt: number,
    bPt: number,
    wPt = 0.5,
    shade = 0,
  ) {
    const half = wPt / 2;
    const loP = vert ? toPxX(pPt - half) : toPxY(pPt + half);
    const hiP = vert ? toPxX(pPt + half) : toPxY(pPt - half);
    const loU = Math.max(0, Math.floor(vert ? toPxY(bPt) : toPxX(aPt)));
    const hiU = Math.min(vert ? pxH : pxW, Math.ceil(vert ? toPxY(aPt) : toPxX(bPt)));
    const pStart = Math.max(0, Math.floor(loP));
    const pEnd = Math.min(vert ? pxW : pxH, Math.ceil(hiP));
    for (let p = pStart; p < pEnd; p++) {
      const cov = Math.max(0, Math.min(p + 1, hiP) - Math.max(p, loP));
      if (cov <= 0) continue;
      for (let u = loU; u < hiU; u++) {
        const x = vert ? p : u;
        const y = vert ? u : p;
        const i = (y * pxW + x) * 4;
        const v = Math.round(data[i] * (1 - cov) + shade * cov);
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
  }

  function drawCropMarks(
    trim: BoxRect,
    {
      offset = 3 * MM,
      len = 3 * MM,
      width = 0.5,
      omit = [] as number[],
    } = {},
  ) {
    const list: [boolean, number, number, number][] = [
      [true, trim.x0, trim.y0 - offset - len, trim.y0 - offset],
      [true, trim.x0, trim.y1 + offset, trim.y1 + offset + len],
      [true, trim.x1, trim.y0 - offset - len, trim.y0 - offset],
      [true, trim.x1, trim.y1 + offset, trim.y1 + offset + len],
      [false, trim.y0, trim.x0 - offset - len, trim.x0 - offset],
      [false, trim.y0, trim.x1 + offset, trim.x1 + offset + len],
      [false, trim.y1, trim.x0 - offset - len, trim.x0 - offset],
      [false, trim.y1, trim.x1 + offset, trim.x1 + offset + len],
    ];
    list.forEach((m, i) => {
      if (!omit.includes(i)) strokeLine(m[0], m[1], m[2], m[3], width);
    });
  }

  return { data, pxW, pxH, media, fillRect, strokeLine, drawCropMarks };
}

describe('Raster and vector crop-mark trim recognition', () => {
  it('detects 8 crisp corner marks on a 112 x 152 mm badge page -> 100 x 140 mm', () => {
    const c = makeCanvas(112, 152, 300);
    const trim = { x0: 6 * MM, y0: 6 * MM, x1: 106 * MM, y1: 146 * MM };
    c.drawCropMarks(trim, { offset: 3 * MM, len: 3 * MM, width: 1.0 });
    const diag: CropMarkDiag = {};
    const found = findRasterCropMarks(c.data, c.pxW, c.pxH, c.media, diag);
    expect(found).not.toBeNull();
    expect(found!.score).toBe(8);
    expect(Math.abs((found!.x1 - found!.x0) / MM - 100)).toBeLessThan(0.2);
    expect(Math.abs((found!.y1 - found!.y0) / MM - 140)).toBeLessThan(0.2);
  });

  it('detects thin 0.25 pt anti-aliased marks at 200 dpi', () => {
    const c = makeCanvas(120, 160, 200);
    const trim = { x0: 10 * MM, y0: 10 * MM, x1: 110 * MM, y1: 150 * MM };
    c.drawCropMarks(trim, { offset: 3 * MM, len: 5 * MM, width: 0.25 });
    const found = findRasterCropMarks(c.data, c.pxW, c.pxH, c.media);
    expect(found).not.toBeNull();
    expect(found!.score).toBe(8);
    expect(Math.abs((found!.x1 - found!.x0) / MM - 100)).toBeLessThan(0.25);
    expect(Math.abs((found!.y1 - found!.y0) / MM - 140)).toBeLessThan(0.25);
  });

  it('detects 7 of 8 marks and rejects 6 of 8', () => {
    const trim = { x0: 10 * MM, y0: 10 * MM, x1: 110 * MM, y1: 150 * MM };
    const c7 = makeCanvas(120, 160, 240);
    c7.drawCropMarks(trim, { omit: [2] });
    const f7 = findRasterCropMarks(c7.data, c7.pxW, c7.pxH, c7.media);
    expect(f7).not.toBeNull();
    expect(f7!.score).toBe(7);

    const c6 = makeCanvas(120, 160, 240);
    c6.drawCropMarks(trim, { omit: [2, 5] });
    expect(findRasterCropMarks(c6.data, c6.pxW, c6.pxH, c6.media)).toBeNull();
  });

  it('allows filled artwork touching trim and rejects drawn dieline borders', () => {
    const trim = { x0: 6 * MM, y0: 6 * MM, x1: 106 * MM, y1: 146 * MM };
    const cFill = makeCanvas(112, 152, 240);
    cFill.fillRect(trim.x0, trim.y0, trim.x1, trim.y0 + 20 * MM, [0, 160, 140]);
    cFill.drawCropMarks(trim, { offset: 3 * MM, len: 3 * MM, width: 0.75 });
    const fFill = findRasterCropMarks(cFill.data, cFill.pxW, cFill.pxH, cFill.media);
    expect(fFill).not.toBeNull();

    const cDieline = makeCanvas(112, 152, 240);
    cDieline.drawCropMarks(trim, { offset: 3 * MM, len: 3 * MM, width: 0.75 });
    cDieline.strokeLine(false, trim.y0, trim.x0, trim.x1, 0.5);
    cDieline.strokeLine(false, trim.y1, trim.x0, trim.x1, 0.5);
    cDieline.strokeLine(true, trim.x0, trim.y0, trim.y1, 0.5);
    cDieline.strokeLine(true, trim.x1, trim.y0, trim.y1, 0.5);
    expect(findRasterCropMarks(cDieline.data, cDieline.pxW, cDieline.pxH, cDieline.media)).toBeNull();
  });

  it('rejects 3 pt thick "marks"', () => {
    const c = makeCanvas(120, 160, 240);
    const trim = { x0: 10 * MM, y0: 10 * MM, x1: 110 * MM, y1: 150 * MM };
    c.drawCropMarks(trim, { offset: 3 * MM, len: 5 * MM, width: 3.0 });
    expect(findRasterCropMarks(c.data, c.pxW, c.pxH, c.media)).toBeNull();
  });

  it('returns null with ambiguous reason for two non-concentric mark sets', () => {
    const c = makeCanvas(140, 180, 240);
    c.drawCropMarks({ x0: 15 * MM, y0: 15 * MM, x1: 115 * MM, y1: 155 * MM }, { offset: 3 * MM, len: 5 * MM });
    c.drawCropMarks({ x0: 25 * MM, y0: 25 * MM, x1: 125 * MM, y1: 165 * MM }, { offset: 3 * MM, len: 5 * MM });
    const diag: CropMarkDiag = {};
    expect(findRasterCropMarks(c.data, c.pxW, c.pxH, c.media, diag)).toBeNull();
    expect(diag.reason).toBe('ambiguous');
  });

  it('addBleedToPdf uses rasterCropMarks fallback for flattened PDF and skips it when TrimBox exists', async () => {
    const docNoTrim = await PDFDocument.create();
    docNoTrim.addPage([112 * MM, 152 * MM]);
    const srcNoTrim = await docNoTrim.save();

    let calls = 0;
    const r = await addBleedToPdf(
      srcNoTrim,
      { ...DEFAULT_BLEED_OPTIONS, bleedMm: 3, marks: false },
      {
        rasterCropMarks: async (idx) => {
          calls++;
          expect(idx).toBe(0);
          return { x0: 6 * MM, y0: 6 * MM, x1: 106 * MM, y1: 146 * MM, score: 8 };
        },
      },
    );
    expect(calls).toBe(1);
    expect(r.pages[0].from).toBe('rasterised crop marks');
    expect(r.warnings.some((w) => /rasterised crop marks/.test(w))).toBe(true);

    const inspected = await inspectBasePdfBytes(r.bytes, 'flattened.pdf');
    expect(inspected.pages[0].trimBox).not.toBeNull();
    expect(inspected.pages[0].trimBox!.width / MM).toBeCloseTo(100, 1);
    expect(inspected.pages[0].trimBox!.height / MM).toBeCloseTo(140, 1);

    // When TrimBox is already set, rasterCropMarks must never be called.
    const docWithTrim = await PDFDocument.create();
    const p = docWithTrim.addPage([112 * MM, 152 * MM]);
    p.setTrimBox(6 * MM, 6 * MM, 100 * MM, 140 * MM);
    const srcWithTrim = await docWithTrim.save();

    let skippedCalls = 0;
    await addBleedToPdf(
      srcWithTrim,
      { ...DEFAULT_BLEED_OPTIONS, bleedMm: 3, marks: false },
      {
        rasterCropMarks: async () => {
          skippedCalls++;
          return null;
        },
      },
    );
    expect(skippedCalls).toBe(0);
  });

  it('addBleedToPdf detects vector crop marks without invoking rasterCropMarks', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([120 * MM, 160 * MM]);
    const x0 = 10 * MM;
    const y0 = 10 * MM;
    const x1 = 110 * MM;
    const y1 = 150 * MM;
    const off = 3 * MM;
    const len = 5 * MM;
    const draw = (sx: number, sy: number, ex: number, ey: number) =>
      page.drawLine({ start: { x: sx, y: sy }, end: { x: ex, y: ey }, thickness: 0.5, color: rgb(0, 0, 0) });

    draw(x0, y0 - off - len, x0, y0 - off);
    draw(x0, y1 + off, x0, y1 + off + len);
    draw(x1, y0 - off - len, x1, y0 - off);
    draw(x1, y1 + off, x1, y1 + off + len);
    draw(x0 - off - len, y0, x0 - off, y0);
    draw(x1 + off, y0, x1 + off + len, y0);
    draw(x0 - off - len, y1, x0 - off, y1);
    draw(x1 + off, y1, x1 + off + len, y1);

    const srcBytes = await doc.save();
    let rasterCalls = 0;
    const r = await addBleedToPdf(
      srcBytes,
      { ...DEFAULT_BLEED_OPTIONS, bleedMm: 3, marks: false },
      {
        rasterCropMarks: async () => {
          rasterCalls++;
          return null;
        },
      },
    );
    expect(rasterCalls).toBe(0);
    expect(r.pages[0].from).toBe('crop marks');
    expect(r.pages[0].wMm).toBeCloseTo(100, 1);
    expect(r.pages[0].hMm).toBeCloseTo(140, 1);
  });
});
