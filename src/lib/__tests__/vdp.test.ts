import { describe, it, expect } from 'vitest';
import { PDFDocument, rgb, degrees } from 'pdf-lib';
import * as XLSX from 'xlsx';
import {
  mmToPt,
  ptToMm,
  visualPtToPdfPt,
  pdfPtToVisualPt,
  pdfBoxToVisualRectMm,
  visualRotationToPdfDegrees,
  buildPageMeta,
} from '../coordinates';
import {
  autoMapPagesToSheets,
  buildLongestValuesRecord,
  buildSheetExportGroups,
  formatSequentialValue,
  getTotalRecordCount,
  parseSpreadsheetBuffer,
  setActiveSpreadsheetSheet,
} from '../dataSources';
import {
  computeFitFontSize,
  evaluateConditionalRule,
  extractPlaceholders,
  findMissingPlaceholders,
  resolveFieldStyle,
  resolveTemplate,
} from '../templateEngine';
import { addBleedToPdf, pdfNeedsBleed } from '../pdfBleed';
import { copyPageLayout } from '../layoutCopy';
import { inspectBasePdfBytes } from '../pdfInspect';
import { exportVdpPdfs } from '../pdfExporter';
import {
  DEFAULT_BLEED_OPTIONS,
  DEFAULT_CMYK_BLACK,
  DEFAULT_EXPORT_SETTINGS,
  PAGE_SHEET_SKIP,
  type LoadedPdf,
  type NumberingRule,
  type VdpField,
} from '../../types/vdp';

describe('Coordinate mapping (mm <-> pt, CropBox offsets, Page Rotation)', () => {
  it('converts mm to pt and back accurately', () => {
    expect(mmToPt(25.4)).toBeCloseTo(72, 6);
    expect(ptToMm(72)).toBeCloseTo(25.4, 6);
    expect(mmToPt(210)).toBeCloseTo(595.27559, 4);
  });

  it.each([0, 90, 180, 270] as const)(
    'round-trips visual <-> PDF coordinates with CropBox offset at rotation %d°',
    (rot) => {
      const cropBox = { x: 18, y: 24, width: 400, height: 600 };
      const testPoints = [
        { vx: 0, vy: 0 },
        { vx: 50, vy: 120 },
        { vx: rot === 90 || rot === 270 ? 600 : 400, vy: rot === 90 || rot === 270 ? 400 : 600 },
      ];
      for (const pt of testPoints) {
        const pdfPt = visualPtToPdfPt(pt.vx, pt.vy, cropBox, rot);
        const back = pdfPtToVisualPt(pdfPt.x, pdfPt.y, cropBox, rot);
        expect(back.vx).toBeCloseTo(pt.vx, 5);
        expect(back.vy).toBeCloseTo(pt.vy, 5);
      }
    },
  );

  it('maps TrimBox inside CropBox to visual top-left mm', () => {
    const cropBox = { x: 0, y: 0, width: mmToPt(216), height: mmToPt(303) };
    const trimBox = { x: mmToPt(3), y: mmToPt(3), width: mmToPt(210), height: mmToPt(297) };
    const rectMm = pdfBoxToVisualRectMm(trimBox, cropBox, 0);
    expect(rectMm.x).toBeCloseTo(3, 1);
    expect(rectMm.y).toBeCloseTo(3, 1);
    expect(rectMm.width).toBeCloseTo(210, 1);
    expect(rectMm.height).toBeCloseTo(297, 1);
  });

  it('computes PDF text rotation degrees from visual field rotation and page rotation', () => {
    expect(visualRotationToPdfDegrees(0, 0)).toBe(0);
    expect(visualRotationToPdfDegrees(90, 0)).toBe(270);
    expect(visualRotationToPdfDegrees(0, 90)).toBe(90);
    expect(visualRotationToPdfDegrees(90, 90)).toBe(0);
    expect(visualRotationToPdfDegrees(0, 270)).toBe(270);
  });
});

