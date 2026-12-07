import { describe, it, expect } from 'vitest';
import { PDFDocument, rgb, degrees } from 'pdf-lib';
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
  formatSequentialValue,
  getTotalRecordCount,
  buildLongestValuesRecord,
} from '../dataSources';
import { resolveTemplate, extractPlaceholders, findMissingPlaceholders } from '../templateEngine';
import {
  computeImpositionLayout,
  getImposedRecordOffset,
  exportVdpPdfs,
} from '../pdfExporter';
import { DEFAULT_CMYK_BLACK, DEFAULT_EXPORT_SETTINGS, type LoadedPdf, type NumberingRule, type VdpField } from '../../types/vdp';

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

describe('Template engine & blank-line suppression', () => {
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

  it('extracts placeholders and flags missing columns', () => {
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
    };
    const missing = findMissingPlaceholders([field], new Set(['FirstName']));
    expect(missing).toEqual([{ fieldId: 'f1', fieldName: 'Greeting', missingKeys: ['MissingCol'] }]);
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

describe('N-Up Cut & Stack Imposition ordering', () => {
  it('orders records down the stack so guillotined piles stay sequential', () => {
    // 10 records, 4-up -> 3 sheets
    // Pile 0 (slot 0): sheets 0,1,2 -> records 0, 1, 2
    // Pile 1 (slot 1): sheets 0,1,2 -> records 3, 4, 5
    // Pile 2 (slot 2): sheets 0,1,2 -> records 6, 7, 8
    // Pile 3 (slot 3): sheet 0 -> record 9; sheets 1,2 -> null
    const totalSheets = 3;
    const perSheet = 4;
    const count = 10;

    expect(getImposedRecordOffset(0, 0, totalSheets, perSheet, count, true)).toBe(0);
    expect(getImposedRecordOffset(1, 0, totalSheets, perSheet, count, true)).toBe(1);
    expect(getImposedRecordOffset(2, 0, totalSheets, perSheet, count, true)).toBe(2);
    expect(getImposedRecordOffset(0, 1, totalSheets, perSheet, count, true)).toBe(3);
    expect(getImposedRecordOffset(0, 3, totalSheets, perSheet, count, true)).toBe(9);
    expect(getImposedRecordOffset(1, 3, totalSheets, perSheet, count, true)).toBeNull();
  });

  it('auto-fits business cards onto SRA3 cleanly', () => {
    const cardMeta = buildPageMeta(
      0,
      { x: 0, y: 0, width: mmToPt(91), height: mmToPt(61) },
      null,
      null,
      null,
      0,
    );
    const layout = computeImpositionLayout(
      {
        ...DEFAULT_EXPORT_SETTINGS.imposition,
        mode: 'n-up',
        sheetWidthMm: 450,
        sheetHeightMm: 320,
        autoFit: true,
        gutterXMm: 4,
        gutterYMm: 4,
        marginMm: 10,
      },
      cardMeta,
    );
    expect(layout.columns).toBe(4);
    expect(layout.rows).toBe(4);
    expect(layout.perSheet).toBe(16);
    expect(layout.fits).toBe(true);
  });
});

describe('Non-destructive pdf-lib Form XObject export', () => {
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
        ...DEFAULT_EXPORT_SETTINGS,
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

  it('exports N-Up Cut & Stack PDF with crop marks', async () => {
    const basePdf = await createSampleBasePdf();
    const rules: NumberingRule[] = [
      { id: 'r1', key: 'SEQ_1', prefix: '#', start: 1, step: 1, count: 10, padLength: 3, suffix: '' },
    ];
    const files = await exportVdpPdfs({
      basePdf,
      spreadsheet: null,
      numberingRules: rules,
      fields: [],
      customFonts: [],
      exportSettings: {
        ...DEFAULT_EXPORT_SETTINGS,
        imposition: {
          ...DEFAULT_EXPORT_SETTINGS.imposition,
          mode: 'n-up',
          sheetPreset: 'SRA3',
          sheetWidthMm: 450,
          sheetHeightMm: 320,
          autoFit: true,
          cutAndStack: true,
          cropMarks: true,
        },
      },
    });

    expect(files).toHaveLength(1);
    // Rotated 154x106mm card on 450x320mm sheet -> 2x2 = 4-up -> ceil(10/4) = 3 sheets
    expect(files[0].pageCount).toBe(3);
  });
});
