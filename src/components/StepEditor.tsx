import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Type,
  QrCode,
  Barcode,
  ZoomIn,
  ZoomOut,
  Maximize2,
  ChevronsLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Maximize,
  AlertTriangle,
  Magnet,
  ArrowRight,
  RotateCw,
  CopyPlus,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  STANDARD_FONTS,
  type CustomFontAsset,
  type FieldType,
  type LoadedPdf,
  type NumberingRule,
  type PageSheetAssignments,
  type SpreadsheetData,
  type VdpField,
} from '../types/vdp';
import { cmykToPreviewCss, mmToPt, ptToMm, roundMm } from '../lib/coordinates';
import {
  buildLongestValuesRecord,
  getAssignedSheetForPage,
  getAvailablePlaceholders,
  getRecordAtIndex,
  getRecordCountForSheet,
} from '../lib/dataSources';
import {
  checkTextOverflow,
  computeFitFontSize,
  findMissingPlaceholders,
  resolveFieldStyle,
  resolveTemplate,
} from '../lib/templateEngine';
import { binaryToBarRuns, generateCode128Bars, generateQrMatrix } from '../lib/barcodeVector';
import { renderPdfJsPageToCanvas } from '../lib/pdfLoader';
import type { CopyLayoutMode } from '../lib/layoutCopy';
import { FieldInspector } from './FieldInspector';

interface StepEditorProps {
  basePdf: LoadedPdf;
  pdfJsDoc: PDFDocumentProxy;
  spreadsheet: SpreadsheetData | null;
  numberingRules: NumberingRule[];
  pageSheetAssignments: PageSheetAssignments;
  fields: VdpField[];
  customFonts: CustomFontAsset[];
  onChangeFields: (fields: VdpField[]) => void;
  onDeleteField: (id: string) => void;
  onCopyPageLayout: (
    sourcePageIndex: number,
    targetPageIndices: number[],
    mode: CopyLayoutMode,
  ) => void;
  onUploadCustomFont: (file: File) => void;
  onNext: () => void;
}

interface SnapGuide {
  axis: 'x' | 'y';
  posMm: number;
}

const SNAP_THRESHOLD_MM = 1.8;

function getFieldCssFont(field: VdpField, customFonts: CustomFontAsset[]) {
  const custom = customFonts.find((f) => f.id === field.fontId);
  if (custom) {
    return { fontFamily: `"${custom.cssFamily}", sans-serif`, fontWeight: 400, fontStyle: 'normal' as const };
  }
  const std = STANDARD_FONTS.find((f) => f.key === field.fontId) ?? STANDARD_FONTS[0];
  return { fontFamily: std.cssFamily, fontWeight: std.cssWeight, fontStyle: std.cssStyle };
}