describe('Template engine, Fit-to-Box & Conditional rules', () => {
  it('suppresses blank lines in postal address blocks when Address2 is empty', () => {
    const template = '{{Name}}\n{{Address1}}\n{{Address2}}\n{{City}}, {{Postcode}}';
    const resolved = resolveTemplate(
      template,
      { Name: 'Jane Doe', Address1: '10 High St', Address2: '', City: 'London', Postcode: 'SW1A 1AA' },
      true,
    );
    expect(resolved).toBe('Jane Doe\n10 High St\nLondon, SW1A 1AA');
  });

  it('preserves blank lines when suppression is disabled', () => {
    const template = '{{Name}}\n{{Address2}}\n{{City}}';
    const resolved = resolveTemplate(
      template,
      { Name: 'Jane Doe', Address2: '', City: 'London' },
      false,
    );
    expect(resolved).toBe('Jane Doe\n\nLondon');
  });

  it('extracts placeholders and flags missing columns (including conditional rule columns)', () => {
    expect(extractPlaceholders('Hello {{ FirstName }} {{LastName}} #{{SEQ_1}}')).toEqual([
      'FirstName',
      'LastName',
      'SEQ_1',
    ]);
    const field: VdpField = {
      id: 'f1',
      name: 'Greeting',
      type: 'text',
      pageIndex: 0,
      xMm: 10,
      yMm: 10,
      widthMm: 50,
      heightMm: 10,
      rotation: 0,
      template: '{{FirstName}} {{MissingCol}}',
      fontId: 'Helvetica',
      fontSizePt: 12,
      lineHeight: 1.2,
      align: 'left',
      suppressBlankLines: true,
      color: DEFAULT_CMYK_BLACK,
      conditionalRules: [
        {
          id: 'cr1',
          column: 'MissingTier',
          operator: 'equals',
          value: 'VIP',
          color: { c: 0, m: 100, y: 100, k: 0 },
        },
      ],
    };
    const missing = findMissingPlaceholders([field], new Set(['FirstName']));
    expect(missing).toEqual([
      { fieldId: 'f1', fieldName: 'Greeting', missingKeys: ['MissingCol', 'MissingTier'] },
    ]);
  });

  it('evaluates conditional rules for colour overrides and hiding fields', () => {
    const red = { c: 0, m: 100, y: 100, k: 0 };
    const field: VdpField = {
      id: 'f1',
      name: 'Name',
      type: 'text',
      pageIndex: 0,
      xMm: 10,
      yMm: 10,
      widthMm: 50,
      heightMm: 12,
      rotation: 0,
      template: '{{Name}}',
      fontId: 'Helvetica',
      fontSizePt: 12,
      lineHeight: 1.2,
      align: 'left',
      suppressBlankLines: true,
      color: DEFAULT_CMYK_BLACK,
      conditionalRules: [
        { id: 'r1', column: 'Tier', operator: 'equals', value: 'vip', color: red },
        { id: 'r2', column: 'Status', operator: 'equals', value: 'Cancelled', hideField: true },
      ],
    };

    const vipStyle = resolveFieldStyle(field, { Tier: 'VIP', Status: 'Active' });
    expect(vipStyle.color).toEqual(red);
    expect(vipStyle.hidden).toBe(false);
    expect(vipStyle.matchedRuleId).toBe('r1');

    const cancelledStyle = resolveFieldStyle(field, { Tier: 'Standard', Status: 'Cancelled' });
    expect(cancelledStyle.hidden).toBe(true);
    expect(cancelledStyle.matchedRuleId).toBe('r2');

    const normalStyle = resolveFieldStyle(field, { Tier: 'Standard', Status: 'Active' });
    expect(normalStyle.color).toEqual(DEFAULT_CMYK_BLACK);
    expect(normalStyle.hidden).toBe(false);
    expect(normalStyle.matchedRuleId).toBeNull();

    expect(
      evaluateConditionalRule(
        { id: 'r3', column: 'Score', operator: 'greater_than', value: '50' },
        { Score: '75' },
      ),
    ).toBe(true);
  });

  it('shrinks text with Fit-to-Box when long and keeps max size when short', () => {
    // Simple proportional monospace metric: 0.6 * sizePt per character
    const measure = (s: string, sizePt: number) => s.length * sizePt * 0.6;
    const boxW = 100;
    const boxH = 20;

    const shortRes = computeFitFontSize('Ann', boxW, boxH, 16, 4, 1.2, measure);
    expect(shortRes.fontSizePt).toBe(16);
    expect(shortRes.overflows).toBe(false);

    const longRes = computeFitFontSize(
      'Bartholomew-Subramanian-Kulkarni',
      boxW,
      boxH,
      16,
      4,
      1.2,
      measure,
    );
    expect(longRes.fontSizePt).toBeLessThan(16);
    expect(longRes.fontSizePt).toBeGreaterThanOrEqual(4);
    expect(longRes.overflows).toBe(false);
    expect(measure('Bartholomew-Subramanian-Kulkarni', longRes.fontSizePt)).toBeLessThanOrEqual(
      boxW + 0.5,
    );
  });
});

