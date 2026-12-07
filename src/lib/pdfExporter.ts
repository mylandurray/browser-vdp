import { PDFDocument, StandardFonts, cmyk, degrees, type PDFFont, type PDFPage, type PDFEmbeddedPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type {
  CmykColor,
  CustomFontAsset,
  ExportSettings,
  ImpositionSettings,
  LoadedPdf,
  NumberingRule,
  PageRotation,
  PdfBox,
  PdfPageMeta,
  SpreadsheetData,
  StandardFontKey,
  VdpField,
} from '../types/vdp';
import {
  fieldLocalPtToVisualPt,
  mmToPt,
  visualPtToPdfPt,
  visualRotationToPdfDegrees,
} from './coordinates';
import { getRecordAtIndex, getTotalRecordCount } from './dataSources';
import { resolveTemplate, wrapTextLines } from './templateEngine';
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

export interface ComputedImpositionLayout {
  columns: number;
  rows: number;
  perSheet: number;
  sheetWidthPt: number;
  sheetHeightPt: number;
  itemWidthPt: number;
  itemHeightPt: number;
  gutterXPt: number;
  gutterYPt: number;
  gridOriginXPt: number;
  gridOriginYPt: number;
  fits: boolean;
}

/**
 * Calculate the N-Up imposition grid dimensions (in PDF points) centered on the press sheet.
 */
export function computeImpositionLayout(
  imposition: ImpositionSettings,
  pageMeta: PdfPageMeta,
): ComputedImpositionLayout {
  const sheetWidthPt = mmToPt(imposition.sheetWidthMm);
  const sheetHeightPt = mmToPt(imposition.sheetHeightMm);
  const itemWidthPt = pageMeta.visualWidthPt;
  const itemHeightPt = pageMeta.visualHeightPt;
  const gutterXPt = mmToPt(Math.max(0, imposition.gutterXMm));
  const gutterYPt = mmToPt(Math.max(0, imposition.gutterYMm));
  const marginPt = mmToPt(Math.max(0, imposition.marginMm));

  const usableW = Math.max(0, sheetWidthPt - marginPt * 2);
  const usableH = Math.max(0, sheetHeightPt - marginPt * 2);

  let columns = Math.max(1, Math.floor(imposition.columns));
  let rows = Math.max(1, Math.floor(imposition.rows));

  if (imposition.autoFit) {
    columns = Math.max(1, Math.floor((usableW + gutterXPt) / (itemWidthPt + gutterXPt)));
    rows = Math.max(1, Math.floor((usableH + gutterYPt) / (itemHeightPt + gutterYPt)));
  }

  const totalGridW = columns * itemWidthPt + (columns - 1) * gutterXPt;
  const totalGridH = rows * itemHeightPt + (rows - 1) * gutterYPt;
  const fits = totalGridW <= sheetWidthPt + 0.5 && totalGridH <= sheetHeightPt + 0.5;

  const gridOriginXPt = (sheetWidthPt - totalGridW) / 2;
  const gridOriginYPt = (sheetHeightPt - totalGridH) / 2;

  return {
    columns,
    rows,
    perSheet: columns * rows,
    sheetWidthPt,
    sheetHeightPt,
    itemWidthPt,
    itemHeightPt,
    gutterXPt,
    gutterYPt,
    gridOriginXPt,
    gridOriginYPt,
    fits,
  };
}

/**
 * Determine which 0-based record index (within a chunk of `chunkCount` records)
 * belongs at `(sheetIdx, slotIdx)` for N-Up imposition.
 * Returns null if the slot is empty (trailing sheet padding).
 */
export function getImposedRecordOffset(
  sheetIdx: number,
  slotIdx: number,
  totalSheets: number,
  perSheet: number,
  chunkCount: number,
  cutAndStack: boolean,
): number | null {
  const offset = cutAndStack
    ? slotIdx * totalSheets + sheetIdx
    : sheetIdx * perSheet + slotIdx;
  return offset < chunkCount ? offset : null;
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
  const resolved = resolveTemplate(field.template, record, field.suppressBlankLines);
  if (!resolved.trim()) return;

  const fieldXPt = mmToPt(field.xMm);
  const fieldYPt = mmToPt(field.yMm);
  const fieldWidthPt = mmToPt(field.widthMm);
  const fieldHeightPt = mmToPt(field.heightMm);
  const pdfAngle = visualRotationToPdfDegrees(field.rotation, targetRotation);
  const pdfColor = toPdfCmyk(field.color);

  if (field.type === 'text') {
    const { font, isStandard } = await resolveFieldFont(outDoc, field.fontId, customFonts, fontCache);
    const safeText = isStandard ? sanitizeForStandardFont(resolved) : resolved;
    const measure = (s: string) => font.widthOfTextAtSize(s, field.fontSizePt);
    const { lines } = wrapTextLines(safeText, fieldWidthPt, measure);

    const ascentPt = font.heightAtSize(field.fontSizePt, { descender: false });
    const lineStepPt = field.fontSizePt * field.lineHeight;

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
      const localY = ascentPt + i * lineStepPt;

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
        size: field.fontSizePt,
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
    // Slight overlap (0.04pt) prevents hairline anti-aliasing seams between adjacent modules in RIPs
    const overlap = Math.min(0.04, cellPt * 0.05);

    for (let r = 0; r < matrix.size; r++) {
      // Merge horizontal runs of dark modules per row for smaller, cleaner PDF streams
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

/**
 * Draw registration-black (100% CMYK) hairline crop marks around a slot on an N-Up sheet.
 */
function drawCropMarks(
  page: PDFPage,
  slotX: number,
  slotY: number,
  slotW: number,
  slotH: number,
  markLenPt: number,
  offsetPt: number,
): void {
  const regBlack = cmyk(1, 1, 1, 1);
  const thickness = 0.25;

  const corners = [
    { x: slotX, y: slotY, dx: -1, dy: -1 },
    { x: slotX + slotW, y: slotY, dx: 1, dy: -1 },
    { x: slotX, y: slotY + slotH, dx: -1, dy: 1 },
    { x: slotX + slotW, y: slotY + slotH, dx: 1, dy: 1 },
  ];

  for (const c of corners) {
    // Horizontal mark
    page.drawLine({
      start: { x: c.x + c.dx * offsetPt, y: c.y },
      end: { x: c.x + c.dx * (offsetPt + markLenPt), y: c.y },
      thickness,
      color: regBlack,
    });
    // Vertical mark
    page.drawLine({
      start: { x: c.x, y: c.y + c.dy * offsetPt },
      end: { x: c.x, y: c.y + c.dy * (offsetPt + markLenPt) },
      thickness,
      color: regBlack,
    });
  }
}

/**
 * Place an embedded Form XObject (clipped to CropBox) upright inside an N-Up sheet slot.
 */
function drawEmbeddedPageInSlot(
  sheetPage: PDFPage,
  embedded: PDFEmbeddedPage,
  meta: PdfPageMeta,
  slotX: number,
  slotY: number,
): void {
  switch (meta.rotation) {
    case 0:
      sheetPage.drawPage(embedded, { x: slotX, y: slotY });
      break;
    case 90:
      sheetPage.drawPage(embedded, {
        x: slotX,
        y: slotY + meta.visualHeightPt,
        rotate: degrees(-90),
      });
      break;
    case 180:
      sheetPage.drawPage(embedded, {
        x: slotX + meta.visualWidthPt,
        y: slotY + meta.visualHeightPt,
        rotate: degrees(180),
      });
      break;
    case 270:
      sheetPage.drawPage(embedded, {
        x: slotX + meta.visualWidthPt,
        y: slotY,
        rotate: degrees(90),
      });
      break;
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
  onProgress?: (progress: ExportProgress) => void;
  abortSignal?: AbortSignal;
}

/**
 * Generate press-ready, non-destructive VDP PDF(s).
 * Original base PDF pages are embedded ONCE per output file as untouched Form XObjects,
 * preserving all vectors, embedded fonts, CMYK colour profiles, and page boxes.
 */
export async function exportVdpPdfs(params: ExportJobParams): Promise<ExportedFile[]> {
  const {
    basePdf,
    spreadsheet,
    numberingRules,
    fields,
    customFonts,
    exportSettings,
    onProgress,
    abortSignal,
  } = params;

  const totalRecords = getTotalRecordCount(spreadsheet, numberingRules);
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

    if (exportSettings.imposition.mode === 'single-up') {
      // Embed each base PDF page ONCE as an untouched Form XObject
      const embeddedPages: PDFEmbeddedPage[] = [];
      for (let p = 0; p < basePdf.pageCount; p++) {
        const srcPage = srcDoc.getPage(p);
        embeddedPages.push(await outDoc.embedPage(srcPage));
      }

      for (let offset = 0; offset < chunkCount; offset++) {
        if (abortSignal?.aborted) throw new Error('Export cancelled.');
        const recIdx = recordStart + offset;
        const record = getRecordAtIndex(recIdx, spreadsheet, numberingRules);

        for (let p = 0; p < basePdf.pageCount; p++) {
          const meta = basePdf.pages[p];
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

          // Draw untouched original page Form XObject
          outPage.drawPage(embeddedPages[p], {
            x: meta.mediaBox.x,
            y: meta.mediaBox.y,
          });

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
            currentRecord: recIdx + 1,
            totalRecords,
            currentChunk: chunkIdx + 1,
            totalChunks,
            message: `Processing record ${recIdx + 1} of ${totalRecords}...`,
          });
          await yieldToMainThread();
        }
      }
    } else {
      // N-Up Imposition (with optional Cut & Stack + crop marks + duplex column mirroring)
      const imp = exportSettings.imposition;
      const primaryMeta = basePdf.pages[0];
      const layout = computeImpositionLayout(imp, primaryMeta);
      const totalSheets = Math.ceil(chunkCount / layout.perSheet);
      const markLenPt = mmToPt(imp.cropMarkLengthMm);
      const markOffsetPt = mmToPt(imp.cropMarkOffsetMm);

      // Embed each base page clipped to its CropBox ONCE as an untouched Form XObject
      const embeddedPages: PDFEmbeddedPage[] = [];
      for (let p = 0; p < basePdf.pageCount; p++) {
        const srcPage = srcDoc.getPage(p);
        const cb = basePdf.pages[p].cropBox;
        embeddedPages.push(
          await outDoc.embedPage(srcPage, {
            left: cb.x,
            bottom: cb.y,
            right: cb.x + cb.width,
            top: cb.y + cb.height,
          }),
        );
      }

      for (let sheetIdx = 0; sheetIdx < totalSheets; sheetIdx++) {
        if (abortSignal?.aborted) throw new Error('Export cancelled.');

        for (let p = 0; p < basePdf.pageCount; p++) {
          const meta = basePdf.pages[p];
          const sheetPage = outDoc.addPage([layout.sheetWidthPt, layout.sheetHeightPt]);
          const isBackSide = basePdf.pageCount > 1 && p % 2 === 1;
          const pageFields = fieldsByPage.get(p) ?? [];

          for (let row = 0; row < layout.rows; row++) {
            for (let col = 0; col < layout.columns; col++) {
              const slotIdx = row * layout.columns + col;
              const recOffset = getImposedRecordOffset(
                sheetIdx,
                slotIdx,
                totalSheets,
                layout.perSheet,
                chunkCount,
                imp.cutAndStack,
              );
              if (recOffset === null) continue;

              const recIdx = recordStart + recOffset;
              const record = getRecordAtIndex(recIdx, spreadsheet, numberingRules);

              // Mirror columns on back side so duplex flips register front-to-back
              const drawCol = isBackSide ? layout.columns - 1 - col : col;
              const slotX =
                layout.gridOriginXPt + drawCol * (layout.itemWidthPt + layout.gutterXPt);
              // Row 0 is top row visually -> highest Y in PDF bottom-left coordinates
              const slotY =
                layout.gridOriginYPt +
                (layout.rows - 1 - row) * (layout.itemHeightPt + layout.gutterYPt);

              drawEmbeddedPageInSlot(sheetPage, embeddedPages[p], meta, slotX, slotY);

              const slotBox: PdfBox = {
                x: slotX,
                y: slotY,
                width: meta.visualWidthPt,
                height: meta.visualHeightPt,
              };

              for (const field of pageFields) {
                await drawFieldOnPage(
                  outDoc,
                  sheetPage,
                  field,
                  record,
                  slotBox,
                  0,
                  customFonts,
                  fontCache,
                );
              }

              if (imp.cropMarks) {
                drawCropMarks(
                  sheetPage,
                  slotX,
                  slotY,
                  meta.visualWidthPt,
                  meta.visualHeightPt,
                  markLenPt,
                  markOffsetPt,
                );
              }
            }
          }
        }

        const processedSoFar = Math.min(recordEnd, recordStart + (sheetIdx + 1) * layout.perSheet);
        onProgress?.({
          phase: 'rendering',
          currentRecord: processedSoFar,
          totalRecords,
          currentChunk: chunkIdx + 1,
          totalChunks,
          message: `Imposing sheet ${sheetIdx + 1} of ${totalSheets} (file ${chunkIdx + 1}/${totalChunks})...`,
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
