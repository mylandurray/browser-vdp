import {
  PDFDocument,
  StandardFonts,
  cmyk,
  degrees,
  type PDFFont,
  type PDFPage,
  type PDFEmbeddedPage,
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

    const srcDoc = await PDFDocument.load(basePdf.bytes, { ignoreEncryption: false });
    const outDoc = await PDFDocument.create();
    outDoc.registerFontkit(fontkit);
    const fontCache = new Map<string, FontCacheEntry>();

    // Embed only the base PDF pages actually referenced by this chunk ONCE as Form XObjects
    const embeddedByPageIndex = new Map<number, PDFEmbeddedPage | null>();
    for (let offset = 0; offset < chunkCount; offset++) {
      for (const p of workItems[recordStart + offset].pageIndices) {
        if (!embeddedByPageIndex.has(p)) {
          const srcPage = srcDoc.getPage(p);
          const hasContents = Boolean(srcPage.node.Contents());
          embeddedByPageIndex.set(p, hasContents ? await outDoc.embedPage(srcPage) : null);
        }
      }
    }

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
        if (!meta) continue;
        const embedded = embeddedByPageIndex.get(p);

        const outPage = outDoc.addPage([meta.mediaBox.width, meta.mediaBox.height]);
        outPage.setMediaBox(meta.mediaBox.x, meta.mediaBox.y, meta.mediaBox.width, meta.mediaBox.height);
        outPage.setCropBox(meta.cropBox.x, meta.cropBox.y, meta.cropBox.width, meta.cropBox.height);
        if (meta.trimBox) {
          outPage.setTrimBox(meta.trimBox.x, meta.trimBox.y, meta.trimBox.width, meta.trimBox.height);
        }
        if (meta.bleedBox) {
          outPage.setBleedBox(meta.bleedBox.x, meta.bleedBox.y, meta.bleedBox.width, meta.bleedBox.height);
        }
        if (meta.rotation !== 0) {
          outPage.setRotation(degrees(meta.rotation));
        }

        // Draw untouched original page Form XObject (skip if blank page with no Contents stream)
        if (embedded) {
          outPage.drawPage(embedded, {
            x: meta.mediaBox.x,
            y: meta.mediaBox.y,
          });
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