describe('Multi-sheet spreadsheets & Page-to-Sheet mapping', () => {
  function buildTwoSheetWorkbookBuffer(): ArrayBuffer {
    const wb = XLSX.utils.book_new();
    const s1 = XLSX.utils.aoa_to_sheet([
      ['Name', 'Tier'],
      ['Alice', 'VIP'],
      ['Bob', 'VIP'],
    ]);
    const s2 = XLSX.utils.aoa_to_sheet([
      ['Name', 'Seat'],
      ['Charlie', 'A1'],
      ['Dana', 'A2'],
      ['Eli', 'A3'],
    ]);
    XLSX.utils.book_append_sheet(wb, s1, 'VIPs');
    XLSX.utils.book_append_sheet(wb, s2, 'General');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    return out;
  }

  it('parses all sheets in an .xlsx workbook and switches active sheets', () => {
    const data = parseSpreadsheetBuffer(buildTwoSheetWorkbookBuffer(), 'guests.xlsx');
    expect(data.sheets).toHaveLength(2);
    expect(data.sheets[0].name).toBe('VIPs');
    expect(data.sheets[0].rows).toHaveLength(2);
    expect(data.sheets[1].name).toBe('General');
    expect(data.sheets[1].rows).toHaveLength(3);
    expect(data.activeSheetName).toBe('VIPs');

    const switched = setActiveSpreadsheetSheet(data, 'General');
    expect(switched.activeSheetName).toBe('General');
    expect(switched.columns).toEqual(['Name', 'Seat']);
    expect(switched.rows).toHaveLength(3);
  });

  it('auto-maps PDF pages 1:1 to sheets and exports combined records', async () => {
    const spreadsheet = parseSpreadsheetBuffer(buildTwoSheetWorkbookBuffer(), 'guests.xlsx');
    const assignments = autoMapPagesToSheets(2, spreadsheet);
    expect(assignments).toEqual({ 0: 'VIPs', 1: 'General' });

    const groups = buildSheetExportGroups(2, spreadsheet, [], assignments);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ sheetName: 'VIPs', pageIndices: [0], recordCount: 2 });
    expect(groups[1]).toMatchObject({ sheetName: 'General', pageIndices: [1], recordCount: 3 });
    expect(getTotalRecordCount(spreadsheet, [], 2, assignments)).toBe(5);

    // Also test skipping a page
    const skipGroups = buildSheetExportGroups(2, spreadsheet, [], { 0: 'VIPs', 1: PAGE_SHEET_SKIP });
    expect(skipGroups).toHaveLength(1);
    expect(skipGroups[0].recordCount).toBe(2);

    // Export 2-page PDF mapped to 2 sheets -> 2 + 3 = 5 output pages
    const doc = await PDFDocument.create();
    const p1 = doc.addPage([mmToPt(100), mmToPt(100)]);
    p1.drawRectangle({ x: 5, y: 5, width: 50, height: 20, color: rgb(0.2, 0.3, 0.7) });
    const p2 = doc.addPage([mmToPt(120), mmToPt(80)]);
    p2.drawRectangle({ x: 5, y: 5, width: 50, height: 20, color: rgb(0.7, 0.3, 0.2) });
    const basePdf = await inspectBasePdfBytes(await doc.save(), 'two-designs.pdf');

    const fields: VdpField[] = [
      {
        id: 'f1',
        name: 'VIP Name',
        type: 'text',
        pageIndex: 0,
        xMm: 10,
        yMm: 10,
        widthMm: 80,
        heightMm: 20,
        rotation: 0,
        template: '{{Name}}',
        fontId: 'Helvetica-Bold',
        fontSizePt: 14,
        lineHeight: 1.2,
        align: 'center',
        verticalAlign: 'middle',
        fitToBox: true,
        suppressBlankLines: true,
        color: DEFAULT_CMYK_BLACK,
      },
      {
        id: 'f2',
        name: 'General Name',
        type: 'text',
        pageIndex: 1,
        xMm: 10,
        yMm: 10,
        widthMm: 80,
        heightMm: 20,
        rotation: 0,
        template: '{{Name}} - {{Seat}}',
        fontId: 'Helvetica',
        fontSizePt: 12,
        lineHeight: 1.2,
        align: 'left',
        verticalAlign: 'bottom',
        suppressBlankLines: true,
        color: DEFAULT_CMYK_BLACK,
      },
    ];

    const files = await exportVdpPdfs({
      basePdf,
      spreadsheet,
      numberingRules: [],
      pageSheetAssignments: assignments,
      fields,
      customFonts: [],
      exportSettings: DEFAULT_EXPORT_SETTINGS,
    });

    expect(files).toHaveLength(1);
    expect(files[0].pageCount).toBe(5);

    const outDoc = await PDFDocument.load(files[0].bytes);
    // First 2 pages come from PDF Page 1 (100x100 mm)
    expect(outDoc.getPage(0).getWidth()).toBeCloseTo(mmToPt(100), 1);
    // Next 3 pages come from PDF Page 2 (120x80 mm)
    expect(outDoc.getPage(2).getWidth()).toBeCloseTo(mmToPt(120), 1);
    expect(outDoc.getPage(2).getHeight()).toBeCloseTo(mmToPt(80), 1);
  });
});

