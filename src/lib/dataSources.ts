import * as XLSX from 'xlsx';
import {
  PAGE_SHEET_SKIP,
  type NumberingRule,
  type PageSheetAssignments,
  type SpreadsheetData,
  type SpreadsheetSheet,
} from '../types/vdp';

function parseWorksheet(sheet: XLSX.WorkSheet, name: string): SpreadsheetSheet {
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (rawRows.length === 0) {
    return { name, columns: [], rows: [] };
  }

  const headerRow = (rawRows[0] ?? []).map((cell, idx) => {
    const clean = String(cell ?? '').trim();
    return clean || `Column_${idx + 1}`;
  });

  // Deduplicate column names if needed
  const seen = new Map<string, number>();
  const columns = headerRow.map((col) => {
    const count = seen.get(col) ?? 0;
    seen.set(col, count + 1);
    return count === 0 ? col : `${col}_${count + 1}`;
  });

  const rows: Record<string, string>[] = [];
  for (let r = 1; r < rawRows.length; r++) {
    const line = rawRows[r] ?? [];
    const obj: Record<string, string> = {};
    let hasValue = false;
    for (let c = 0; c < columns.length; c++) {
      const val = line[c] === undefined || line[c] === null ? '' : String(line[c]);
      if (val.trim() !== '') hasValue = true;
      obj[columns[c]] = val;
    }
    if (hasValue) {
      rows.push(obj);
    }
  }

  return { name, columns, rows };
}

/**
 * Parse a .csv, .xlsx, or .xls file using SheetJS (runs 100% client-side).
 * Parses all sheets in multi-sheet workbooks.
 */
export async function parseSpreadsheetFile(file: File): Promise<SpreadsheetData> {
  const buffer = await file.arrayBuffer();
  return parseSpreadsheetBuffer(buffer, file.name);
}

export function parseSpreadsheetBuffer(buffer: ArrayBuffer, fileName: string): SpreadsheetData {
  const workbook = XLSX.read(buffer, { type: 'array', raw: false, codepage: 65001 });
  const sheets: SpreadsheetSheet[] = workbook.SheetNames.map((sheetName) =>
    parseWorksheet(workbook.Sheets[sheetName], sheetName),
  );

  if (sheets.length === 0) {
    return { fileName, sheets: [], activeSheetName: '', columns: [], rows: [] };
  }

  const primary = sheets.find((s) => s.rows.length > 0) ?? sheets[0];
  return {
    fileName,
    sheets,
    activeSheetName: primary.name,
    columns: primary.columns,
    rows: primary.rows,
  };
}

export function setActiveSpreadsheetSheet(
  spreadsheet: SpreadsheetData,
  sheetName: string,
): SpreadsheetData {
  const found = spreadsheet.sheets.find((s) => s.name === sheetName);
  if (!found) return spreadsheet;
  return {
    ...spreadsheet,
    activeSheetName: found.name,
    columns: found.columns,
    rows: found.rows,
  };
}

export function getSheetByName(
  spreadsheet: SpreadsheetData | null,
  sheetName?: string | null,
): SpreadsheetSheet | null {
  if (!spreadsheet || spreadsheet.sheets.length === 0) return null;
  if (sheetName) {
    const exact = spreadsheet.sheets.find((s) => s.name === sheetName);
    if (exact) return exact;
  }
  return (
    spreadsheet.sheets.find((s) => s.name === spreadsheet.activeSheetName) ??
    spreadsheet.sheets[0] ??
    null
  );
}

export function getAssignedSheetForPage(
  spreadsheet: SpreadsheetData | null,
  pageIndex: number,
  pageSheetAssignments?: PageSheetAssignments,
): { sheet: SpreadsheetSheet | null; skipped: boolean } {
  const assigned = pageSheetAssignments?.[pageIndex];
  if (assigned === PAGE_SHEET_SKIP) {
    return { sheet: null, skipped: true };
  }
  if (!spreadsheet) {
    return { sheet: null, skipped: false };
  }
  return {
    sheet: getSheetByName(spreadsheet, assigned ?? spreadsheet.activeSheetName),
    skipped: false,
  };
}

