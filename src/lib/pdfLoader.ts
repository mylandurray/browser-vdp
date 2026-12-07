import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { LoadedPdf } from '../types/vdp';
import { inspectBasePdfBytes } from './pdfInspect';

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

/**
 * Load one or more PDF files (optionally appending to an existing LoadedPdf)
 * by copying all pages into a single combined PDFDocument while preserving
 * each page's boxes, rotation, and source file name.
 */
export async function loadAndMergePdfs(
  files: File[],
  existing: LoadedPdf | null = null,
): Promise<LoadedPdf> {
  if (!existing && files.length === 1) {
    return loadBasePdf(files[0]);
  }

  const mergedDoc = await PDFDocument.create();
  const sourceNames: string[] = [];

  if (existing) {
    const existingDoc = await PDFDocument.load(existing.bytes, { ignoreEncryption: false });
    const copied = await mergedDoc.copyPages(existingDoc, existingDoc.getPageIndices());
    copied.forEach((p, idx) => {
      mergedDoc.addPage(p);
      sourceNames.push(existing.pages[idx]?.sourceFileName ?? existing.fileName);
    });
  }

  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const srcDoc = await PDFDocument.load(bytes, { ignoreEncryption: false });
    const copied = await mergedDoc.copyPages(srcDoc, srcDoc.getPageIndices());
    copied.forEach((p) => {
      mergedDoc.addPage(p);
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
