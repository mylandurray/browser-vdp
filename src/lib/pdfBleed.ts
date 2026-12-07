/**
 * Vector PDF bleed generator ported from Bleedline.
 * Keeps everything vector: each original page is copied once as a Form XObject
 * and redrawn mirrored or edge-stretched into each bleed strip, clipped cleanly.
 * If `keepBleed` is true and a page already has sufficient artwork beyond its
 * TrimBox on all 4 sides, its own bleed is preserved without mirroring.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFOperator,
  PDFRawStream,
  clip,
  concatTransformationMatrix,
  decodePDFRawStream,
  drawObject,
  endPath,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setLineWidth,
  stroke,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib';
import type { BleedOptions, LoadedPdf, PdfPageMeta } from '../types/vdp';
import {
  findCropMarks,
  findCropMarksFromLines,
  findRasterCropMarks,
  type BoxRect,
  type CropMarkDiag,
  type CropMarkResult,
  type RasterCropMarksCallback,
} from './cropMarks';

export {
  findCropMarks,
  findCropMarksFromLines,
  findRasterCropMarks,
  type BoxRect,
  type CropMarkDiag,
  type CropMarkResult,
  type RasterCropMarksCallback,
};

const MM = 72 / 25.4;

type Matrix6 = [number, number, number, number, number, number];

function mul(m1: Matrix6, m2: Matrix6): Matrix6 {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + b1 * c2,
    a1 * b2 + b1 * d2,
    c1 * a2 + d1 * c2,
    c1 * b2 + d1 * d2,
    e1 * a2 + f1 * c2 + e2,
    e1 * b2 + f1 * d2 + f2,
  ];
}

function visualMatrix(box: BoxRect, rotate: number): Matrix6 {
  const { x0, y0, x1, y1 } = box;
  switch (((rotate % 360) + 360) % 360) {
    case 90:
      return [0, -1, 1, 0, -y0, x1];
    case 180:
      return [-1, 0, 0, -1, x1, y1];
    case 270:
      return [0, 1, -1, 0, y1, -x0];
    default:
      return [1, 0, 0, 1, -x0, -y0];
  }
}

function axis(side: -1 | 0 | 1, o: number, len: number, k: number): [number, number] {
  if (side === 0) return [1, o];
  if (side < 0) return [-k, o];
  return [-k, o + len + k * len];
}

function normRect(r: { x: number; y: number; width: number; height: number }): BoxRect {
  return {
    x0: Math.min(r.x, r.x + r.width),
    x1: Math.max(r.x, r.x + r.width),
    y0: Math.min(r.y, r.y + r.height),
    y1: Math.max(r.y, r.y + r.height),
  };
}

function fmtMm(pt: number): string {
  return (pt / MM).toFixed(1);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

const STANDARD_SIZES: Record<string, [number, number]> = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  A6: [105, 148],
  DL: [99, 210],
  'business card (85×55)': [85, 55],
  'business card (90×55)': [90, 55],
  'business card (90×50)': [90, 50],
};

function looksLikeBleed(wMm: number, hMm: number): string | null {
  for (const bl of [2, 3, 5]) {
    for (const [name, [a, c]] of Object.entries(STANDARD_SIZES)) {
      const w = wMm - 2 * bl;
      const h = hMm - 2 * bl;
      if (
        (Math.abs(w - a) < 0.6 && Math.abs(h - c) < 0.6) ||
        (Math.abs(w - c) < 0.6 && Math.abs(h - a) < 0.6)
      ) {
        return `${name} + ${bl} mm bleed`;
      }
    }
  }
  return null;
}

/**
 * Determine if a single page appears to lack adequate bleed (no TrimBox, or
 * BleedBox/MediaBox extends less than `minBleedMm` beyond TrimBox on any side).
 */
