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
  sourceFileName?: string;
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
export type VerticalAlign = 'top' | 'middle' | 'bottom';

export type ConditionalOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'starts_with'
  | 'ends_with'
  | 'is_empty'
  | 'is_not_empty'
  | 'greater_than'
  | 'less_than';

export interface ConditionalRule {
  id: string;
  column: string;
  operator: ConditionalOperator;
  value: string;
  caseInsensitive?: boolean;
  color?: CmykColor;
  hideField?: boolean;
}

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
  verticalAlign?: VerticalAlign;
  /** Auto-shrink font size so text never overflows the field box */
  fitToBox?: boolean;
  /** Minimum font size in pt when fitToBox is enabled (default 4) */
  minFontSizePt?: number;
  suppressBlankLines: boolean;
  color: CmykColor;
  conditionalRules?: ConditionalRule[];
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

export interface SpreadsheetSheet {
  name: string;
  columns: string[];
  rows: Record<string, string>[];
}

export interface SpreadsheetData {
  fileName: string;
  sheets: SpreadsheetSheet[];
  activeSheetName: string;
  /** Columns of the active sheet */
  columns: string[];
  /** Rows of the active sheet */
  rows: Record<string, string>[];
}

/**
 * Maps 0-based PDF pageIndex -> spreadsheet sheet name.
 * Special value '__skip__' excludes a page from export.
 * Omitted/undefined falls back to the spreadsheet's activeSheetName.
 */
export type PageSheetAssignments = Record<number, string>;

export const PAGE_SHEET_SKIP = '__skip__';

export interface BleedOptions {
  bleedMm: number;
  mode: 'mirror' | 'stretch';
  sliverMm: number;
  marks: boolean;
  markOffsetMm: number;
  markLenMm: number;
  markWeightPt: number;
  keepBleed: boolean;
  trimWMm?: number;
  trimHMm?: number;
}

export const DEFAULT_BLEED_OPTIONS: BleedOptions = {
  bleedMm: 3,
  mode: 'mirror',
  sliverMm: 0.5,
  marks: false,
  markOffsetMm: 3,
  markLenMm: 5,
  markWeightPt: 0.25,
  keepBleed: true,
};

export interface ExportSettings {
  /** 0 = single PDF file; > 0 = split into chunks of N records */
  chunkSize: number;
  fileNamePrefix: string;
}

export type GuideOrientation = 'horizontal' | 'vertical';

export interface RulerGuide {
  id: string;
  pageIndex: number;
  orientation: GuideOrientation;
  /** Position in mm from the top-left of the page's visual CropBox (Y for horizontal, X for vertical). */
  posMm: number;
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
  pageSheetAssignments?: PageSheetAssignments;
  guides?: RulerGuide[];
}

export type WorkflowStep = 1 | 2 | 3 | 4;

export const DEFAULT_CMYK_BLACK: CmykColor = { c: 0, m: 0, y: 0, k: 100 };

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  chunkSize: 0,
  fileNamePrefix: 'vdp-output',
};
