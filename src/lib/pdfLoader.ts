import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFObjectCopier,
  PDFPage,
  PDFPageLeaf,
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { LoadedPdf } from '../types/vdp';
import { inspectBasePdfBytes } from './pdfInspect';
import {
  findRasterCropMarks,
  type BoxRect,
  type CropMarkDiag,
  type CropMarkResult,
} from './cropMarks';

export { inspectBasePdfBytes };

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Load a base PDF using pdf-lib purely to inspect page count, MediaBox,
 * CropBox, TrimBox, BleedBox, and /Rotate — without altering the bytes.
 */
export async function loadBasePdf(file: File): Promise<LoadedPdf> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  return inspectBasePdfBytes(bytes, file.name);
}

function mergeOcProperties(
  mergedDoc: PDFDocument,
  srcDoc: PDFDocument,
  copier: PDFObjectCopier,
): void {
  const N = (s: string) => PDFName.of(s);
  const srcOcpRaw = srcDoc.catalog.get(N('OCProperties'));
  if (!srcOcpRaw) return;

  const destOcpExisting = mergedDoc.catalog.lookupMaybe(N('OCProperties'), PDFDict);
  if (!destOcpExisting) {
    mergedDoc.catalog.set(N('OCProperties'), copier.copy(srcOcpRaw));
    return;
  }

  const srcOcp = srcDoc.context.lookupMaybe(srcOcpRaw, PDFDict);
  if (!srcOcp) return;

  const appendCopiedArray = (destDict: PDFDict, srcDict: PDFDict, key: string) => {
    const srcArr = srcDict.lookupMaybe(N(key), PDFArray);
    if (!srcArr || srcArr.size() === 0) return;
    let destArr = destDict.lookupMaybe(N(key), PDFArray);
    if (!destArr) {
      destArr = mergedDoc.context.obj([]);
      destDict.set(N(key), destArr);
    }
    for (let i = 0; i < srcArr.size(); i++) {
      destArr.push(copier.copy(srcArr.get(i)));
    }
  };

  appendCopiedArray(destOcpExisting, srcOcp, 'OCGs');

  const srcD = srcOcp.lookupMaybe(N('D'), PDFDict);
  if (srcD) {
    let destD = destOcpExisting.lookupMaybe(N('D'), PDFDict);
    if (!destD) {
      destOcpExisting.set(N('D'), copier.copy(srcD));
    } else {
      for (const k of ['ON', 'OFF', 'Order', 'RBGroups', 'AS']) {
        appendCopiedArray(destD, srcD, k);
      }
    }
  }
}

function appendDocumentWithPreservedCatalog(
  mergedDoc: PDFDocument,
  srcDoc: PDFDocument,
  onPageAdded: (srcPageIndex: number) => void,
): void {
  const N = (s: string) => PDFName.of(s);
  const copier = PDFObjectCopier.for(srcDoc.context, mergedDoc.context);

  const srcPages = srcDoc.getPages();
  for (let i = 0; i < srcPages.length; i++) {
    const copiedNode = copier.copy(srcPages[i].node) as PDFPageLeaf;
    const ref = mergedDoc.context.register(copiedNode);
    mergedDoc.addPage(PDFPage.of(copiedNode, ref, mergedDoc));
    onPageAdded(i);
  }

  if (!mergedDoc.catalog.get(N('OutputIntents'))) {
    const oi = srcDoc.catalog.get(N('OutputIntents'));
    if (oi) mergedDoc.catalog.set(N('OutputIntents'), copier.copy(oi));
  }

  mergeOcProperties(mergedDoc, srcDoc, copier);
}

/**
 * Load one or more PDF files (optionally appending to an existing LoadedPdf)
 * by copying all pages into a single combined PDFDocument while preserving
 * each page's boxes, rotation, layers (/OCProperties), color profiles (/OutputIntents),
 * and source file name.
 */