export function pageNeedsBleed(page: PdfPageMeta, minBleedMm = 1.5): boolean {
  if (!page.trimBox) return true;
  const trim = normRect(page.trimBox);
  const outer = normRect(page.bleedBox ?? page.mediaBox);
  const minPt = minBleedMm * MM;
  return (
    trim.x0 - outer.x0 < minPt - 0.5 ||
    trim.y0 - outer.y0 < minPt - 0.5 ||
    outer.x1 - trim.x1 < minPt - 0.5 ||
    outer.y1 - trim.y1 < minPt - 0.5
  );
}

/**
 * Returns true if any page in the loaded PDF lacks bleed.
 */
export function pdfNeedsBleed(pdf: LoadedPdf, minBleedMm = 1.5): boolean {
  return pdf.pages.some((p) => pageNeedsBleed(p, minBleedMm));
}

export function validateBleedOptions(opts: BleedOptions): void {
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!num(opts.bleedMm) || opts.bleedMm < 0 || opts.bleedMm > 50) {
    throw new Error('Bleed must be a number from 0 to 50 mm.');
  }
  if (opts.mode === 'stretch' && !(num(opts.sliverMm) && opts.sliverMm > 0)) {
    throw new Error('Stretch sliver must be more than 0 mm.');
  }
  if (opts.marks) {
    if (!(num(opts.markLenMm) && opts.markLenMm > 0)) {
      throw new Error('Crop mark length must be more than 0 mm.');
    }
    if (!(num(opts.markWeightPt) && opts.markWeightPt > 0)) {
      throw new Error('Crop mark weight must be more than 0 pt.');
    }
    if (!(num(opts.markOffsetMm) && opts.markOffsetMm >= 0)) {
      throw new Error('Crop mark offset must be 0 mm or more.');
    }
  }
  const hasW = opts.trimWMm !== undefined && opts.trimWMm !== null;
  const hasH = opts.trimHMm !== undefined && opts.trimHMm !== null;
  if (hasW || hasH) {
    if (!(hasW && hasH) || !(num(opts.trimWMm) && opts.trimWMm > 0 && num(opts.trimHMm) && opts.trimHMm > 0)) {
      throw new Error('Set both custom trim width and height (> 0 mm), or leave both blank.');
    }
  }
}

export type TrimSource =
  | 'set by hand'
  | 'crop marks'
  | 'rasterised crop marks'
  | 'TrimBox'
  | 'page size';

export interface BleedPageInfo {
  from: TrimSource;
  wMm: number;
  hMm: number;
}

export interface BleedResult {
  bytes: Uint8Array;
  warnings: string[];
  pages: BleedPageInfo[];
}

export interface AddBleedExtraOptions {
  /**
   * Optional raster crop-mark scanner callback. Called only when a page has
   * no TrimBox, no custom trim size, and no vector crop marks were found.
   */
  rasterCropMarks?: RasterCropMarksCallback;
}

interface PageSourceEntry {
  ref: PDFRef | null;
  keep: boolean;
  base: Matrix6;
  W: number;
  H: number;
  from: TrimSource;
  group?: ReturnType<PDFObjectCopier['copy']>;
}

/**
 * Add vector bleed (mirrored or edge-stretched) and optional registration-black
 * crop marks to every page of a PDF, setting exact TrimBox and BleedBox.
 */