describe('Sequential numbering & longest values', () => {
  it('formats zero-padded prefix/suffix sequential numbers', () => {
    const rule: NumberingRule = {
      id: 'r1',
      key: 'SEQ_1',
      prefix: 'TKT-',
      start: 10,
      step: 5,
      count: 20,
      padLength: 4,
      suffix: '/A',
    };
    expect(formatSequentialValue(rule, 0)).toBe('TKT-0010/A');
    expect(formatSequentialValue(rule, 3)).toBe('TKT-0025/A');
    expect(getTotalRecordCount(null, [rule])).toBe(20);

    const longest = buildLongestValuesRecord(null, [rule]);
    expect(longest.SEQ_1).toBe('TKT-0105/A');
  });
});

describe('Bleedline vector bleed engine', () => {
  it('detects missing bleed and adds 3 mm mirrored vector bleed with exact TrimBox & BleedBox', async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([mmToPt(90), mmToPt(55)]);
    p.drawRectangle({ x: 0, y: 0, width: mmToPt(90), height: mmToPt(55), color: rgb(0.1, 0.2, 0.6) });
    const rawBytes = await doc.save();

    const before = await inspectBasePdfBytes(rawBytes, 'card-no-bleed.pdf');
    expect(pdfNeedsBleed(before)).toBe(true);

    const bleedResult = await addBleedToPdf(rawBytes, {
      ...DEFAULT_BLEED_OPTIONS,
      bleedMm: 3,
      mode: 'mirror',
      marks: false,
    });

    const after = await inspectBasePdfBytes(bleedResult.bytes, 'card-no-bleed.pdf');
    expect(pdfNeedsBleed(after)).toBe(false);
    expect(after.pages[0].visualWidthMm).toBeCloseTo(96, 1);
    expect(after.pages[0].visualHeightMm).toBeCloseTo(61, 1);
    expect(after.pages[0].trimBoxMm?.width).toBeCloseTo(90, 1);
    expect(after.pages[0].trimBoxMm?.height).toBeCloseTo(55, 1);
    expect(after.pages[0].bleedBoxMm?.width).toBeCloseTo(96, 1);
    expect(after.pages[0].bleedBoxMm?.height).toBeCloseTo(61, 1);
  });

  it('supports stretch bleed and registration crop marks', async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([mmToPt(100), mmToPt(70)]);
    p.drawRectangle({ x: 0, y: 0, width: mmToPt(100), height: mmToPt(70), color: rgb(0.8, 0.1, 0.2) });
    const rawBytes = await doc.save();

    const bleedResult = await addBleedToPdf(rawBytes, {
      ...DEFAULT_BLEED_OPTIONS,
      bleedMm: 3,
      mode: 'stretch',
      sliverMm: 0.5,
      marks: true,
      markOffsetMm: 3,
      markLenMm: 5,
    });

    const after = await inspectBasePdfBytes(bleedResult.bytes, 'flyer.pdf');
    // Margin = max(3, 3 + 5) + 2 = 10 mm on each side -> 120 x 90 mm
    expect(after.pages[0].visualWidthMm).toBeCloseTo(120, 1);
    expect(after.pages[0].visualHeightMm).toBeCloseTo(90, 1);
    expect(after.pages[0].trimBoxMm?.width).toBeCloseTo(100, 1);
    expect(after.pages[0].trimBoxMm?.height).toBeCloseTo(70, 1);
  });
});

