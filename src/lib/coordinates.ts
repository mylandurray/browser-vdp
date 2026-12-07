import type { CmykColor, PageRotation, PdfBox, PdfPageMeta, RectMm } from '../types/vdp';

/** Exact PostScript/PDF points per millimetre: 72 pt / 25.4 mm */
export const PT_PER_MM = 72 / 25.4;
export const MM_PER_PT = 25.4 / 72;

export function mmToPt(mm: number): number {
  return mm * PT_PER_MM;
}

export function ptToMm(pt: number): number {
  return pt * MM_PER_PT;
}

export function roundMm(mm: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(mm * factor) / factor;
}

export function normalizePageRotation(deg: number): PageRotation {
  const norm = ((Math.round(deg) % 360) + 360) % 360;
  if (norm === 90 || norm === 180 || norm === 270) return norm;
  return 0;
}

/**
 * Convert a point in visual top-left PDF-point space (origin at top-left of the
 * visible CropBox after applying page /Rotate) into the page's unrotated
 * bottom-left PDF user space.
 */
export function visualPtToPdfPt(
  vx: number,
  vy: number,
  cropBox: PdfBox,
  rotation: PageRotation,
): { x: number; y: number } {
  switch (rotation) {
    case 0:
      return {
        x: cropBox.x + vx,
        y: cropBox.y + (cropBox.height - vy),
      };
    case 90:
      return {
        x: cropBox.x + vy,
        y: cropBox.y + vx,
      };
    case 180:
      return {
        x: cropBox.x + (cropBox.width - vx),
        y: cropBox.y + vy,
      };
    case 270:
      return {
        x: cropBox.x + (cropBox.width - vy),
        y: cropBox.y + (cropBox.height - vx),
      };
  }
}

/**
 * Inverse of visualPtToPdfPt: converts a raw unrotated bottom-left PDF point
 * into visual top-left PDF-point space relative to CropBox + /Rotate.
 */
export function pdfPtToVisualPt(
  px: number,
  py: number,
  cropBox: PdfBox,
  rotation: PageRotation,
): { vx: number; vy: number } {
  const rx = px - cropBox.x;
  const ry = py - cropBox.y;
  switch (rotation) {
    case 0:
      return { vx: rx, vy: cropBox.height - ry };
    case 90:
      return { vx: ry, vy: rx };
    case 180:
      return { vx: cropBox.width - rx, vy: ry };
    case 270:
      return { vx: cropBox.height - ry, vy: cropBox.width - rx };
  }
}

/**
 * Convert a raw PDF box (e.g. TrimBox or BleedBox) into visual top-left mm
 * coordinates relative to the page's CropBox and /Rotate.
 */
export function pdfBoxToVisualRectMm(
  box: PdfBox,
  cropBox: PdfBox,
  rotation: PageRotation,
): RectMm {
  const corners = [
    pdfPtToVisualPt(box.x, box.y, cropBox, rotation),
    pdfPtToVisualPt(box.x + box.width, box.y, cropBox, rotation),
    pdfPtToVisualPt(box.x, box.y + box.height, cropBox, rotation),
    pdfPtToVisualPt(box.x + box.width, box.y + box.height, cropBox, rotation),
  ];
  const minX = Math.min(...corners.map((c) => c.vx));
  const maxX = Math.max(...corners.map((c) => c.vx));
  const minY = Math.min(...corners.map((c) => c.vy));
  const maxY = Math.max(...corners.map((c) => c.vy));
  return {
    x: roundMm(ptToMm(minX), 2),
    y: roundMm(ptToMm(minY), 2),
    width: roundMm(ptToMm(maxX - minX), 2),
    height: roundMm(ptToMm(maxY - minY), 2),
  };
}

/**
 * Given a visual clockwise rotation angle `fieldRotationDeg` (UI space) on a page
 * with PDF `/Rotate` = `pageRotation`, return the counter-clockwise PDF angle in
 * degrees for pdf-lib's `degrees(...)`.
 *
 * Derivation:
 * - Visual +x axis in unrotated PDF space has angle:
 *   rot=0 -> 0°, rot=90 -> +90°, rot=180 -> 180°, rot=270 -> 270° (-90°)
 * - Rotating clockwise by `fieldRotationDeg` in visual space subtracts `fieldRotationDeg`
 *   from the CCW angle in PDF space.
 */
export function visualRotationToPdfDegrees(
  fieldRotationDeg: number,
  pageRotation: PageRotation,
): number {
  const raw = (pageRotation - fieldRotationDeg) % 360;
  return raw < 0 ? raw + 360 : raw;
}

/**
 * Transform a local point `(lx, ly)` inside a field box (in pt, where `lx` goes right
 * along the field and `ly` goes down from the field's top-left corner, rotated clockwise
 * around the field's center by `fieldRotationDeg`) into visual page coordinates `(vx, vy)`.
 */
export function fieldLocalPtToVisualPt(
  fieldXPt: number,
  fieldYPt: number,
  fieldWidthPt: number,
  fieldHeightPt: number,
  fieldRotationDeg: number,
  localXPt: number,
  localYPt: number,
): { vx: number; vy: number } {
  const cx = fieldXPt + fieldWidthPt / 2;
  const cy = fieldYPt + fieldHeightPt / 2;
  const dx = localXPt - fieldWidthPt / 2;
  const dy = localYPt - fieldHeightPt / 2;
  const rad = (fieldRotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    vx: cx + dx * cos - dy * sin,
    vy: cy + dx * sin + dy * cos,
  };
}

/**
 * Convert CMYK (0-100) to approximate CSS rgb() string for screen preview only.
 * Actual PDF output always uses true `cmyk(c/100, m/100, y/100, k/100)`.
 */
export function cmykToPreviewCss(color: CmykColor): string {
  const c = Math.max(0, Math.min(100, color.c)) / 100;
  const m = Math.max(0, Math.min(100, color.m)) / 100;
  const y = Math.max(0, Math.min(100, color.y)) / 100;
  const k = Math.max(0, Math.min(100, color.k)) / 100;
  const r = Math.round(255 * (1 - c) * (1 - k));
  const g = Math.round(255 * (1 - m) * (1 - k));
  const b = Math.round(255 * (1 - y) * (1 - k));
  return `rgb(${r}, ${g}, ${b})`;
}

export function buildPageMeta(
  pageIndex: number,
  mediaBox: PdfBox,
  cropBox: PdfBox | null,
  trimBox: PdfBox | null,
  bleedBox: PdfBox | null,
  rotationDeg: number,
): PdfPageMeta {
  const rotation = normalizePageRotation(rotationDeg);
  const effectiveCrop = cropBox ?? mediaBox;
  const isSwapped = rotation === 90 || rotation === 270;
  const visualWidthPt = isSwapped ? effectiveCrop.height : effectiveCrop.width;
  const visualHeightPt = isSwapped ? effectiveCrop.width : effectiveCrop.height;

  return {
    pageIndex,
    rotation,
    mediaBox,
    cropBox: effectiveCrop,
    trimBox,
    bleedBox,
    visualWidthPt,
    visualHeightPt,
    visualWidthMm: roundMm(ptToMm(visualWidthPt), 2),
    visualHeightMm: roundMm(ptToMm(visualHeightPt), 2),
    trimBoxMm: trimBox ? pdfBoxToVisualRectMm(trimBox, effectiveCrop, rotation) : null,
    bleedBoxMm: bleedBox ? pdfBoxToVisualRectMm(bleedBox, effectiveCrop, rotation) : null,
  };
}
