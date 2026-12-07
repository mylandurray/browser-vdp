import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  DEFAULT_BLEED_OPTIONS,
  DEFAULT_CMYK_BLACK,
  DEFAULT_EXPORT_SETTINGS,
  type BleedOptions,
  type CustomFontAsset,
  type ExportSettings,
  type LoadedPdf,
  type NumberingRule,
  type PageSheetAssignments,
  type RulerGuide,
  type SpreadsheetData,
  type VdpField,
  type VdpPreset,
  type WorkflowStep,
} from './types/vdp';
import {
  createPdfRasterCropMarkScanner,
  inspectBasePdfBytes,
  loadAndMergePdfs,
  openPdfJsDocument,
} from './lib/pdfLoader';
import { addBleedToPdf } from './lib/pdfBleed';
import { copyPageLayout, type CopyLayoutMode } from './lib/layoutCopy';
import {
  autoMapPagesToSheets,
  getAvailablePlaceholders,
  getTotalRecordCount,
  parseSpreadsheetFile,
  setActiveSpreadsheetSheet,
} from './lib/dataSources';
import {
  createPresetObject,
  deleteRecentPreset,
  downloadJsonFile,
  loadRecentPresets,
  parsePresetJson,
  saveRecentPreset,
  serializePreset,
} from './lib/presets';
import { findMissingPlaceholders } from './lib/templateEngine';
import { generateSampleBasePdf, generateSampleSpreadsheet } from './lib/sampleData';
import {
  applyTheme,
  getStoredTheme,
  resolveInitialTheme,
  saveTheme,
  toggleThemeValue,
  type Theme,
} from './lib/theme';
import { StepNav } from './components/StepNav';
import { StepBasePdf } from './components/StepBasePdf';
import { StepDataSources } from './components/StepDataSources';
import { StepEditor } from './components/StepEditor';
import { StepExport } from './components/StepExport';

const STEP_HASHES: Record<WorkflowStep, string> = {
  1: '#base-pdf',
  2: '#data',
  3: '#editor',
  4: '#export',
};

function parseStepFromHash(hash: string): WorkflowStep | null {
  switch (hash.toLowerCase()) {
    case '#base-pdf':
      return 1;
    case '#data':
      return 2;
    case '#editor':
      return 3;
    case '#export':
      return 4;
    default:
      return null;
  }
}

interface ToastMessage {
  kind: 'info' | 'warning' | 'error';
  text: string;
  action?: { label: string; onClick: () => void };
}

