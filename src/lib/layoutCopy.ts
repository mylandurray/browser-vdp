import type { VdpField } from '../types/vdp';

export type CopyLayoutMode = 'replace' | 'append';

/**
 * Deep-clone all variable fields from `sourcePageIndex` onto each page in `targetPageIndices`.
 * - `mode === 'replace'` removes existing fields on the target pages before inserting clones.
 * - `mode === 'append'` preserves existing fields on the target pages and appends clones.
 */
export function copyPageLayout(
  fields: VdpField[],
  sourcePageIndex: number,
  targetPageIndices: number[],
  mode: CopyLayoutMode = 'replace',
): VdpField[] {
  const uniqueTargets = Array.from(
    new Set(targetPageIndices.filter((idx) => idx !== sourcePageIndex && idx >= 0)),
  );
  if (uniqueTargets.length === 0) return fields;

  const sourceFields = fields.filter((f) => f.pageIndex === sourcePageIndex);
  if (sourceFields.length === 0) return fields;

  const targetSet = new Set(uniqueTargets);
  const baseFields =
    mode === 'replace' ? fields.filter((f) => !targetSet.has(f.pageIndex)) : [...fields];

  const cloned: VdpField[] = [];
  for (const targetIdx of uniqueTargets) {
    for (const src of sourceFields) {
      cloned.push({
        ...src,
        id: crypto.randomUUID(),
        pageIndex: targetIdx,
        color: { ...src.color },
        conditionalRules: src.conditionalRules?.map((rule) => ({
          ...rule,
          id: crypto.randomUUID(),
          color: rule.color ? { ...rule.color } : undefined,
        })),
      });
    }
  }

  return [...baseFields, ...cloned];
}
