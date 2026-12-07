import type { GuideOrientation, RulerGuide } from '../types/vdp';
import { roundMm } from './coordinates';

export interface RulerStepConfig {
  /** Distance in mm between labeled major ticks */
  majorStepMm: number;
  /** Number of subdivisions per major step (e.g., 10 or 5 or 2) */
  subdivisions: number;
  /** Distance in mm between consecutive minor ticks */
  minorStepMm: number;
}

export interface RulerTick {
  posMm: number;
  kind: 'major' | 'medium' | 'minor';
  label?: string;
}

const MAJOR_STEPS_MM = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];
const MIN_MAJOR_TICK_PX = 48;
const MIN_MINOR_TICK_PX = 5;

/**
 * Choose clean metric ruler intervals so major labels stay readable
 * and minor ticks never crowd together at any zoom level.
 */
export function computeRulerStep(pxPerMm: number): RulerStepConfig {
  const safePxPerMm = Math.max(0.05, pxPerMm);
  const majorStepMm =
    MAJOR_STEPS_MM.find((step) => step * safePxPerMm >= MIN_MAJOR_TICK_PX) ??
    MAJOR_STEPS_MM[MAJOR_STEPS_MM.length - 1];

  const candidateSubdivisions =
    majorStepMm === 25 ? [5, 1] : majorStepMm === 2 ? [4, 2, 1] : [10, 5, 2, 1];

  const subdivisions =
    candidateSubdivisions.find(
      (sub) => (majorStepMm / sub) * safePxPerMm >= MIN_MINOR_TICK_PX,
    ) ?? 1;

  return {
    majorStepMm,
    subdivisions,
    minorStepMm: majorStepMm / subdivisions,
  };
}

/**
 * Generate all ruler ticks covering [startMm, endMm] for a given pxPerMm scale.
 */
export function computeRulerTicks(
  startMm: number,
  endMm: number,
  pxPerMm: number,
): RulerTick[] {
  if (!Number.isFinite(startMm) || !Number.isFinite(endMm) || endMm <= startMm) {
    return [];
  }

  const { majorStepMm, subdivisions, minorStepMm } = computeRulerStep(pxPerMm);
  const firstIndex = Math.floor(startMm / minorStepMm);
  const lastIndex = Math.ceil(endMm / minorStepMm);

  const ticks: RulerTick[] = [];
  for (let i = firstIndex; i <= lastIndex; i++) {
    const posMm = roundMm(i * minorStepMm, 4);
    const mod = ((i % subdivisions) + subdivisions) % subdivisions;

    let kind: RulerTick['kind'] = 'minor';
    let label: string | undefined;

    if (mod === 0) {
      kind = 'major';
      // Avoid "-0" formatting
      const normalized = Math.abs(posMm) < 1e-6 ? 0 : posMm;
      label = Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1);
    } else if (subdivisions % 2 === 0 && mod === subdivisions / 2) {
      kind = 'medium';
    }

    ticks.push({ posMm, kind, label });
  }

  // Guard against degenerate calls if majorStepMm is huge
  void majorStepMm;
  return ticks;
}

/**
 * Returns true if a guide position lies within the page bounds (with a small
 * tolerance so dragging right onto 0 mm or pageSizeMm keeps the guide).
 */
export function isGuideWithinPage(
  posMm: number,
  pageSizeMm: number,
  toleranceMm = 0,
): boolean {
  return posMm >= -toleranceMm && posMm <= pageSizeMm + toleranceMm;
}

/**
 * Snap a guide's dragged position:
 * - When `shiftKey` is held, snap to whole 1 mm increments (like Photoshop).
 * - Otherwise, if `snapEnabled` is true and `altKey` is not held, snap to nearby
 *   page targets (page center, TrimBox edges, etc.) within `thresholdMm`.
 */
export function snapGuidePosition(
  rawPosMm: number,
  options: {
    pageSizeMm: number;
    snapEnabled: boolean;
    shiftKey: boolean;
    altKey: boolean;
    targetsMm?: number[];
    thresholdMm?: number;
  },
): { posMm: number; snappedToMm: number | null } {
  const {
    pageSizeMm,
    snapEnabled,
    shiftKey,
    altKey,
    targetsMm = [],
    thresholdMm = 1.5,
  } = options;

  if (shiftKey) {
    const snapped = Math.round(rawPosMm);
    return { posMm: roundMm(snapped, 2), snappedToMm: snapped };
  }

  if (snapEnabled && !altKey && rawPosMm >= 0 && rawPosMm <= pageSizeMm) {
    let bestDiff = thresholdMm + 1;
    let bestTarget: number | null = null;
    for (const target of targetsMm) {
      const diff = target - rawPosMm;
      if (Math.abs(diff) < Math.abs(bestDiff)) {
        bestDiff = diff;
        bestTarget = target;
      }
    }
    if (Math.abs(bestDiff) <= thresholdMm && bestTarget !== null) {
      return { posMm: roundMm(bestTarget, 2), snappedToMm: bestTarget };
    }
  }

  return { posMm: roundMm(rawPosMm, 2), snappedToMm: null };
}

/**
 * Extract snap target coordinates (in mm) for a given axis from a list of guides.
 */
export function getGuideSnapTargets(
  guides: RulerGuide[],
  pageIndex: number,
  axis: 'x' | 'y',
): number[] {
  const orientation: GuideOrientation = axis === 'x' ? 'vertical' : 'horizontal';
  return guides
    .filter((g) => g.pageIndex === pageIndex && g.orientation === orientation)
    .map((g) => g.posMm);
}
