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
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--text)]">
            Press-ready PDF export
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Non-destructive Form XObject PDF assembly with true CMYK variable overlays.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Field Editor
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Settings */}
        <div className="space-y-5 lg:col-span-7">
          {/* Output Mode */}
          <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="mb-3 text-sm font-semibold text-[var(--text)]">Output layout mode</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={imp.mode === 'single-up'}
                onClick={() => updateImp({ mode: 'single-up' })}
                className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                  imp.mode === 'single-up'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent-border)]'
                }`}
              >
                <FileOutput className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div>
                  <div className="text-xs font-semibold text-[var(--text)]">Single-Up (1-Up)</div>
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    Preserves exact MediaBox, TrimBox, BleedBox & Rotation per record for Fiery/RIP imposition.
                  </div>
                </div>
              </button>

              <button
                type="button"
                aria-pressed={imp.mode === 'n-up'}
                onClick={() => updateImp({ mode: 'n-up' })}
                className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                  imp.mode === 'n-up'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent-border)]'
                }`}
              >
                <Grid2x2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div>
                  <div className="text-xs font-semibold text-[var(--text)]">N-Up Press Imposition</div>
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    Step-and-repeat onto SRA3/A3/custom sheets with crop marks & Cut & Stack ordering.
                  </div>
                </div>
              </button>
            </div>

            {/* N-Up Configuration */}
            {imp.mode === 'n-up' && (
              <div className="mt-5 space-y-4 border-t border-[var(--border-subtle)] pt-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Sheet preset</span>
                    <select
                      value={imp.sheetPreset}
                      onChange={(e) => handlePresetChange(e.target.value as SheetPresetKey)}
                      className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs text-[var(--text)]"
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
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Sheet width (mm)</span>
                    <input
                      type="number"
                      min={50}
                      value={imp.sheetWidthMm}
                      onChange={(e) =>
                        updateImp({
                          sheetPreset: 'custom',
                          sheetWidthMm: Math.max(50, Number(e.target.value) || 50),
                        })
                      }
                      className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                    />
                  </label>

                  <div className="flex items-end gap-1.5">
                    <label className="block flex-1">
                      <span className="text-xs font-medium text-[var(--text-secondary)]">Sheet height (mm)</span>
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
                        className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                      />
                    </label>
                    <button
                      type="button"
                      aria-label="Swap sheet width and height"
                      title="Swap sheet orientation"
                      onClick={() =>
                        updateImp({
                          sheetPreset: 'custom',
                          sheetWidthMm: imp.sheetHeightMm,
                          sheetHeightMm: imp.sheetWidthMm,
                        })
                      }
                      className="flex min-h-8 min-w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)]"
                    >
                      <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <label className="flex min-h-8 cursor-pointer items-center gap-2 pt-4 text-xs font-semibold text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={imp.autoFit}
                      onChange={(e) => updateImp({ autoFit: e.target.checked })}
                      className="h-4 w-4 rounded border-[var(--border)]"
                    />
                    Auto-fit
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Columns</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={imp.autoFit}
                      value={imp.autoFit ? layout.columns : imp.columns}
                      onChange={(e) => updateImp({ columns: Math.max(1, Number(e.target.value) || 1) })}
                      className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)] disabled:opacity-55"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Rows</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={imp.autoFit}
                      value={imp.autoFit ? layout.rows : imp.rows}
                      onChange={(e) => updateImp({ rows: Math.max(1, Number(e.target.value) || 1) })}
                      className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)] disabled:opacity-55"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Gutter (mm)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={imp.gutterXMm}
                      onChange={(e) => {
                        const v = Math.max(0, Number(e.target.value) || 0);
                        updateImp({ gutterXMm: v, gutterYMm: v });
                      }}
                      className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Margin (mm)</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={imp.marginMm}
                      onChange={(e) => updateImp({ marginMm: Math.max(0, Number(e.target.value) || 0) })}
                      className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-5 pt-1">
                  <label className="flex min-h-7 cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={imp.cutAndStack}
                      onChange={(e) => updateImp({ cutAndStack: e.target.checked })}
                      className="h-4 w-4 rounded border-[var(--border)]"
                    />
                    <Scissors className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    Cut & Stack ordering (guillotined stacks stay sequential)
                  </label>

                  <label className="flex min-h-7 cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={imp.cropMarks}
                      onChange={(e) => updateImp({ cropMarks: e.target.checked })}
                      className="h-4 w-4 rounded border-[var(--border)]"
                    />
                    Registration-black crop marks
                  </label>
                </div>

                {!layout.fits && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-md border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-xs font-medium text-[var(--warning-text)]"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    The selected grid ({layout.columns}×{layout.rows}) exceeds the {imp.sheetWidthMm}×{imp.sheetHeightMm} mm sheet. Reduce columns/rows or increase sheet size.
                  </div>
                )}

                {basePdf.pageCount > 1 && (
                  <p className="text-xs text-[var(--text-muted)]">
                    Duplex note: Multi-page PDFs automatically mirror columns horizontally on even-numbered (back) pages for front-to-back registration.
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Batching & File Naming */}
          <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="mb-3 text-sm font-semibold text-[var(--text)]">Batch splitting & file naming</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="text-xs font-medium text-[var(--text-secondary)]">Output file prefix</span>
                <input
                  type="text"
                  value={exportSettings.fileNamePrefix}
                  onChange={(e) =>
                    onChangeExportSettings({ ...exportSettings, fileNamePrefix: e.target.value })
                  }
                  placeholder="vdp-output"
                  className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Split into chunks (RIP & RAM)
                </span>
                <select
                  value={[0, 250, 500, 1000, 2500].includes(exportSettings.chunkSize) ? exportSettings.chunkSize : 'custom'}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isNaN(val)) {
                      onChangeExportSettings({ ...exportSettings, chunkSize: val });
                    }
                  }}
                  className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs text-[var(--text)]"
                >
                  <option value={0}>Single PDF file (all {totalRecords.toLocaleString()} records)</option>
                  <option value={250}>Every 250 records</option>
                  <option value={500}>Every 500 records</option>
                  <option value={1000}>Every 1,000 records</option>
                  <option value={2500}>Every 2,500 records</option>
                </select>
              </label>
            </div>
          </section>
        </div>

        {/* Right: Imposition Preview & Export Trigger */}
        <div className="space-y-5 lg:col-span-5">
          {/* N-Up Sheet Visual Diagram */}
          {imp.mode === 'n-up' && (
            <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[var(--text)]">
                  Sheet 1 imposition ({layout.columns}×{layout.rows} = {layout.perSheet}-Up)
                </h2>
                <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                  {imp.sheetWidthMm} × {imp.sheetHeightMm} mm
                </span>
              </div>
              <div className="canvas-workspace-bg flex items-center justify-center rounded-md border border-[var(--border-subtle)] p-4">
                <svg
                  viewBox={`0 0 ${layout.sheetWidthPt} ${layout.sheetHeightPt}`}
                  className="max-h-56 w-full border border-slate-300 bg-white shadow-sm"
                  role="img"
                  aria-label={`Sheet 1 imposition diagram showing ${layout.columns} columns by ${layout.rows} rows`}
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
                            stroke={recOffset !== null ? '#3730a3' : '#94a3b8'}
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
                            fill={recOffset !== null ? '#312e81' : '#64748b'}
                          >
                            {recOffset !== null ? `#${recOffset + 1}` : 'Empty'}
                          </text>
                        </g>
                      );
                    }),
                  )}
                </svg>
              </div>
              <p className="mt-2 text-xs text-[var(--text-muted)]">
                {imp.cutAndStack
                  ? `Cut & Stack active: Sheet 1 prints records spaced by ${sheetsForFirstChunk} sheets so each cut pile stays sequential.`
                  : 'Standard row-by-row ordering.'}
              </p>
            </section>
          )}

          {/* Summary + Generate CTA */}
          <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
              <Layers className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              Job export summary
            </h2>

            <dl className="divide-y divide-[var(--border-subtle)] text-xs">
              <div className="flex justify-between py-2">
                <dt className="text-[var(--text-muted)]">Base PDF</dt>
                <dd className="font-semibold text-[var(--text)]">
                  {basePdf.fileName} ({basePdf.pageCount}p)
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-[var(--text-muted)]">Records</dt>
                <dd className="font-mono font-bold tabular-nums text-[var(--text)]">
                  {totalRecords.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-[var(--text-muted)]">Variable fields</dt>
                <dd className="font-mono font-semibold tabular-nums text-[var(--text)]">
                  {fields.length}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-[var(--text-muted)]">Total output pages</dt>
                <dd className="font-mono font-semibold tabular-nums text-[var(--text)]">
                  {totalPagesAllFiles.toLocaleString()} {imp.mode === 'n-up' ? 'press sheets' : 'pages'}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-[var(--text-muted)]">Output files</dt>
                <dd className="font-mono font-semibold tabular-nums text-[var(--text)]">
                  {totalFiles} PDF{totalFiles === 1 ? '' : 's'}
                </dd>
              </div>
            </dl>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs font-medium text-[var(--danger)]"
              >
                {error}
              </div>
            )}

            {/* Progress bar */}
            {exporting && progress && (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3"
              >
                <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--accent-text)]">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    {progress.message}
                  </span>
                  <span className="font-mono tabular-nums">{progressPct}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--surface)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150 motion-reduce:transition-none"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="mt-2 min-h-7 text-xs font-semibold text-[var(--danger)] hover:underline"
                >
                  Cancel export
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={exporting || totalRecords === 0 || (imp.mode === 'n-up' && !layout.fits)}
              onClick={handleExport}
              className="mt-5 flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {exporting ? 'Generating press-ready PDF...' : 'Generate press-ready PDF'}
            </button>

            {/* Generated File Downloads */}
            {exportedFiles.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-[var(--border-subtle)] pt-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--success)]">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Export complete ({exportedFiles.length} file{exportedFiles.length > 1 ? 's' : ''})
                </div>
                {exportedFiles.map((file) => (
                  <div
                    key={file.fileName}
                    className="flex items-center justify-between rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--text)]">{file.fileName}</div>
                      <div className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                        Records {file.recordStart}–{file.recordEnd} · {file.pageCount} pages ·{' '}
                        {(file.bytes.byteLength / 1024).toFixed(0)} KB
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => triggerPdfDownload(file)}
                      className="ml-2 min-h-8 shrink-0 rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      Download
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
