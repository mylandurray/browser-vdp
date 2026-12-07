import React, { useEffect, useRef, useState } from 'react';
import { Upload, FileCheck2, Sparkles, ArrowRight, ShieldCheck, Layers } from 'lucide-react';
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
    <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
      <div className="flex h-44 w-full items-center justify-center rounded-lg bg-slate-100 p-2">
        <canvas ref={canvasRef} className="max-h-40 max-w-full rounded shadow-sm" />
      </div>
      <div className="mt-2.5 w-full">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-800">Page {pageIndex + 1}</span>
          <span className="font-mono text-[11px] font-medium text-slate-500">
            {widthMm.toFixed(1)} × {heightMm.toFixed(1)} mm
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {hasTrim && (
            <span className="rounded bg-cyan-50 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-700">
              TrimBox
            </span>
          )}
          {hasBleed && (
            <span className="rounded bg-fuchsia-50 px-1.5 py-0.5 text-[10px] font-semibold text-fuchsia-700">
              BleedBox
            </span>
          )}
          {rotation !== 0 && (
            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
              Rotate {rotation}°
            </span>
          )}
          {!hasTrim && !hasBleed && rotation === 0 && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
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
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">1. Upload Base Artwork PDF</h1>
          <p className="mt-1 text-sm text-slate-500">
            Drop your press-ready single or multi-page PDF. Your original vectors, fonts, CMYK profiles, and boxes are preserved untouched.
          </p>
        </div>
        <button
          type="button"
          onClick={onLoadSample}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Load Sample 2-Page PDF + Data
        </button>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition-all ${
          dragging
            ? 'border-indigo-500 bg-indigo-50/70'
            : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/60'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadPdf(file);
            e.target.value = '';
          }}
        />
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Upload className="h-6 w-6" />
        </div>
        <p className="mt-3 text-sm font-semibold text-slate-800">
          {loading ? 'Inspecting PDF structure...' : 'Drag & drop a PDF here, or click to browse'}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          100% client-side in your browser — files never leave your machine
        </p>
      </div>

      {error && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Non-destructive guarantee strip */}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <div className="text-xs text-slate-600">
            <span className="font-semibold text-slate-800">Zero Rasterisation:</span> Base pages are embedded once as untouched PDF Form XObjects.
          </div>
        </div>
        <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
          <Layers className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
          <div className="text-xs text-slate-600">
            <span className="font-semibold text-slate-800">True CMYK Output:</span> Variable text, QR codes, and Code 128 bars print in pure K-only or custom CMYK.
          </div>
        </div>
      </div>

      {/* Loaded PDF Summary */}
      {basePdf && pdfJsDoc && (
        <div className="mt-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileCheck2 className="h-5 w-5 text-emerald-600" />
              <span className="text-sm font-bold text-slate-900">{basePdf.fileName}</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                {basePdf.pageCount} {basePdf.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                {(basePdf.bytes.byteLength / 1024).toFixed(0)} KB
              </span>
            </div>
            <button
              type="button"
              onClick={onNext}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              Continue to Data / Numbering
              <ArrowRight className="h-4 w-4" />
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
