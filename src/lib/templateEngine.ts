import type { CmykColor, ConditionalRule, VdpField } from '../types/vdp';
import { mmToPt } from './coordinates';

const PLACEHOLDER_RE = /\{\{\s*([^}]+?)\s*\}\}/g;

/**
 * Extract all unique placeholder names referenced in a template string.
 */
export function extractPlaceholders(template: string): string[] {
  const keys = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER_RE)) {
    const key = match[1]?.trim();
    if (key) keys.add(key);
  }
  return Array.from(keys);
}

/**
 * Resolve a template string against a record dictionary, optionally suppressing
 * lines that become blank after placeholder substitution (critical for postal
 * address blocks where Address2 / Company may be empty).
 */
export function resolveTemplate(
  template: string,
  record: Record<string, string>,
  suppressBlankLines: boolean,
): string {
  const rawLines = template.replace(/\r\n/g, '\n').split('\n');
  const outLines: string[] = [];

  for (const rawLine of rawLines) {
    const hadPlaceholder = PLACEHOLDER_RE.test(rawLine);
    PLACEHOLDER_RE.lastIndex = 0;

    const resolved = rawLine.replace(PLACEHOLDER_RE, (_m, keyRaw: string) => {
      const key = keyRaw.trim();
      return record[key] ?? '';
    });

    if (suppressBlankLines) {
      if (resolved.trim() === '' && (hadPlaceholder || rawLine.trim() === '')) {
        continue;
      }
    }
    outLines.push(resolved);
  }

  return outLines.join('\n');
}

/**
 * Wrap text into visual lines given a maxWidthPt and a measureWidth(text) function.
 */
export function wrapTextLines(
  text: string,
  maxWidthPt: number,
  measureWidth: (s: string) => number,
): { lines: string[]; horizontalOverflow: boolean } {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];
  let horizontalOverflow = false;
  const safeMax = Math.max(1, maxWidthPt);

  for (const para of paragraphs) {
    if (para === '') {
      lines.push('');
      continue;
    }

    const words = para.split(/(\s+)/);
    let current = '';

    for (const token of words) {
      if (token === '') continue;
      const candidate = current + token;
      if (current === '' || measureWidth(candidate) <= safeMax) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        const trimmedToken = token.trimStart();
        if (trimmedToken === '') {
          current = '';
        } else {
          current = trimmedToken;
        }
      }
    }

    if (current !== '') {
      lines.push(current.trimEnd());
    }
  }

  for (const line of lines) {
    if (measureWidth(line) > safeMax + 0.5) {
      horizontalOverflow = true;
    }
  }

  return { lines, horizontalOverflow };
}

/**
 * Compute the largest font size in [minFontSizePt, maxFontSizePt] at which `text`
 * fits inside (boxWidthPt x boxHeightPt) without horizontal or vertical overflow.
 */