export const App: React.FC = () => {
  const [step, setStepState] = useState<WorkflowStep>(() => {
    if (typeof window === 'undefined') return 1;
    const parsed = parseStepFromHash(window.location.hash);
    return parsed === 2 ? 2 : 1;
  });
  const [basePdf, setBasePdf] = useState<LoadedPdf | null>(null);
  const [originalBasePdf, setOriginalBasePdf] = useState<LoadedPdf | null>(null);
  const [pdfJsDoc, setPdfJsDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const [bleedOptions, setBleedOptions] = useState<BleedOptions>(DEFAULT_BLEED_OPTIONS);
  const [bleedApplied, setBleedApplied] = useState(false);
  const [bleedBusy, setBleedBusy] = useState(false);
  const [bleedWarnings, setBleedWarnings] = useState<string[]>([]);

  const [spreadsheet, setSpreadsheet] = useState<SpreadsheetData | null>(null);
  const [pageSheetAssignments, setPageSheetAssignments] = useState<PageSheetAssignments>({});
  const [dataError, setDataError] = useState<string | null>(null);
  const [numberingRules, setNumberingRules] = useState<NumberingRule[]>([]);
  const [fields, setFields] = useState<VdpField[]>([]);
  const [guides, setGuides] = useState<RulerGuide[]>([]);
  const [customFonts, setCustomFonts] = useState<CustomFontAsset[]>([]);
  const [exportSettings, setExportSettings] = useState<ExportSettings>(DEFAULT_EXPORT_SETTINGS);

  const [recentPresets, setRecentPresets] = useState<VdpPreset[]>(() => loadRecentPresets());
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [theme, setTheme] = useState<Theme>(() => resolveInitialTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      if (!getStoredTheme()) {
        setTheme(e.matches ? 'dark' : 'light');
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = toggleThemeValue(prev);
      saveTheme(next);
      return next;
    });
  }, []);

  const setStep = useCallback((next: WorkflowStep) => {
    setStepState(next);
    if (typeof window !== 'undefined') {
      const targetHash = STEP_HASHES[next];
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
    }
  }, []);

  // Sync workflow step when user navigates with browser Back / Forward
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!parseStepFromHash(window.location.hash)) {
      window.history.replaceState(null, '', STEP_HASHES[step]);
    }
    const onHashChange = () => {
      const parsed = parseStepFromHash(window.location.hash);
      if (!parsed) return;
      if ((parsed === 3 || parsed === 4) && !basePdf) {
        setStepState(1);
        window.history.replaceState(null, '', STEP_HASHES[1]);
        return;
      }
      setStepState(parsed);
    };
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('popstate', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('popstate', onHashChange);
    };
  }, [basePdf, step]);

  const showToast = (
    text: string,
    kind: 'info' | 'warning' | 'error' = 'info',
    action?: { label: string; onClick: () => void },
  ) => {
    setToast({ kind, text, action });
  };

  useEffect(() => {
    if (!toast) return;
    // Keep errors and warnings visible until dismissed; undo toasts stay 8s, info 5s.
    if (toast.kind === 'error' || toast.kind === 'warning') return;
    const ms = toast.action ? 8000 : 5000;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  // Clean up previous pdf.js document on unmount or replacement
  useEffect(() => {
    return () => {
      pdfJsDoc?.destroy();
    };
  }, [pdfJsDoc]);

  const recordCount = getTotalRecordCount(
    spreadsheet,
    numberingRules,
    basePdf?.pageCount,
    pageSheetAssignments,
  );

  const handleUploadPdfs = async (files: File[], append = false) => {
    if (files.length === 0) return;
    setPdfError(null);
    setPdfLoading(true);
    try {
      const existing = append ? (originalBasePdf ?? basePdf) : null;
      const loaded = await loadAndMergePdfs(files, existing);
      const jsDoc = await openPdfJsDocument(loaded.bytes);
      setBasePdf(loaded);
      setOriginalBasePdf(loaded);
      setPdfJsDoc(jsDoc);
      setBleedApplied(false);
      setBleedWarnings([]);
      // Clamp existing field & guide page assignments if new PDF has fewer pages
      setFields((prev) =>
        prev.map((f) =>
          f.pageIndex >= loaded.pageCount ? { ...f, pageIndex: loaded.pageCount - 1 } : f,
        ),
      );
      setGuides((prev) =>
        prev.map((g) =>
          g.pageIndex >= loaded.pageCount ? { ...g, pageIndex: loaded.pageCount - 1 } : g,
        ),
      );
      if (spreadsheet && spreadsheet.sheets.length > 1 && loaded.pageCount > 1) {
        setPageSheetAssignments(autoMapPagesToSheets(loaded.pageCount, spreadsheet));
      }
      setExportSettings((prev) => ({
        ...prev,
        fileNamePrefix: loaded.fileName.replace(/\.pdf$/i, '') + '-vdp',
      }));
      showToast(
        `${append ? 'Added PDF — now' : 'Loaded'} "${loaded.fileName}" (${loaded.pageCount} page${loaded.pageCount > 1 ? 's' : ''}).`,
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Failed to parse PDF file.');
    } finally {
      setPdfLoading(false);
    }
  };

  const handleApplyBleed = async () => {
    const sourcePdf = originalBasePdf ?? basePdf;
    if (!sourcePdf) return;
    setPdfError(null);
    setBleedBusy(true);
    try {
      const scanner = createPdfRasterCropMarkScanner(sourcePdf.bytes);
      let result: Awaited<ReturnType<typeof addBleedToPdf>>;
      try {
        result = await addBleedToPdf(sourcePdf.bytes, bleedOptions, {
          rasterCropMarks: scanner.scan,
        });
      } finally {
        scanner.close();
      }
      const inspected = await inspectBasePdfBytes(result.bytes, sourcePdf.fileName);
      inspected.pages = inspected.pages.map((p, idx) => ({
        ...p,
        sourceFileName: sourcePdf.pages[idx]?.sourceFileName ?? sourcePdf.fileName,
      }));
      const jsDoc = await openPdfJsDocument(inspected.bytes);
      setBasePdf(inspected);
      setPdfJsDoc(jsDoc);
      setBleedApplied(true);
      setBleedWarnings(result.warnings);
      showToast(
        `Applied ${bleedOptions.bleedMm} mm ${bleedOptions.mode} vector bleed to ${inspected.pageCount} page${inspected.pageCount > 1 ? 's' : ''}.`,
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Failed to apply bleed to PDF.');
    } finally {
      setBleedBusy(false);
    }
  };

  const handleRevertBleed = async () => {
    if (!originalBasePdf) return;
    setPdfError(null);
    setBleedBusy(true);
    try {
      const jsDoc = await openPdfJsDocument(originalBasePdf.bytes);
      setBasePdf(originalBasePdf);
      setPdfJsDoc(jsDoc);
      setBleedApplied(false);
      setBleedWarnings([]);
      showToast('Reverted to original uploaded PDF.');
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Failed to revert PDF.');
    } finally {
      setBleedBusy(false);
    }
  };

  const handleLoadSampleJob = async () => {
    setPdfError(null);
    setPdfLoading(true);
    try {
      const samplePdf = await generateSampleBasePdf();
      const jsDoc = await openPdfJsDocument(samplePdf.bytes);
      const sampleSheet = generateSampleSpreadsheet();
      const sampleRule: NumberingRule = {
        id: crypto.randomUUID(),
        key: 'SEQ_1',
        prefix: 'PASS-',
        start: 1001,
        step: 1,
        count: sampleSheet.rows.length,
        padLength: 4,
        suffix: '',
      };

      const sampleFields: VdpField[] = [
        {
          id: crypto.randomUUID(),
          name: 'Attendee Name',
          type: 'text',
          pageIndex: 0,
          xMm: 11,
          yMm: 44,
          widthMm: 88,
          heightMm: 22,
          rotation: 0,
          template: '{{FirstName}} {{LastName}}\n{{Company}}',
          fontId: 'Helvetica-Bold',
          fontSizePt: 14,
          lineHeight: 1.25,
          align: 'left',
          verticalAlign: 'middle',
          fitToBox: true,
          minFontSizePt: 7,
          suppressBlankLines: true,
          color: { ...DEFAULT_CMYK_BLACK },
          conditionalRules: [
            {
              id: crypto.randomUUID(),
              column: 'Tier',
              operator: 'equals',
              value: 'VIP',
              caseInsensitive: true,
              color: { c: 0, m: 100, y: 100, k: 0 },
              hideField: false,
            },
          ],
        },
        {
          id: crypto.randomUUID(),
          name: 'Main Ticket Number',
          type: 'text',
          pageIndex: 0,
          xMm: 11,
          yMm: 84,
          widthMm: 52,
          heightMm: 12,
          rotation: 0,
          template: 'No. {{SEQ_1}} · {{Tier}}',
          fontId: 'Courier-Bold',
          fontSizePt: 11,
          lineHeight: 1.2,
          align: 'left',
          suppressBlankLines: true,
          color: { c: 0, m: 100, y: 100, k: 0 },
        },
        {
          id: crypto.randomUUID(),
          name: 'Stub Number',
          type: 'text',
          pageIndex: 0,
          xMm: 113,
          yMm: 48,
          widthMm: 32,
          heightMm: 11,
          rotation: 0,
          template: '{{SEQ_1}}',
          fontId: 'Courier-Bold',
          fontSizePt: 10,
          lineHeight: 1.2,
          align: 'left',
          suppressBlankLines: true,
          color: { ...DEFAULT_CMYK_BLACK },
        },
        {
          id: crypto.randomUUID(),
          name: 'Check-In QR',
          type: 'qrcode',
          pageIndex: 0,
          xMm: 116,
          yMm: 62,
          widthMm: 26,
          heightMm: 26,
          rotation: 0,
          template: 'https://summit.example/pass/{{SEQ_1}}',
          fontId: 'Helvetica',
          fontSizePt: 10,
          lineHeight: 1.2,
          align: 'left',
          suppressBlankLines: true,
          color: { ...DEFAULT_CMYK_BLACK },
          qrErrorCorrection: 'M',
        },
        {
          id: crypto.randomUUID(),
          name: 'Postal Address Block',
          type: 'text',
          pageIndex: 1,
          xMm: 78,
          yMm: 46,
          widthMm: 64,
          heightMm: 42,
          rotation: 0,
          template: '{{FirstName}} {{LastName}}\n{{Company}}\n{{Address1}}\n{{Address2}}\n{{City}} {{Postcode}}',
          fontId: 'Helvetica',
          fontSizePt: 10,
          lineHeight: 1.3,
          align: 'left',
          suppressBlankLines: true,
          color: { ...DEFAULT_CMYK_BLACK },
        },
      ];

      setBasePdf(samplePdf);
      setOriginalBasePdf(samplePdf);
      setPdfJsDoc(jsDoc);
      setBleedApplied(false);
      setBleedWarnings([]);
      setSpreadsheet(sampleSheet);
      setPageSheetAssignments({});
      setNumberingRules([sampleRule]);
      setFields(sampleFields);
      setGuides([]);
      setExportSettings((prev) => ({
        ...prev,
        fileNamePrefix: 'sample-event-passes',
      }));
      setStep(3);
      showToast('Loaded sample 2-page PDF, 8 attendees, numbering rule, and 5 fields.');
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Failed to generate sample job.');
    } finally {
      setPdfLoading(false);
    }
  };

  const handleUploadSpreadsheet = async (file: File) => {
    setDataError(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      const totalRowsAcrossSheets = parsed.sheets.reduce((sum, s) => sum + s.rows.length, 0);
      if (totalRowsAcrossSheets === 0) {
        setDataError('The uploaded spreadsheet has no data rows.');
        return;
      }
      setSpreadsheet(parsed);
      if (parsed.sheets.length > 1 && basePdf && basePdf.pageCount > 1) {
        setPageSheetAssignments(autoMapPagesToSheets(basePdf.pageCount, parsed));
        showToast(
          `Imported "${parsed.fileName}" (${parsed.sheets.length} sheets) and auto-mapped PDF pages 1:1 to sheets.`,
        );
      } else {
        setPageSheetAssignments({});
        showToast(
          `Imported ${parsed.rows.length.toLocaleString()} rows from "${parsed.fileName}"${
            parsed.sheets.length > 1 ? ` (${parsed.sheets.length} sheets)` : ''
          }.`,
        );
      }
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to parse spreadsheet.');
    }
  };

  const handleUploadCustomFont = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const id = `custom-font-${crypto.randomUUID()}`;
      const cleanName = file.name.replace(/\.(ttf|otf)$/i, '');
      const cssFamily = `PressFlowCustom_${id.slice(-8)}`;
      const fontFace = new FontFace(cssFamily, bytes.slice());
      await fontFace.load();
      document.fonts.add(fontFace);

      const asset: CustomFontAsset = {
        id,
        name: cleanName,
        fileName: file.name,
        bytes,
        cssFamily,
      };
      setCustomFonts((prev) => [...prev, asset]);
      showToast(`Loaded custom font "${cleanName}" for preview and PDF embedding.`);
    } catch (err) {
      showToast(
        err instanceof Error ? `Font load failed: ${err.message}` : 'Failed to load custom font.',
        'error',
      );
    }
  };

  const handleSavePreset = (name: string, downloadJson: boolean) => {
    const preset = createPresetObject(
      name,
      fields,
      numberingRules,
      exportSettings,
      basePdf?.fileName,
      pageSheetAssignments,
      guides,
    );
    const updated = saveRecentPreset(preset);
    setRecentPresets(updated);
    if (downloadJson) {
      const safeName = preset.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'vdp-preset';
      downloadJsonFile(serializePreset(preset), `${safeName}.vdp-preset.json`);
      showToast(`Exported preset "${preset.name}" to JSON and saved to browser.`);
    } else {
      showToast(`Saved preset "${preset.name}" to browser.`);
    }
  };

  const applyPreset = (preset: VdpPreset) => {
    const maxPage = basePdf ? basePdf.pageCount - 1 : 0;
    const mappedFields = preset.fields.map((f) => ({
      ...f,
      pageIndex: basePdf ? Math.min(f.pageIndex, maxPage) : f.pageIndex,
    }));
    setFields(mappedFields);
    setGuides(
      (preset.guides ?? []).map((g) => ({
        ...g,
        pageIndex: basePdf ? Math.min(g.pageIndex, maxPage) : g.pageIndex,
      })),
    );
    setNumberingRules(preset.numberingRules ?? []);
    if (preset.exportSettings) {
      setExportSettings(preset.exportSettings);
    }
    if (preset.pageSheetAssignments) {
      setPageSheetAssignments(preset.pageSheetAssignments);
    }

    const avail = new Set(
      getAvailablePlaceholders(spreadsheet, preset.numberingRules ?? []).map((p) => p.key),
    );
    const missing = findMissingPlaceholders(mappedFields, avail);
    if (missing.length > 0) {
      const missingKeys = Array.from(new Set(missing.flatMap((m) => m.missingKeys)));
      showToast(
        `Loaded preset "${preset.name}". Missing columns: ${missingKeys.join(', ')}`,
        'warning',
      );
    } else {
      showToast(`Loaded preset "${preset.name}" (${mappedFields.length} fields).`);
    }
  };

  const handleImportPresetFile = async (file: File) => {
    try {
      const text = await file.text();
      const preset = parsePresetJson(text);
      setRecentPresets(saveRecentPreset(preset));
      applyPreset(preset);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not import preset JSON.', 'error');
    }
  };

  const handleDeleteRecentPreset = (id: string) => {
    const removed = recentPresets.find((p) => p.id === id);
    setRecentPresets(deleteRecentPreset(id));
    if (removed) {
      showToast(`Deleted preset "${removed.name}".`, 'info', {
        label: 'Undo',
        onClick: () => {
          setRecentPresets(saveRecentPreset(removed));
          setToast(null);
        },
      });
    }
  };

  const handleDeleteField = (id: string) => {
    const idx = fields.findIndex((f) => f.id === id);
    if (idx === -1) return;
    const removed = fields[idx];
    setFields((prev) => prev.filter((f) => f.id !== id));
    showToast(`Deleted field "${removed.name}".`, 'info', {
      label: 'Undo',
      onClick: () => {
        setFields((prev) => {
          if (prev.some((f) => f.id === removed.id)) return prev;
          const next = [...prev];
          next.splice(Math.min(idx, next.length), 0, removed);
          return next;
        });
        setToast(null);
      },
    });
  };

  const handleCopyPageLayout = (
    sourcePageIndex: number,
    targetPageIndices: number[],
    mode: CopyLayoutMode,
  ) => {
    const previousFields = fields;
    const sourceCount = fields.filter((f) => f.pageIndex === sourcePageIndex).length;
    const validTargets = targetPageIndices.filter((i) => i !== sourcePageIndex);
    if (sourceCount === 0 || validTargets.length === 0) return;

    const next = copyPageLayout(fields, sourcePageIndex, validTargets, mode);
    setFields(next);
    showToast(
      `Copied ${sourceCount} field${sourceCount === 1 ? '' : 's'} from Page ${sourcePageIndex + 1} to ${
        validTargets.length
      } other page${validTargets.length === 1 ? '' : 's'} (${mode}).`,
      'info',
      {
        label: 'Undo',
        onClick: () => {
          setFields(previousFields);
          setToast(null);
        },
      },
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      <StepNav
        currentStep={step}
        onStepChange={setStep}
        hasBasePdf={Boolean(basePdf)}
        recordCount={recordCount}
        fieldCount={fields.length}
        recentPresets={recentPresets}
        onSavePreset={handleSavePreset}
        onImportPresetFile={handleImportPresetFile}
        onApplyPreset={applyPreset}
        onDeleteRecentPreset={handleDeleteRecentPreset}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-50 max-w-md">
          <div
            role={toast.kind === 'error' ? 'alert' : 'status'}
            aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
            className={`pointer-events-auto flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-xs font-medium shadow-lg ${
              toast.kind === 'error'
                ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]'
                : toast.kind === 'warning'
                  ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                  : 'border-[var(--border)] bg-[var(--text)] text-[var(--bg)]'
            }`}
          >
            <span className="flex-1">{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                onClick={toast.action.onClick}
                className="min-h-7 shrink-0 rounded border border-current/30 px-2.5 py-1 text-xs font-semibold hover:bg-current/10"
              >
                {toast.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded hover:bg-current/10"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {step === 1 && (
          <StepBasePdf
            basePdf={basePdf}
            pdfJsDoc={pdfJsDoc}
            loading={pdfLoading}
            error={pdfError}
            bleedOptions={bleedOptions}
            bleedApplied={bleedApplied}
            bleedBusy={bleedBusy}
            bleedWarnings={bleedWarnings}
            onChangeBleedOptions={setBleedOptions}
            onApplyBleed={handleApplyBleed}
            onRevertBleed={handleRevertBleed}
            onUploadPdfs={handleUploadPdfs}
            onLoadSample={handleLoadSampleJob}
            onNext={() => setStep(2)}
          />
        )}

        {step === 2 && (
          <StepDataSources
            basePdf={basePdf}
            spreadsheet={spreadsheet}
            numberingRules={numberingRules}
            pageSheetAssignments={pageSheetAssignments}
            onUploadSpreadsheet={handleUploadSpreadsheet}
            onClearSpreadsheet={() => {
              setSpreadsheet(null);
              setPageSheetAssignments({});
            }}
            onSelectActiveSheet={(sheetName) => {
              if (spreadsheet) {
                setSpreadsheet(setActiveSpreadsheetSheet(spreadsheet, sheetName));
              }
            }}
            onChangePageSheetAssignments={setPageSheetAssignments}
            onAutoMapPagesToSheets={() => {
              if (basePdf && spreadsheet) {
                setPageSheetAssignments(autoMapPagesToSheets(basePdf.pageCount, spreadsheet));
                showToast('Auto-mapped PDF pages 1:1 to spreadsheet sheets.');
              }
            }}
            onLoadSampleSpreadsheet={() => {
              const s = generateSampleSpreadsheet();
              setSpreadsheet(s);
              setPageSheetAssignments({});
              showToast(`Loaded sample CSV (${s.rows.length} attendees).`);
            }}
            onChangeNumberingRules={setNumberingRules}
            onBack={() => setStep(1)}
            onNext={() => setStep(basePdf ? 3 : 1)}
            error={dataError}
          />
        )}

        {step === 3 && basePdf && pdfJsDoc && (
          <StepEditor
            basePdf={basePdf}
            pdfJsDoc={pdfJsDoc}
            spreadsheet={spreadsheet}
            numberingRules={numberingRules}
            pageSheetAssignments={pageSheetAssignments}
            fields={fields}
            guides={guides}
            customFonts={customFonts}
            onChangeFields={setFields}
            onChangeGuides={setGuides}
            onDeleteField={handleDeleteField}
            onCopyPageLayout={handleCopyPageLayout}
            onUploadCustomFont={handleUploadCustomFont}
            onNext={() => setStep(4)}
          />
        )}

        {step === 4 && basePdf && (
          <StepExport
            basePdf={basePdf}
            spreadsheet={spreadsheet}
            numberingRules={numberingRules}
            pageSheetAssignments={pageSheetAssignments}
            fields={fields}
            customFonts={customFonts}
            exportSettings={exportSettings}
            onChangeExportSettings={setExportSettings}
            onBack={() => setStep(3)}
          />
        )}
      </main>
    </div>
  );
};

export default App;