export function autoMapPagesToSheets(
  pageCount: number,
  spreadsheet: SpreadsheetData | null,
): PageSheetAssignments {
  const map: PageSheetAssignments = {};
  if (!spreadsheet || spreadsheet.sheets.length === 0 || pageCount <= 0) return map;
  for (let i = 0; i < pageCount; i++) {
    const sheet = spreadsheet.sheets[Math.min(i, spreadsheet.sheets.length - 1)];
    map[i] = sheet.name;
  }
  return map;
}

export interface SheetExportGroup {
  sheetName: string | null;
  sheet: SpreadsheetSheet | null;
  pageIndices: number[];
  recordCount: number;
}

/**
 * Group PDF pages by their assigned spreadsheet sheet (preserving page order).
 * - When all pages share one sheet (or no per-page assignments are set), returns a
 *   single group containing all pages so multi-page duplex documents stay paired.
 * - When Page 1 is assigned to Sheet 1 and Page 2 to Sheet 2, returns two groups:
 *   Sheet 1's records render on Page 1, then Sheet 2's records render on Page 2.
 */
export function buildSheetExportGroups(
  pageCount: number,
  spreadsheet: SpreadsheetData | null,
  numberingRules: NumberingRule[],
  pageSheetAssignments?: PageSheetAssignments,
): SheetExportGroup[] {
  const numberingCount =
    numberingRules.length > 0
      ? Math.max(...numberingRules.map((r) => Math.max(0, Math.floor(r.count))))
      : 0;

  if (!spreadsheet || spreadsheet.sheets.length === 0) {
    const pageIndices: number[] = [];
    for (let p = 0; p < pageCount; p++) {
      if (pageSheetAssignments?.[p] !== PAGE_SHEET_SKIP) {
        pageIndices.push(p);
      }
    }
    if (pageIndices.length === 0) return [];
    return [
      {
        sheetName: null,
        sheet: null,
        pageIndices,
        recordCount: numberingCount,
      },
    ];
  }

  const groupsByKey = new Map<string, SheetExportGroup>();
  const orderedGroups: SheetExportGroup[] = [];

  for (let p = 0; p < pageCount; p++) {
    const { sheet, skipped } = getAssignedSheetForPage(spreadsheet, p, pageSheetAssignments);
    if (skipped || !sheet) continue;

    let group = groupsByKey.get(sheet.name);
    if (!group) {
      const recordCount = sheet.rows.length > 0 ? sheet.rows.length : numberingCount;
      group = {
        sheetName: sheet.name,
        sheet,
        pageIndices: [],
        recordCount,
      };
      groupsByKey.set(sheet.name, group);
      orderedGroups.push(group);
    }
    group.pageIndices.push(p);
  }

  return orderedGroups;
}

/**
 * Format a single sequential number for a 0-based record index.
 */
export function formatSequentialValue(rule: NumberingRule, recordIndex: number): string {
  const num = rule.start + recordIndex * rule.step;
  const isNegative = num < 0;
  const absStr = String(Math.abs(num));
  const padded = rule.padLength > 0 ? absStr.padStart(rule.padLength, '0') : absStr;
  return `${rule.prefix}${isNegative ? '-' : ''}${padded}${rule.suffix}`;
}

/**
 * Total number of records produced by the current data sources.
 * When multi-page sheet assignments map different pages to different sheets,
 * sums the record counts across all active sheet groups.
 */
export function getTotalRecordCount(
  spreadsheet: SpreadsheetData | null,
  numberingRules: NumberingRule[],
  pageCount?: number,
  pageSheetAssignments?: PageSheetAssignments,
): number {
  if (
    pageCount &&
    pageCount > 0 &&
    spreadsheet &&
    pageSheetAssignments &&
    Object.keys(pageSheetAssignments).length > 0
  ) {
    const groups = buildSheetExportGroups(pageCount, spreadsheet, numberingRules, pageSheetAssignments);
    return groups.reduce((sum, g) => sum + g.recordCount, 0);
  }

  if (spreadsheet && spreadsheet.rows.length > 0) {
    return spreadsheet.rows.length;
  }
  if (numberingRules.length > 0) {
    return Math.max(...numberingRules.map((r) => Math.max(0, Math.floor(r.count))));
  }
  return 0;
}

