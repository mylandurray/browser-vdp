import React, { useEffect, useRef, useState } from 'react';
import type { GuideOrientation, RulerGuide } from '../types/vdp';
import { computeRulerTicks } from '../lib/rulers';

export const RULER_SIZE_PX = 22;

interface RulerCanvasProps {
  axis: 'x' | 'y';
  /** Pixel offset inside this ruler where page 0 mm aligns */
  originPx: number;
  pxPerMm: number;
  pageSizeMm: number;
  /** Current pointer coordinate in page mm, or null when pointer is outside workspace */
  cursorMm: number | null;
  /** Guides whose marker sits on this ruler (vertical guides on X ruler, horizontal guides on Y ruler) */
  guides: RulerGuide[];
  activeGuideId: string | null;
  /** Position in mm of a guide currently being dragged along this ruler's axis */
  draggingMarkerMm: number | null;
  locked: boolean;
  onStartCreateGuide: (orientation: GuideOrientation, e: React.PointerEvent) => void;
}

function readThemePalette() {
  if (typeof window === 'undefined') {
    return {
      bg: '#efefe9',
      pageBg: '#ffffff',
      border: '#d5d5cc',
      tick: '#57574f',
      text: '#3f3f3a',
      accent: '#3730a3',
      guide: '#06b6d4',
      guideActive: '#0284c7',
    };
  }
  const styles = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  const isDark =
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (!document.documentElement.getAttribute('data-theme') &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  return {
    bg: get('--surface-subtle', isDark ? '#202329' : '#efefe9'),
    pageBg: get('--surface', isDark ? '#181a1e' : '#ffffff'),
    border: get('--border', isDark ? '#3f4654' : '#d5d5cc'),
    tick: get('--text-muted', isDark ? '#b2b8c6' : '#57574f'),
    text: get('--text-secondary', isDark ? '#d8dce4' : '#3f3f3a'),
    accent: get('--accent', isDark ? '#6366f1' : '#3730a3'),
    guide: isDark ? '#22d3ee' : '#0891b2',
    guideActive: isDark ? '#38bdf8' : '#0284c7',
  };
}

export const RulerTrack: React.FC<RulerCanvasProps> = ({
  axis,
  originPx,
  pxPerMm,
  pageSizeMm,
  cursorMm,
  guides,
  activeGuideId,
  draggingMarkerMm,
  locked,
  onStartCreateGuide,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [lengthPx, setLengthPx] = useState(0);
  const [themeTick, setThemeTick] = useState(0);

  // Track container dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setLengthPx(axis === 'x' ? el.clientWidth : el.clientHeight);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [axis]);

  // Re-render ruler canvas when light/dark theme changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const bump = () => setThemeTick((n) => n + 1);
    const mo = new MutationObserver(bump);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', bump);
    return () => {
      mo.disconnect();
      mq?.removeEventListener?.('change', bump);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || lengthPx <= 0 || pxPerMm <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = axis === 'x' ? lengthPx : RULER_SIZE_PX;
    const cssH = axis === 'x' ? RULER_SIZE_PX : lengthPx;

    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    const palette = readThemePalette();

    // Base ruler background
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, cssW, cssH);

    // Highlight active page span [0, pageSizeMm]
    const pageStartPx = originPx;
    const pageEndPx = originPx + pageSizeMm * pxPerMm;
    ctx.fillStyle = palette.pageBg;
    if (axis === 'x') {
      const x0 = Math.max(0, pageStartPx);
      const x1 = Math.min(cssW, pageEndPx);
      if (x1 > x0) ctx.fillRect(x0, 0, x1 - x0, cssH);
    } else {
      const y0 = Math.max(0, pageStartPx);
      const y1 = Math.min(cssH, pageEndPx);
      if (y1 > y0) ctx.fillRect(0, y0, cssW, y1 - y0);
    }

    // Visible range in mm
    const startMm = -originPx / pxPerMm;
    const endMm = (lengthPx - originPx) / pxPerMm;
    const ticks = computeRulerTicks(startMm, endMm, pxPerMm);

    ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textBaseline = 'top';

    for (const tick of ticks) {
      const posPx = originPx + tick.posMm * pxPerMm;
      if (posPx < -1 || posPx > lengthPx + 1) continue;

      const inPage = tick.posMm >= -0.001 && tick.posMm <= pageSizeMm + 0.001;
      const tickLen = tick.kind === 'major' ? 11 : tick.kind === 'medium' ? 7 : 4;

      ctx.globalAlpha = inPage ? (tick.kind === 'minor' ? 0.55 : 0.9) : 0.32;
      ctx.strokeStyle = palette.tick;
      ctx.lineWidth = 1;

      const aligned = Math.round(posPx) + 0.5;
      ctx.beginPath();
      if (axis === 'x') {
        ctx.moveTo(aligned, cssH - tickLen);
        ctx.lineTo(aligned, cssH);
      } else {
        ctx.moveTo(cssW - tickLen, aligned);
        ctx.lineTo(cssW, aligned);
      }
      ctx.stroke();

      if (tick.kind === 'major' && tick.label !== undefined) {
        ctx.globalAlpha = inPage ? 0.95 : 0.4;
        ctx.fillStyle = palette.text;
        if (axis === 'x') {
          ctx.fillText(tick.label, Math.round(posPx) + 3, 2);
        } else {
          ctx.save();
          ctx.translate(2, Math.round(posPx) + 3);
          ctx.rotate(Math.PI / 2);
          ctx.fillText(tick.label, 0, -9);
          ctx.restore();
        }
      }
    }

    // Draw guide markers along the ruler edge
    ctx.globalAlpha = 1;
    for (const g of guides) {
      const posPx = originPx + g.posMm * pxPerMm;
      if (posPx < -6 || posPx > lengthPx + 6) continue;
      const isActive = g.id === activeGuideId;
      ctx.fillStyle = isActive ? palette.guideActive : palette.guide;
      ctx.beginPath();
      if (axis === 'x') {
        ctx.moveTo(posPx, cssH - 1);
        ctx.lineTo(posPx - 3.5, cssH - 6);
        ctx.lineTo(posPx + 3.5, cssH - 6);
      } else {
        ctx.moveTo(cssW - 1, posPx);
        ctx.lineTo(cssW - 6, posPx - 3.5);
        ctx.lineTo(cssW - 6, posPx + 3.5);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Draw marker for a guide currently being dragged
    if (draggingMarkerMm !== null) {
      const posPx = originPx + draggingMarkerMm * pxPerMm;
      if (posPx >= -6 && posPx <= lengthPx + 6) {
        ctx.fillStyle = palette.guideActive;
        ctx.beginPath();
        if (axis === 'x') {
          ctx.moveTo(posPx, cssH - 1);
          ctx.lineTo(posPx - 4, cssH - 7);
          ctx.lineTo(posPx + 4, cssH - 7);
        } else {
          ctx.moveTo(cssW - 1, posPx);
          ctx.lineTo(cssW - 7, posPx - 4);
          ctx.lineTo(cssW - 7, posPx + 4);
        }
        ctx.closePath();
        ctx.fill();
      }
    }

    // Live cursor tracking hairline
    if (cursorMm !== null) {
      const cursorPx = originPx + cursorMm * pxPerMm;
      if (cursorPx >= 0 && cursorPx <= lengthPx) {
        const aligned = Math.round(cursorPx) + 0.5;
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (axis === 'x') {
          ctx.moveTo(aligned, 0);
          ctx.lineTo(aligned, cssH);
        } else {
          ctx.moveTo(0, aligned);
          ctx.lineTo(cssW, aligned);
        }
        ctx.stroke();
      }
    }

    // Bottom / right ruler hairline border
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (axis === 'x') {
      ctx.moveTo(0, cssH - 0.5);
      ctx.lineTo(cssW, cssH - 0.5);
    } else {
      ctx.moveTo(cssW - 0.5, 0);
      ctx.lineTo(cssW - 0.5, cssH);
    }
    ctx.stroke();

    ctx.restore();
  }, [
    axis,
    originPx,
    pxPerMm,
    pageSizeMm,
    cursorMm,
    guides,
    activeGuideId,
    draggingMarkerMm,
    lengthPx,
    themeTick,
  ]);

  // Pulling from the top (x) ruler creates a horizontal guide; pulling from the left (y) ruler creates a vertical guide.
  const createOrientation: GuideOrientation = axis === 'x' ? 'horizontal' : 'vertical';

  return (
    <div
      ref={containerRef}
      role="button"
      tabIndex={-1}
      aria-label={
        axis === 'x'
          ? 'Horizontal ruler — drag down to add a horizontal alignment guide'
          : 'Vertical ruler — drag right to add a vertical alignment guide'
      }
      title={
        locked
          ? 'Guides are locked — unlock guides to drag new ones'
          : axis === 'x'
            ? 'Drag down onto the page to place a horizontal guide'
            : 'Drag right onto the page to place a vertical guide'
      }
      onPointerDown={(e) => {
        if (locked || e.button !== 0) return;
        e.preventDefault();
        onStartCreateGuide(createOrientation, e);
      }}
      style={
        axis === 'x'
          ? { height: RULER_SIZE_PX }
          : { width: RULER_SIZE_PX }
      }
      className={`relative shrink-0 select-none overflow-hidden ${
        axis === 'x' ? 'w-full' : 'h-full'
      } ${
        locked
          ? 'cursor-default'
          : axis === 'x'
            ? 'cursor-ns-resize'
            : 'cursor-ew-resize'
      }`}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
};