describe('Non-destructive pdf-lib Form XObject export (always same as input PDF)', () => {
  async function createSampleBasePdf(): Promise<LoadedPdf> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([mmToPt(106), mmToPt(154)]);
    page.setTrimBox(mmToPt(3), mmToPt(3), mmToPt(100), mmToPt(148));
    page.setBleedBox(0, 0, mmToPt(106), mmToPt(154));
    page.setRotation(degrees(90));
    page.drawRectangle({ x: 20, y: 20, width: 100, height: 60, color: rgb(0.2, 0.4, 0.8) });
    const bytes = await doc.save();

    const meta = buildPageMeta(
      0,
      { x: 0, y: 0, width: mmToPt(106), height: mmToPt(154) },
      null,
      { x: mmToPt(3), y: mmToPt(3), width: mmToPt(100), height: mmToPt(148) },
      { x: 0, y: 0, width: mmToPt(106), height: mmToPt(154) },
      90,
    );

    return {
      fileName: 'postcard.pdf',
      bytes,
      pageCount: 1,
      pages: [meta],
    };
  }

  it('exports single-up PDF preserving TrimBox, BleedBox, Rotation, and chunking', async () => {
    const basePdf = await createSampleBasePdf();
    const rules: NumberingRule[] = [
      { id: 'r1', key: 'SEQ_1', prefix: 'NO-', start: 1, step: 1, count: 5, padLength: 4, suffix: '' },
    ];
    const fields: VdpField[] = [
      {
        id: 'f1',
        name: 'Ticket Number',
        type: 'text',
        pageIndex: 0,
        xMm: 10,
        yMm: 10,
        widthMm: 40,
        heightMm: 12,
        rotation: 0,
        template: '{{SEQ_1}}',
        fontId: 'Helvetica-Bold',
        fontSizePt: 14,
        lineHeight: 1.2,
        align: 'left',
        verticalAlign: 'middle',
        fitToBox: true,
        suppressBlankLines: true,
        color: { c: 0, m: 0, y: 0, k: 100 },
      },
      {
        id: 'f2',
        name: 'QR',
        type: 'qrcode',
        pageIndex: 0,
        xMm: 10,
        yMm: 30,
        widthMm: 20,
        heightMm: 20,
        rotation: 0,
        template: 'https://example.com/{{SEQ_1}}',
        fontId: 'Helvetica',
        fontSizePt: 10,
        lineHeight: 1.2,
        align: 'left',
        suppressBlankLines: true,
        color: { c: 0, m: 0, y: 0, k: 100 },
        qrErrorCorrection: 'M',
      },
      {
        id: 'f3',
        name: 'Barcode',
        type: 'barcode128',
        pageIndex: 0,
        xMm: 40,
        yMm: 30,
        widthMm: 45,
        heightMm: 18,
        rotation: 0,
        template: '{{SEQ_1}}',
        fontId: 'Helvetica',
        fontSizePt: 9,
        lineHeight: 1.2,
        align: 'center',
        suppressBlankLines: true,
        color: { c: 0, m: 0, y: 0, k: 100 },
        barcodeShowText: true,
      },
    ];

    const files = await exportVdpPdfs({
      basePdf,
      spreadsheet: null,
      numberingRules: rules,
      fields,
      customFonts: [],
      exportSettings: {
        chunkSize: 3,
        fileNamePrefix: 'tickets',
      },
    });

    expect(files).toHaveLength(2);
    expect(files[0].pageCount).toBe(3);
    expect(files[1].pageCount).toBe(2);

    const outDoc = await PDFDocument.load(files[0].bytes);
    const outPage = outDoc.getPage(0);
    expect(outPage.getRotation().angle).toBe(90);
    expect(outPage.getTrimBox().width).toBeCloseTo(mmToPt(100), 1);
    expect(outPage.getTrimBox().height).toBeCloseTo(mmToPt(148), 1);
  });
});

