import { PDFDocument, PDFName, PDFArray, PDFNumber } from 'pdf-lib';
import type { LoadedPdf, PdfBox, PdfPageMeta } from '../types/vdp';
import { buildPageMeta } from './coordinates';

function readOptionalBox(
  pageNode: ReturnType<PDFDocument['getPage']>['node'],
  key: string,
  inheritable = false,
): PdfBox | null {
  const attr = inheritable
    ? pageNode.getInheritableAttribute(PDFName.of(key))
    : pageNode.get(PDFName.of(key));
  const raw = attr ? pageNode.context.lookup(attr) : undefined;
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
 * Inspect a PDF's page count, MediaBox, CropBox, TrimBox, BleedBox, and /Rotate
 * using pdf-lib only (browser + Node safe).
 */
export async function inspectBasePdfBytes(bytes: Uint8Array, fileName: string): Promise<LoadedPdf> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  const pages: PdfPageMeta[] = [];

  for (let i = 0; i < doc.getPageCount(); i++) {
    const page = doc.getPage(i);
    const mediaBox = page.getMediaBox();
    const rawCrop = readOptionalBox(page.node, 'CropBox', true);
    const rawTrim = readOptionalBox(page.node, 'TrimBox');
    const rawBleed = readOptionalBox(page.node, 'BleedBox');
    const rotationDeg = page.getRotation().angle;

    const meta = buildPageMeta(i, mediaBox, rawCrop, rawTrim, rawBleed, rotationDeg);
    meta.sourceFileName = fileName;
    pages.push(meta);
  }

  return {
    fileName,
    bytes,
    pageCount: pages.length,
    pages,
  };
}
