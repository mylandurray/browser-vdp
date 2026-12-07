import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Grid2x2,
  FileOutput,
  Layers,
  AlertTriangle,
  CheckCircle2,
  ArrowLeftRight,
  Loader2,
  Scissors,
} from 'lucide-react';
import {
  SHEET_PRESETS,
  type CustomFontAsset,
  type ExportSettings,
  type LoadedPdf,
  type NumberingRule,
  type SheetPresetKey,
  type SpreadsheetData,
  type VdpField,
} from '../types/vdp';
import { getTotalRecordCount } from '../lib/dataSources';
import {
  computeImpositionLayout,
  exportVdpPdfs,
  getImposedRecordOffset,
  triggerPdfDownload,
  type ExportedFile,
  type ExportProgress,
} from '../lib/pdfExporter';

interface StepExportProps {
  basePdf: LoadedPdf;
  spreadsheet: SpreadsheetData | null;
  numberingRules: NumberingRule[];
  fields: VdpField[];
  customFonts: CustomFontAsset[];
  exportSettings: ExportSettings;
  onChangeExportSettings: (settings: ExportSettings) => void;
  onBack: () => void;
}

export const StepExport: React.FC<StepExportProps> = ({
  basePdf,
  spreadsheet,
  numberingRules,
  fields,
  customFonts,
  exportSettings,
  onChangeExportSettings,
  onBack,
}) => {
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [exportedFiles, setExportedFiles] = useState<ExportedFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const totalRecords = getTotalRecordCount(spreadsheet, numberingRules);
  const imp = exportSettings.imposition;

  const layout = useMemo(
    () => computeImpositionLayout(imp, basePdf.pages[0]),
    [imp, basePdf.pages],
  );

  const chunkSize = exportSettings.chunkSize > 0 ? exportSettings.chunkSize : totalRecords || 1;
  const totalFiles = totalRecords > 0 ? Math.ceil(totalRecords / chunkSize) : 0;
  const sheetsForFirstChunk =
    imp.mode === 'n-up'
      ? Math.ceil(Math.min(totalRecords, chunkSize) / layout.perSheet)
      : Math.min(totalRecords, chunkSize);
  const totalPagesAllFiles =
    imp.mode === 'n-up'
      ? Math.ceil(totalRecords / layout.perSheet) * basePdf.pageCount
      : totalRecords * basePdf.pageCount;

  const updateImp = (patch: Partial<ExportSettings['imposition']>) => {
    onChangeExportSettings({
      ...exportSettings,
      imposition: { ...exportSettings.imposition, ...patch },
    });
  };

  const handlePresetChange = (preset: SheetPresetKey) => {
    if (preset === 'custom') {
      updateImp({ sheetPreset: 'custom' });
    } else {
      const dims = SHEET_PRESETS[preset];
      updateImp({
        sheetPreset: preset,
        sheetWidthMm: dims.widthMm,
        sheetHeightMm: dims.heightMm,
      });
    }
  };

  const handleExport = async () => {
    setError(null);
    setExportedFiles([]);
    setExporting(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const files = await exportVdpPdfs({
        basePdf,
        spreadsheet,
        numberingRules,
        fields,
        customFonts,
        exportSettings,
        onProgress: setProgress,
        abortSignal: controller.signal,
      });
      setExportedFiles(files);
      if (files.length === 1) {
        triggerPdfDownload(files[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const progressPct =
    progress && progress.totalRecords > 0
      ? Math.min(100, Math.round((progress.currentRecord / progress.totalRecords) * 100))
      : 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">4. Press-Ready PDF Export</h1>
          <p className="mt-1 text-sm text-slate-500">
            Non-destructive Form XObject PDF assembly with true CMYK variable overlays.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Field Editor
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Settings */}
        <div className="space-y-5 lg:col-span-7">
          {/* Output Mode */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="mb-3 text-sm font-bold text-slate-900">Output Layout Mode</h2>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => updateImp({ mode: 'single-up' })}
                className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  imp.mode === 'single-up'
                    ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-600'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <FileOutput className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
                <div>
                  <div className="text-xs font-bold text-slate-900">Single-Up (1-Up)</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Preserves exact MediaBox, TrimBox, BleedBox & Rotation per record. Ideal for Fiery/RIP imposition.
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => updateImp({ mode: 'n-up' })}
                className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  imp.mode === 'n-up'
                    ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-600'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <Grid2x2 className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
                <div>
                  <div className="text-xs font-bold text-slate-900">N-Up Press Imposition</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Step-and-repeat onto SRA3/A3/custom sheets with crop marks & Cut & Stack ordering.
                  </div>
                </div>
              </button>
            </div>

            {/* N-Up Configuration */}
            {imp.mode === 'n-up' && (
              <div className="mt-5 space-y-4 border-t border-slate-100 pt-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">Sheet Size Preset</span>
                    <select
                      value={imp.sheetPreset}
                      onChange={(e) => handlePresetChange(e.target.value as SheetPresetKey)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                    >
                      {Object.entries(SHEET_PRESETS).map(([key, val]) => (
                        <option key={key} value={key}>
                          {val.label}
                        </option>
                      ))}
                      <option value="custom">Custom (mm)</option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">Sheet Width (mm)</span>
                    <input
                      type="number"
                      min={50}
                      value={imp.sheetWidthMm}
                      onChange={(e) =>
                        updateImp({ sheetPreset: 'custom', sheetWidthMm: Math.max(50, Number(e.target.value) || 50) })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </label>

                  <div className="flex items-end gap-1.5">
                    <label className="block flex-1">
                      <span className="text-[11px] font-semibold text-slate-600">Sheet Height (mm)</span>
                      <input
                        type="number"
                        min={50}
                        value={imp.sheetHeightMm}
                        onChange={(e) =>
                          updateImp({
                            sheetPreset: 'custom',
                            sheetHeightMm: Math.max(50, Number(e.target.value) || 50),
                          })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      title="Swap sheet orientation"
                      onClick={() =>
                        updateImp({
                          sheetPreset: 'custom',
                          sheetWidthMm: imp.sheetHeightMm,
                          sheetHeightMm: imp.sheetWidthMm,
                        })
                      }
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                    >
                      <ArrowLeftRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <label className="flex items-center gap-2 pt-4 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={imp.autoFit}
                      onChange={(e) => updateImp({ autoFit: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Auto-fit
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">Columns</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={imp.autoFit}
                      value={imp.autoFit ? layout.columns : imp.columns}
                      onChange={(e) => updateImp({ columns: Math.max(1, Number(e.target.value) || 1) })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono text-xs disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">Rows</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={imp.autoFit}
                      value={imp.autoFit ? layout.rows : imp.rows}
                      onChange={(e) => updateImp({ rows: Math.max(1, Number(e.target.value) || 1) })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono text-xs disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">Gutter (mm)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={imp.gutterXMm}
                      onChange={(e) => {
                        const v = Math.max(0, Number(e.target.value) || 0);
                        updateImp({ gutterXMm: v, gutterYMm: v });
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono text-xs"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">Margin (mm)</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={imp.marginMm}
                      onChange={(e) => updateImp({ marginMm: Math.max(0, Number(e.target.value) || 0) })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono text-xs"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-5 pt-1">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={imp.cutAndStack}
                      onChange={(e) => updateImp({ cutAndStack: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    <Scissors className="h-3.5 w-3.5 text-indigo-600" />
                    Cut & Stack Ordering (guillotined stacks stay sequential)
                  </label>

                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={imp.cropMarks}
                      onChange={(e) => updateImp({ cropMarks: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Registration-Black Crop Marks
                  </label>
                </div>

                {!layout.fits && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    The selected grid ({layout.columns}×{layout.rows}) exceeds the {imp.sheetWidthMm}×{imp.sheetHeightMm} mm sheet. Reduce columns/rows or increase sheet size.
                  </div>
                )}

                {basePdf.pageCount > 1 && (
                  <p className="text-[11px] text-slate-500">
                    Duplex note: Multi-page PDFs automatically mirror columns horizontally on even-numbered (back) pages for accurate front-to-back registration.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Batching & File Naming */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="mb-3 text-sm font-bold text-slate-900">Batch Splitting & File Output</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11px] font-semibold text-slate-600">Output File Name Prefix</span>
                <input
                  type="text"
                  value={exportSettings.fileNamePrefix}
                  onChange={(e) =>
                    onChangeExportSettings({ ...exportSettings, fileNamePrefix: e.target.value })
                  }
                  placeholder="vdp-output"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-semibold text-slate-600">
                  Split Into Chunks (for fast RIP & low RAM)
                </span>
                <select
                  value={[0, 250, 500, 1000, 2500].includes(exportSettings.chunkSize) ? exportSettings.chunkSize : 'custom'}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isNaN(val)) {
                      onChangeExportSettings({ ...exportSettings, chunkSize: val });
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                >
                  <option value={0}>Single PDF file (all {totalRecords.toLocaleString()} records)</option>
                  <option value={250}>Every 250 records</option>
                  <option value={500}>Every 500 records</option>
                  <option value={1000}>Every 1,000 records</option>
                  <option value={2500}>Every 2,500 records</option>
                </select>
              </label>
            </div>
          </div>
        </div>

        {/* Right: Imposition Preview & Export Trigger */}
        <div className="space-y-5 lg:col-span-5">
          {/* N-Up Sheet Visual Diagram */}
          {imp.mode === 'n-up' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-800">
                  Sheet 1 Imposition Preview ({layout.columns}×{layout.rows} = {layout.perSheet}-Up)
                </h2>
                <span className="font-mono text-[11px] text-slate-500">
                  {imp.sheetWidthMm} × {imp.sheetHeightMm} mm
                </span>
              </div>
              <div className="flex items-center justify-center rounded-xl bg-slate-100 p-4">
                <svg
                  viewBox={`0 0 ${layout.sheetWidthPt} ${layout.sheetHeightPt}`}
                  className="max-h-56 w-full rounded border border-slate-300 bg-white shadow-xs"
                >
                  {Array.from({ length: layout.rows }).map((_, r) =>
                    Array.from({ length: layout.columns }).map((__, c) => {
                      const slotIdx = r * layout.columns + c;
                      const recOffset = getImposedRecordOffset(
                        0,
                        slotIdx,
                        Math.max(1, sheetsForFirstChunk),
                        layout.perSheet,
                        Math.min(totalRecords, chunkSize),
                        imp.cutAndStack,
                      );
                      const sx = layout.gridOriginXPt + c * (layout.itemWidthPt + layout.gutterXPt);
                      const sy = layout.gridOriginYPt + r * (layout.itemHeightPt + layout.gutterYPt);
                      return (
                        <g key={`${r}-${c}`}>
                          <rect
                            x={sx}
                            y={sy}
                            width={layout.itemWidthPt}
                            height={layout.itemHeightPt}
                            fill={recOffset !== null ? '#eef2ff' : '#f8fafc'}
                            stroke={recOffset !== null ? '#4f46e5' : '#cbd5e1'}
                            strokeWidth={2}
                          />
                          <text
                            x={sx + layout.itemWidthPt / 2}
                            y={sy + layout.itemHeightPt / 2}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={Math.min(layout.itemWidthPt, layout.itemHeightPt) * 0.22}
                            fontFamily="monospace"
                            fontWeight="700"
                            fill={recOffset !== null ? '#3730a3' : '#94a3b8'}
                          >
                            {recOffset !== null ? `#${recOffset + 1}` : 'Empty'}
                          </text>
                        </g>
                      );
                    }),
                  )}
                </svg>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                {imp.cutAndStack
                  ? `Cut & Stack active: Sheet 1 prints records spaced by ${sheetsForFirstChunk} sheets so each cut pile stays in order.`
                  : 'Standard row-by-row ordering.'}
              </p>
            </div>
          )}

          {/* Summary + Generate CTA */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
              <Layers className="h-4 w-4 text-indigo-600" />
              Job Export Summary
            </h2>

            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-500">Base PDF</dt>
                <dd className="font-semibold text-slate-800">
                  {basePdf.fileName} ({basePdf.pageCount}p)
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Records</dt>
                <dd className="font-mono font-bold text-slate-800">{totalRecords.toLocaleString()}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Variable Fields</dt>
                <dd className="font-mono font-semibold text-slate-800">{fields.length}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Total Output Pages</dt>
                <dd className="font-mono font-semibold text-slate-800">
                  {totalPagesAllFiles.toLocaleString()} {imp.mode === 'n-up' ? 'press sheets' : 'pages'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Output Files</dt>
                <dd className="font-mono font-semibold text-slate-800">
                  {totalFiles} PDF{totalFiles === 1 ? '' : 's'}
                </dd>
              </div>
            </dl>

            {error && (
              <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </div>
            )}

            {/* Progress bar */}
            {exporting && progress && (
              <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-indigo-900">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {progress.message}
                  </span>
                  <span className="font-mono">{progressPct}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-indigo-100">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-150"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="mt-2 text-[11px] font-semibold text-rose-600 hover:underline"
                >
                  Cancel Export
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={exporting || totalRecords === 0 || (imp.mode === 'n-up' && !layout.fits)}
              onClick={handleExport}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <Download className="h-4 w-4" />
              {exporting ? 'Generating Press-Ready PDF...' : 'Generate Press-Ready PDF'}
            </button>

            {/* Generated File Downloads */}
            {exportedFiles.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  Export Complete ({exportedFiles.length} file{exportedFiles.length > 1 ? 's' : ''})
                </div>
                {exportedFiles.map((file) => (
                  <div
                    key={file.fileName}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-800">{file.fileName}</div>
                      <div className="text-[10px] text-slate-500">
                        Records {file.recordStart}–{file.recordEnd} · {file.pageCount} pages ·{' '}
                        {(file.bytes.byteLength / 1024).toFixed(0)} KB
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => triggerPdfDownload(file)}
                      className="ml-2 shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
                    >
                      Download
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
