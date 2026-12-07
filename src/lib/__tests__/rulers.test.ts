import { describe, expect, it } from 'vitest';
import {
  computeRulerStep,
  computeRulerTicks,
  getGuideSnapTargets,
  isGuideWithinPage,
  snapGuidePosition,
} from '../rulers';
import { createPresetObject, parsePresetJson, serializePreset } from '../presets';
import { DEFAULT_EXPORT_SETTINGS, type RulerGuide } from '../../types/vdp';

describe('computeRulerStep', () => {
  it('picks readable major steps and subdivisions across zoom levels', () => {
    // High zoom (e.g., ~10 px/mm)
    const zoomedIn = computeRulerStep(10);
    expect(zoomedIn.majorStepMm).toBe(5);
    expect(zoomedIn.subdivisions).toBe(10);
    expect(zoomedIn.minorStepMm).toBe(0.5);

    // Typical zoom (~3.4 px/mm = ~120% of 72dpi)
    const normal = computeRulerStep(3.4);
    expect(normal.majorStepMm).toBe(20);
    expect(normal.majorStepMm * 3.4).toBeGreaterThanOrEqual(48);
    expect(normal.minorStepMm * 3.4).toBeGreaterThanOrEqual(5);

    // Zoomed out (~0.8 px/mm)
    const zoomedOut = computeRulerStep(0.8);
    expect(zoomedOut.majorStepMm).toBe(100);
    expect(zoomedOut.majorStepMm * 0.8).toBeGreaterThanOrEqual(48);
  });
});

describe('computeRulerTicks', () => {
  it('generates major, medium, and minor ticks with clean labels including 0', () => {
    const ticks = computeRulerTicks(-5, 25, 10);
    const majors = ticks.filter((t) => t.kind === 'major');
    expect(majors.map((t) => t.label)).toEqual(['-5', '0', '5', '10', '15', '20', '25']);
    // No "-0" label
    expect(majors.some((t) => t.label === '-0')).toBe(false);
  });

  it('returns empty array for invalid ranges', () => {
    expect(computeRulerTicks(10, 10, 5)).toEqual([]);
    expect(computeRulerTicks(20, 10, 5)).toEqual([]);
  });
});

describe('isGuideWithinPage', () => {
  it('checks inclusive page bounds', () => {
    expect(isGuideWithinPage(0, 210)).toBe(true);
    expect(isGuideWithinPage(105, 210)).toBe(true);
    expect(isGuideWithinPage(210, 210)).toBe(true);
    expect(isGuideWithinPage(-0.1, 210)).toBe(false);
    expect(isGuideWithinPage(210.1, 210)).toBe(false);
  });
});

describe('snapGuidePosition', () => {
  it('snaps to whole mm when Shift is held', () => {
    const res = snapGuidePosition(24.63, {
      pageSizeMm: 210,
      snapEnabled: false,
      shiftKey: true,
      altKey: false,
      targetsMm: [105],
    });
    expect(res.posMm).toBe(25);
    expect(res.snappedToMm).toBe(25);
  });

  it('snaps to page targets when snap is enabled and Alt is not held', () => {
    const res = snapGuidePosition(104.2, {
      pageSizeMm: 210,
      snapEnabled: true,
      shiftKey: false,
      altKey: false,
      targetsMm: [3, 105, 207],
    });
    expect(res.posMm).toBe(105);
    expect(res.snappedToMm).toBe(105);
  });

  it('bypasses snapping when Alt is held', () => {
    const res = snapGuidePosition(104.2, {
      pageSizeMm: 210,
      snapEnabled: true,
      shiftKey: false,
      altKey: true,
      targetsMm: [105],
    });
    expect(res.posMm).toBe(104.2);
    expect(res.snappedToMm).toBeNull();
  });
});

describe('getGuideSnapTargets', () => {
  const guides: RulerGuide[] = [
    { id: 'g1', pageIndex: 0, orientation: 'vertical', posMm: 15 },
    { id: 'g2', pageIndex: 0, orientation: 'horizontal', posMm: 40 },
    { id: 'g3', pageIndex: 0, orientation: 'vertical', posMm: 80 },
    { id: 'g4', pageIndex: 1, orientation: 'vertical', posMm: 50 },
  ];

  it('returns vertical guides for X axis and horizontal guides for Y axis on the target page', () => {
    expect(getGuideSnapTargets(guides, 0, 'x')).toEqual([15, 80]);
    expect(getGuideSnapTargets(guides, 0, 'y')).toEqual([40]);
    expect(getGuideSnapTargets(guides, 1, 'x')).toEqual([50]);
    expect(getGuideSnapTargets(guides, 1, 'y')).toEqual([]);
  });
});

describe('preset guide serialization', () => {
  it('round-trips custom ruler guides in VDP preset JSON', () => {
    const guides: RulerGuide[] = [
      { id: 'g-1', pageIndex: 0, orientation: 'vertical', posMm: 12.5 },
      { id: 'g-2', pageIndex: 1, orientation: 'horizontal', posMm: 45 },
    ];
    const preset = createPresetObject(
      'With Guides',
      [],
      [],
      DEFAULT_EXPORT_SETTINGS,
      'card.pdf',
      undefined,
      guides,
    );
    const parsed = parsePresetJson(serializePreset(preset));
    expect(parsed.guides).toEqual(guides);
  });
});