export const StepEditor: React.FC<StepEditorProps> = ({
  basePdf,
  pdfJsDoc,
  spreadsheet,
  numberingRules,
  pageSheetAssignments,
  fields,
  customFonts,
  onChangeFields,
  onDeleteField,
  onCopyPageLayout,
  onUploadCustomFont,
  onNext,
}) => {
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1.2);
  const [showTrimBox, setShowTrimBox] = useState(true);
  const [showBleedBox, setShowBleedBox] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);

  // Copy layout popover state
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [copyTargets, setCopyTargets] = useState<Set<number>>(new Set());
  const [copyMode, setCopyMode] = useState<CopyLayoutMode>('replace');
  const copyMenuRef = useRef<HTMLDivElement>(null);

  const [recordIndex, setRecordIndex] = useState(0);
  const [previewLongest, setPreviewLongest] = useState(false);

  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportContainerRef = useRef<HTMLDivElement>(null);
  const measureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const pageMeta = basePdf.pages[Math.min(currentPageIndex, basePdf.pageCount - 1)];

  const { sheet: activePageSheet, skipped: pageSkipped } = useMemo(
    () => getAssignedSheetForPage(spreadsheet, pageMeta.pageIndex, pageSheetAssignments),
    [spreadsheet, pageMeta.pageIndex, pageSheetAssignments],
  );

  const totalRecords = getRecordCountForSheet(activePageSheet, numberingRules);

  // Clamp record index when data or page sheet changes
  const safeRecordIndex = totalRecords > 0 ? Math.max(0, Math.min(recordIndex, totalRecords - 1)) : 0;

  const placeholders = useMemo(
    () => getAvailablePlaceholders(spreadsheet, numberingRules, activePageSheet),
    [spreadsheet, numberingRules, activePageSheet],
  );

  const availableKeySet = useMemo(() => new Set(placeholders.map((p) => p.key)), [placeholders]);

  const currentPageFields = useMemo(
    () => fields.filter((f) => f.pageIndex === pageMeta.pageIndex),
    [fields, pageMeta.pageIndex],
  );

  const missingPlaceholders = useMemo(
    () => findMissingPlaceholders(currentPageFields, availableKeySet),
    [currentPageFields, availableKeySet],
  );

  const longestRecord = useMemo(
    () => buildLongestValuesRecord(spreadsheet, numberingRules, activePageSheet),
    [spreadsheet, numberingRules, activePageSheet],
  );

  const activeRecord = useMemo(() => {
    if (previewLongest) return longestRecord;
    if (totalRecords === 0) return {};
    return getRecordAtIndex(safeRecordIndex, spreadsheet, numberingRules, activePageSheet);
  }, [previewLongest, longestRecord, totalRecords, safeRecordIndex, spreadsheet, numberingRules, activePageSheet]);

  // Render pdf.js base artwork canvas whenever page or zoom changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!canvasRef.current) return;
      try {
        if (!cancelled) {
          await renderPdfJsPageToCanvas(pdfJsDoc, pageMeta.pageIndex, canvasRef.current, zoom);
        }
      } catch {
        // Ignore cancelled render tasks during rapid zoom
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfJsDoc, pageMeta.pageIndex, zoom]);

  // Auto-fit zoom on initial mount or page switch (leaving room for dimension badge & footer tip)
  const handleFitZoom = () => {
    const container = viewportContainerRef.current;
    if (!container) return;
    const availW = Math.max(240, container.clientWidth - 72);
    const availH = Math.max(220, container.clientHeight - 144);
    const fitScale = Math.min(availW / pageMeta.visualWidthPt, availH / pageMeta.visualHeightPt, 2.5);
    setZoom(Math.max(0.4, Math.round(fitScale * 100) / 100));
  };

  useEffect(() => {
    handleFitZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageMeta.pageIndex, basePdf.fileName]);

  // Helper: px per mm at current zoom (1 pt = zoom px in pdf.js viewport)
  const pxPerMm = mmToPt(1) * zoom;
  const pageCssWidth = pageMeta.visualWidthPt * zoom;
  const pageCssHeight = pageMeta.visualHeightPt * zoom;

  // Key excluding xMm/yMm so dragging a field does not re-measure text overflow on every frame
  const overflowMeasureSignature = currentPageFields
    .filter((f) => f.type === 'text')
    .map(
      (f) =>
        `${f.id}|${f.template}|${f.widthMm}|${f.heightMm}|${f.fontId}|${f.fontSizePt}|${f.lineHeight}|${f.suppressBlankLines}|${f.fitToBox ? 1 : 0}|${f.minFontSizePt ?? 4}`,
    )
    .join(';;');

  const { overflowFieldIds, fittedFontSizes } = useMemo(() => {
    const overSet = new Set<string>();
    const fitMap = new Map<string, number>();
    if (!measureCanvasRef.current && typeof document !== 'undefined') {
      measureCanvasRef.current = document.createElement('canvas');
    }
    const ctx = measureCanvasRef.current?.getContext('2d');
    if (!ctx) return { overflowFieldIds: overSet, fittedFontSizes: fitMap };

    for (const field of currentPageFields) {
      if (field.type !== 'text') continue;
      const resolved = resolveTemplate(field.template, activeRecord, field.suppressBlankLines);
      if (!resolved.trim()) continue;
      const cssFont = getFieldCssFont(field, customFonts);
      const measureAtSize = (s: string, sizePt: number) => {
        ctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${sizePt}px ${cssFont.fontFamily}`;
        return ctx.measureText(s).width;
      };

      if (field.fitToBox) {
        const fit = computeFitFontSize(
          resolved,
          mmToPt(field.widthMm),
          mmToPt(field.heightMm),
          field.fontSizePt,
          field.minFontSizePt ?? 4,
          field.lineHeight,
          measureAtSize,
        );
        fitMap.set(field.id, fit.fontSizePt);
        if (fit.overflows) overSet.add(field.id);
      } else {
        const res = checkTextOverflow(field, resolved, (s) => measureAtSize(s, field.fontSizePt));
        if (res.overflows) overSet.add(field.id);
      }
    }
    return { overflowFieldIds: overSet, fittedFontSizes: fitMap };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overflowMeasureSignature, activeRecord, customFonts]);

  // Field CRUD helpers
  const updateField = (id: string, patch: Partial<VdpField>) => {
    onChangeFields(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const addField = (type: FieldType) => {
    const firstKey = placeholders[0]?.key;
    const defaultTemplate =
      type === 'text'
        ? firstKey
          ? `{{${firstKey}}}`
          : 'Variable Text'
        : firstKey
          ? `{{${firstKey}}}`
          : '0001';

    const countOfType = fields.filter((f) => f.type === type).length + 1;
    const widthMm = type === 'qrcode' ? 22 : type === 'barcode128' ? 48 : 55;
    const heightMm = type === 'qrcode' ? 22 : type === 'barcode128' ? 16 : 16;

    const newField: VdpField = {
      id: crypto.randomUUID(),
      name:
        type === 'qrcode'
          ? `QR Code ${countOfType}`
          : type === 'barcode128'
            ? `Barcode ${countOfType}`
            : `Text Field ${countOfType}`,
      type,
      pageIndex: pageMeta.pageIndex,
      xMm: roundMm(Math.max(4, (pageMeta.visualWidthMm - widthMm) / 2), 1),
      yMm: roundMm(Math.max(4, (pageMeta.visualHeightMm - heightMm) / 2), 1),
      widthMm,
      heightMm,
      rotation: 0,
      template: defaultTemplate,
      fontId: 'Helvetica',
      fontSizePt: type === 'barcode128' ? 8 : 11,
      lineHeight: 1.2,
      align: 'left',
      verticalAlign: 'top',
      fitToBox: false,
      minFontSizePt: 4,
      suppressBlankLines: true,
      color: { c: 0, m: 0, y: 0, k: 100 },
      conditionalRules: [],
      qrErrorCorrection: 'M',
      barcodeShowText: true,
    };

    onChangeFields([...fields, newField]);
    setSelectedFieldId(newField.id);
  };

  const duplicateField = (id: string) => {
    const src = fields.find((f) => f.id === id);
    if (!src) return;
    const copy: VdpField = {
      ...src,
      id: crypto.randomUUID(),
      name: `${src.name} Copy`,
      xMm: roundMm(src.xMm + 4, 2),
      yMm: roundMm(src.yMm + 4, 2),
      color: { ...src.color },
    };
    onChangeFields([...fields, copy]);
    setSelectedFieldId(copy.id);
  };

  const deleteField = (id: string) => {
    onDeleteField(id);
    if (selectedFieldId === id) setSelectedFieldId(null);
  };

  // Keyboard shortcuts for nudging, duplicating, deleting, and Escape deselect
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedFieldId) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        setSelectedFieldId(null);
        return;
      }

      const field = fields.find((f) => f.id === selectedFieldId);
      if (!field) return;

      const step = e.shiftKey ? 2 : 0.5;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        updateField(field.id, { xMm: roundMm(field.xMm - step, 2) });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        updateField(field.id, { xMm: roundMm(field.xMm + step, 2) });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updateField(field.id, { yMm: roundMm(field.yMm - step, 2) });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        updateField(field.id, { yMm: roundMm(field.yMm + step, 2) });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteField(field.id);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateField(field.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFieldId, fields]);

  // Pointer drag / resize / rotate handlers
  const startDragField = (e: React.PointerEvent, field: VdpField) => {
    e.stopPropagation();
    setSelectedFieldId(field.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const origXMm = field.xMm;
    const origYMm = field.yMm;

    const xTargets: number[] = [pageMeta.visualWidthMm / 2];
    const yTargets: number[] = [pageMeta.visualHeightMm / 2];
    if (pageMeta.trimBoxMm) {
      xTargets.push(pageMeta.trimBoxMm.x, pageMeta.trimBoxMm.x + pageMeta.trimBoxMm.width);
      yTargets.push(pageMeta.trimBoxMm.y, pageMeta.trimBoxMm.y + pageMeta.trimBoxMm.height);
    }
    for (const sib of fields) {
      if (sib.id === field.id || sib.pageIndex !== field.pageIndex) continue;
      xTargets.push(sib.xMm, sib.xMm + sib.widthMm / 2, sib.xMm + sib.widthMm);
      yTargets.push(sib.yMm, sib.yMm + sib.heightMm / 2, sib.yMm + sib.heightMm);
    }

    const onMove = (ev: PointerEvent) => {
      let nextX = origXMm + (ev.clientX - startX) / pxPerMm;
      let nextY = origYMm + (ev.clientY - startY) / pxPerMm;
      const activeGuides: SnapGuide[] = [];

      if (snapEnabled && !ev.altKey) {
        const xEdges = [0, field.widthMm / 2, field.widthMm];
        let bestDx = SNAP_THRESHOLD_MM + 1;
        let snapXPos: number | null = null;
        for (const edge of xEdges) {
          for (const target of xTargets) {
            const diff = target - (nextX + edge);
            if (Math.abs(diff) < Math.abs(bestDx)) {
              bestDx = diff;
              snapXPos = target;
            }
          }
        }
        if (Math.abs(bestDx) <= SNAP_THRESHOLD_MM && snapXPos !== null) {
          nextX += bestDx;
          activeGuides.push({ axis: 'x', posMm: snapXPos });
        }

        const yEdges = [0, field.heightMm / 2, field.heightMm];
        let bestDy = SNAP_THRESHOLD_MM + 1;
        let snapYPos: number | null = null;
        for (const edge of yEdges) {
          for (const target of yTargets) {
            const diff = target - (nextY + edge);
            if (Math.abs(diff) < Math.abs(bestDy)) {
              bestDy = diff;
              snapYPos = target;
            }
          }
        }
        if (Math.abs(bestDy) <= SNAP_THRESHOLD_MM && snapYPos !== null) {
          nextY += bestDy;
          activeGuides.push({ axis: 'y', posMm: snapYPos });
        }
      }

      setSnapGuides(activeGuides);
      updateField(field.id, { xMm: roundMm(nextX, 2), yMm: roundMm(nextY, 2) });
    };

    const onUp = () => {
      setSnapGuides([]);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResizeField = (
    e: React.PointerEvent,
    field: VdpField,
    corner: 'se' | 'e' | 's',
  ) => {
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const origW = field.widthMm;
    const origH = field.heightMm;

    const onMove = (ev: PointerEvent) => {
      const dxMm = (ev.clientX - startX) / pxPerMm;
      const dyMm = (ev.clientY - startY) / pxPerMm;
      const rad = (-field.rotation * Math.PI) / 180;
      const localDx = dxMm * Math.cos(rad) - dyMm * Math.sin(rad);
      const localDy = dxMm * Math.sin(rad) + dyMm * Math.cos(rad);

      const patch: Partial<VdpField> = {};
      if (corner === 'se' || corner === 'e') {
        patch.widthMm = roundMm(Math.max(6, origW + localDx), 2);
      }
      if (corner === 'se' || corner === 's') {
        patch.heightMm = roundMm(Math.max(5, origH + localDy), 2);
      }
      if (field.type === 'qrcode' && corner === 'se') {
        const side = Math.max(patch.widthMm ?? origW, patch.heightMm ?? origH);
        patch.widthMm = side;
        patch.heightMm = side;
      }
      updateField(field.id, patch);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startRotateField = (e: React.PointerEvent, field: VdpField) => {
    e.stopPropagation();
    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;

    const onMove = (ev: PointerEvent) => {
      const angleRad = Math.atan2(ev.clientY - cy, ev.clientX - cx);
      let deg = (angleRad * 180) / Math.PI + 90;
      deg = ((deg % 360) + 360) % 360;
      if (ev.shiftKey) {
        deg = Math.round(deg / 15) * 15;
      } else {
        deg = Math.round(deg);
      }
      updateField(field.id, { rotation: deg % 360 });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const pageFields = fields.filter((f) => f.pageIndex === pageMeta.pageIndex);
  const otherPages = basePdf.pages.filter((p) => p.pageIndex !== pageMeta.pageIndex);

  // Close copy layout menu on outside click or Escape
  useEffect(() => {
    if (!copyMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (copyMenuRef.current && !copyMenuRef.current.contains(e.target as Node)) {
        setCopyMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCopyMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [copyMenuOpen]);

  const openCopyMenu = () => {
    if (copyMenuOpen) {
      setCopyMenuOpen(false);
      return;
    }
    setCopyTargets(new Set(otherPages.map((p) => p.pageIndex)));
    setCopyMenuOpen(true);
  };

  const toggleCopyTarget = (pageIdx: number) => {
    setCopyTargets((prev) => {
      const next = new Set(prev);
      if (next.has(pageIdx)) next.delete(pageIdx);
      else next.add(pageIdx);
      return next;
    });
  };

  const handleConfirmCopySelected = () => {
    if (copyTargets.size === 0) return;
    onCopyPageLayout(pageMeta.pageIndex, Array.from(copyTargets), copyMode);
    setCopyMenuOpen(false);
  };

  const handleCopyAllOtherPages = () => {
    onCopyPageLayout(
      pageMeta.pageIndex,
      otherPages.map((p) => p.pageIndex),
      copyMode,
    );
    setCopyMenuOpen(false);
  };

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] flex-col lg:h-[calc(100vh-3.5rem)] lg:overflow-hidden">
      {/* Top Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        {/* Left: Add fields & Page Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          {basePdf.pageCount > 1 && (
            <>
              <div className="flex items-center overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-subtle)]">
                {basePdf.pages.map((p) => (
                  <button
                    key={p.pageIndex}
                    type="button"
                    aria-pressed={pageMeta.pageIndex === p.pageIndex}
                    onClick={() => {
                      setCurrentPageIndex(p.pageIndex);
                      setSelectedFieldId(null);
                      setCopyMenuOpen(false);
                    }}
                    className={`min-h-7 px-2.5 py-1 text-xs font-semibold transition-colors ${
                      pageMeta.pageIndex === p.pageIndex
                        ? 'bg-[var(--accent)] text-white'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    Page {p.pageIndex + 1}
                  </button>
                ))}
              </div>

              {/* Copy layout to other pages / sheets */}
              <div className="relative" ref={copyMenuRef}>
                <button
                  type="button"
                  disabled={pageFields.length === 0}
                  aria-expanded={copyMenuOpen}
                  aria-haspopup="dialog"
                  title={
                    pageFields.length === 0
                      ? 'Add at least one field on this page before copying layout'
                      : 'Copy this page’s fields to other pages or sheets'
                  }
                  onClick={openCopyMenu}
                  className={`flex min-h-7 items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    copyMenuOpen
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <CopyPlus className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  Copy layout
                </button>

                {copyMenuOpen && (
                  <div
                    role="dialog"
                    aria-label="Copy layout to other pages or sheets"
                    className="absolute top-full left-0 z-40 mt-1.5 w-72 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 shadow-xl"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                      <span className="text-xs font-semibold text-[var(--text)]">
                        Copy Page {pageMeta.pageIndex + 1} ({pageFields.length}{' '}
                        {pageFields.length === 1 ? 'field' : 'fields'})
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyAllOtherPages}
                        className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-text)] hover:opacity-90"
                      >
                        All ({otherPages.length})
                      </button>
                    </div>

                    <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                      {otherPages.map((p) => {
                        const info = getAssignedSheetForPage(
                          spreadsheet,
                          p.pageIndex,
                          pageSheetAssignments,
                        );
                        const targetFieldCount = fields.filter(
                          (f) => f.pageIndex === p.pageIndex,
                        ).length;
                        const checked = copyTargets.has(p.pageIndex);
                        return (
                          <label
                            key={p.pageIndex}
                            className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-xs hover:bg-[var(--surface-subtle)]"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCopyTarget(p.pageIndex)}
                                className="h-3.5 w-3.5 rounded border-[var(--border)]"
                              />
                              <span className="truncate font-medium text-[var(--text)]">
                                Page {p.pageIndex + 1}
                                {info.skipped
                                  ? ' · Skipped'
                                  : info.sheet
                                    ? ` · ${info.sheet.name}`
                                    : ''}
                              </span>
                            </span>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                              {targetFieldCount}f
                            </span>
                          </label>
                        );
                      })}
                    </div>

                    <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2">
                      <span className="text-[11px] font-medium text-[var(--text-muted)]">
                        Existing fields on target:
                      </span>
                      <div className="mt-1 flex overflow-hidden rounded-md border border-[var(--border)]">
                        <button
                          type="button"
                          aria-pressed={copyMode === 'replace'}
                          onClick={() => setCopyMode('replace')}
                          className={`min-h-7 flex-1 text-xs font-semibold transition-colors ${
                            copyMode === 'replace'
                              ? 'bg-[var(--accent)] text-white'
                              : 'bg-[var(--bg)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                          }`}
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          aria-pressed={copyMode === 'append'}
                          onClick={() => setCopyMode('append')}
                          className={`min-h-7 flex-1 text-xs font-semibold transition-colors ${
                            copyMode === 'append'
                              ? 'bg-[var(--accent)] text-white'
                              : 'bg-[var(--bg)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                          }`}
                        >
                          Append
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCopyMenuOpen(false)}
                        className="min-h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={copyTargets.size === 0}
                        onClick={handleConfirmCopySelected}
                        className="min-h-7 rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                      >
                        Copy to {copyTargets.size} {copyTargets.size === 1 ? 'page' : 'pages'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => addField('text')}
              className="flex min-h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <Type className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              + Text
            </button>
            <button
              type="button"
              onClick={() => addField('qrcode')}
              className="flex min-h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <QrCode className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              + QR
            </button>
            <button
              type="button"
              onClick={() => addField('barcode128')}
              className="flex min-h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <Barcode className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              + Code 128
            </button>
          </div>

          <div className="hidden h-5 w-px bg-[var(--border)] sm:block" aria-hidden="true" />

          {/* Guides & Snap toggles */}
          <div className="flex items-center gap-1 text-xs">
            {pageMeta.trimBoxMm && (
              <button
                type="button"
                aria-pressed={showTrimBox}
                onClick={() => setShowTrimBox((v) => !v)}
                className={`min-h-7 rounded-md px-2 py-1 font-semibold transition-colors ${
                  showTrimBox
                    ? 'border border-cyan-600/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                TrimBox
              </button>
            )}
            {pageMeta.bleedBoxMm && (
              <button
                type="button"
                aria-pressed={showBleedBox}
                onClick={() => setShowBleedBox((v) => !v)}
                className={`min-h-7 rounded-md px-2 py-1 font-semibold transition-colors ${
                  showBleedBox
                    ? 'border border-fuchsia-600/40 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300'
                    : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                BleedBox
              </button>
            )}
            <button
              type="button"
              aria-pressed={snapEnabled}
              onClick={() => setSnapEnabled((v) => !v)}
              title="Snap to alignment guides (hold Alt while dragging to bypass)"
              className={`flex min-h-7 items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                snapEnabled
                  ? 'border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]'
              }`}
            >
              <Magnet className="h-3.5 w-3.5" aria-hidden="true" />
              Snap
            </button>
          </div>
        </div>

        {/* Center/Right: Record Scrubber + Longest Values + Zoom + Export */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {/* Live Record Scrubber */}
          <div className="flex items-center gap-0.5 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-1 py-0.5">
            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex === 0}
              onClick={() => setRecordIndex(0)}
              aria-label="First record"
              title="First record"
              className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
            >
              <ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex === 0}
              onClick={() => setRecordIndex((i) => Math.max(0, i - 1))}
              aria-label="Previous record"
              title="Previous record"
              className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <div className="flex items-center gap-1 px-1 text-xs">
              <span className="text-[var(--text-muted)]">Rec</span>
              <input
                type="number"
                aria-label="Preview record number"
                min={1}
                max={Math.max(1, totalRecords)}
                disabled={totalRecords === 0 || previewLongest}
                value={totalRecords === 0 ? 0 : safeRecordIndex + 1}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(totalRecords, Number(e.target.value) || 1));
                  setRecordIndex(val - 1);
                }}
                className="min-h-7 w-12 rounded border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5 text-center font-mono text-xs font-bold tabular-nums text-[var(--text)] disabled:opacity-50"
              />
              <span className="font-mono tabular-nums text-[var(--text-muted)]">/ {totalRecords}</span>
            </div>

            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex >= totalRecords - 1}
              onClick={() => setRecordIndex((i) => Math.min(totalRecords - 1, i + 1))}
              aria-label="Next record"
              title="Next record"
              className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex >= totalRecords - 1}
              onClick={() => setRecordIndex(Math.max(0, totalRecords - 1))}
              aria-label="Last record"
              title="Last record"
              className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
            >
              <ChevronsRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Preview Longest Values button */}
          <button
            type="button"
            disabled={totalRecords === 0}
            aria-pressed={previewLongest}
            title="Preview longest value in every column to check for text overflow"
            onClick={() => setPreviewLongest((v) => !v)}
            className={`flex min-h-7 items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors disabled:opacity-40 ${
              previewLongest
                ? 'bg-amber-600 text-white'
                : 'border border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)] hover:opacity-90'
            }`}
          >
            <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
            {previewLongest ? 'Longest active' : 'Longest'}
          </button>

          {overflowFieldIds.size > 0 && (
            <span
              role="status"
              className="flex items-center gap-1 rounded-md border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2 py-1 text-xs font-semibold tabular-nums text-[var(--danger)]"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              {overflowFieldIds.size} overflow
            </span>
          )}

          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.15) * 100) / 100))}
              aria-label="Zoom out"
              title="Zoom out"
              className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="w-11 text-center font-mono text-xs font-semibold tabular-nums text-[var(--text)]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3.5, Math.round((z + 0.15) * 100) / 100))}
              aria-label="Zoom in"
              title="Zoom in"
              className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleFitZoom}
              aria-label="Fit page to window"
              title="Fit page to window"
              className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={onNext}
            className="flex min-h-7 items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
          >
            Export
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Main Editor Body */}
      <div className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
        {/* Interactive PDF Canvas Workspace */}
        <div
          ref={viewportContainerRef}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setSelectedFieldId(null);
          }}
          className="canvas-workspace-bg relative min-h-[360px] flex-1 overflow-auto p-6 sm:p-8"
        >
          {/* Page Dimension Readout */}
          <div className="mb-3 flex justify-center">
            <span className="rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-1 font-mono text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              Page {pageMeta.pageIndex + 1}: {pageMeta.visualWidthMm.toFixed(1)} ×{' '}
              {pageMeta.visualHeightMm.toFixed(1)} mm
              {pageMeta.trimBoxMm
                ? ` · Trim ${pageMeta.trimBoxMm.width.toFixed(1)} × ${pageMeta.trimBoxMm.height.toFixed(1)} mm`
                : ''}
              {pageSkipped
                ? ' · SKIPPED IN EXPORT'
                : activePageSheet
                  ? ` · Sheet: ${activePageSheet.name}`
                  : ''}
              {previewLongest ? ' · LONGEST VALUES CHECK' : ''}
            </span>
          </div>

          {/* Centered Page Stage — always white for accurate CMYK ink proofing */}
          <div className="flex justify-center">
            <div
              className="relative select-none bg-white shadow-xl ring-1 ring-slate-400/60"
              style={{ width: pageCssWidth, height: pageCssHeight }}
            >
              {/* Untouched pdf.js visual preview canvas */}
              <canvas ref={canvasRef} className="pointer-events-none block" />

              {/* BleedBox guide overlay */}
              {showBleedBox && pageMeta.bleedBoxMm && (
                <div
                  className="pointer-events-none absolute border border-dashed border-fuchsia-500/85"
                  style={{
                    left: pageMeta.bleedBoxMm.x * pxPerMm,
                    top: pageMeta.bleedBoxMm.y * pxPerMm,
                    width: pageMeta.bleedBoxMm.width * pxPerMm,
                    height: pageMeta.bleedBoxMm.height * pxPerMm,
                  }}
                />
              )}

              {/* TrimBox guide overlay */}
              {showTrimBox && pageMeta.trimBoxMm && (
                <div
                  className="pointer-events-none absolute border border-dashed border-cyan-500/90"
                  style={{
                    left: pageMeta.trimBoxMm.x * pxPerMm,
                    top: pageMeta.trimBoxMm.y * pxPerMm,
                    width: pageMeta.trimBoxMm.width * pxPerMm,
                    height: pageMeta.trimBoxMm.height * pxPerMm,
                  }}
                />
              )}

              {/* Dynamic Snap-to-Align Guides */}
              {snapGuides.map((g, idx) =>
                g.axis === 'x' ? (
                  <div
                    key={`gx-${idx}`}
                    className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-indigo-500"
                    style={{ left: g.posMm * pxPerMm }}
                  />
                ) : (
                  <div
                    key={`gy-${idx}`}
                    className="pointer-events-none absolute right-0 left-0 z-30 h-px bg-indigo-500"
                    style={{ top: g.posMm * pxPerMm }}
                  />
                ),
              )}

              {/* Interactive Variable Fields */}
              {pageFields.map((field) => {
                const isSelected = field.id === selectedFieldId;
                const isOverflow = overflowFieldIds.has(field.id);
                const resolved = resolveTemplate(
                  field.template,
                  activeRecord,
                  field.suppressBlankLines,
                );
                const { color: effectiveColor, hidden } = resolveFieldStyle(field, activeRecord);
                const cssColor = cmykToPreviewCss(effectiveColor);
                const cssFont = getFieldCssFont(field, customFonts);
                const effectiveFontSizePt = field.fitToBox
                  ? (fittedFontSizes.get(field.id) ?? field.fontSizePt)
                  : field.fontSizePt;
                const vAlign = field.verticalAlign ?? 'top';
                const justifyContent =
                  vAlign === 'middle' ? 'center' : vAlign === 'bottom' ? 'flex-end' : 'flex-start';

                const leftPx = field.xMm * pxPerMm;
                const topPx = field.yMm * pxPerMm;
                const widthPx = field.widthMm * pxPerMm;
                const heightPx = field.heightMm * pxPerMm;

                return (
                  <div
                    key={field.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    aria-label={`${field.name} (${field.type}) at ${roundMm(field.xMm, 1)}, ${roundMm(field.yMm, 1)} mm`}
                    onPointerDown={(e) => startDragField(e, field)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedFieldId(field.id);
                      } else if (e.key === 'Escape') {
                        setSelectedFieldId(null);
                      }
                    }}
                    style={{
                      left: leftPx,
                      top: topPx,
                      width: widthPx,
                      height: heightPx,
                      transform: `rotate(${field.rotation}deg)`,
                      transformOrigin: 'center center',
                    }}
                    className={`group absolute z-20 cursor-move ${
                      isOverflow
                        ? 'bg-rose-500/10 ring-2 ring-rose-600'
                        : isSelected
                          ? 'bg-indigo-500/5 ring-2 ring-indigo-700'
                          : 'ring-1 ring-dashed ring-indigo-500/75 hover:ring-indigo-700'
                    }`}
                  >
                    {/* Field content */}
                    {hidden ? (
                      <div className="flex h-full w-full items-center justify-center bg-slate-200/50 px-1 text-center font-mono text-[10px] font-semibold text-slate-600">
                        (hidden by rule)
                      </div>
                    ) : (
                      <>
                        {field.type === 'text' && (
                          <div
                            className="flex h-full w-full flex-col overflow-hidden"
                            style={{ justifyContent }}
                          >
                            <div
                              className="w-full whitespace-pre-wrap break-words"
                              style={{
                                fontFamily: cssFont.fontFamily,
                                fontWeight: cssFont.fontWeight,
                                fontStyle: cssFont.fontStyle,
                                fontSize: `${effectiveFontSizePt * zoom}px`,
                                lineHeight: field.lineHeight,
                                textAlign: field.align,
                                color: cssColor,
                              }}
                            >
                              {resolved || (
                                <span className="font-mono text-[10px] text-slate-600">(empty)</span>
                              )}
                            </div>
                          </div>
                        )}

                        {field.type === 'qrcode' && (
                          resolved.trim() ? (
                            <QrPreviewSvg
                              value={resolved}
                              color={cssColor}
                              level={field.qrErrorCorrection ?? 'M'}
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center border border-dashed border-amber-500 bg-amber-50/90 px-1 text-center font-mono text-[10px] font-semibold text-amber-900">
                              Empty QR
                            </div>
                          )
                        )}

                        {field.type === 'barcode128' && (
                          resolved.trim() ? (
                            <Barcode128PreviewSvg
                              value={resolved}
                              color={cssColor}
                              showText={field.barcodeShowText !== false}
                              fontSizePx={Math.max(7, (field.fontSizePt || 8) * zoom)}
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center border border-dashed border-amber-500 bg-amber-50/90 px-1 text-center font-mono text-[10px] font-semibold text-amber-900">
                              Empty barcode
                            </div>
                          )
                        )}
                      </>
                    )}

                    {/* Overflow badge */}
                    {isOverflow && (
                      <div className="pointer-events-none absolute -top-5 left-0 flex items-center gap-0.5 rounded bg-rose-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white shadow">
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                        OVERFLOW
                      </div>
                    )}

                    {/* Coordinate readout & resize/rotate handles when selected */}
                    {isSelected && (
                      <>
                        {!isOverflow && (
                          <div className="pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded bg-indigo-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-white shadow">
                            {roundMm(field.xMm, 1)}, {roundMm(field.yMm, 1)} mm ·{' '}
                            {roundMm(field.widthMm, 1)}×{roundMm(field.heightMm, 1)}
                          </div>
                        )}

                        {/* Rotate handle */}
                        <div
                          onPointerDown={(e) => startRotateField(e, field)}
                          title="Drag to rotate (Shift for 15° steps)"
                          className="absolute -top-7 left-1/2 flex h-5 w-5 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-indigo-700 bg-white text-indigo-700 shadow hover:bg-indigo-50"
                        >
                          <RotateCw className="h-3 w-3" aria-hidden="true" />
                        </div>

                        {/* Right edge resize */}
                        <div
                          onPointerDown={(e) => startResizeField(e, field, 'e')}
                          className="absolute top-1/2 -right-1.5 h-4 w-2.5 -translate-y-1/2 cursor-ew-resize rounded-sm border border-indigo-700 bg-white"
                        />
                        {/* Bottom edge resize */}
                        <div
                          onPointerDown={(e) => startResizeField(e, field, 's')}
                          className="absolute -bottom-1.5 left-1/2 h-2.5 w-4 -translate-x-1/2 cursor-ns-resize rounded-sm border border-indigo-700 bg-white"
                        />
                        {/* Corner SE resize */}
                        <div
                          onPointerDown={(e) => startResizeField(e, field, 'se')}
                          className="absolute -right-1.5 -bottom-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border-2 border-indigo-700 bg-white"
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 text-center text-xs text-[var(--text-muted)]">
            Arrow keys nudge 0.5 mm (Shift + Arrow = 2 mm) · Hold Alt while dragging to bypass snap · Ctrl/Cmd+D duplicates · Esc deselects
          </div>
        </div>

        {/* Right Properties Inspector */}
        <FieldInspector
          fields={fields}
          selectedFieldId={selectedFieldId}
          pageCount={basePdf.pageCount}
          currentPageIndex={pageMeta.pageIndex}
          placeholders={placeholders}
          missingPlaceholders={missingPlaceholders}
          overflowFieldIds={overflowFieldIds}
          fittedFontSizes={fittedFontSizes}
          activeRecord={activeRecord}
          customFonts={customFonts}
          onSelectField={setSelectedFieldId}
          onUpdateField={updateField}
          onDuplicateField={duplicateField}
          onDeleteField={deleteField}
          onUploadCustomFont={onUploadCustomFont}
        />
      </div>
    </div>
  );
};

const QrPreviewSvg: React.FC<{
  value: string;
  color: string;
  level: 'L' | 'M' | 'Q' | 'H';
}> = ({ value, color, level }) => {
  const matrix = useMemo(() => generateQrMatrix(value, level), [value, level]);
  if (!matrix) {
    return (
      <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
        QR
      </div>
    );
  }
  const rects: React.ReactNode[] = [];
  for (let r = 0; r < matrix.size; r++) {
    let c = 0;
    while (c < matrix.size) {
      if (!matrix.data[r * matrix.size + c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < matrix.size && matrix.data[r * matrix.size + c]) c++;
      rects.push(
        <rect
          key={`${r}-${start}`}
          x={start}
          y={r}
          width={c - start + 0.05}
          height={1.05}
          fill={color}
        />,
      );
    }
  }
  return (
    <svg
      viewBox={`0 0 ${matrix.size} ${matrix.size}`}
      className="h-full w-full"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {rects}
    </svg>
  );
};

const Barcode128PreviewSvg: React.FC<{
  value: string;
  color: string;
  showText: boolean;
  fontSizePx: number;
}> = ({ value, color, showText, fontSizePx }) => {
  const bars = useMemo(() => generateCode128Bars(value), [value]);
  if (!bars) {
    return (
      <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
        Code 128
      </div>
    );
  }
  const runs = binaryToBarRuns(bars.binary);
  const totalW = bars.binary.length || 1;
  return (
    <div className="flex h-full w-full flex-col">
      <svg
        viewBox={`0 0 ${totalW} 100`}
        preserveAspectRatio="none"
        className="w-full flex-1"
        aria-hidden="true"
      >
        {runs.map((run) => (
          <rect key={run.start} x={run.start} y={0} width={run.width} height={100} fill={color} />
        ))}
      </svg>
      {showText && (
        <div
          className="truncate text-center font-mono leading-tight"
          style={{ color, fontSize: `${Math.min(14, fontSizePx)}px` }}
        >
          {bars.text}
        </div>
      )}
    </div>
  );
};

void ptToMm;
