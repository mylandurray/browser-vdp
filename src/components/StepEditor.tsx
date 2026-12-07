import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Ruler,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Trash2,
  Plus,
  X,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  STANDARD_FONTS,
  type CustomFontAsset,
  type FieldType,
  type GuideOrientation,
  type LoadedPdf,
  type NumberingRule,
  type PageSheetAssignments,
  type RulerGuide,
  type SpreadsheetData,
  type VdpField,
} from '../types/vdp';
import { cmykToPreviewCss, mmToPt, ptToMm, roundMm } from '../lib/coordinates';
import {
  getGuideSnapTargets,
  isGuideWithinPage,
  snapGuidePosition,
} from '../lib/rulers';
import { RULER_SIZE_PX, RulerTrack } from './CanvasRulers';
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
  guides: RulerGuide[];
  customFonts: CustomFontAsset[];
  onChangeFields: (fields: VdpField[]) => void;
  onChangeGuides: (guides: RulerGuide[]) => void;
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

interface DraggingGuideState {
  /** null when pulling a brand new guide from a ruler */
  id: string | null;
  orientation: GuideOrientation;
  posMm: number;
  outside: boolean;
  /** Offset along the perpendicular axis (px within the page stage) for the coordinate badge */
  badgeOffsetPx: number;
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
  guides,
  customFonts,
  onChangeFields,
  onChangeGuides,
  onDeleteField,
  onCopyPageLayout,
  onUploadCustomFont,
  onNext,
}) => {
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);
  const [editingGuideId, setEditingGuideId] = useState<string | null>(null);
  const [editingGuideValue, setEditingGuideValue] = useState('');
  const [zoom, setZoom] = useState(1.2);
  const [showTrimBox, setShowTrimBox] = useState(true);
  const [showBleedBox, setShowBleedBox] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showRulers, setShowRulers] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [guidesLocked, setGuidesLocked] = useState(false);

  // Guides popover state
  const [guidesMenuOpen, setGuidesMenuOpen] = useState(false);
  const [newGuideOrientation, setNewGuideOrientation] = useState<GuideOrientation>('vertical');
  const [newGuidePosInput, setNewGuidePosInput] = useState('10');
  const guidesMenuRef = useRef<HTMLDivElement>(null);

  // Ruler alignment & interactive guide drag state
  const [rulerOrigin, setRulerOrigin] = useState({ x: 0, y: 0 });
  const [cursorPageMm, setCursorPageMm] = useState<{ x: number; y: number } | null>(null);
  const [draggingGuide, setDraggingGuide] = useState<DraggingGuideState | null>(null);
  const pageStageRef = useRef<HTMLDivElement>(null);
  const topRulerSlotRef = useRef<HTMLDivElement>(null);
  const leftRulerSlotRef = useRef<HTMLDivElement>(null);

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

  const pageGuides = useMemo(
    () => guides.filter((g) => g.pageIndex === pageMeta.pageIndex),
    [guides, pageMeta.pageIndex],
  );

  // Keep sticky ruler origins aligned with the scrolled/zoomed PDF page stage
  const syncRulerOrigin = useCallback(() => {
    const stage = pageStageRef.current;
    const topSlot = topRulerSlotRef.current;
    const leftSlot = leftRulerSlotRef.current;
    if (!stage || !topSlot || !leftSlot) return;
    const stageRect = stage.getBoundingClientRect();
    const topRect = topSlot.getBoundingClientRect();
    const leftRect = leftSlot.getBoundingClientRect();
    const nextX = stageRect.left - topRect.left;
    const nextY = stageRect.top - leftRect.top;
    setRulerOrigin((prev) =>
      Math.abs(prev.x - nextX) < 0.25 && Math.abs(prev.y - nextY) < 0.25
        ? prev
        : { x: nextX, y: nextY },
    );
  }, []);

  useEffect(() => {
    if (!showRulers) return;
    syncRulerOrigin();
    const rafId = window.requestAnimationFrame(syncRulerOrigin);
    const viewport = viewportContainerRef.current;
    const stage = pageStageRef.current;

    const onScroll = () => syncRulerOrigin();
    viewport?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', syncRulerOrigin);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncRulerOrigin);
      if (viewport) ro.observe(viewport);
      if (stage) ro.observe(stage);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      viewport?.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', syncRulerOrigin);
      ro?.disconnect();
    };
  }, [showRulers, syncRulerOrigin, zoom, pageCssWidth, pageCssHeight, pageMeta.pageIndex]);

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

  // Keyboard shortcuts for nudging, duplicating, deleting, Escape, and ruler/guide toggles
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      // Shift+R toggles rulers (Figma/web-safe equivalent to Photoshop Cmd/Ctrl+R)
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setShowRulers((v) => !v);
        return;
      }

      // Ctrl/Cmd+; toggles guides (Photoshop standard)
      if ((e.metaKey || e.ctrlKey) && e.key === ';') {
        e.preventDefault();
        setShowGuides((v) => !v);
        return;
      }

      if (e.key === 'Escape') {
        setSelectedFieldId(null);
        setSelectedGuideId(null);
        setEditingGuideId(null);
        return;
      }

      // Guide keyboard nudging & deletion
      if (selectedGuideId && !guidesLocked) {
        const guide = guides.find((g) => g.id === selectedGuideId);
        if (guide) {
          const step = e.shiftKey ? 2 : 0.5;
          const pageLimit =
            guide.orientation === 'vertical'
              ? pageMeta.visualWidthMm
              : pageMeta.visualHeightMm;

          if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            onChangeGuides(guides.filter((g) => g.id !== guide.id));
            setSelectedGuideId(null);
            return;
          }
          if (guide.orientation === 'vertical' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            e.preventDefault();
            const delta = e.key === 'ArrowLeft' ? -step : step;
            const nextPos = roundMm(Math.max(0, Math.min(pageLimit, guide.posMm + delta)), 2);
            onChangeGuides(guides.map((g) => (g.id === guide.id ? { ...g, posMm: nextPos } : g)));
            return;
          }
          if (guide.orientation === 'horizontal' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            const delta = e.key === 'ArrowUp' ? -step : step;
            const nextPos = roundMm(Math.max(0, Math.min(pageLimit, guide.posMm + delta)), 2);
            onChangeGuides(guides.map((g) => (g.id === guide.id ? { ...g, posMm: nextPos } : g)));
            return;
          }
        }
      }

      if (!selectedFieldId) return;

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
  }, [selectedFieldId, selectedGuideId, guidesLocked, fields, guides, pageMeta.visualWidthMm, pageMeta.visualHeightMm]);

  // Dragging a new guide from a ruler or repositioning an existing guide
  const startDragGuide = (
    orientation: GuideOrientation,
    existingGuideId: string | null,
    e: React.PointerEvent,
  ) => {
    if (guidesLocked) return;
    e.stopPropagation();
    setSelectedFieldId(null);
    setEditingGuideId(null);
    if (!showGuides) setShowGuides(true);

    const pageSizeMm =
      orientation === 'vertical' ? pageMeta.visualWidthMm : pageMeta.visualHeightMm;
    const perpSizePx = orientation === 'vertical' ? pageCssHeight : pageCssWidth;

    const guideTargets: number[] = [pageSizeMm / 2];
    if (pageMeta.trimBoxMm) {
      if (orientation === 'vertical') {
        guideTargets.push(pageMeta.trimBoxMm.x, pageMeta.trimBoxMm.x + pageMeta.trimBoxMm.width);
      } else {
        guideTargets.push(pageMeta.trimBoxMm.y, pageMeta.trimBoxMm.y + pageMeta.trimBoxMm.height);
      }
    }
    if (pageMeta.bleedBoxMm) {
      if (orientation === 'vertical') {
        guideTargets.push(pageMeta.bleedBoxMm.x, pageMeta.bleedBoxMm.x + pageMeta.bleedBoxMm.width);
      } else {
        guideTargets.push(pageMeta.bleedBoxMm.y, pageMeta.bleedBoxMm.y + pageMeta.bleedBoxMm.height);
      }
    }

    const computeState = (ev: { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean }) => {
      const stageRect = pageStageRef.current?.getBoundingClientRect();
      if (!stageRect) return null;
      const rawPosMm =
        orientation === 'vertical'
          ? (ev.clientX - stageRect.left) / pxPerMm
          : (ev.clientY - stageRect.top) / pxPerMm;
      const { posMm } = snapGuidePosition(rawPosMm, {
        pageSizeMm,
        snapEnabled,
        shiftKey: ev.shiftKey,
        altKey: ev.altKey,
        targetsMm: guideTargets,
      });
      const outside = !isGuideWithinPage(posMm, pageSizeMm);
      const rawPerp =
        orientation === 'vertical'
          ? ev.clientY - stageRect.top
          : ev.clientX - stageRect.left;
      const badgeOffsetPx = Math.max(20, Math.min(Math.max(20, perpSizePx - 20), rawPerp));

      return {
        id: existingGuideId,
        orientation,
        posMm,
        outside,
        badgeOffsetPx,
        cursorX: (ev.clientX - stageRect.left) / pxPerMm,
        cursorY: (ev.clientY - stageRect.top) / pxPerMm,
      };
    };

    const initial = computeState(e);
    if (initial) {
      setDraggingGuide({
        id: initial.id,
        orientation: initial.orientation,
        posMm: initial.posMm,
        outside: initial.outside,
        badgeOffsetPx: initial.badgeOffsetPx,
      });
    }

    let lastState = initial;

    const onMove = (ev: PointerEvent) => {
      const next = computeState(ev);
      if (!next) return;
      lastState = next;
      setCursorPageMm({ x: next.cursorX, y: next.cursorY });
      setDraggingGuide({
        id: next.id,
        orientation: next.orientation,
        posMm: next.posMm,
        outside: next.outside,
        badgeOffsetPx: next.badgeOffsetPx,
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDraggingGuide(null);

      if (!lastState) return;
      if (existingGuideId) {
        if (lastState.outside) {
          onChangeGuides(guides.filter((g) => g.id !== existingGuideId));
          setSelectedGuideId(null);
        } else {
          onChangeGuides(
            guides.map((g) =>
              g.id === existingGuideId ? { ...g, posMm: lastState!.posMm } : g,
            ),
          );
          setSelectedGuideId(existingGuideId);
        }
      } else if (!lastState.outside) {
        const created: RulerGuide = {
          id: crypto.randomUUID(),
          pageIndex: pageMeta.pageIndex,
          orientation,
          posMm: lastState.posMm,
        };
        onChangeGuides([...guides, created]);
        setSelectedGuideId(created.id);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const addExactGuide = (orientation: GuideOrientation, posMm: number) => {
    const pageLimit =
      orientation === 'vertical' ? pageMeta.visualWidthMm : pageMeta.visualHeightMm;
    if (!Number.isFinite(posMm)) return;
    const clamped = roundMm(Math.max(0, Math.min(pageLimit, posMm)), 2);
    const created: RulerGuide = {
      id: crypto.randomUUID(),
      pageIndex: pageMeta.pageIndex,
      orientation,
      posMm: clamped,
    };
    onChangeGuides([...guides, created]);
    setShowGuides(true);
    setSelectedFieldId(null);
    setSelectedGuideId(created.id);
  };

  const commitInlineGuideEdit = (guide: RulerGuide) => {
    const parsed = Number.parseFloat(editingGuideValue);
    if (Number.isFinite(parsed)) {
      const pageLimit =
        guide.orientation === 'vertical'
          ? pageMeta.visualWidthMm
          : pageMeta.visualHeightMm;
      const clamped = roundMm(Math.max(0, Math.min(pageLimit, parsed)), 2);
      onChangeGuides(guides.map((g) => (g.id === guide.id ? { ...g, posMm: clamped } : g)));
    }
    setEditingGuideId(null);
  };

  // Pointer drag / resize / rotate handlers
  const startDragField = (e: React.PointerEvent, field: VdpField) => {
    e.stopPropagation();
    setSelectedFieldId(field.id);
    setSelectedGuideId(null);
    setEditingGuideId(null);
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
    if (showGuides) {
      xTargets.push(...getGuideSnapTargets(guides, field.pageIndex, 'x'));
      yTargets.push(...getGuideSnapTargets(guides, field.pageIndex, 'y'));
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

    const xTargets: number[] = [pageMeta.visualWidthMm / 2];
    const yTargets: number[] = [pageMeta.visualHeightMm / 2];
    if (pageMeta.trimBoxMm) {
      xTargets.push(pageMeta.trimBoxMm.x, pageMeta.trimBoxMm.x + pageMeta.trimBoxMm.width);
      yTargets.push(pageMeta.trimBoxMm.y, pageMeta.trimBoxMm.y + pageMeta.trimBoxMm.height);
    }
    if (showGuides) {
      xTargets.push(...getGuideSnapTargets(guides, field.pageIndex, 'x'));
      yTargets.push(...getGuideSnapTargets(guides, field.pageIndex, 'y'));
    }
    for (const sib of fields) {
      if (sib.id === field.id || sib.pageIndex !== field.pageIndex) continue;
      xTargets.push(sib.xMm, sib.xMm + sib.widthMm / 2, sib.xMm + sib.widthMm);
      yTargets.push(sib.yMm, sib.yMm + sib.heightMm / 2, sib.yMm + sib.heightMm);
    }

    const onMove = (ev: PointerEvent) => {
      const dxMm = (ev.clientX - startX) / pxPerMm;
      const dyMm = (ev.clientY - startY) / pxPerMm;
      const rad = (-field.rotation * Math.PI) / 180;
      const localDx = dxMm * Math.cos(rad) - dyMm * Math.sin(rad);
      const localDy = dxMm * Math.sin(rad) + dyMm * Math.cos(rad);

      const patch: Partial<VdpField> = {};
      const activeGuides: SnapGuide[] = [];

      if (corner === 'se' || corner === 'e') {
        let nextW = Math.max(6, origW + localDx);
        if (snapEnabled && !ev.altKey && field.rotation === 0) {
          let bestDiff = SNAP_THRESHOLD_MM + 1;
          let snapXPos: number | null = null;
          for (const target of xTargets) {
            const diff = target - (field.xMm + nextW);
            if (Math.abs(diff) < Math.abs(bestDiff)) {
              bestDiff = diff;
              snapXPos = target;
            }
          }
          if (Math.abs(bestDiff) <= SNAP_THRESHOLD_MM && snapXPos !== null) {
            nextW = Math.max(6, nextW + bestDiff);
            activeGuides.push({ axis: 'x', posMm: snapXPos });
          }
        }
        patch.widthMm = roundMm(nextW, 2);
      }
      if (corner === 'se' || corner === 's') {
        let nextH = Math.max(5, origH + localDy);
        if (snapEnabled && !ev.altKey && field.rotation === 0) {
          let bestDiff = SNAP_THRESHOLD_MM + 1;
          let snapYPos: number | null = null;
          for (const target of yTargets) {
            const diff = target - (field.yMm + nextH);
            if (Math.abs(diff) < Math.abs(bestDiff)) {
              bestDiff = diff;
              snapYPos = target;
            }
          }
          if (Math.abs(bestDiff) <= SNAP_THRESHOLD_MM && snapYPos !== null) {
            nextH = Math.max(5, nextH + bestDiff);
            activeGuides.push({ axis: 'y', posMm: snapYPos });
          }
        }
        patch.heightMm = roundMm(nextH, 2);
      }
      if (field.type === 'qrcode' && corner === 'se') {
        const side = Math.max(patch.widthMm ?? origW, patch.heightMm ?? origH);
        patch.widthMm = side;
        patch.heightMm = side;
      }
      setSnapGuides(activeGuides);
      updateField(field.id, patch);
    };

    const onUp = () => {
      setSnapGuides([]);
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

  // Close guides menu on outside click or Escape
  useEffect(() => {
    if (!guidesMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (guidesMenuRef.current && !guidesMenuRef.current.contains(e.target as Node)) {
        setGuidesMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGuidesMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [guidesMenuOpen]);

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
                      setSelectedGuideId(null);
                      setEditingGuideId(null);
                      setCopyMenuOpen(false);
                      setGuidesMenuOpen(false);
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

            <button
              type="button"
              aria-pressed={showRulers}
              onClick={() => setShowRulers((v) => !v)}
              title="Toggle rulers (Shift+R) — drag from rulers to place custom alignment guides"
              className={`flex min-h-7 items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                showRulers
                  ? 'border border-cyan-600/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                  : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]'
              }`}
            >
              <Ruler className="h-3.5 w-3.5" aria-hidden="true" />
              Rulers
            </button>

            {/* Guides management popover */}
            <div className="relative" ref={guidesMenuRef}>
              <button
                type="button"
                aria-expanded={guidesMenuOpen}
                aria-haspopup="dialog"
                onClick={() => setGuidesMenuOpen((v) => !v)}
                title="Manage custom alignment guides (Ctrl/Cmd+; to show/hide)"
                className={`flex min-h-7 items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                  guidesMenuOpen || (showGuides && pageGuides.length > 0)
                    ? 'border border-cyan-600/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                {guidesLocked ? (
                  <Lock className="h-3 w-3" aria-hidden="true" />
                ) : !showGuides ? (
                  <EyeOff className="h-3 w-3" aria-hidden="true" />
                ) : null}
                Guides
                {pageGuides.length > 0 && (
                  <span className="rounded bg-cyan-600/15 px-1 font-mono text-[10px] tabular-nums">
                    {pageGuides.length}
                  </span>
                )}
              </button>

              {guidesMenuOpen && (
                <div
                  role="dialog"
                  aria-label="Custom ruler guides"
                  className="absolute top-full left-0 z-40 mt-1.5 w-64 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 shadow-xl"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                    <span className="text-xs font-semibold text-[var(--text)]">
                      Page {pageMeta.pageIndex + 1} Guides
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                      {pageGuides.length} active
                    </span>
                  </div>

                  {/* Quick toggles */}
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      aria-pressed={showGuides}
                      onClick={() => setShowGuides((v) => !v)}
                      className={`flex min-h-7 items-center justify-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                        showGuides
                          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {showGuides ? (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {showGuides ? 'Visible' : 'Hidden'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={guidesLocked}
                      onClick={() => setGuidesLocked((v) => !v)}
                      className={`flex min-h-7 items-center justify-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                        guidesLocked
                          ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {guidesLocked ? (
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {guidesLocked ? 'Locked' : 'Unlocked'}
                    </button>
                  </div>

                  {/* Add guide at exact mm */}
                  <form
                    className="mt-2.5 border-t border-[var(--border-subtle)] pt-2.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = Number.parseFloat(newGuidePosInput);
                      if (Number.isFinite(val)) {
                        addExactGuide(newGuideOrientation, val);
                      }
                    }}
                  >
                    <div className="text-[11px] font-medium text-[var(--text-muted)]">
                      New guide at exact position (mm)
                    </div>
                    <div className="mt-1.5 flex items-center gap-1">
                      <select
                        aria-label="Guide orientation"
                        value={newGuideOrientation}
                        onChange={(e) =>
                          setNewGuideOrientation(e.target.value as GuideOrientation)
                        }
                        className="min-h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1 text-xs font-medium text-[var(--text)]"
                      >
                        <option value="vertical">Vertical (X)</option>
                        <option value="horizontal">Horizontal (Y)</option>
                      </select>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={
                          newGuideOrientation === 'vertical'
                            ? pageMeta.visualWidthMm
                            : pageMeta.visualHeightMm
                        }
                        aria-label="Guide position in mm"
                        value={newGuidePosInput}
                        onChange={(e) => setNewGuidePosInput(e.target.value)}
                        className="min-h-7 w-16 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                      />
                      <button
                        type="submit"
                        aria-label="Add guide"
                        className="flex min-h-7 min-w-7 items-center justify-center rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => addExactGuide('vertical', pageMeta.visualWidthMm / 2)}
                        className="flex-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                      >
                        + Center X
                      </button>
                      <button
                        type="button"
                        onClick={() => addExactGuide('horizontal', pageMeta.visualHeightMm / 2)}
                        className="flex-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                      >
                        + Center Y
                      </button>
                    </div>
                  </form>

                  {/* Clear guides */}
                  {pageGuides.length > 0 && (
                    <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          onChangeGuides(
                            guides.filter((g) => g.pageIndex !== pageMeta.pageIndex),
                          );
                          setSelectedGuideId(null);
                          setEditingGuideId(null);
                        }}
                        className="flex min-h-7 w-full items-center justify-center gap-1.5 rounded-md border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2 py-1 text-xs font-semibold text-[var(--danger)] hover:opacity-90"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Clear page guides ({pageGuides.length})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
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
        {/* Interactive PDF Canvas Workspace with Photoshop-style Rulers */}
        <div className="relative flex min-h-[360px] flex-1 flex-col overflow-hidden">
          {showRulers && (
            <div className="flex shrink-0">
              {/* Top-left ruler corner unit badge */}
              <div
                style={{ width: RULER_SIZE_PX, height: RULER_SIZE_PX }}
                title="Ruler units: millimetres (mm)"
                className="flex shrink-0 select-none items-center justify-center border-r border-b border-[var(--border)] bg-[var(--surface-subtle)] font-mono text-[9px] font-semibold text-[var(--text-muted)]"
              >
                mm
              </div>
              <div ref={topRulerSlotRef} className="min-w-0 flex-1">
                <RulerTrack
                  axis="x"
                  originPx={rulerOrigin.x}
                  pxPerMm={pxPerMm}
                  pageSizeMm={pageMeta.visualWidthMm}
                  cursorMm={cursorPageMm?.x ?? null}
                  guides={
                    showGuides
                      ? pageGuides.filter((g) => g.orientation === 'vertical')
                      : []
                  }
                  activeGuideId={selectedGuideId}
                  draggingMarkerMm={
                    draggingGuide?.orientation === 'vertical' && !draggingGuide.outside
                      ? draggingGuide.posMm
                      : null
                  }
                  locked={guidesLocked}
                  onStartCreateGuide={(orientation, e) => startDragGuide(orientation, null, e)}
                />
              </div>
            </div>
          )}

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {showRulers && (
              <div ref={leftRulerSlotRef} className="shrink-0">
                <RulerTrack
                  axis="y"
                  originPx={rulerOrigin.y}
                  pxPerMm={pxPerMm}
                  pageSizeMm={pageMeta.visualHeightMm}
                  cursorMm={cursorPageMm?.y ?? null}
                  guides={
                    showGuides
                      ? pageGuides.filter((g) => g.orientation === 'horizontal')
                      : []
                  }
                  activeGuideId={selectedGuideId}
                  draggingMarkerMm={
                    draggingGuide?.orientation === 'horizontal' && !draggingGuide.outside
                      ? draggingGuide.posMm
                      : null
                  }
                  locked={guidesLocked}
                  onStartCreateGuide={(orientation, e) => startDragGuide(orientation, null, e)}
                />
              </div>
            )}

            <div
              ref={viewportContainerRef}
              onPointerMove={(e) => {
                if (!showRulers) return;
                const stageRect = pageStageRef.current?.getBoundingClientRect();
                if (!stageRect) return;
                setCursorPageMm({
                  x: (e.clientX - stageRect.left) / pxPerMm,
                  y: (e.clientY - stageRect.top) / pxPerMm,
                });
              }}
              onPointerLeave={() => {
                if (!draggingGuide) setCursorPageMm(null);
              }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  setSelectedFieldId(null);
                  setSelectedGuideId(null);
                  setEditingGuideId(null);
                }
              }}
              className="canvas-workspace-bg relative flex-1 overflow-auto p-6 sm:p-8"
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
                  ref={pageStageRef}
                  onPointerDown={(e) => {
                    if (e.target === e.currentTarget) {
                      setSelectedFieldId(null);
                      setSelectedGuideId(null);
                      setEditingGuideId(null);
                    }
                  }}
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

                  {/* User-placed Custom Ruler Guides */}
                  {showGuides &&
                    pageGuides.map((guide) => {
                      if (draggingGuide?.id === guide.id) return null;
                      const isVertical = guide.orientation === 'vertical';
                      const isSelected = selectedGuideId === guide.id;
                      const isEditing = editingGuideId === guide.id;
                      const isSnapped = snapGuides.some(
                        (sg) =>
                          sg.axis === (isVertical ? 'x' : 'y') &&
                          Math.abs(sg.posMm - guide.posMm) < 0.01,
                      );
                      const posPx = guide.posMm * pxPerMm;

                      return (
                        <div
                          key={guide.id}
                          role="button"
                          tabIndex={guidesLocked ? -1 : 0}
                          aria-label={`${isVertical ? 'Vertical' : 'Horizontal'} guide at ${guide.posMm.toFixed(1)} mm`}
                          title={
                            guidesLocked
                              ? `${isVertical ? 'X' : 'Y'}: ${guide.posMm.toFixed(1)} mm (locked)`
                              : `${isVertical ? 'X' : 'Y'}: ${guide.posMm.toFixed(1)} mm — drag to move (Shift for 1 mm), drag off page to remove, double-click to edit`
                          }
                          onPointerDown={(e) => {
                            if (guidesLocked || e.button !== 0) return;
                            startDragGuide(guide.orientation, guide.id, e);
                          }}
                          onDoubleClick={(e) => {
                            if (guidesLocked) return;
                            e.stopPropagation();
                            setSelectedGuideId(guide.id);
                            setSelectedFieldId(null);
                            setEditingGuideId(guide.id);
                            setEditingGuideValue(String(roundMm(guide.posMm, 2)));
                          }}
                          style={
                            isVertical
                              ? { left: posPx - 4, top: 0, bottom: 0, width: 9 }
                              : { top: posPx - 4, left: 0, right: 0, height: 9 }
                          }
                          className={`group absolute z-[15] ${
                            guidesLocked
                              ? 'pointer-events-none'
                              : isVertical
                                ? 'cursor-ew-resize'
                                : 'cursor-ns-resize'
                          }`}
                        >
                          {/* Crisp 1px guide line */}
                          <div
                            className={`absolute transition-colors ${
                              isVertical
                                ? 'top-0 bottom-0 left-[4px] w-px'
                                : 'right-0 left-0 top-[4px] h-px'
                            } ${
                              isSnapped
                                ? 'bg-indigo-500 shadow-[0_0_4px_rgba(99,102,241,0.85)]'
                                : isSelected
                                  ? 'bg-sky-500 shadow-[0_0_3px_rgba(14,165,233,0.7)]'
                                  : 'bg-cyan-500/90 group-hover:bg-sky-400'
                            }`}
                          />

                          {/* Selected coordinate pill & inline numeric editor */}
                          {(isSelected || isEditing) && !guidesLocked && (
                            <div
                              onPointerDown={(e) => e.stopPropagation()}
                              style={
                                isVertical
                                  ? { left: 8, top: 6 }
                                  : { left: 6, top: 8 }
                              }
                              className="absolute z-30 flex items-center gap-1 rounded bg-sky-700 px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-white shadow"
                            >
                              {isEditing ? (
                                <form
                                  className="flex items-center gap-1"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    commitInlineGuideEdit(guide);
                                  }}
                                >
                                  <span>{isVertical ? 'X:' : 'Y:'}</span>
                                  <input
                                    type="number"
                                    step="0.5"
                                    autoFocus
                                    value={editingGuideValue}
                                    onChange={(e) => setEditingGuideValue(e.target.value)}
                                    onBlur={() => commitInlineGuideEdit(guide)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') {
                                        e.stopPropagation();
                                        setEditingGuideId(null);
                                      }
                                    }}
                                    className="w-12 rounded bg-white px-1 py-0 text-[10px] font-bold text-slate-900 outline-none"
                                  />
                                  <span>mm</span>
                                </form>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingGuideId(guide.id);
                                      setEditingGuideValue(String(roundMm(guide.posMm, 2)));
                                    }}
                                    title="Click to enter exact position"
                                    className="cursor-text hover:underline"
                                  >
                                    {isVertical ? 'X' : 'Y'}: {guide.posMm.toFixed(1)} mm
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Remove guide"
                                    title="Remove guide"
                                    onClick={() => {
                                      onChangeGuides(guides.filter((g) => g.id !== guide.id));
                                      setSelectedGuideId(null);
                                    }}
                                    className="ml-0.5 rounded p-0.5 hover:bg-white/20"
                                  >
                                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                  {/* Active Dragging Guide Preview */}
                  {draggingGuide && (
                    <div
                      className="pointer-events-none absolute inset-0 z-40"
                      aria-hidden="true"
                    >
                      {draggingGuide.orientation === 'vertical' ? (
                        <div
                          className={`absolute top-0 bottom-0 ${
                            draggingGuide.outside
                              ? 'w-0 border-l border-dashed border-rose-500'
                              : 'w-px bg-sky-500 shadow-[0_0_5px_rgba(14,165,233,0.85)]'
                          }`}
                          style={{
                            left: Math.max(
                              0,
                              Math.min(pageCssWidth, draggingGuide.posMm * pxPerMm),
                            ),
                          }}
                        >
                          <div
                            style={{ top: draggingGuide.badgeOffsetPx }}
                            className={`absolute left-2 -translate-y-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-white shadow ${
                              draggingGuide.outside ? 'bg-rose-600' : 'bg-sky-700'
                            }`}
                          >
                            {draggingGuide.outside
                              ? draggingGuide.id
                                ? 'Release to remove'
                                : 'Drag onto page'
                              : `X: ${draggingGuide.posMm.toFixed(1)} mm`}
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`absolute right-0 left-0 ${
                            draggingGuide.outside
                              ? 'h-0 border-t border-dashed border-rose-500'
                              : 'h-px bg-sky-500 shadow-[0_0_5px_rgba(14,165,233,0.85)]'
                          }`}
                          style={{
                            top: Math.max(
                              0,
                              Math.min(pageCssHeight, draggingGuide.posMm * pxPerMm),
                            ),
                          }}
                        >
                          <div
                            style={{ left: draggingGuide.badgeOffsetPx }}
                            className={`absolute top-2 -translate-x-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-white shadow ${
                              draggingGuide.outside ? 'bg-rose-600' : 'bg-sky-700'
                            }`}
                          >
                            {draggingGuide.outside
                              ? draggingGuide.id
                                ? 'Release to remove'
                                : 'Drag onto page'
                              : `Y: ${draggingGuide.posMm.toFixed(1)} mm`}
                          </div>
                        </div>
                      )}
                    </div>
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
                Drag from rulers to add guides · Drag guide off page to remove · Shift+R rulers · Ctrl/Cmd+; guides · Arrow keys nudge 0.5 mm (Shift = 2 mm) · Hold Alt to bypass snap
              </div>
            </div>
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
