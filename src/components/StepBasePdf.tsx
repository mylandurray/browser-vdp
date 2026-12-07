import React, { useEffect, useRef, useState } from 'react';
import { Upload, FileCheck2, FilePlus2, ArrowRight } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { LoadedPdf } from '../types/vdp';
import { renderPdfJsPageToCanvas } from '../lib/pdfLoader';

interface StepBasePdfProps {
  basePdf: LoadedPdf | null;
  pdfJsDoc: PDFDocumentProxy | null;
  loading: boolean;
  error: string | null;
  onUploadPdf: (file: File) => void;
  onLoadSample: () => void;
  onNext: () => void;
}

const PageThumbnail: React.FC<{
  pdfJsDoc: PDFDocumentProxy;
  pageIndex: number;
  widthMm: number;
  heightMm: number;
  hasTrim: boolean;
  hasBleed: boolean;
  rotation: number;
}> = ({ pdfJsDoc, pageIndex, widthMm, heightMm, hasTrim, hasBleed, rotation }) => {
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
  onUploadPdf,
  onLoadSample,
  onNext,
}) => {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      onUploadPdf(file);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--text)]">
            Upload base artwork PDF
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Single or multi-page press PDF. Embedded untouched as Form XObjects with original boxes and CMYK profiles.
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
        accept=".pdf,application/pdf"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onUploadPdf(file);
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
          {loading ? 'Inspecting PDF structure...' : 'Drop a PDF here, or click to browse'}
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

      {/* Prepress specification strip (no extra cards) */}
      <dl className="mt-5 grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-4 text-xs sm:grid-cols-2">
        <div>
          <dt className="font-semibold text-[var(--text)]">Zero rasterisation</dt>
          <dd className="mt-0.5 text-[var(--text-muted)]">
            Base pages are embedded once as untouched PDF Form XObjects.
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-[var(--text)]">True CMYK overlays</dt>
          <dd className="mt-0.5 text-[var(--text-muted)]">
            Variable text, QR codes, and Code 128 bars print in pure K-only or custom CMYK.
          </dd>
        </div>
      </dl>

      {/* Loaded PDF Summary */}
      {basePdf && pdfJsDoc && (
        <div className="mt-8 border-t border-[var(--border)] pt-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />
              <span className="text-sm font-semibold text-[var(--text)]">{basePdf.fileName}</span>
              <span className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                {basePdf.pageCount} {basePdf.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                {(basePdf.bytes.byteLength / 1024).toFixed(0)} KB
              </span>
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
            {basePdf.pages.map((p) => (
              <PageThumbnail
                key={p.pageIndex}
                pdfJsDoc={pdfJsDoc}
                pageIndex={p.pageIndex}
                widthMm={p.visualWidthMm}
                heightMm={p.visualHeightMm}
                hasTrim={Boolean(p.trimBoxMm)}
                hasBleed={Boolean(p.bleedBoxMm)}
                rotation={p.rotation}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