export function getRecordCountForSheet(
  sheet: SpreadsheetSheet | null,
  numberingRules: NumberingRule[],
): number {
  if (sheet && sheet.rows.length > 0) {
    return sheet.rows.length;
  }
  if (numberingRules.length > 0) {
    return Math.max(...numberingRules.map((r) => Math.max(0, Math.floor(r.count))));
  }
  return 0;
}

/**
 * Build the merged key->value record dictionary for a 0-based record index.
 */
export function getRecordAtIndex(
  index: number,
  spreadsheet: SpreadsheetData | null,
  numberingRules: NumberingRule[],
  sheetOverride?: SpreadsheetSheet | null,
): Record<string, string> {
  const record: Record<string, string> = {};
  const targetRows = sheetOverride ? sheetOverride.rows : spreadsheet?.rows;
  if (targetRows && targetRows[index]) {
    Object.assign(record, targetRows[index]);
  }
  for (const rule of numberingRules) {
    if (rule.key.trim()) {
      record[rule.key.trim()] = formatSequentialValue(rule, index);
    }
  }
  return record;
}

/**
 * Return all available placeholder keys (spreadsheet columns + numbering keys).
 */
export function getAvailablePlaceholders(
  spreadsheet: SpreadsheetData | null,
  numberingRules: NumberingRule[],
  sheetOverride?: SpreadsheetSheet | null,
): { key: string; source: 'spreadsheet' | 'numbering' }[] {
  const list: { key: string; source: 'spreadsheet' | 'numbering' }[] = [];
  const seen = new Set<string>();
  const cols = sheetOverride ? sheetOverride.columns : spreadsheet?.columns;
  if (cols) {
    for (const col of cols) {
      if (!seen.has(col)) {
        seen.add(col);
        list.push({ key: col, source: 'spreadsheet' });
      }
    }
  }
  for (const rule of numberingRules) {
    const k = rule.key.trim();
    if (k && !seen.has(k)) {
      seen.add(k);
      list.push({ key: k, source: 'numbering' });
    }
  }
  return list;
}

/**
 * Build a synthetic "longest values" record where every column/numbering key
 * contains the longest string observed across all records (great for catching
 * text overflow before exporting).
 */
export function buildLongestValuesRecord(
  spreadsheet: SpreadsheetData | null,
  numberingRules: NumberingRule[],
  sheetOverride?: SpreadsheetSheet | null,
): Record<string, string> {
  const longest: Record<string, string> = {};
  const targetSheet = sheetOverride ?? (spreadsheet ? getSheetByName(spreadsheet) : null);
  const total = getRecordCountForSheet(targetSheet, numberingRules);

  if (targetSheet) {
    for (const col of targetSheet.columns) {
      let best = '';
      for (const row of targetSheet.rows) {
        const val = row[col] ?? '';
        if (val.length > best.length) best = val;
      }
      longest[col] = best;
    }
  }

  for (const rule of numberingRules) {
    const key = rule.key.trim();
    if (!key) continue;
    if (total <= 0) {
      longest[key] = formatSequentialValue(rule, 0);
    } else {
      const first = formatSequentialValue(rule, 0);
      const last = formatSequentialValue(rule, total - 1);
      longest[key] = last.length >= first.length ? last : first;
    }
  }

  return longest;
}

export function createDefaultNumberingRule(existingCount: number): NumberingRule {
  return {
    id: crypto.randomUUID(),
    key: `SEQ_${existingCount + 1}`,
    prefix: '',
    start: 1,
    step: 1,
    count: 100,
    padLength: 4,
    suffix: '',
  };
}