describe('Copy layout to other pages / sheets', () => {
  it('deep-clones fields to selected or all target pages in replace and append modes', () => {
    const f1: VdpField = {
      id: 'f1',
      name: 'Name',
      type: 'text',
      pageIndex: 0,
      xMm: 12,
      yMm: 20,
      widthMm: 60,
      heightMm: 14,
      rotation: 0,
      template: '{{Name}}',
      fontId: 'Helvetica-Bold',
      fontSizePt: 14,
      lineHeight: 1.2,
      align: 'center',
      verticalAlign: 'middle',
      fitToBox: true,
      suppressBlankLines: true,
      color: { c: 0, m: 0, y: 0, k: 100 },
      conditionalRules: [
        {
          id: 'cr1',
          column: 'Tier',
          operator: 'equals',
          value: 'VIP',
          color: { c: 0, m: 100, y: 100, k: 0 },
        },
      ],
    };
    const existingP1: VdpField = {
      ...f1,
      id: 'old-p1',
      name: 'Old Field',
      pageIndex: 1,
    };

    const replaced = copyPageLayout([f1, existingP1], 0, [1, 2], 'replace');
    expect(replaced).toHaveLength(3);
    expect(replaced.filter((f) => f.pageIndex === 1)).toHaveLength(1);
    expect(replaced.filter((f) => f.pageIndex === 2)).toHaveLength(1);

    const p2Clone = replaced.find((f) => f.pageIndex === 2)!;
    expect(p2Clone.id).not.toBe(f1.id);
    expect(p2Clone.conditionalRules?.[0].id).not.toBe('cr1');
    expect(p2Clone.color).not.toBe(f1.color);

    const appended = copyPageLayout([f1, existingP1], 0, [1], 'append');
    expect(appended.filter((f) => f.pageIndex === 1)).toHaveLength(2);
  });
});
