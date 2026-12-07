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
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  STANDARD_FONTS,
  type CustomFontAsset,
  type FieldType,
  type LoadedPdf,
  type NumberingRule,
  type SpreadsheetData,
  type VdpField,
} from '../types/vdp';
import { cmykToPreviewCss, mmToPt, ptToMm, roundMm } from '../lib/coordinates';
import {
  buildLongestValuesRecord,
  getAvailablePlaceholders,
  getRecordAtIndex,
  getTotalRecordCount,
} from '../lib/dataSources';
import {
  checkTextOverflow,
  findMissingPlaceholders,
  resolveTemplate,
} from '../lib/templateEngine';
import { binaryToBarRuns, generateCode128Bars, generateQrMatrix } from '../lib/barcodeVector';
import { renderPdfJsPageToCanvas } from '../lib/pdfLoader';
import { FieldInspector } from './FieldInspector';

interface StepEditorProps {
  basePdf: LoadedPdf;
  pdfJsDoc: PDFDocumentProxy;
  spreadsheet: SpreadsheetData | null;
  numberingRules: NumberingRule[];
  fields: VdpField[];
  customFonts: CustomFontAsset[];
  onChangeFields: (fields: VdpField[]) => void;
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
  fields,
  customFonts,
  onChangeFields,
  onUploadCustomFont,
  onNext,
}) => {
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1.2);
  const [showTrimBox, setShowTrimBox] = useState(true);
  const [showBleedBox, setShowBleedBox] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);

  // Record preview scrubbing
  const totalRecords = getTotalRecordCount(spreadsheet, numberingRules);
  const [recordIndex, setRecordIndex] = useState(0);
  const [previewLongest, setPreviewLongest] = useState(false);

  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportContainerRef = useRef<HTMLDivElement>(null);
  const measureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const pageMeta = basePdf.pages[Math.min(currentPageIndex, basePdf.pageCount - 1)];

  // Clamp record index when data changes
  const safeRecordIndex = totalRecords > 0 ? Math.max(0, Math.min(recordIndex, totalRecords - 1)) : 0;

  const placeholders = useMemo(
    () => getAvailablePlaceholders(spreadsheet, numberingRules),
    [spreadsheet, numberingRules],
  );

  const availableKeySet = useMemo(() => new Set(placeholders.map((p) => p.key)), [placeholders]);

  const missingPlaceholders = useMemo(
    () => findMissingPlaceholders(fields, availableKeySet),
    [fields, availableKeySet],
  );

  const longestRecord = useMemo(
    () => buildLongestValuesRecord(spreadsheet, numberingRules),
    [spreadsheet, numberingRules],
  );

  const activeRecord = useMemo(() => {
    if (previewLongest) return longestRecord;
    if (totalRecords === 0) return {};
    return getRecordAtIndex(safeRecordIndex, spreadsheet, numberingRules);
  }, [previewLongest, longestRecord, totalRecords, safeRecordIndex, spreadsheet, numberingRules]);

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

  // Auto-fit zoom on initial mount or page switch
  const handleFitZoom = () => {
    const container = viewportContainerRef.current;
    if (!container) return;
    const availW = Math.max(240, container.clientWidth - 64);
    const availH = Math.max(240, container.clientHeight - 64);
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

  // Measure text overflow for all fields on current page using an offscreen Canvas 2D context
  const overflowFieldIds = useMemo(() => {
    const set = new Set<string>();
    if (!measureCanvasRef.current && typeof document !== 'undefined') {
      measureCanvasRef.current = document.createElement('canvas');
    }
    const ctx = measureCanvasRef.current?.getContext('2d');
    if (!ctx) return set;

    for (const field of fields) {
      if (field.type !== 'text') continue;
      const resolved = resolveTemplate(field.template, activeRecord, field.suppressBlankLines);
      if (!resolved.trim()) continue;
      const cssFont = getFieldCssFont(field, customFonts);
      ctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${field.fontSizePt}px ${cssFont.fontFamily}`;
      const res = checkTextOverflow(field, resolved, (s) => ctx.measureText(s).width);
      if (res.overflows) set.add(field.id);
    }
    return set;
  }, [fields, activeRecord, customFonts]);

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
      suppressBlankLines: true,
      color: { c: 0, m: 0, y: 0, k: 100 },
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
    onChangeFields(fields.filter((f) => f.id !== id));
    if (selectedFieldId === id) setSelectedFieldId(null);
  };

  // Keyboard shortcuts for nudging, duplicating, deleting
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedFieldId) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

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

    // Candidate snap lines from page center, TrimBox, and sibling fields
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
        // Snap left, center, or right edge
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

        // Snap top, middle, or bottom edge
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

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden">
      {/* Top Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2">
        {/* Left: Add fields & Page Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          {basePdf.pageCount > 1 && (
            <div className="flex items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
              {basePdf.pages.map((p) => (
                <button
                  key={p.pageIndex}
                  type="button"
                  onClick={() => {
                    setCurrentPageIndex(p.pageIndex);
                    setSelectedFieldId(null);
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold ${
                    pageMeta.pageIndex === p.pageIndex
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Page {p.pageIndex + 1}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => addField('text')}
              className="flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Type className="h-3.5 w-3.5" />
              + Text
            </button>
            <button
              type="button"
              onClick={() => addField('qrcode')}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <QrCode className="h-3.5 w-3.5 text-indigo-600" />
              + QR
            </button>
            <button
              type="button"
              onClick={() => addField('barcode128')}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Barcode className="h-3.5 w-3.5 text-indigo-600" />
              + Code 128
            </button>
          </div>

          <div className="hidden h-5 w-px bg-slate-200 sm:block" />

          {/* Guides & Snap toggles */}
          <div className="flex items-center gap-1 text-[11px]">
            {pageMeta.trimBoxMm && (
              <button
                type="button"
                onClick={() => setShowTrimBox((v) => !v)}
                className={`rounded-md px-2 py-1 font-semibold ${
                  showTrimBox ? 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' : 'text-slate-400 hover:bg-slate-100'
                }`}
              >
                TrimBox
              </button>
            )}
            {pageMeta.bleedBoxMm && (
              <button
                type="button"
                onClick={() => setShowBleedBox((v) => !v)}
                className={`rounded-md px-2 py-1 font-semibold ${
                  showBleedBox
                    ? 'bg-fuchsia-50 text-fuchsia-700 ring-1 ring-fuchsia-200'
                    : 'text-slate-400 hover:bg-slate-100'
                }`}
              >
                BleedBox
              </button>
            )}
            <button
              type="button"
              onClick={() => setSnapEnabled((v) => !v)}
              title="Snap to alignment guides (hold Alt while dragging to bypass)"
              className={`flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
                snapEnabled ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200' : 'text-slate-400 hover:bg-slate-100'
              }`}
            >
              <Magnet className="h-3 w-3" />
              Snap
            </button>
          </div>
        </div>

        {/* Center/Right: Record Scrubber + Longest Values + Zoom + Export */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Live Record Scrubber */}
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-0.5">
            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex === 0}
              onClick={() => setRecordIndex(0)}
              className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-30"
              title="First record"
            >
              <ChevronsLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex === 0}
              onClick={() => setRecordIndex((i) => Math.max(0, i - 1))}
              className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-30"
              title="Previous record"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>

            <div className="flex items-center gap-1 px-1 text-xs">
              <span className="text-[11px] text-slate-400">Rec</span>
              <input
                type="number"
                min={1}
                max={Math.max(1, totalRecords)}
                disabled={totalRecords === 0 || previewLongest}
                value={totalRecords === 0 ? 0 : safeRecordIndex + 1}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(totalRecords, Number(e.target.value) || 1));
                  setRecordIndex(val - 1);
                }}
                className="w-12 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono text-xs font-bold disabled:bg-slate-100"
              />
              <span className="font-mono text-[11px] text-slate-500">/ {totalRecords}</span>
            </div>

            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex >= totalRecords - 1}
              onClick={() => setRecordIndex((i) => Math.min(totalRecords - 1, i + 1))}
              className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-30"
              title="Next record"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={totalRecords === 0 || previewLongest || safeRecordIndex >= totalRecords - 1}
              onClick={() => setRecordIndex(Math.max(0, totalRecords - 1))}
              className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-30"
              title="Last record"
            >
              <ChevronsRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Preview Longest Values button */}
          <button
            type="button"
            disabled={totalRecords === 0}
            onClick={() => setPreviewLongest((v) => !v)}
            className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all disabled:opacity-40 ${
              previewLongest
                ? 'bg-amber-500 text-white shadow-xs'
                : 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            <Maximize className="h-3.5 w-3.5" />
            {previewLongest ? 'Showing Longest Values' : 'Preview Longest Values'}
          </button>

          {overflowFieldIds.size > 0 && (
            <span className="flex items-center gap-1 rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-700">
              <AlertTriangle className="h-3.5 w-3.5" />
              {overflowFieldIds.size} Overflow
            </span>
          )}

          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.15) * 100) / 100))}
              className="rounded p-1 text-slate-600 hover:bg-slate-100"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-11 text-center font-mono text-[11px] font-semibold text-slate-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3.5, Math.round((z + 0.15) * 100) / 100))}
              className="rounded p-1 text-slate-600 hover:bg-slate-100"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitZoom}
              className="rounded p-1 text-slate-600 hover:bg-slate-100"
              title="Fit page to window"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onNext}
            className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
          >
            Export PDF
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Editor Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Interactive PDF Canvas Workspace */}
        <div
          ref={viewportContainerRef}
          onClick={() => setSelectedFieldId(null)}
          className="canvas-workspace-bg relative flex-1 overflow-auto p-8"
        >
          {/* Page Dimension Badge */}
          <div className="mb-3 flex justify-center">
            <span className="rounded-full bg-white/90 px-3 py-1 font-mono text-[11px] font-semibold text-slate-600 shadow-xs ring-1 ring-slate-200">
              Page {pageMeta.pageIndex + 1}: {pageMeta.visualWidthMm.toFixed(1)} ×{' '}
              {pageMeta.visualHeightMm.toFixed(1)} mm
              {pageMeta.trimBoxMm
                ? ` · Trim: ${pageMeta.trimBoxMm.width.toFixed(1)} × ${pageMeta.trimBoxMm.height.toFixed(1)} mm`
                : ''}
              {previewLongest ? ' · LONGEST VALUES CHECK' : ''}
            </span>
          </div>

          {/* Centered Page Stage */}
          <div className="flex justify-center">
            <div
              className="relative select-none bg-white shadow-xl ring-1 ring-slate-300"
              style={{ width: pageCssWidth, height: pageCssHeight }}
            >
              {/* Untouched pdf.js visual preview canvas */}
              <canvas ref={canvasRef} className="pointer-events-none block" />

              {/* BleedBox guide overlay */}
              {showBleedBox && pageMeta.bleedBoxMm && (
                <div
                  className="pointer-events-none absolute border border-dashed border-fuchsia-500/80"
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
                const cssColor = cmykToPreviewCss(field.color);
                const cssFont = getFieldCssFont(field, customFonts);

                const leftPx = field.xMm * pxPerMm;
                const topPx = field.yMm * pxPerMm;
                const widthPx = field.widthMm * pxPerMm;
                const heightPx = field.heightMm * pxPerMm;

                return (
                  <div
                    key={field.id}
                    onPointerDown={(e) => startDragField(e, field)}
                    onClick={(e) => e.stopPropagation()}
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
                        ? 'ring-2 ring-rose-500 bg-rose-500/10'
                        : isSelected
                          ? 'ring-2 ring-indigo-600 bg-indigo-500/5'
                          : 'ring-1 ring-dashed ring-indigo-400/70 hover:ring-indigo-600'
                    }`}
                  >
                    {/* Field content */}
                    {field.type === 'text' && (
                      <div
                        className="h-full w-full overflow-hidden whitespace-pre-wrap break-words"
                        style={{
                          fontFamily: cssFont.fontFamily,
                          fontWeight: cssFont.fontWeight,
                          fontStyle: cssFont.fontStyle,
                          fontSize: `${field.fontSizePt * zoom}px`,
                          lineHeight: field.lineHeight,
                          textAlign: field.align,
                          color: cssColor,
                        }}
                      >
                        {resolved || (
                          <span className="text-[10px] italic text-slate-400">(empty)</span>
                        )}
                      </div>
                    )}

                    {field.type === 'qrcode' && (
                      <QrPreviewSvg
                        value={resolved || 'PREVIEW'}
                        color={cssColor}
                        level={field.qrErrorCorrection ?? 'M'}
                      />
                    )}

                    {field.type === 'barcode128' && (
                      <Barcode128PreviewSvg
                        value={resolved || '0001'}
                        color={cssColor}
                        showText={field.barcodeShowText !== false}
                        fontSizePx={Math.max(7, (field.fontSizePt || 8) * zoom)}
                      />
                    )}

                    {/* Overflow badge */}
                    {isOverflow && (
                      <div className="pointer-events-none absolute -top-5 left-0 flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[9px] font-bold text-white shadow">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        OVERFLOW
                      </div>
                    )}

                    {/* Coordinate tooltip & resize/rotate handles when selected */}
                    {isSelected && (
                      <>
                        {!isOverflow && (
                          <div className="pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded bg-indigo-600 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white shadow">
                            {roundMm(field.xMm, 1)}, {roundMm(field.yMm, 1)} mm ·{' '}
                            {roundMm(field.widthMm, 1)}×{roundMm(field.heightMm, 1)}
                          </div>
                        )}

                        {/* Rotate handle */}
                        <div
                          onPointerDown={(e) => startRotateField(e, field)}
                          title="Drag to rotate (Shift for 15° steps)"
                          className="absolute -top-7 left-1/2 flex h-5 w-5 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-indigo-600 bg-white text-indigo-600 shadow hover:bg-indigo-50"
                        >
                          <RotateCw className="h-3 w-3" />
                        </div>

                        {/* Right edge resize */}
                        <div
                          onPointerDown={(e) => startResizeField(e, field, 'e')}
                          className="absolute top-1/2 -right-1.5 h-4 w-2.5 -translate-y-1/2 cursor-ew-resize rounded-sm border border-indigo-600 bg-white"
                        />
                        {/* Bottom edge resize */}
                        <div
                          onPointerDown={(e) => startResizeField(e, field, 's')}
                          className="absolute -bottom-1.5 left-1/2 h-2.5 w-4 -translate-x-1/2 cursor-ns-resize rounded-sm border border-indigo-600 bg-white"
                        />
                        {/* Corner SE resize */}
                        <div
                          onPointerDown={(e) => startResizeField(e, field, 'se')}
                          className="absolute -right-1.5 -bottom-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border-2 border-indigo-600 bg-white"
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 text-center text-[11px] text-slate-400">
            Tip: Arrow keys nudge 0.5 mm (Shift + Arrow = 2 mm) · Hold Alt while dragging to bypass snap · Ctrl/Cmd+D duplicates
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
      <div className="flex h-full w-full items-center justify-center text-[10px] text-slate-400">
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
      <div className="flex h-full w-full items-center justify-center text-[10px] text-slate-400">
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

// Re-export ptToMm usage check (keep lint happy if unused)
void ptToMm;
