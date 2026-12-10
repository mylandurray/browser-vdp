import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFObjectCopier,
  PDFRawStream,
  StandardFonts,
  cmyk,
  decodePDFRawStream,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFFont,
  type PDFObject,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type {
  CmykColor,
  CustomFontAsset,
  ExportSettings,
  LoadedPdf,
  NumberingRule,
  PageRotation,
  PageSheetAssignments,
  PdfBox,
  SpreadsheetData,
  SpreadsheetSheet,
  StandardFontKey,
  VdpField,
} from '../types/vdp';
import {
  fieldLocalPtToVisualPt,
  mmToPt,
  visualPtToPdfPt,
  visualRotationToPdfDegrees,
} from './coordinates';
import { buildSheetExportGroups, getRecordAtIndex } from './dataSources';
import {
  computeFitFontSize,
  resolveFieldStyle,
  resolveTemplate,
  wrapTextLines,
} from './templateEngine';
import { binaryToBarRuns, generateCode128Bars, generateQrMatrix } from './barcodeVector';

export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'saving' | 'done';
  currentRecord: number;
  totalRecords: number;
  currentChunk: number;
  totalChunks: number;
  message: string;
}

export interface ExportedFile {
  fileName: string;
  bytes: Uint8Array;
  recordStart: number;
  recordEnd: number;
  pageCount: number;
}

const STANDARD_FONT_MAP: Record<StandardFontKey, StandardFonts> = {
  Helvetica: StandardFonts.Helvetica,
  'Helvetica-Bold': StandardFonts.HelveticaBold,
  'Helvetica-Oblique': StandardFonts.HelveticaOblique,
  'Helvetica-BoldOblique': StandardFonts.HelveticaBoldOblique,
  'Times-Roman': StandardFonts.TimesRoman,
  'Times-Bold': StandardFonts.TimesRomanBold,
  'Times-Italic': StandardFonts.TimesRomanItalic,
  'Times-BoldItalic': StandardFonts.TimesRomanBoldItalic,
  Courier: StandardFonts.Courier,
  'Courier-Bold': StandardFonts.CourierBold,
  'Courier-Oblique': StandardFonts.CourierOblique,
  'Courier-BoldOblique': StandardFonts.CourierBoldOblique,
};

function toPdfCmyk(color: CmykColor) {
  return cmyk(
    Math.max(0, Math.min(100, color.c)) / 100,
    Math.max(0, Math.min(100, color.m)) / 100,
    Math.max(0, Math.min(100, color.y)) / 100,
    Math.max(0, Math.min(100, color.k)) / 100,
  );
}

/**
 * Normalize common typographic punctuation for WinAnsi standard fonts so
 * pdf-lib doesn't throw on curly quotes, em-dashes, or non-breaking spaces.
 */
function sanitizeForStandardFont(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013/g, '-')
    .replace(/\u2014/g, '--')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
}

interface FontCacheEntry {
  font: PDFFont;
  isStandard: boolean;
}

async function resolveFieldFont(
  outDoc: PDFDocument,
  fontId: string,
  customFonts: CustomFontAsset[],
  cache: Map<string, FontCacheEntry>,
): Promise<FontCacheEntry> {
  const existing = cache.get(fontId);
  if (existing) return existing;

  const custom = customFonts.find((f) => f.id === fontId);
  if (custom) {
    const font = await outDoc.embedFont(custom.bytes, { subset: true });
    const entry = { font, isStandard: false };
    cache.set(fontId, entry);
    return entry;
  }

  const stdEnum = STANDARD_FONT_MAP[fontId as StandardFontKey] ?? StandardFonts.Helvetica;
  const font = await outDoc.embedFont(stdEnum);
  const entry = { font, isStandard: true };
  cache.set(fontId, entry);
  return entry;
}

/**
 * Draw a single variable field (text, vector QR code, or vector Code 128 barcode)
 * onto `page`, mapping from visual top-left mm inside `(targetCropBox, targetRotation)`
 * into the page's bottom-left PDF user space using true CMYK colors.
 */
