import React, { useRef } from 'react';
import {
  Copy,
  Trash2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Upload,
  AlertTriangle,
  Type,
  QrCode,
  Barcode,
} from 'lucide-react';
import {
  STANDARD_FONTS,
  type CmykColor,
  type CustomFontAsset,
  type VdpField,
} from '../types/vdp';
import { cmykToPreviewCss, roundMm } from '../lib/coordinates';

interface FieldInspectorProps {
  fields: VdpField[];
  selectedFieldId: string | null;
  pageCount: number;
  currentPageIndex: number;
  placeholders: { key: string; source: 'spreadsheet' | 'numbering' }[];
  missingPlaceholders: { fieldId: string; fieldName: string; missingKeys: string[] }[];
  overflowFieldIds: Set<string>;
  customFonts: CustomFontAsset[];
  onSelectField: (id: string | null) => void;
  onUpdateField: (id: string, patch: Partial<VdpField>) => void;
  onDuplicateField: (id: string) => void;
  onDeleteField: (id: string) => void;
  onUploadCustomFont: (file: File) => void;
}

const CMYK_SWATCHES: { label: string; color: CmykColor }[] = [
  { label: '100% K', color: { c: 0, m: 0, y: 0, k: 100 } },
  { label: 'Rich Blk', color: { c: 40, m: 30, y: 30, k: 100 } },
  { label: 'Cyan', color: { c: 100, m: 0, y: 0, k: 0 } },
  { label: 'Magenta', color: { c: 0, m: 100, y: 0, k: 0 } },
  { label: 'Red', color: { c: 0, m: 100, y: 100, k: 0 } },
  { label: 'White', color: { c: 0, m: 0, y: 0, k: 0 } },
];

