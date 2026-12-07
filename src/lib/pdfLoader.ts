import { PDFDocument, PDFName, PDFArray, PDFNumber } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { LoadedPdf, PdfBox, PdfPageMeta } from '../types/vdp';
import { buildPageMeta } from './coordinates';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function readOptionalBox(pageNode: ReturnType<PDFDocument['getPage']>['node'], key: string): PdfBox | null {
  const raw = pageNode.lookup(PDFName.of(key));
  if (!(raw instanceof PDFArray) || raw.size() < 4) return null;
  const nums: number[] = [];
  for (let i = 0; i < 4; i++) {
    const item = raw.lookup(i);
    if (item instanceof PDFNumber) {
      nums.push(item.asNumber());
    } else {
      return null;
    }
  }
  const [x1, y1, x2, y2] = nums;
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * Load a base PDF using pdf-lib purely to inspect page count, MediaBox,
 * CropBox, TrimBox, BleedBox, and /Rotate — without altering the bytes.
 */
export async function loadBasePdf(file: File): Promise<LoadedPdf> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  return inspectBasePdfBytes(bytes, file.name);
}

export async function inspectBasePdfBytes(bytes: Uint8Array, fileName: string): Promise<LoadedPdf> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false });
  const pages: PdfPageMeta[] = [];

  for (let i = 0; i < doc.getPageCount(); i++) {
    const page = doc.getPage(i);
    const mediaBox = page.getMediaBox();
    const rawCrop = readOptionalBox(page.node, 'CropBox');
    const rawTrim = readOptionalBox(page.node, 'TrimBox');
    const rawBleed = readOptionalBox(page.node, 'BleedBox');
    const rotationDeg = page.getRotation().angle;

    pages.push(buildPageMeta(i, mediaBox, rawCrop, rawTrim, rawBleed, rotationDeg));
  }

  return {
    fileName,
    bytes,
    pageCount: pages.length,
    pages,
  };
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