export function computeFitFontSize(
  text: string,
  boxWidthPt: number,
  boxHeightPt: number,
  maxFontSizePt: number,
  minFontSizePt: number,
  lineHeight: number,
  measureWidthAtSize: (s: string, sizePt: number) => number,
  measureFullHeightAtSize?: (sizePt: number) => number,
): { fontSizePt: number; lines: string[]; overflows: boolean } {
  const safeMax = Math.max(1, maxFontSizePt);
  const safeMin = Math.max(1, Math.min(minFontSizePt || 4, safeMax));

  const testSize = (sizePt: number) => {
    const { lines, horizontalOverflow } = wrapTextLines(text, boxWidthPt, (s) =>
      measureWidthAtSize(s, sizePt),
    );
    const lineStep = sizePt * lineHeight;
    const fullH = measureFullHeightAtSize ? measureFullHeightAtSize(sizePt) : sizePt;
    const requiredH = lines.length === 0 ? 0 : (lines.length - 1) * lineStep + fullH;
    const verticalOverflow = requiredH > boxHeightPt + 0.5;
    return { fits: !horizontalOverflow && !verticalOverflow, lines };
  };

  const maxRes = testSize(safeMax);
  if (maxRes.fits) {
    return { fontSizePt: safeMax, lines: maxRes.lines, overflows: false };
  }

  const minRes = testSize(safeMin);
  if (!minRes.fits) {
    return { fontSizePt: safeMin, lines: minRes.lines, overflows: true };
  }

  let lo = safeMin;
  let hi = safeMax;
  let bestSize = safeMin;
  let bestLines = minRes.lines;

  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const res = testSize(mid);
    if (res.fits) {
      bestSize = mid;
      bestLines = res.lines;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const rounded = Math.max(safeMin, Math.floor(bestSize * 100) / 100);
  return { fontSizePt: rounded, lines: bestLines, overflows: false };
}

/**
 * Check if a resolved text overflows a field's bounding box using a provided
 * width-measurement function (Canvas 2D in editor, pdf-lib font in exporter).
 */
export function checkTextOverflow(
  field: VdpField,
  resolvedText: string,
  measureWidth: (s: string) => number,
  fontSizeOverridePt?: number,
): { overflows: boolean; lines: string[]; requiredHeightPt: number; availableHeightPt: number } {
  const boxWidthPt = mmToPt(field.widthMm);
  const boxHeightPt = mmToPt(field.heightMm);
  const sizePt = fontSizeOverridePt ?? field.fontSizePt;
  const { lines, horizontalOverflow } = wrapTextLines(resolvedText, boxWidthPt, measureWidth);
  const lineStepPt = sizePt * field.lineHeight;
  const requiredHeightPt =
    lines.length === 0 ? 0 : sizePt + (lines.length - 1) * lineStepPt;
  const verticalOverflow = requiredHeightPt > boxHeightPt + 0.75;

  return {
    overflows: horizontalOverflow || verticalOverflow,
    lines,
    requiredHeightPt,
    availableHeightPt: boxHeightPt,
  };
}

/**
 * Evaluate a single conditional rule against a record dictionary.
 */
export function evaluateConditionalRule(
  rule: ConditionalRule,
  record: Record<string, string>,
): boolean {
  const col = rule.column.trim();
  if (!col) return false;

  const rawActual = record[col] ?? '';
  const ci = rule.caseInsensitive !== false;
  const actual = ci ? rawActual.trim().toLowerCase() : rawActual.trim();
  const expected = ci ? (rule.value ?? '').trim().toLowerCase() : (rule.value ?? '').trim();

  switch (rule.operator) {
    case 'equals':
      return actual === expected;
    case 'not_equals':
      return actual !== expected;
    case 'contains':
      return expected !== '' && actual.includes(expected);
    case 'starts_with':
      return expected !== '' && actual.startsWith(expected);
    case 'ends_with':
      return expected !== '' && actual.endsWith(expected);
    case 'is_empty':
      return rawActual.trim() === '';
    case 'is_not_empty':
      return rawActual.trim() !== '';
    case 'greater_than': {
      const a = Number(rawActual.trim());
      const b = Number((rule.value ?? '').trim());
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'less_than': {
      const a = Number(rawActual.trim());
      const b = Number((rule.value ?? '').trim());
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    default:
      return false;
  }
}

/**
 * Evaluate all conditional rules on a field against a record (first matching rule wins).
 */
export function resolveFieldStyle(
  field: VdpField,
  record: Record<string, string>,
): { color: CmykColor; hidden: boolean; matchedRuleId: string | null } {
  const rules = field.conditionalRules;
  if (!rules || rules.length === 0) {
    return { color: field.color, hidden: false, matchedRuleId: null };
  }
  for (const rule of rules) {
    if (evaluateConditionalRule(rule, record)) {
      return {
        color: rule.color ?? field.color,
        hidden: Boolean(rule.hideField),
        matchedRuleId: rule.id,
      };
    }
  }
  return { color: field.color, hidden: false, matchedRuleId: null };
}

/**
 * Find placeholder names used in fields that are missing from the currently
 * available spreadsheet columns + numbering keys.
 */
export function findMissingPlaceholders(
  fields: VdpField[],
  availableKeys: Set<string>,
): { fieldId: string; fieldName: string; missingKeys: string[] }[] {
  const issues: { fieldId: string; fieldName: string; missingKeys: string[] }[] = [];
  for (const field of fields) {
    const used = new Set(extractPlaceholders(field.template));
    for (const rule of field.conditionalRules ?? []) {
      const col = rule.column.trim();
      if (col) used.add(col);
    }
    const missing = Array.from(used).filter((k) => !availableKeys.has(k));
    if (missing.length > 0) {
      issues.push({ fieldId: field.id, fieldName: field.name, missingKeys: missing });
    }
  }
  return issues;
}
