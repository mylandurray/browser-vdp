import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  DEFAULT_CMYK_BLACK,
  DEFAULT_EXPORT_SETTINGS,
  type CustomFontAsset,
  type ExportSettings,
  type LoadedPdf,
  type NumberingRule,
  type SpreadsheetData,
  type VdpField,
  type VdpPreset,
  type WorkflowStep,
} from './types/vdp';
import { loadBasePdf, openPdfJsDocument } from './lib/pdfLoader';
import {
  getAvailablePlaceholders,
  getTotalRecordCount,
  parseSpreadsheetFile,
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
import { StepNav } from './components/StepNav';
import { StepBasePdf } from './components/StepBasePdf';
import { StepDataSources } from './components/StepDataSources';
import { StepEditor } from './components/StepEditor';
import { StepExport } from './components/StepExport';

export const App: React.FC = () => {
  const [step, setStep] = useState<WorkflowStep>(1);
  const [basePdf, setBasePdf] = useState<LoadedPdf | null>(null);
  const [pdfJsDoc, setPdfJsDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const [spreadsheet, setSpreadsheet] = useState<SpreadsheetData | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [numberingRules, setNumberingRules] = useState<NumberingRule[]>([]);
  const [fields, setFields] = useState<VdpField[]>([]);
  const [customFonts, setCustomFonts] = useState<CustomFontAsset[]>([]);
  const [exportSettings, setExportSettings] = useState<ExportSettings>(DEFAULT_EXPORT_SETTINGS);

  const [recentPresets, setRecentPresets] = useState<VdpPreset[]>(() => loadRecentPresets());
  const [toast, setToast] = useState<{ kind: 'info' | 'warning' | 'error'; text: string } | null>(
    null,
  );

  const showToast = (text: string, kind: 'info' | 'warning' | 'error' = 'info') => {
    setToast({ kind, text });
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Clean up previous pdf.js document on unmount or replacement
  useEffect(() => {
    return () => {
      pdfJsDoc?.destroy();
    };
  }, [pdfJsDoc]);

  const recordCount = getTotalRecordCount(spreadsheet, numberingRules);

  const handleUploadPdf = async (file: File) => {
    setPdfError(null);
    setPdfLoading(true);
    try {
      const loaded = await loadBasePdf(file);
      const jsDoc = await openPdfJsDocument(loaded.bytes);
      setBasePdf(loaded);
      setPdfJsDoc(jsDoc);
      // Clamp existing field page assignments if new PDF has fewer pages
      setFields((prev) =>
        prev.map((f) =>
          f.pageIndex >= loaded.pageCount ? { ...f, pageIndex: loaded.pageCount - 1 } : f,
        ),
      );
      setExportSettings((prev) => ({
        ...prev,
        fileNamePrefix: file.name.replace(/\.pdf$/i, '') + '-vdp',
      }));
      showToast(`Loaded "${loaded.fileName}" (${loaded.pageCount} page${loaded.pageCount > 1 ? 's' : ''}).`);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Failed to parse PDF file.');
    } finally {
      setPdfLoading(false);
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
          suppressBlankLines: true,
          color: { ...DEFAULT_CMYK_BLACK },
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
          yMm: 44,
          widthMm: 32,
          heightMm: 12,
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
      setPdfJsDoc(jsDoc);
      setSpreadsheet(sampleSheet);
      setNumberingRules([sampleRule]);
      setFields(sampleFields);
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
      if (parsed.rows.length === 0) {
        setDataError('The uploaded spreadsheet has no data rows.');
        return;
      }
      setSpreadsheet(parsed);
      showToast(`Imported ${parsed.rows.length.toLocaleString()} rows from "${parsed.fileName}".`);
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
    setNumberingRules(preset.numberingRules ?? []);
    if (preset.exportSettings) {
      setExportSettings(preset.exportSettings);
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

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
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
        onDeleteRecentPreset={(id) => setRecentPresets(deleteRecentPreset(id))}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-50">
          <div
            className={`pointer-events-auto rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-lg ${
              toast.kind === 'error'
                ? 'border-rose-200 bg-rose-600 text-white'
                : toast.kind === 'warning'
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-800 bg-slate-900 text-white'
            }`}
          >
            {toast.text}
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
            onUploadPdf={handleUploadPdf}
            onLoadSample={handleLoadSampleJob}
            onNext={() => setStep(2)}
          />
        )}

        {step === 2 && (
          <StepDataSources
            spreadsheet={spreadsheet}
            numberingRules={numberingRules}
            onUploadSpreadsheet={handleUploadSpreadsheet}
            onClearSpreadsheet={() => setSpreadsheet(null)}
            onLoadSampleSpreadsheet={() => {
              const s = generateSampleSpreadsheet();
              setSpreadsheet(s);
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
            fields={fields}
            customFonts={customFonts}
            onChangeFields={setFields}
            onUploadCustomFont={handleUploadCustomFont}
            onNext={() => setStep(4)}
          />
        )}

        {step === 4 && basePdf && (
          <StepExport
            basePdf={basePdf}
            spreadsheet={spreadsheet}
            numberingRules={numberingRules}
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
