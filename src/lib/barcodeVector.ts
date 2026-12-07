import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';

export interface QrMatrix {
  size: number;
  /** Row-major boolean modules: data[row * size + col] */
  data: boolean[];
}

export interface BarcodeBars {
  /** Binary string of '1' (black bar) and '0' (white space) */
  binary: string;
  text: string;
}

/**
 * Generate a crisp vector QR code matrix (no canvas/rasterisation).
 */
export function generateQrMatrix(
  value: string,
  errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H' = 'M',
): QrMatrix | null {
  const text = value.trim();
  if (!text) return null;
  try {
    const qr = QRCode.create(text, { errorCorrectionLevel });
    const size = qr.modules.size;
    const data: boolean[] = new Array(size * size);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        data[r * size + c] = Boolean(qr.modules.get(r, c));
      }
    }
    return { size, data };
  } catch {
    return null;
  }
}

/**
 * Generate a crisp vector Code 128 bar pattern using JsBarcode's headless
 * object target (works identically in browser and Node without DOM).
 */
export function generateCode128Bars(value: string): BarcodeBars | null {
  const text = value.trim();
  if (!text) return null;
  try {
    const target: { encodings?: { data: string; text?: string }[] } = {};
    JsBarcode(target, text, {
      format: 'CODE128',
      displayValue: false,
      margin: 0,
    });
    const enc = target.encodings?.[0];
    if (!enc || !enc.data) return null;
    return { binary: enc.data, text };
  } catch {
    return null;
  }
}

/**
 * Run-length compress a binary string ('11011100') into contiguous black bar
 * segments `{ start, width }` in module units so pdf-lib draws minimal rectangles.
 */
export function binaryToBarRuns(binary: string): { start: number; width: number }[] {
  const runs: { start: number; width: number }[] = [];
  let i = 0;
  while (i < binary.length) {
    if (binary[i] === '1') {
      const start = i;
      while (i < binary.length && binary[i] === '1') i++;
      runs.push({ start, width: i - start });
    } else {
      i++;
    }
  }
  return runs;
}