export async function addBleedToPdf(
  srcBytes: Uint8Array,
  opts: BleedOptions,
  extra?: AddBleedExtraOptions,
): Promise<BleedResult> {
  validateBleedOptions(opts);
  const N = (s: string) => PDFName.of(s);

  const b = opts.bleedMm * MM;
  const marks = opts.marks;
  const markOff = opts.markOffsetMm * MM;
  const markLen = opts.markLenMm * MM;
  const margin = marks ? Math.max(b, markOff + markLen) + 2 * MM : b;

  const warnings: string[] = [];
  const warn = (w: string) => {
    if (!warnings.includes(w)) warnings.push(w);
  };
  if (opts.bleedMm === 0) warn('No bleed added (bleed is 0 mm).');

  const custom =
    opts.trimWMm && opts.trimHMm && opts.trimWMm > 0 && opts.trimHMm > 0
      ? { w: opts.trimWMm * MM, h: opts.trimHMm * MM }
      : null;

  let src: PDFDocument;
  try {
    src = await PDFDocument.load(srcBytes, {
      ignoreEncryption: true,
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
  } catch (e) {
    throw new Error(
      `PDF could not be parsed for bleed (${e instanceof Error ? e.message : String(e)}).`,
    );
  }
  if (src.isEncrypted) {
    throw new Error('Encrypted/password-protected PDFs cannot have bleed added.');
  }

  const out = await PDFDocument.create({ updateMetadata: false });
  const ctx = out.context;
  const copier = PDFObjectCopier.for(src.context, ctx);

  // Preserve document-level print metadata (layers & output intent profiles)
  for (const key of ['OCProperties', 'OutputIntents']) {
    const v = src.catalog.get(N(key));
    if (v) out.catalog.set(N(key), copier.copy(v));
  }

  const srcPages = src.getPages();
  const sources: PageSourceEntry[] = [];

  for (let idx = 0; idx < srcPages.length; idx++) {
    const p: PDFPage = srcPages[idx];
    const pn = srcPages.length > 1 ? `Page ${idx + 1}: ` : '';
    const node = p.node;

    const media = normRect(p.getMediaBox());
    let box = normRect(p.getTrimBox());
    const crop = normRect(p.getCropBox());
    const same = (r: BoxRect, q: BoxRect) =>
      Math.abs(r.x0 - q.x0) < 0.3 &&
      Math.abs(r.y0 - q.y0) < 0.3 &&
      Math.abs(r.x1 - q.x1) < 0.3 &&
      Math.abs(r.y1 - q.y1) < 0.3;

    const rawTrim = Boolean(node.get(N('TrimBox')));
    const hasTrim = rawTrim && !same(box, media);
    const noTrim = rawTrim ? 'the TrimBox is the same as the page (no trim set)' : 'no TrimBox';
    const rot = p.getRotation().angle || 0;
    const quarter = (((rot % 180) + 180) % 180) === 90;
    let found: CropMarkResult | null = null;
    let foundRaster = false;
    let keep = false;
    const diag: CropMarkDiag = {};

    if (custom) {
      const [w, h] = quarter ? [custom.h, custom.w] : [custom.w, custom.h];
      const cx = (box.x0 + box.x1) / 2;
      const cy = (box.y0 + box.y1) / 2;
      box = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
      warn(`${pn}trim set manually to ${fmtMm(custom.w)} × ${fmtMm(custom.h)} mm, centred.`);
    } else if (!hasTrim) {
      try {
        found = findCropMarks(p, media, diag);
      } catch {
        found = null;
        diag.reason = 'unreadable';
      }
      if (!found && diag.reason !== 'ambiguous' && typeof extra?.rasterCropMarks === 'function') {
        const rDiag: CropMarkDiag = {};
        try {
          found = await extra.rasterCropMarks(idx, media, rDiag);
        } catch {
          found = null;
        }
        if (found) {
          foundRaster = true;
        } else if (rDiag.reason && !diag.reason) {
          diag.reason = rDiag.reason;
        }
      }
      if (found) {
        box = { x0: found.x0, y0: found.y0, x1: found.x1, y1: found.y1 };
        const srcLabel = foundRaster ? 'rasterised crop marks' : 'the crop marks';
        warn(
          `${pn}${noTrim}; trim of ${fmtMm(box.x1 - box.x0)} × ${fmtMm(box.y1 - box.y0)} mm found from ${srcLabel} on the page` +
            (found.score < 8 ? ` (${found.score} of 8 marks).` : '.'),
        );
      } else {
        const tw = box.x1 - box.x0;
        const th = box.y1 - box.y0;
        const guess = looksLikeBleed(tw / MM, th / MM);
        const why =
          diag.reason === 'complex'
            ? `${noTrim}, and the page is too complex to check for crop marks`
            : diag.reason === 'unreadable'
              ? `${noTrim}, and the page content couldn't be read to check for crop marks`
              : diag.reason === 'ambiguous'
                ? `${noTrim}, and found more than one possible set of crop marks (set a custom trim size)`
                : null;
        if (why) {
          warn(
            `${pn}${why}, so the page size (${fmtMm(tw)} × ${fmtMm(th)} mm) is used as the trim.` +
              (guess ? ` It looks like ${guess} already — verify or set a custom trim size.` : ''),
          );
        } else if (guess) {
          warn(
            `${pn}no TrimBox or crop marks found; page size (${fmtMm(tw)} × ${fmtMm(th)} mm) looks like ${guess} already — verify or set a custom trim size.`,
          );
        }
      }
    } else {
      const bl = normRect(p.getBleedBox());
      const av = {
        x0: Math.max(bl.x0, crop.x0, media.x0),
        y0: Math.max(bl.y0, crop.y0, media.y0),
        x1: Math.min(bl.x1, crop.x1, media.x1),
        y1: Math.min(bl.y1, crop.y1, media.y1),
      };
      const own = [box.x0 - av.x0, box.y0 - av.y0, av.x1 - box.x1, av.y1 - box.y1];
      const enough = own.map((v) => v >= b - 0.01);
      if (opts.keepBleed && b > 0 && enough.every(Boolean)) {
        keep = true;
        warn(`${pn}kept the file's own ${opts.bleedMm} mm bleed.`);
      } else if (opts.keepBleed && b > 0 && enough.some(Boolean)) {
        warn(`${pn}had bleed on only some sides; ${opts.mode} bleed applied.`);
      }
    }

    // Copy original page content into a Form XObject without altering streams/fonts/images
    let ref: PDFRef | null = null;
    const contents = node.lookup(N('Contents'));
    if (contents) {
      const streams =
        contents instanceof PDFArray
          ? contents.asArray().map((r) => src.context.lookup(r))
          : [contents];
      if (!streams.every((st) => st instanceof PDFRawStream)) {
        throw new Error(`Page ${idx + 1} content stream is unreadable.`);
      }
      const rawStreams = streams as PDFRawStream[];
      const form: {
        Type: string;
        Subtype: string;
        BBox: number[];
        Resources?: ReturnType<PDFObjectCopier['copy']>;
      } = {
        Type: 'XObject',
        Subtype: 'Form',
        BBox: [media.x0, media.y0, media.x1, media.y1],
      };
      const res = node.getInheritableAttribute(N('Resources'));
      if (res) form.Resources = copier.copy(res);

      const one = rawStreams.length === 1 ? rawStreams[0] : null;
      const plain =
        one &&
        one.dict
          .keys()
          .every((k) => ['/Length', '/Filter', '/DecodeParms'].includes(k.asString()));
      if (plain && one) {
        const dict = ctx.obj(form);
        for (const k of ['Filter', 'DecodeParms']) {
          const v = one.dict.get(N(k));
          if (v) dict.set(N(k), copier.copy(v));
        }
        ref = ctx.register(PDFRawStream.of(dict, one.getContents()));
      } else {
        const parts: Uint8Array[] = [];
        for (const st of rawStreams) {
          parts.push(decodePDFRawStream(st).decode(), new Uint8Array([10]));
        }
        ref = ctx.register(ctx.flateStream(concatBytes(parts), form));
      }
    }

    const tw = box.x1 - box.x0;
    const th = box.y1 - box.y0;
    const groupRaw = node.get(N('Group'));
    const from: TrimSource = custom
      ? 'set by hand'
      : found
        ? foundRaster
          ? 'rasterised crop marks'
          : 'crop marks'
        : hasTrim
          ? 'TrimBox'
          : 'page size';

    sources.push({
      ref,
      keep,
      base: visualMatrix(box, rot),
      W: quarter ? th : tw,
      H: quarter ? tw : th,
      from,
      group: groupRaw ? copier.copy(groupRaw) : undefined,
    });
  }

  // Registration colour space (Separation /All -> prints on every plate)
  let regCS: PDFRef | null = null;
  if (marks) {
    const fn = ctx.register(
      ctx.obj({
        FunctionType: 2,
        Domain: [0, 1],
        C0: [0, 0, 0, 0],
        C1: [1, 1, 1, 1],
        N: 1,
      }),
    );
    regCS = ctx.register(ctx.obj([N('Separation'), N('All'), N('DeviceCMYK'), fn]));
  }

  for (const s of sources) {
    const { W, H } = s;
    const page = out.addPage([W + 2 * margin, H + 2 * margin]);
    if (s.group) page.node.set(N('Group'), s.group);
    const ox = margin;
    const oy = margin;

    if (s.ref && s.keep) {
      const name = page.node.newXObject('Art', s.ref);
      page.pushOperators(
        pushGraphicsState(),
        rectangle(ox - b, oy - b, W + 2 * b, H + 2 * b),
        clip(),
        endPath(),
        concatTransformationMatrix(...mul(s.base, [1, 0, 0, 1, ox, oy])),
        drawObject(name),
        popGraphicsState(),
      );
    } else if (s.ref) {
      const name = page.node.newXObject('Art', s.ref);
      const sliver = Math.max(0.01, (opts.sliverMm || 0.5) * MM);
      const k = opts.mode === 'stretch' ? b / sliver : 1;

      const span = (side: -1 | 0 | 1, o: number, len: number): [number, number] =>
        side < 0 ? [o - b, b] : side > 0 ? [o + len, b] : [o, len];

      const cells: [-1 | 0 | 1, -1 | 0 | 1][] = [[0, 0]];
      for (const j of [-1, 0, 1] as const) {
        for (const i of [-1, 0, 1] as const) {
          if (i !== 0 || j !== 0) cells.push([i, j]);
        }
      }

      for (const [i, j] of cells) {
        if (b <= 0 && (i !== 0 || j !== 0)) continue;
        const [sx, ex] = axis(i, ox, W, k);
        const [sy, ey] = axis(j, oy, H, k);
        const [cx, cw] = span(i, ox, W);
        const [cy, ch] = span(j, oy, H);
        page.pushOperators(
          pushGraphicsState(),
          rectangle(cx, cy, cw, ch),
          clip(),
          endPath(),
          concatTransformationMatrix(...mul(s.base, [sx, 0, 0, sy, ex, ey])),
          drawObject(name),
          popGraphicsState(),
        );
      }
    }

    if (marks && regCS) {
      const { Resources } = page.node.normalizedEntries();
      let cs = Resources.lookupMaybe(N('ColorSpace'), PDFDict);
      if (!cs) {
        cs = ctx.obj({});
        Resources.set(N('ColorSpace'), cs);
      }
      cs.set(N('Reg'), regCS);
      const csName = N('Reg');

      const ops: PDFOperator[] = [
        pushGraphicsState(),
        PDFOperator.of('CS' as never, [csName]),
        PDFOperator.of('SCN' as never, [PDFNumber.of(1)]),
        setLineWidth(opts.markWeightPt || 0.25),
      ];
      const line = (x1: number, y1: number, x2: number, y2: number) =>
        ops.push(moveTo(x1, y1), lineTo(x2, y2), stroke());

      for (const x of [ox, ox + W]) {
        line(x, oy - markOff, x, oy - markOff - markLen);
        line(x, oy + H + markOff, x, oy + H + markOff + markLen);
      }
      for (const y of [oy, oy + H]) {
        line(ox - markOff, y, ox - markOff - markLen, y);
        line(ox + W + markOff, y, ox + W + markOff + markLen, y);
      }
      ops.push(popGraphicsState());
      page.pushOperators(...ops);
    }

    page.setTrimBox(ox, oy, W, H);
    page.setBleedBox(ox - b, oy - b, W + 2 * b, H + 2 * b);
  }

  const bytes = await out.save({ useObjectStreams: true });
  const pages: BleedPageInfo[] = sources.map((s) => ({
    from: s.from,
    wMm: s.W / MM,
    hMm: s.H / MM,
  }));
  return { bytes, warnings, pages };
}