export async function loadAndMergePdfs(
  files: File[],
  existing: LoadedPdf | null = null,
): Promise<LoadedPdf> {
  if (!existing && files.length === 1) {
    return loadBasePdf(files[0]);
  }

  const mergedDoc = await PDFDocument.create({ updateMetadata: false });
  const sourceNames: string[] = [];

  if (existing) {
    const existingDoc = await PDFDocument.load(existing.bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    appendDocumentWithPreservedCatalog(mergedDoc, existingDoc, (idx) => {
      sourceNames.push(existing.pages[idx]?.sourceFileName ?? existing.fileName);
    });
  }

  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const srcDoc = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    appendDocumentWithPreservedCatalog(mergedDoc, srcDoc, () => {
      sourceNames.push(file.name);
    });
  }

  const combinedBytes = await mergedDoc.save({ useObjectStreams: true });
  const combinedName = existing
    ? `${existing.fileName.replace(/\.pdf$/i, '')} + ${files.length} PDF${files.length > 1 ? 's' : ''}`
    : files.length === 1
      ? files[0].name
      : `${files.length} combined PDFs`;

  const inspected = await inspectBasePdfBytes(combinedBytes, combinedName);
  inspected.pages = inspected.pages.map((p, idx) => ({
    ...p,
    sourceFileName: sourceNames[idx] ?? combinedName,
  }));
  return inspected;
}

/**
 * Create a pdf.js document proxy from a copy of the PDF bytes (pdf.js transfers
 * its input buffer to a worker, so we slice a fresh copy to keep the original
 * untouched for pdf-lib export).
 */
export async function openPdfJsDocument(bytes: Uint8Array): Promise<pdfjsLib.PDFDocumentProxy> {
  const copy = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({ data: copy });
  return loadingTask.promise;
}

/**
 * Render a single pdf.js page onto a target HTMLCanvasElement at the desired CSS scale.
 * Accounts for devicePixelRatio for crisp HiDPI preview.
 */
export async function renderPdfJsPageToCanvas(
  pdfJsDoc: pdfjsLib.PDFDocumentProxy,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  cssScale: number,
): Promise<{ cssWidth: number; cssHeight: number }> {
  const page = await pdfJsDoc.getPage(pageIndex + 1);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const viewport = page.getViewport({ scale: cssScale });
  const hiDpiViewport = page.getViewport({ scale: cssScale * dpr });

  canvas.width = Math.max(1, Math.floor(hiDpiViewport.width));
  canvas.height = Math.max(1, Math.floor(hiDpiViewport.height));
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D canvas context');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    viewport: hiDpiViewport,
    canvas,
  }).promise;

  return { cssWidth: viewport.width, cssHeight: viewport.height };
}

/**
 * Raster crop-mark scanner for PDFs: lazily opens the PDF via pdf.js and renders
 * pages onto an offscreen canvas (at up to 240 dpi / 2400 px max dimension) to
 * detect rasterised crop marks when TrimBox and vector crop marks are absent.
 */
export function createPdfRasterCropMarkScanner(bytes: Uint8Array): {
  scan: (pageIndex: number, media: BoxRect, diag: CropMarkDiag) => Promise<CropMarkResult | null>;
  close: () => void;
} {
  let docPromise: Promise<pdfjsLib.PDFDocumentProxy> | null = null;
  let docInstance: pdfjsLib.PDFDocumentProxy | null = null;

  async function scan(
    pageIndex: number,
    media: BoxRect,
    diag: CropMarkDiag,
  ): Promise<CropMarkResult | null> {
    if (typeof document === 'undefined') return null;
    if (!docPromise) {
      docPromise = openPdfJsDocument(bytes).then((d) => {
        docInstance = d;
        return d;
      });
    }
    const d = await docPromise;
    const page = await d.getPage(pageIndex + 1);
    try {
      const w = media.x1 - media.x0;
      const h = media.y1 - media.y0;
      const scale = Math.min(240 / 72, 2400 / Math.max(w, h));
      const vp = page.getViewport({ scale, rotation: 0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvasContext: ctx,
        viewport: vp,
        canvas,
        intent: 'print',
      }).promise;
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const vb = vp.viewBox;
      const viewBox: BoxRect =
        vb && vb.length === 4 ? { x0: vb[0], y0: vb[1], x1: vb[2], y1: vb[3] } : media;
      return findRasterCropMarks(px, canvas.width, canvas.height, media, diag, viewBox);
    } finally {
      page.cleanup();
    }
  }

  function close() {
    if (docInstance) {
      void docInstance.destroy();
      docInstance = null;
    } else if (docPromise) {
      void docPromise.then((d) => d.destroy()).catch(() => {});
    }
    docPromise = null;
  }

  return { scan, close };
}