async function drawFieldOnPage(
  outDoc: PDFDocument,
  page: PDFPage,
  field: VdpField,
  record: Record<string, string>,
  targetCropBox: PdfBox,
  targetRotation: PageRotation,
  customFonts: CustomFontAsset[],
  fontCache: Map<string, FontCacheEntry>,
): Promise<void> {
  const { color: effectiveColor, hidden } = resolveFieldStyle(field, record);
  if (hidden) return;

  const resolved = resolveTemplate(field.template, record, field.suppressBlankLines);
  if (!resolved.trim()) return;

  const fieldXPt = mmToPt(field.xMm);
  const fieldYPt = mmToPt(field.yMm);
  const fieldWidthPt = mmToPt(field.widthMm);
  const fieldHeightPt = mmToPt(field.heightMm);
  const pdfAngle = visualRotationToPdfDegrees(field.rotation, targetRotation);
  const pdfColor = toPdfCmyk(effectiveColor);

  if (field.type === 'text') {
    const { font, isStandard } = await resolveFieldFont(outDoc, field.fontId, customFonts, fontCache);
    const safeText = isStandard ? sanitizeForStandardFont(resolved) : resolved;

    let effectiveFontSizePt = field.fontSizePt;
    let lines: string[];

    if (field.fitToBox) {
      const fit = computeFitFontSize(
        safeText,
        fieldWidthPt,
        fieldHeightPt,
        field.fontSizePt,
        field.minFontSizePt ?? 4,
        field.lineHeight,
        (s, sz) => font.widthOfTextAtSize(s, sz),
        (sz) => font.heightAtSize(sz, { descender: true }),
      );
      effectiveFontSizePt = fit.fontSizePt;
      lines = fit.lines;
    } else {
      const measure = (s: string) => font.widthOfTextAtSize(s, effectiveFontSizePt);
      lines = wrapTextLines(safeText, fieldWidthPt, measure).lines;
    }

    if (lines.length === 0) return;

    const measure = (s: string) => font.widthOfTextAtSize(s, effectiveFontSizePt);
    const ascentPt = font.heightAtSize(effectiveFontSizePt, { descender: false });
    const fullHeightPt = font.heightAtSize(effectiveFontSizePt, { descender: true });
    const lineStepPt = effectiveFontSizePt * field.lineHeight;
    const blockHeightPt = (lines.length - 1) * lineStepPt + fullHeightPt;

    const vAlign = field.verticalAlign ?? 'top';
    let yOffsetPt = 0;
    if (vAlign === 'middle') {
      yOffsetPt = Math.max(0, (fieldHeightPt - blockHeightPt) / 2);
    } else if (vAlign === 'bottom') {
      yOffsetPt = Math.max(0, fieldHeightPt - blockHeightPt);
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const lineW = measure(line);
      let localX = 0;
      if (field.align === 'center') {
        localX = (fieldWidthPt - lineW) / 2;
      } else if (field.align === 'right') {
        localX = fieldWidthPt - lineW;
      }
      const localY = yOffsetPt + ascentPt + i * lineStepPt;

      const { vx, vy } = fieldLocalPtToVisualPt(
        fieldXPt,
        fieldYPt,
        fieldWidthPt,
        fieldHeightPt,
        field.rotation,
        localX,
        localY,
      );
      const { x, y } = visualPtToPdfPt(vx, vy, targetCropBox, targetRotation);

      page.drawText(line, {
        x,
        y,
        size: effectiveFontSizePt,
        font,
        color: pdfColor,
        rotate: degrees(pdfAngle),
      });
    }
    return;
  }

  if (field.type === 'qrcode') {
    const matrix = generateQrMatrix(resolved, field.qrErrorCorrection ?? 'M');
    if (!matrix) return;
    const sidePt = Math.min(fieldWidthPt, fieldHeightPt);
    const offsetX = (fieldWidthPt - sidePt) / 2;
    const offsetY = (fieldHeightPt - sidePt) / 2;
    const cellPt = sidePt / matrix.size;
    const overlap = Math.min(0.04, cellPt * 0.05);

    for (let r = 0; r < matrix.size; r++) {
      let c = 0;
      while (c < matrix.size) {
        if (!matrix.data[r * matrix.size + c]) {
          c++;
          continue;
        }
        const runStart = c;
        while (c < matrix.size && matrix.data[r * matrix.size + c]) c++;
        const runLen = c - runStart;

        const localX = offsetX + runStart * cellPt;
        const localBottomY = offsetY + (r + 1) * cellPt;
        const { vx, vy } = fieldLocalPtToVisualPt(
          fieldXPt,
          fieldYPt,
          fieldWidthPt,
          fieldHeightPt,
          field.rotation,
          localX,
          localBottomY,
        );
        const { x, y } = visualPtToPdfPt(vx, vy, targetCropBox, targetRotation);

        page.drawRectangle({
          x,
          y,
          width: runLen * cellPt + overlap,
          height: cellPt + overlap,
          color: pdfColor,
          rotate: degrees(pdfAngle),
        });
      }
    }
    return;
  }

  if (field.type === 'barcode128') {
    const bars = generateCode128Bars(resolved);
    if (!bars) return;
    const totalModules = bars.binary.length;
    if (totalModules === 0) return;

    const showText = field.barcodeShowText !== false;
    const labelFontSize = Math.max(6, Math.min(field.fontSizePt || 8, fieldHeightPt * 0.25));
    const textAreaPt = showText ? labelFontSize * 1.35 : 0;
    const barHeightPt = Math.max(4, fieldHeightPt - textAreaPt);
    const moduleW = fieldWidthPt / totalModules;
    const runs = binaryToBarRuns(bars.binary);

    for (const run of runs) {
      const localX = run.start * moduleW;
      const localBottomY = barHeightPt;
      const { vx, vy } = fieldLocalPtToVisualPt(
        fieldXPt,
        fieldYPt,
        fieldWidthPt,
        fieldHeightPt,
        field.rotation,
        localX,
        localBottomY,
      );
      const { x, y } = visualPtToPdfPt(vx, vy, targetCropBox, targetRotation);

      page.drawRectangle({
        x,
        y,
        width: run.width * moduleW,
        height: barHeightPt,
        color: pdfColor,
        rotate: degrees(pdfAngle),
      });
    }

    if (showText) {
      const { font, isStandard } = await resolveFieldFont(
        outDoc,
        field.fontId || 'Helvetica',
        customFonts,
        fontCache,
      );
      const label = isStandard ? sanitizeForStandardFont(bars.text) : bars.text;
      const textW = font.widthOfTextAtSize(label, labelFontSize);
      const localX = Math.max(0, (fieldWidthPt - textW) / 2);
      const localY = barHeightPt + labelFontSize * 1.05;
      const { vx, vy } = fieldLocalPtToVisualPt(
        fieldXPt,
        fieldYPt,
        fieldWidthPt,
        fieldHeightPt,
        field.rotation,
        localX,
        localY,
      );
      const { x, y } = visualPtToPdfPt(vx, vy, targetCropBox, targetRotation);
      page.drawText(label, {
        x,
        y,
        size: labelFontSize,
        font,
        color: pdfColor,
        rotate: degrees(pdfAngle),
      });
    }
  }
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

interface PreparedSourcePage {
  formRef: PDFRef | null;
  mediaBox: PDFArray;
  cropBox?: PDFObject;
  trimBox?: PDFObject;
  bleedBox?: PDFObject;
  artBox?: PDFObject;
  rotate?: PDFObject;
  userUnit?: PDFObject;
  group?: PDFObject;
  separationInfo?: PDFObject;
  metadata?: PDFObject;
  /** Pre-copied annotation entry maps (without /P) so indirect streams like /AP are shared across records */
  annotEntries?: [PDFName, PDFObject][][];
}

/**
 * Copy a source page's content stream(s), resources, boxes, and prepress attributes
 * into `outDoc` using a single shared `PDFObjectCopier` so that:
 *  - Original artwork coordinates & non-zero MediaBox origins are preserved 1:1 (no clipping or shift)
 *  - Single plain content streams keep their raw bytes & original filter untouched (no re-encoding)
 *  - OCG references inside Resources match the document's /OCProperties
 *  - Page /Group, /UserUnit, /ArtBox, /SeparationInfo, /Metadata, and /Annots are preserved
 */
function prepareSourcePage(
  srcDoc: PDFDocument,
  outDoc: PDFDocument,
  copier: PDFObjectCopier,
  pageIndex: number,
): PreparedSourcePage {
  const N = (s: string) => PDFName.of(s);
  const ctx = outDoc.context;
  const srcPage = srcDoc.getPage(pageIndex);
  const node = srcPage.node;

  const rawMediaBox = node.MediaBox();
  const mediaBox = copier.copy(rawMediaBox) as PDFArray;
  const mb = srcPage.getMediaBox();

  let formRef: PDFRef | null = null;
  const contents = node.Contents();
  if (contents) {
    const rawItems =
      contents instanceof PDFArray
        ? contents.asArray().map((r) => srcDoc.context.lookup(r)).filter(Boolean)
        : [contents];

    if (rawItems.length > 0) {
      const formMeta: {
        Type: string;
        Subtype: string;
        FormType: number;
        BBox: number[];
        Resources?: PDFObject;
      } = {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: [mb.x, mb.y, mb.x + mb.width, mb.y + mb.height],
      };

      const res = node.getInheritableAttribute(N('Resources'));
      if (res) formMeta.Resources = copier.copy(res);

      const singleRaw = rawItems.length === 1 && rawItems[0] instanceof PDFRawStream ? rawItems[0] : null;
      const isPlainSingleStream =
        singleRaw !== null &&
        singleRaw.dict
          .keys()
          .every((k) => ['/Length', '/Filter', '/DecodeParms'].includes(k.asString()));

      if (isPlainSingleStream && singleRaw) {
        const dict = ctx.obj(formMeta);
        for (const k of ['Filter', 'DecodeParms']) {
          const v = singleRaw.dict.get(N(k));
          if (v) dict.set(N(k), copier.copy(v));
        }
        formRef = ctx.register(PDFRawStream.of(dict, singleRaw.getContents()));
      } else {
        const parts: Uint8Array[] = [];
        for (const st of rawItems) {
          if (st instanceof PDFRawStream) {
            parts.push(decodePDFRawStream(st).decode(), new Uint8Array([10]));
          } else if (st instanceof PDFContentStream) {
            parts.push(st.getUnencodedContents(), new Uint8Array([10]));
          }
        }
        if (parts.length > 0) {
          formRef = ctx.register(ctx.flateStream(concatBytes(parts), formMeta));
        }
      }
    }
  }

  const copyOptional = (key: string, inheritable = false): PDFObject | undefined => {
    const attr = inheritable ? node.getInheritableAttribute(N(key)) : node.get(N(key));
    return attr ? copier.copy(attr) : undefined;
  };

  // Pre-copy annotations (excluding /P back-reference to avoid copying the source page node)
  let annotEntries: [PDFName, PDFObject][][] | undefined;
  const srcAnnots = node.Annots();
  if (srcAnnots && srcAnnots.size() > 0) {
    const entriesList: [PDFName, PDFObject][][] = [];
    for (let i = 0; i < srcAnnots.size(); i++) {
      const annot = srcAnnots.lookupMaybe(i, PDFDict);
      if (!annot) continue;
      const pairs: [PDFName, PDFObject][] = [];
      for (const [k, v] of annot.entries()) {
        if (k.asString() === '/P') continue;
        pairs.push([k, copier.copy(v)]);
      }
      entriesList.push(pairs);
    }
    if (entriesList.length > 0) {
      annotEntries = entriesList;
    }
  }

  return {
    formRef,
    mediaBox,
    cropBox: copyOptional('CropBox', true),
    trimBox: copyOptional('TrimBox'),
    bleedBox: copyOptional('BleedBox'),
    artBox: copyOptional('ArtBox'),
    rotate: copyOptional('Rotate', true),
    userUnit: copyOptional('UserUnit'),
    group: copyOptional('Group'),
    separationInfo: copyOptional('SeparationInfo'),
    metadata: copyOptional('Metadata'),
    annotEntries,
  };
}

/**
 * Preserve document-level print metadata (/OutputIntents, /OCProperties, /Metadata, /AcroForm)
 * and trailer /Info dictionary (e.g. /GTS_PDFXVersion, /Trapped) using the same copier.
 */
function copyDocumentPreservationEntries(
  srcDoc: PDFDocument,
  outDoc: PDFDocument,
  copier: PDFObjectCopier,
): void {
  const N = (s: string) => PDFName.of(s);
  for (const key of ['OutputIntents', 'OCProperties', 'Metadata', 'AcroForm']) {
    const v = srcDoc.catalog.get(N(key));
    if (v) outDoc.catalog.set(N(key), copier.copy(v));
  }
  const srcInfo = srcDoc.context.trailerInfo.Info;
  if (srcInfo) {
    outDoc.context.trailerInfo.Info = copier.copy(srcInfo);
  }
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface ExportJobParams {
  basePdf: LoadedPdf;
  spreadsheet: SpreadsheetData | null;
  numberingRules: NumberingRule[];
  fields: VdpField[];
  customFonts: CustomFontAsset[];
  exportSettings: ExportSettings;
  pageSheetAssignments?: PageSheetAssignments;
  onProgress?: (progress: ExportProgress) => void;
  abortSignal?: AbortSignal;
}

interface ExportWorkItem {
  sheet: SpreadsheetSheet | null;
  recordIndexInSheet: number;
  pageIndices: number[];
}

/**
 * Generate press-ready, non-destructive VDP PDF(s) matching the exact dimensions,
 * MediaBox, CropBox, TrimBox, BleedBox, and Rotation of the input PDF.
 * Original base PDF pages are embedded ONCE per output file as untouched Form XObjects.
 */
export async function exportVdpPdfs(params: ExportJobParams): Promise<ExportedFile[]> {
  const {
    basePdf,
    spreadsheet,
    numberingRules,
    fields,
    customFonts,
    exportSettings,
    pageSheetAssignments,
    onProgress,
    abortSignal,
  } = params;

  const groups = buildSheetExportGroups(
    basePdf.pageCount,
    spreadsheet,
    numberingRules,
    pageSheetAssignments,
  );

  const workItems: ExportWorkItem[] = [];
  for (const group of groups) {
    for (let r = 0; r < group.recordCount; r++) {
      workItems.push({
        sheet: group.sheet,
        recordIndexInSheet: r,
        pageIndices: group.pageIndices,
      });
    }
  }

  const totalRecords = workItems.length;
  if (totalRecords <= 0) {
    throw new Error('No records to export. Import a spreadsheet or add a sequential numbering rule.');
  }

  const chunkSize =
    exportSettings.chunkSize > 0 ? Math.max(1, Math.floor(exportSettings.chunkSize)) : totalRecords;
  const totalChunks = Math.ceil(totalRecords / chunkSize);
  const prefix = (exportSettings.fileNamePrefix || 'vdp-output').trim().replace(/\.pdf$/i, '');

  const fieldsByPage = new Map<number, VdpField[]>();
  for (const field of fields) {
    const list = fieldsByPage.get(field.pageIndex) ?? [];
    list.push(field);
    fieldsByPage.set(field.pageIndex, list);
  }

  const results: ExportedFile[] = [];

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    if (abortSignal?.aborted) throw new Error('Export cancelled.');

    const recordStart = chunkIdx * chunkSize;
    const recordEnd = Math.min(totalRecords, recordStart + chunkSize);
    const chunkCount = recordEnd - recordStart;

    onProgress?.({
      phase: 'preparing',
      currentRecord: recordStart,
      totalRecords,
      currentChunk: chunkIdx + 1,
      totalChunks,
      message: `Embedding base PDF Form XObjects (file ${chunkIdx + 1} of ${totalChunks})...`,
    });

    const srcDoc = await PDFDocument.load(basePdf.bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    const outDoc = await PDFDocument.create({ updateMetadata: false });
    outDoc.registerFontkit(fontkit);
    const copier = PDFObjectCopier.for(srcDoc.context, outDoc.context);
    const fontCache = new Map<string, FontCacheEntry>();

    // Preserve document-level color profiles, layers (/OCProperties), XMP metadata, and /Info
    copyDocumentPreservationEntries(srcDoc, outDoc, copier);

    // Prepare only the base PDF pages actually referenced by this chunk ONCE as Form XObjects
    const preparedByPageIndex = new Map<number, PreparedSourcePage>();
    for (let offset = 0; offset < chunkCount; offset++) {
      for (const p of workItems[recordStart + offset].pageIndices) {
        if (!preparedByPageIndex.has(p)) {
          preparedByPageIndex.set(p, prepareSourcePage(srcDoc, outDoc, copier, p));
        }
      }
    }

    const N = (s: string) => PDFName.of(s);

    for (let offset = 0; offset < chunkCount; offset++) {
      if (abortSignal?.aborted) throw new Error('Export cancelled.');
      const itemIdx = recordStart + offset;
      const item = workItems[itemIdx];
      const record = getRecordAtIndex(
        item.recordIndexInSheet,
        spreadsheet,
        numberingRules,
        item.sheet,
      );

      for (const p of item.pageIndices) {
        const meta = basePdf.pages[p];
        const prepared = preparedByPageIndex.get(p);
        if (!meta || !prepared) continue;

        const outPage = outDoc.addPage([meta.mediaBox.width, meta.mediaBox.height]);
        outPage.node.set(N('MediaBox'), prepared.mediaBox.clone());
        if (prepared.cropBox) {
          outPage.node.set(N('CropBox'), prepared.cropBox.clone());
        }
        if (prepared.trimBox) {
          outPage.node.set(N('TrimBox'), prepared.trimBox.clone());
        }
        if (prepared.bleedBox) {
          outPage.node.set(N('BleedBox'), prepared.bleedBox.clone());
        }
        if (prepared.artBox) {
          outPage.node.set(N('ArtBox'), prepared.artBox.clone());
        }
        if (prepared.rotate) {
          outPage.node.set(N('Rotate'), prepared.rotate.clone());
        }
        if (prepared.userUnit) {
          outPage.node.set(N('UserUnit'), prepared.userUnit.clone());
        }
        if (prepared.group) {
          outPage.node.set(N('Group'), prepared.group.clone());
        }
        if (prepared.separationInfo) {
          outPage.node.set(N('SeparationInfo'), prepared.separationInfo.clone());
        }
        if (prepared.metadata) {
          outPage.node.set(N('Metadata'), prepared.metadata.clone());
        }
        if (prepared.annotEntries && prepared.annotEntries.length > 0) {
          const annotRefs: PDFRef[] = [];
          for (const entries of prepared.annotEntries) {
            const annotDict = outDoc.context.obj({});
            for (const [k, v] of entries) {
              annotDict.set(k, v.clone());
            }
            annotDict.set(N('P'), outPage.ref);
            annotRefs.push(outDoc.context.register(annotDict));
          }
          outPage.node.set(N('Annots'), outDoc.context.obj(annotRefs));
        }

        // Draw untouched original page Form XObject at identity CTM (BBox matches exact MediaBox)
        if (prepared.formRef) {
          const xObjName = outPage.node.newXObject('Art', prepared.formRef);
          outPage.pushOperators(pushGraphicsState(), drawObject(xObjName), popGraphicsState());
        }

        // Overlay variable fields in true CMYK
        const pageFields = fieldsByPage.get(p) ?? [];
        for (const field of pageFields) {
          await drawFieldOnPage(
            outDoc,
            outPage,
            field,
            record,
            meta.cropBox,
            meta.rotation,
            customFonts,
            fontCache,
          );
        }
      }

      if (offset % 10 === 0 || offset === chunkCount - 1) {
        onProgress?.({
          phase: 'rendering',
          currentRecord: itemIdx + 1,
          totalRecords,
          currentChunk: chunkIdx + 1,
          totalChunks,
          message: `Processing record ${itemIdx + 1} of ${totalRecords}...`,
        });
        await yieldToMainThread();
      }
    }

    onProgress?.({
      phase: 'saving',
      currentRecord: recordEnd,
      totalRecords,
      currentChunk: chunkIdx + 1,
      totalChunks,
      message: `Serializing PDF ${chunkIdx + 1} of ${totalChunks}...`,
    });
    await yieldToMainThread();

    const pdfBytes = await outDoc.save({ useObjectStreams: true });
    const fileName =
      totalChunks === 1
        ? `${prefix}.pdf`
        : `${prefix}_part${String(chunkIdx + 1).padStart(2, '0')}_${recordStart + 1}-${recordEnd}.pdf`;

    results.push({
      fileName,
      bytes: pdfBytes,
      recordStart: recordStart + 1,
      recordEnd,
      pageCount: outDoc.getPageCount(),
    });
  }

  onProgress?.({
    phase: 'done',
    currentRecord: totalRecords,
    totalRecords,
    currentChunk: totalChunks,
    totalChunks,
    message: `Generated ${results.length} press-ready PDF file${results.length > 1 ? 's' : ''}.`,
  });

  return results;
}

export function triggerPdfDownload(file: ExportedFile): void {
  const blob = new Blob([file.bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
