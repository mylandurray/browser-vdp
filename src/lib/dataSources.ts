import * as XLSX from 'xlsx';
import type { NumberingRule, SpreadsheetData } from '../types/vdp';

/**
 * Parse a .csv, .xlsx, or .xls file using SheetJS (runs 100% client-side).
 */
export async function parseSpreadsheetFile(file: File): Promise<SpreadsheetData> {
  const buffer = await file.arrayBuffer();
  return parseSpreadsheetBuffer(buffer, file.name);
}

export function parseSpreadsheetBuffer(buffer: ArrayBuffer, fileName: string): SpreadsheetData {
  const workbook = XLSX.read(buffer, { type: 'array', raw: false, codepage: 65001 });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return { fileName, columns: [], rows: [] };
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (rawRows.length === 0) {
    return { fileName, columns: [], rows: [] };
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

  return { fileName, columns, rows };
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
 * - If a spreadsheet is loaded, its row count governs the record count (numbering rules
 *   extend along all spreadsheet rows).
 * - If no spreadsheet is loaded, the maximum `count` across numbering rules governs it.
 */
export function getTotalRecordCount(
  spreadsheet: SpreadsheetData | null,
  numberingRules: NumberingRule[],
): number {
  if (spreadsheet && spreadsheet.rows.length > 0) {
    return spreadsheet.rows.length;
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
): Record<string, string> {
  const record: Record<string, string> = {};
  if (spreadsheet && spreadsheet.rows[index]) {
    Object.assign(record, spreadsheet.rows[index]);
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
): { key: string; source: 'spreadsheet' | 'numbering' }[] {
  const list: { key: string; source: 'spreadsheet' | 'numbering' }[] = [];
  const seen = new Set<string>();
  if (spreadsheet) {
    for (const col of spreadsheet.columns) {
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
): Record<string, string> {
  const longest: Record<string, string> = {};
  const total = getTotalRecordCount(spreadsheet, numberingRules);

  if (spreadsheet) {
    for (const col of spreadsheet.columns) {
      let best = '';
      for (const row of spreadsheet.rows) {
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
