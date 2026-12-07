import type { VdpField } from '../types/vdp';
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
      // If a line had placeholders and resolved to whitespace-only, omit it.
      // Also omit completely empty lines when blank-line suppression is enabled.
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
        // Trim trailing whitespace on wrapped line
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
 * Check if a resolved text overflows a field's bounding box using a provided
 * width-measurement function (Canvas 2D in editor, pdf-lib font in exporter).
 */
export function checkTextOverflow(
  field: VdpField,
  resolvedText: string,
  measureWidth: (s: string) => number,
): { overflows: boolean; lines: string[]; requiredHeightPt: number; availableHeightPt: number } {
  const boxWidthPt = mmToPt(field.widthMm);
  const boxHeightPt = mmToPt(field.heightMm);
  const { lines, horizontalOverflow } = wrapTextLines(resolvedText, boxWidthPt, measureWidth);
  const lineStepPt = field.fontSizePt * field.lineHeight;
  const requiredHeightPt =
    lines.length === 0 ? 0 : field.fontSizePt + (lines.length - 1) * lineStepPt;
  const verticalOverflow = requiredHeightPt > boxHeightPt + 0.75;

  return {
    overflows: horizontalOverflow || verticalOverflow,
    lines,
    requiredHeightPt,
    availableHeightPt: boxHeightPt,
  };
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
    const used = extractPlaceholders(field.template);
    const missing = used.filter((k) => !availableKeys.has(k));
    if (missing.length > 0) {
      issues.push({ fieldId: field.id, fieldName: field.name, missingKeys: missing });
    }
  }
  return issues;
}
