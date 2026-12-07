import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  FileCheck2,
  FilePlus2,
  ArrowRight,
  Scissors,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Loader2,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { BleedOptions, LoadedPdf } from '../types/vdp';
import { renderPdfJsPageToCanvas } from '../lib/pdfLoader';
import { pageNeedsBleed, pdfNeedsBleed } from '../lib/pdfBleed';

interface StepBasePdfProps {
  basePdf: LoadedPdf | null;
  pdfJsDoc: PDFDocumentProxy | null;
  loading: boolean;
  error: string | null;
  bleedOptions: BleedOptions;
  bleedApplied: boolean;
  bleedBusy: boolean;
  bleedWarnings: string[];
  onChangeBleedOptions: (opts: BleedOptions) => void;
  onApplyBleed: () => void;
  onRevertBleed: () => void;
  onUploadPdfs: (files: File[], append?: boolean) => void;
  onLoadSample: () => void;
  onNext: () => void;
}

const PageThumbnail: React.FC<{
  pdfJsDoc: PDFDocumentProxy;
  pageIndex: number;
  sourceFileName?: string;
  showSourceName: boolean;
  widthMm: number;
  heightMm: number;
  hasTrim: boolean;
  hasBleed: boolean;
  lacksBleed: boolean;
  rotation: number;
}> = ({
  pdfJsDoc,
  pageIndex,
  sourceFileName,
  showSourceName,
  widthMm,
  heightMm,
  hasTrim,
  hasBleed,
  lacksBleed,
  rotation,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!canvasRef.current) return;
      const page = await pdfJsDoc.getPage(pageIndex + 1);
      const vp = page.getViewport({ scale: 1 });
      const targetScale = Math.min(220 / vp.width, 180 / vp.height);
      if (!cancelled && canvasRef.current) {
        await renderPdfJsPageToCanvas(pdfJsDoc, pageIndex, canvasRef.current, targetScale);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfJsDoc, pageIndex]);

  return (
    <div className="flex flex-col rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="canvas-workspace-bg flex h-44 w-full items-center justify-center rounded border border-[var(--border-subtle)] p-2">
        <canvas ref={canvasRef} className="max-h-40 max-w-full bg-white shadow-sm" />
      </div>
      <div className="mt-2.5 w-full">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--text)]">Page {pageIndex + 1}</span>
          <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
            {widthMm.toFixed(1)} × {heightMm.toFixed(1)} mm
          </span>
        </div>
        {showSourceName && sourceFileName && (
          <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]" title={sourceFileName}>
            {sourceFileName}
          </p>
        )}
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {hasTrim && (
            <span className="rounded border border-cyan-600/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-cyan-700 dark:text-cyan-300">
              TrimBox
            </span>
          )}
          {hasBleed && (
            <span className="rounded border border-fuchsia-600/30 bg-fuchsia-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-fuchsia-700 dark:text-fuchsia-300">
              BleedBox
            </span>
          )}
          {lacksBleed && (
            <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-soft)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--warning-text)]">
              No bleed
            </span>
          )}
          {rotation !== 0 && (
            <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-soft)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--warning-text)]">
              Rotate {rotation}°
            </span>
          )}
          {!hasTrim && !hasBleed && rotation === 0 && (
            <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
              MediaBox only
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export const StepBasePdf: React.FC<StepBasePdfProps> = ({
  basePdf,
  pdfJsDoc,
  loading,
  error,
  bleedOptions,
  bleedApplied,
  bleedBusy,
  bleedWarnings,
  onChangeBleedOptions,
  onApplyBleed,
  onRevertBleed,
  onUploadPdfs,
  onLoadSample,
  onNext,
}) => {
  const [dragging, setDragging] = useState(false);
  const [useCustomTrim, setUseCustomTrim] = useState(
    Boolean(bleedOptions.trimWMm && bleedOptions.trimHMm),
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const appendInputRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const pdfs = Array.from(e.dataTransfer.files ?? []).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
    );
    if (pdfs.length > 0) {
      onUploadPdfs(pdfs, false);
    }
  };

  const needsBleed = basePdf ? pdfNeedsBleed(basePdf) : false;
  const distinctSources = basePdf
    ? new Set(basePdf.pages.map((p) => p.sourceFileName ?? basePdf.fileName)).size
    : 0;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--text)]">
            Upload base artwork PDF
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Upload a single PDF, a multi-page PDF, or multiple PDFs to pair with spreadsheet sheets. Add vector bleed if needed.
          </p>
        </div>
        <button
          type="button"
          onClick={onLoadSample}
          disabled={loading}
          className="flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
        >
          <FilePlus2 className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
          Load sample 2-page job
        </button>
      </div>

      {/* Keyboard-accessible Dropzone */}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onUploadPdfs(files, false);
          e.target.value = '';
        }}
      />
      <input
        ref={appendInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onUploadPdfs(files, true);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={loading}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`flex w-full cursor-pointer flex-col items-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors disabled:cursor-wait disabled:opacity-60 ${
          dragging
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] hover:bg-[var(--surface-subtle)]'
        }`}
      >
        <Upload className="h-6 w-6 text-[var(--text-secondary)]" aria-hidden="true" />
        <span className="mt-3 text-sm font-semibold text-[var(--text)]">
          {loading ? 'Inspecting PDF structure...' : 'Drop one or more PDFs here, or click to browse'}
        </span>
        <span className="mt-1 text-xs text-[var(--text-muted)]">
          Processed locally in your browser — files never leave this machine
        </span>
      </button>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs font-medium text-[var(--danger)]"
        >
          {error}
        </div>
      )}

      {/* Prepress specification strip */}
      <dl className="mt-5 grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-4 text-xs sm:grid-cols-2">
        <div>
          <dt className="font-semibold text-[var(--text)]">Zero rasterisation</dt>
          <dd className="mt-0.5 text-[var(--text-muted)]">
            Base pages are embedded once as untouched PDF Form XObjects with original dimensions.
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-[var(--text)]">Built-in vector bleed</dt>
          <dd className="mt-0.5 text-[var(--text-muted)]">
            Mirror or stretch artwork edges into press bleed without leaving this tool.
          </dd>
        </div>
      </dl>

      {/* Loaded PDF Summary */}
      {basePdf && pdfJsDoc && (
        <div className="mt-8 space-y-6 border-t border-[var(--border)] pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />
              <span className="text-sm font-semibold text-[var(--text)]">{basePdf.fileName}</span>
              <span className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                {basePdf.pageCount} {basePdf.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                {(basePdf.bytes.byteLength / 1024).toFixed(0)} KB
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => appendInputRef.current?.click()}
                className="flex min-h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add PDF
              </button>
            </div>
            <button
              type="button"
              onClick={onNext}
              className="flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
            >
              Continue to Data / Numbering
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Bleedline Vector Bleed Panel */}
          <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scissors className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[var(--text)]">
                  Vector bleed & trim marks
                </h2>
                {bleedApplied ? (
                  <span className="flex items-center gap-1 rounded border border-[var(--success-border)] bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success)]">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    Bleed applied ({bleedOptions.bleedMm} mm {bleedOptions.mode})
                  </span>
                ) : needsBleed ? (
                  <span className="flex items-center gap-1 rounded border border-[var(--warning-border)] bg-[var(--warning-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--warning-text)]">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    No bleed detected
                  </span>
                ) : (
                  <span className="rounded border border-[var(--success-border)] bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--success)]">
                    Bleed present
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {bleedApplied && (
                  <button
                    type="button"
                    disabled={bleedBusy}
                    onClick={onRevertBleed}
                    className="flex min-h-8 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Revert to original
                  </button>
                )}
                <button
                  type="button"
                  disabled={bleedBusy}
                  onClick={onApplyBleed}
                  className="flex min-h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {bleedBusy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Applying bleed...
                    </>
                  ) : bleedApplied ? (
                    'Re-apply bleed'
                  ) : (
                    'Apply bleed to PDF'
                  )}
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-4">
              {/* Bleed amount */}
              <div>
                <span className="text-xs font-medium text-[var(--text-secondary)]">Bleed (mm)</span>
                <div className="mt-1 flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={bleedOptions.bleedMm}
                    onChange={(e) =>
                      onChangeBleedOptions({
                        ...bleedOptions,
                        bleedMm: Math.max(0, Math.min(50, Number(e.target.value) || 0)),
                      })
                    }
                    className="min-h-8 w-16 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                  {[2, 3, 5].map((mm) => (
                    <button
                      key={mm}
                      type="button"
                      onClick={() => onChangeBleedOptions({ ...bleedOptions, bleedMm: mm })}
                      className={`min-h-8 rounded-md px-2 text-xs font-semibold tabular-nums transition-colors ${
                        bleedOptions.bleedMm === mm
                          ? 'bg-[var(--accent)] text-white'
                          : 'border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      {mm}
                    </button>
                  ))}
                </div>
              </div>

              {/* Bleed style */}
              <div>
                <span className="text-xs font-medium text-[var(--text-secondary)]">Bleed style</span>
                <div className="mt-1 flex overflow-hidden rounded-md border border-[var(--border)]">
                  {(['mirror', 'stretch'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={bleedOptions.mode === mode}
                      onClick={() => onChangeBleedOptions({ ...bleedOptions, mode })}
                      className={`min-h-8 flex-1 px-2 text-xs font-semibold capitalize transition-colors ${
                        bleedOptions.mode === mode
                          ? 'bg-[var(--accent)] text-white'
                          : 'bg-[var(--bg)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              {/* Stretch sliver or Keep existing */}
              {bleedOptions.mode === 'stretch' ? (
                <label className="block">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Edge sliver (mm)
                  </span>
                  <input
                    type="number"
                    min={0.1}
                    max={10}
                    step={0.1}
                    value={bleedOptions.sliverMm}
                    onChange={(e) =>
                      onChangeBleedOptions({
                        ...bleedOptions,
                        sliverMm: Math.max(0.1, Number(e.target.value) || 0.5),
                      })
                    }
                    className="mt-1 min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                </label>
              ) : (
                <div className="flex items-end pb-1">
                  <label className="flex min-h-7 cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={bleedOptions.keepBleed}
                      onChange={(e) =>
                        onChangeBleedOptions({ ...bleedOptions, keepBleed: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-[var(--border)]"
                    />
                    <span>Keep own bleed if present</span>
                  </label>
                </div>
              )}

              {/* Crop marks toggle */}
              <div className="flex items-end pb-1">
                <label className="flex min-h-7 cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={bleedOptions.marks}
                    onChange={(e) =>
                      onChangeBleedOptions({ ...bleedOptions, marks: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-[var(--border)]"
                  />
                  <span>Add trim marks</span>
                </label>
              </div>
            </div>

            {/* Secondary options row: crop mark dims + optional custom trim */}
            <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-[var(--border-subtle)] pt-3 text-xs">
              {bleedOptions.marks && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <span>Mark offset (mm)</span>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      step={0.5}
                      value={bleedOptions.markOffsetMm}
                      onChange={(e) =>
                        onChangeBleedOptions({
                          ...bleedOptions,
                          markOffsetMm: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="min-h-7 w-14 rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-xs tabular-nums text-[var(--text)]"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <span>Length (mm)</span>
                    <input
                      type="number"
                      min={1}
                      max={25}
                      step={0.5}
                      value={bleedOptions.markLenMm}
                      onChange={(e) =>
                        onChangeBleedOptions({
                          ...bleedOptions,
                          markLenMm: Math.max(1, Number(e.target.value) || 5),
                        })
                      }
                      className="min-h-7 w-14 rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-xs tabular-nums text-[var(--text)]"
                    />
                  </label>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={useCustomTrim}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setUseCustomTrim(checked);
                    if (!checked) {
                      onChangeBleedOptions({
                        ...bleedOptions,
                        trimWMm: undefined,
                        trimHMm: undefined,
                      });
                    } else {
                      const p0 = basePdf.pages[0];
                      onChangeBleedOptions({
                        ...bleedOptions,
                        trimWMm: Math.round(p0.visualWidthMm * 10) / 10,
                        trimHMm: Math.round(p0.visualHeightMm * 10) / 10,
                      });
                    }
                  }}
                  className="h-4 w-4 rounded border-[var(--border)]"
                />
                <span>Custom trim size (mm)</span>
              </label>

              {useCustomTrim && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={10}
                    step={0.5}
                    aria-label="Custom trim width in mm"
                    value={bleedOptions.trimWMm ?? ''}
                    onChange={(e) =>
                      onChangeBleedOptions({
                        ...bleedOptions,
                        trimWMm: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className="min-h-7 w-16 rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                  <span className="text-[var(--text-muted)]">×</span>
                  <input
                    type="number"
                    min={10}
                    step={0.5}
                    aria-label="Custom trim height in mm"
                    value={bleedOptions.trimHMm ?? ''}
                    onChange={(e) =>
                      onChangeBleedOptions({
                        ...bleedOptions,
                        trimHMm: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className="min-h-7 w-16 rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                  <span className="text-[var(--text-muted)]">mm</span>
                </div>
              )}
            </div>

            {bleedWarnings.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                {bleedWarnings.map((w, i) => (
                  <li key={i}>• {w}</li>
                ))}
              </ul>
            )}
          </section>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
            {basePdf.pages.map((p) => (
              <PageThumbnail
                key={p.pageIndex}
                pdfJsDoc={pdfJsDoc}
                pageIndex={p.pageIndex}
                sourceFileName={p.sourceFileName}
                showSourceName={distinctSources > 1}
                widthMm={p.visualWidthMm}
                heightMm={p.visualHeightMm}
                hasTrim={Boolean(p.trimBoxMm)}
                hasBleed={Boolean(p.bleedBoxMm)}
                lacksBleed={pageNeedsBleed(p)}
                rotation={p.rotation}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