export const FieldInspector: React.FC<FieldInspectorProps> = ({
  fields,
  selectedFieldId,
  pageCount,
  currentPageIndex,
  placeholders,
  missingPlaceholders,
  overflowFieldIds,
  customFonts,
  onSelectField,
  onUpdateField,
  onDuplicateField,
  onDeleteField,
  onUploadCustomFont,
}) => {
  const fontInputRef = useRef<HTMLInputElement>(null);
  const templateRef = useRef<HTMLTextAreaElement>(null);

  const selected = fields.find((f) => f.id === selectedFieldId) ?? null;
  const pageFields = fields.filter((f) => f.pageIndex === currentPageIndex);

  const insertPlaceholder = (key: string) => {
    if (!selected) return;
    const token = `{{${key}}}`;
    const el = templateRef.current;
    if (el) {
      const start = el.selectionStart ?? selected.template.length;
      const end = el.selectionEnd ?? selected.template.length;
      const next = selected.template.slice(0, start) + token + selected.template.slice(end);
      onUpdateField(selected.id, { template: next });
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
    } else {
      onUpdateField(selected.id, { template: selected.template + token });
    }
  };

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-slate-200 bg-white">
      {/* Missing column warning banner */}
      {missingPlaceholders.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            Missing Data Columns Detected
          </div>
          <ul className="mt-1 space-y-0.5 pl-5 list-disc">
            {missingPlaceholders.map((m) => (
              <li key={m.fieldId}>
                <button
                  type="button"
                  onClick={() => onSelectField(m.fieldId)}
                  className="font-semibold underline hover:text-amber-700"
                >
                  {m.fieldName}
                </button>
                : {m.missingKeys.map((k) => `{{${k}}}`).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Field list for current page */}
      <div className="border-b border-slate-200 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Page {currentPageIndex + 1} Fields ({pageFields.length})
          </span>
        </div>
        {pageFields.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-center text-[11px] text-slate-400">
            Click "+ Text", "+ QR", or "+ Barcode" above to place a variable field.
          </p>
        ) : (
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {pageFields.map((f) => {
              const isSel = f.id === selectedFieldId;
              const isOver = overflowFieldIds.has(f.id);
              const Icon = f.type === 'qrcode' ? QrCode : f.type === 'barcode128' ? Barcode : Type;
              return (
                <div
                  key={f.id}
                  onClick={() => onSelectField(f.id)}
                  className={`flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs transition-colors ${
                    isSel
                      ? 'bg-indigo-50 font-semibold text-indigo-900 ring-1 ring-indigo-300'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="truncate">{f.name}</span>
                    {isOver && (
                      <span
                        title="Text overflows bounding box"
                        className="rounded bg-rose-100 px-1 py-0.5 text-[9px] font-bold text-rose-700"
                      >
                        OVERFLOW
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      title="Duplicate field"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateField(f.id);
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-white hover:text-indigo-600"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Delete field"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteField(f.id);
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-white hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Field Properties */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {!selected ? (
          <div className="py-10 text-center text-xs text-slate-400">
            Select a field on the canvas to edit its template, geometry (mm), typography, and CMYK color.
          </div>
        ) : (
          <div className="space-y-4">
            {/* Name + Page */}
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-2 block">
                <span className="text-[10px] font-bold uppercase text-slate-500">Field Name</span>
                <input
                  type="text"
                  value={selected.name}
                  onChange={(e) => onUpdateField(selected.id, { name: e.target.value })}
                  className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium focus:border-indigo-500 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold uppercase text-slate-500">Page</span>
                <select
                  value={selected.pageIndex}
                  onChange={(e) => onUpdateField(selected.id, { pageIndex: Number(e.target.value) })}
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                >
                  {Array.from({ length: pageCount }).map((_, idx) => (
                    <option key={idx} value={idx}>
                      P{idx + 1}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Template & Placeholders */}
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase text-slate-500">
                  {selected.type === 'text' ? 'Template Content' : 'Encoded Value Template'}
                </span>
              </div>
              <textarea
                ref={templateRef}
                rows={selected.type === 'text' ? 3 : 2}
                value={selected.template}
                onChange={(e) => onUpdateField(selected.id, { template: e.target.value })}
                placeholder="{{FirstName}} {{LastName}}"
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
              {placeholders.length > 0 && (
                <div className="mt-1.5">
                  <span className="text-[10px] font-medium text-slate-400">Insert placeholder:</span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {placeholders.map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => insertPlaceholder(p.key)}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                          p.source === 'numbering'
                            ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        {`{{${p.key}}}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selected.type === 'text' && (
                <label className="mt-2 flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={selected.suppressBlankLines}
                    onChange={(e) =>
                      onUpdateField(selected.id, { suppressBlankLines: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                  />
                  <span>Suppress blank lines (for address blocks)</span>
                </label>
              )}
            </div>

            {/* Position & Size in mm */}
            <div className="border-t border-slate-100 pt-3">
              <span className="text-[10px] font-bold uppercase text-slate-500">Geometry (mm)</span>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[10px] text-slate-500">X (mm)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={roundMm(selected.xMm, 2)}
                    onChange={(e) => onUpdateField(selected.id, { xMm: Number(e.target.value) || 0 })}
                    className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] text-slate-500">Y (mm)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={roundMm(selected.yMm, 2)}
                    onChange={(e) => onUpdateField(selected.id, { yMm: Number(e.target.value) || 0 })}
                    className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] text-slate-500">Width (mm)</span>
                  <input
                    type="number"
                    min={4}
                    step={0.5}
                    value={roundMm(selected.widthMm, 2)}
                    onChange={(e) =>
                      onUpdateField(selected.id, { widthMm: Math.max(4, Number(e.target.value) || 4) })
                    }
                    className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] text-slate-500">Height (mm)</span>
                  <input
                    type="number"
                    min={4}
                    step={0.5}
                    value={roundMm(selected.heightMm, 2)}
                    onChange={(e) =>
                      onUpdateField(selected.id, { heightMm: Math.max(4, Number(e.target.value) || 4) })
                    }
                    className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs"
                  />
                </label>
              </div>

              {/* Rotation */}
              <div className="mt-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-slate-500">Rotation (°)</span>
                  <div className="flex gap-1">
                    {[0, 90, 180, 270].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => onUpdateField(selected.id, { rotation: deg })}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          Math.round(selected.rotation) % 360 === deg
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  step={1}
                  value={Math.round(selected.rotation * 10) / 10}
                  onChange={(e) =>
                    onUpdateField(selected.id, { rotation: ((Number(e.target.value) || 0) % 360 + 360) % 360 })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs"
                />
              </div>
            </div>

            {/* Typography (for text fields) */}
            {selected.type === 'text' && (
              <div className="space-y-2.5 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase text-slate-500">Typography</span>
                  <button
                    type="button"
                    onClick={() => fontInputRef.current?.click()}
                    className="flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    <Upload className="h-3 w-3" />
                    Upload .TTF/.OTF
                  </button>
                  <input
                    ref={fontInputRef}
                    type="file"
                    accept=".ttf,.otf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onUploadCustomFont(file);
                      e.target.value = '';
                    }}
                  />
                </div>

                <select
                  value={selected.fontId}
                  onChange={(e) => onUpdateField(selected.id, { fontId: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                >
                  {customFonts.length > 0 && (
                    <optgroup label="Custom Uploaded Fonts">
                      {customFonts.map((cf) => (
                        <option key={cf.id} value={cf.id}>
                          {cf.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Standard Press PDF Fonts">
                    {STANDARD_FONTS.map((sf) => (
                      <option key={sf.key} value={sf.key}>
                        {sf.label}
                      </option>
                    ))}
                  </optgroup>
                </select>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="text-[10px] text-slate-500">Size (pt)</span>
                    <input
                      type="number"
                      min={4}
                      max={200}
                      step={0.5}
                      value={selected.fontSizePt}
                      onChange={(e) =>
                        onUpdateField(selected.id, {
                          fontSizePt: Math.max(4, Number(e.target.value) || 4),
                        })
                      }
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-500">Line H.</span>
                    <input
                      type="number"
                      min={0.8}
                      max={3}
                      step={0.05}
                      value={selected.lineHeight}
                      onChange={(e) =>
                        onUpdateField(selected.id, {
                          lineHeight: Math.max(0.8, Number(e.target.value) || 1.2),
                        })
                      }
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <div>
                    <span className="text-[10px] text-slate-500">Align</span>
                    <div className="mt-0.5 flex overflow-hidden rounded-lg border border-slate-200">
                      {(['left', 'center', 'right'] as const).map((a) => {
                        const Icon = a === 'left' ? AlignLeft : a === 'center' ? AlignCenter : AlignRight;
                        return (
                          <button
                            key={a}
                            type="button"
                            onClick={() => onUpdateField(selected.id, { align: a })}
                            className={`flex flex-1 items-center justify-center py-1 ${
                              selected.align === a
                                ? 'bg-indigo-600 text-white'
                                : 'bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* QR / Barcode specific options */}
            {selected.type === 'qrcode' && (
              <div className="border-t border-slate-100 pt-3">
                <span className="text-[10px] font-bold uppercase text-slate-500">QR Error Correction</span>
                <div className="mt-1.5 grid grid-cols-4 gap-1">
                  {(['L', 'M', 'Q', 'H'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => onUpdateField(selected.id, { qrErrorCorrection: lvl })}
                      className={`rounded-md py-1 text-xs font-bold ${
                        (selected.qrErrorCorrection ?? 'M') === lvl
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selected.type === 'barcode128' && (
              <div className="border-t border-slate-100 pt-3">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={selected.barcodeShowText !== false}
                    onChange={(e) =>
                      onUpdateField(selected.id, { barcodeShowText: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                  />
                  <span>Show human-readable text below bars</span>
                </label>
              </div>
            )}

            {/* True CMYK Color Picker */}
            <div className="border-t border-slate-100 pt-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase text-slate-500">True CMYK Ink Color (%)</span>
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-4 w-4 rounded border border-slate-300 shadow-inner"
                    style={{ backgroundColor: cmykToPreviewCss(selected.color) }}
                  />
                  <span className="font-mono text-[10px] text-slate-500">
                    {selected.color.c}/{selected.color.m}/{selected.color.y}/{selected.color.k}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {(['c', 'm', 'y', 'k'] as const).map((channel) => (
                  <label key={channel} className="block">
                    <span className="text-[10px] font-bold uppercase text-slate-500">{channel}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={selected.color[channel]}
                      onChange={(e) =>
                        onUpdateField(selected.id, {
                          color: {
                            ...selected.color,
                            [channel]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                          },
                        })
                      }
                      className="mt-0.5 w-full rounded-md border border-slate-200 px-1.5 py-1 font-mono text-xs"
                    />
                  </label>
                ))}
              </div>

              <div className="mt-2 flex flex-wrap gap-1">
                {CMYK_SWATCHES.map((sw) => (
                  <button
                    key={sw.label}
                    type="button"
                    onClick={() => onUpdateField(selected.id, { color: { ...sw.color } })}
                    className="flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-slate-300"
                      style={{ backgroundColor: cmykToPreviewCss(sw.color) }}
                    />
                    {sw.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
