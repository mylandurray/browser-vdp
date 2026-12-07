export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RectMm {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PageRotation = 0 | 90 | 180 | 270;

export interface PdfPageMeta {
  pageIndex: number;
  rotation: PageRotation;
  mediaBox: PdfBox;
  cropBox: PdfBox;
  trimBox: PdfBox | null;
  bleedBox: PdfBox | null;
  visualWidthPt: number;
  visualHeightPt: number;
  visualWidthMm: number;
  visualHeightMm: number;
  trimBoxMm: RectMm | null;
  bleedBoxMm: RectMm | null;
}

export interface LoadedPdf {
  fileName: string;
  bytes: Uint8Array;
  pageCount: number;
  pages: PdfPageMeta[];
}

export interface CmykColor {
  /** 0 - 100 */
  c: number;
  /** 0 - 100 */
  m: number;
  /** 0 - 100 */
  y: number;
  /** 0 - 100 */
  k: number;
}

export type StandardFontKey =
  | 'Helvetica'
  | 'Helvetica-Bold'
  | 'Helvetica-Oblique'
  | 'Helvetica-BoldOblique'
  | 'Times-Roman'
  | 'Times-Bold'
  | 'Times-Italic'
  | 'Times-BoldItalic'
  | 'Courier'
  | 'Courier-Bold'
  | 'Courier-Oblique'
  | 'Courier-BoldOblique';

export const STANDARD_FONTS: { key: StandardFontKey; label: string; cssFamily: string; cssWeight: number; cssStyle: 'normal' | 'italic' }[] = [
  { key: 'Helvetica', label: 'Helvetica', cssFamily: 'Helvetica, Arial, sans-serif', cssWeight: 400, cssStyle: 'normal' },
  { key: 'Helvetica-Bold', label: 'Helvetica Bold', cssFamily: 'Helvetica, Arial, sans-serif', cssWeight: 700, cssStyle: 'normal' },
  { key: 'Helvetica-Oblique', label: 'Helvetica Italic', cssFamily: 'Helvetica, Arial, sans-serif', cssWeight: 400, cssStyle: 'italic' },
  { key: 'Helvetica-BoldOblique', label: 'Helvetica Bold Italic', cssFamily: 'Helvetica, Arial, sans-serif', cssWeight: 700, cssStyle: 'italic' },
  { key: 'Times-Roman', label: 'Times Roman', cssFamily: '"Times New Roman", Times, serif', cssWeight: 400, cssStyle: 'normal' },
  { key: 'Times-Bold', label: 'Times Bold', cssFamily: '"Times New Roman", Times, serif', cssWeight: 700, cssStyle: 'normal' },
  { key: 'Times-Italic', label: 'Times Italic', cssFamily: '"Times New Roman", Times, serif', cssWeight: 400, cssStyle: 'italic' },
  { key: 'Times-BoldItalic', label: 'Times Bold Italic', cssFamily: '"Times New Roman", Times, serif', cssWeight: 700, cssStyle: 'italic' },
  { key: 'Courier', label: 'Courier', cssFamily: '"Courier New", Courier, monospace', cssWeight: 400, cssStyle: 'normal' },
  { key: 'Courier-Bold', label: 'Courier Bold', cssFamily: '"Courier New", Courier, monospace', cssWeight: 700, cssStyle: 'normal' },
  { key: 'Courier-Oblique', label: 'Courier Italic', cssFamily: '"Courier New", Courier, monospace', cssWeight: 400, cssStyle: 'italic' },
  { key: 'Courier-BoldOblique', label: 'Courier Bold Italic', cssFamily: '"Courier New", Courier, monospace', cssWeight: 700, cssStyle: 'italic' },
];

export interface CustomFontAsset {
  id: string;
  name: string;
  fileName: string;
  bytes: Uint8Array;
  cssFamily: string;
}

export type FieldType = 'text' | 'qrcode' | 'barcode128';
export type TextAlign = 'left' | 'center' | 'right';

export interface VdpField {
  id: string;
  name: string;
  type: FieldType;
  pageIndex: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  /** Clockwise rotation in degrees (0-360) in visual space */
  rotation: number;
  template: string;
  fontId: string;
  fontSizePt: number;
  lineHeight: number;
  align: TextAlign;
  suppressBlankLines: boolean;
  color: CmykColor;
  qrErrorCorrection?: 'L' | 'M' | 'Q' | 'H';
  barcodeShowText?: boolean;
}

export interface NumberingRule {
  id: string;
  key: string;
  prefix: string;
  start: number;
  step: number;
  count: number;
  padLength: number;
  suffix: string;
}

export interface SpreadsheetData {
  fileName: string;
  columns: string[];
  rows: Record<string, string>[];
}

export type SheetPresetKey = 'SRA3' | 'A3' | 'A4' | 'custom';

export const SHEET_PRESETS: Record<Exclude<SheetPresetKey, 'custom'>, { label: string; widthMm: number; heightMm: number }> = {
  SRA3: { label: 'SRA3 (450 × 320 mm)', widthMm: 450, heightMm: 320 },
  A3: { label: 'A3 (420 × 297 mm)', widthMm: 420, heightMm: 297 },
  A4: { label: 'A4 (297 × 210 mm)', widthMm: 297, heightMm: 210 },
};

export interface ImpositionSettings {
  mode: 'single-up' | 'n-up';
  sheetPreset: SheetPresetKey;
  sheetWidthMm: number;
  sheetHeightMm: number;
  autoFit: boolean;
  columns: number;
  rows: number;
  gutterXMm: number;
  gutterYMm: number;
  marginMm: number;
  cropMarks: boolean;
  cropMarkLengthMm: number;
  cropMarkOffsetMm: number;
  cutAndStack: boolean;
}

export interface ExportSettings {
  imposition: ImpositionSettings;
  /** 0 = single PDF file; > 0 = split into chunks of N records */
  chunkSize: number;
  fileNamePrefix: string;
}

export interface VdpPreset {
  version: 1;
  id: string;
  name: string;
  savedAt: string;
  basePdfName?: string;
  fields: VdpField[];
  numberingRules: NumberingRule[];
  exportSettings: ExportSettings;
}

export type WorkflowStep = 1 | 2 | 3 | 4;

export const DEFAULT_CMYK_BLACK: CmykColor = { c: 0, m: 0, y: 0, k: 100 };

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  imposition: {
    mode: 'single-up',
    sheetPreset: 'SRA3',
    sheetWidthMm: 450,
    sheetHeightMm: 320,
    autoFit: true,
    columns: 2,
    rows: 2,
    gutterXMm: 4,
    gutterYMm: 4,
    marginMm: 10,
    cropMarks: true,
    cropMarkLengthMm: 5,
    cropMarkOffsetMm: 2,
    cutAndStack: true,
  },
  chunkSize: 0,
  fileNamePrefix: 'vdp-output',
};
