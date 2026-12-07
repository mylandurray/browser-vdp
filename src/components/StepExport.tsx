import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileOutput,
  Layers,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import type {
  CustomFontAsset,
  ExportSettings,
  LoadedPdf,
  NumberingRule,
  PageSheetAssignments,
  SpreadsheetData,
  VdpField,
} from '../types/vdp';
import { buildSheetExportGroups } from '../lib/dataSources';
import {
  exportVdpPdfs,
  triggerPdfDownload,
  type ExportedFile,
  type ExportProgress,
} from '../lib/pdfExporter';

interface StepExportProps {
  basePdf: LoadedPdf;
  spreadsheet: SpreadsheetData | null;
  numberingRules: NumberingRule[];
  pageSheetAssignments: PageSheetAssignments;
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
  pageSheetAssignments,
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

  const exportGroups = useMemo(
    () =>
      buildSheetExportGroups(
        basePdf.pageCount,
        spreadsheet,
        numberingRules,
        pageSheetAssignments,
      ),
    [basePdf.pageCount, spreadsheet, numberingRules, pageSheetAssignments],
  );

  const totalRecords = exportGroups.reduce((sum, g) => sum + g.recordCount, 0);
  const totalPagesAllFiles = exportGroups.reduce(
    (sum, g) => sum + g.recordCount * g.pageIndices.length,
    0,
  );

  const chunkSize = exportSettings.chunkSize > 0 ? exportSettings.chunkSize : totalRecords || 1;
  const totalFiles = totalRecords > 0 ? Math.ceil(totalRecords / chunkSize) : 0;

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
        pageSheetAssignments,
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
            Non-destructive Form XObject PDF assembly matching the exact dimensions, TrimBox, BleedBox, and rotation of your input PDF.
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
          {/* Output Format Info */}
          <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-start gap-3">
              <FileOutput className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[var(--text)]">
                  Same size & geometry as input PDF
                </h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Every output page preserves the input PDF&apos;s exact MediaBox, CropBox, TrimBox, BleedBox, and rotation, with vector CMYK variable overlays ready for Fiery/RIP imposition.
                </p>
              </div>
            </div>

            {exportGroups.length > 0 && (
              <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
                <h3 className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">
                  Output page plan
                </h3>
                <div className="space-y-1.5">
                  {exportGroups.map((g, idx) => (
                    <div
                      key={`${g.sheetName ?? 'numbering'}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-[var(--text)]">
                        PDF {g.pageIndices.map((p) => `P${p + 1}`).join(' + ')}
                        {g.sheetName ? ` ← Sheet "${g.sheetName}"` : ' ← Sequential numbering'}
                      </span>
                      <span className="font-mono tabular-nums text-[var(--text-muted)]">
                        {g.recordCount.toLocaleString()} records ·{' '}
                        {(g.recordCount * g.pageIndices.length).toLocaleString()} pages
                      </span>
                    </div>
                  ))}
                </div>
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

        {/* Right: Summary + Generate CTA */}
        <div className="space-y-5 lg:col-span-5">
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
                  {totalPagesAllFiles.toLocaleString()} pages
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
              disabled={exporting || totalRecords === 0}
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
