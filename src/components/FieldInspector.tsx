import React, { useRef } from 'react';
import {
  Copy,
  Trash2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  Upload,
  AlertTriangle,
  Type,
  QrCode,
  Barcode,
  Plus,
  Sparkles,
} from 'lucide-react';
import {
  STANDARD_FONTS,
  type CmykColor,
  type ConditionalOperator,
  type ConditionalRule,
  type CustomFontAsset,
  type VdpField,
  type VerticalAlign,
} from '../types/vdp';
import { cmykToPreviewCss, roundMm } from '../lib/coordinates';
import { evaluateConditionalRule } from '../lib/templateEngine';

interface FieldInspectorProps {
  fields: VdpField[];
  selectedFieldId: string | null;
  pageCount: number;
  currentPageIndex: number;
  placeholders: { key: string; source: 'spreadsheet' | 'numbering' }[];
  missingPlaceholders: { fieldId: string; fieldName: string; missingKeys: string[] }[];
  overflowFieldIds: Set<string>;
  fittedFontSizes: Map<string, number>;
  activeRecord: Record<string, string>;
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

const OPERATOR_LABELS: { value: ConditionalOperator; label: string; needsValue: boolean }[] = [
  { value: 'equals', label: 'equals', needsValue: true },
  { value: 'not_equals', label: 'does not equal', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'starts_with', label: 'starts with', needsValue: true },
  { value: 'ends_with', label: 'ends with', needsValue: true },
  { value: 'is_empty', label: 'is empty', needsValue: false },
  { value: 'is_not_empty', label: 'is not empty', needsValue: false },
  { value: 'greater_than', label: '> (number)', needsValue: true },
  { value: 'less_than', label: '< (number)', needsValue: true },
];

export const FieldInspector: React.FC<FieldInspectorProps> = ({
  fields,
  selectedFieldId,
  pageCount,
  currentPageIndex,
  placeholders,
  missingPlaceholders,
  overflowFieldIds,
  fittedFontSizes,
  activeRecord,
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

  const addConditionalRule = () => {
    if (!selected) return;
    const defaultCol = placeholders[0]?.key ?? '';
    const newRule: ConditionalRule = {
      id: crypto.randomUUID(),
      column: defaultCol,
      operator: 'equals',
      value: '',
      caseInsensitive: true,
      color: { c: 0, m: 100, y: 100, k: 0 },
      hideField: false,
    };
    onUpdateField(selected.id, {
      conditionalRules: [...(selected.conditionalRules ?? []), newRule],
    });
  };

  const updateConditionalRule = (ruleId: string, patch: Partial<ConditionalRule>) => {
    if (!selected) return;
    onUpdateField(selected.id, {
      conditionalRules: (selected.conditionalRules ?? []).map((r) =>
        r.id === ruleId ? { ...r, ...patch } : r,
      ),
    });
  };

  const removeConditionalRule = (ruleId: string) => {
    if (!selected) return;
    onUpdateField(selected.id, {
      conditionalRules: (selected.conditionalRules ?? []).filter((r) => r.id !== ruleId),
    });
  };

  const fittedPt = selected ? fittedFontSizes.get(selected.id) : undefined;

  return (
    <aside
      aria-label="Field inspector"
      className="flex w-full flex-col border-t border-[var(--border)] bg-[var(--surface)] lg:h-full lg:w-84 lg:shrink-0 lg:border-t-0 lg:border-l"
    >
      {/* Missing column warning banner */}
      {missingPlaceholders.length > 0 && (
        <div
          role="alert"
          className="border-b border-[var(--warning-border)] bg-[var(--warning-soft)] p-3 text-xs text-[var(--warning-text)]"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Missing data columns detected
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {missingPlaceholders.map((m) => (
              <li key={m.fieldId}>
                <button
                  type="button"
                  onClick={() => onSelectField(m.fieldId)}
                  className="font-semibold underline hover:opacity-80"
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
      <div className="border-b border-[var(--border)] p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[var(--text)]">
            Page {currentPageIndex + 1} fields{' '}
            <span className="font-mono tabular-nums text-[var(--text-muted)]">({pageFields.length})</span>
          </h2>
        </div>
        {pageFields.length === 0 ? (
          <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-center text-xs text-[var(--text-muted)]">
            Use + Text, + QR, or + Code 128 above to place a variable field.
          </p>
        ) : (
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {pageFields.map((f) => {
              const isSel = f.id === selectedFieldId;
              const isOver = overflowFieldIds.has(f.id);
              const Icon = f.type === 'qrcode' ? QrCode : f.type === 'barcode128' ? Barcode : Type;
              return (
                <div
                  key={f.id}
                  className={`flex items-center justify-between gap-1 rounded-md px-1.5 py-0.5 text-xs transition-colors ${
                    isSel
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)] ring-1 ring-[var(--accent-border)]'
                      : 'text-[var(--text)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectField(f.id)}
                    aria-pressed={isSel}
                    className="flex min-h-7 min-w-0 flex-1 items-center gap-1.5 rounded px-1 text-left"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    <span className="truncate">{f.name}</span>
                    {isOver && (
                      <span
                        title="Text overflows bounding box"
                        className="shrink-0 rounded bg-[var(--danger-soft)] px-1 py-0.5 font-mono text-[10px] font-bold text-[var(--danger)]"
                      >
                        Overflow
                      </span>
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={`Duplicate ${f.name}`}
                      title="Duplicate field"
                      onClick={() => onDuplicateField(f.id)}
                      className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--accent)]"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${f.name}`}
                      title="Delete field"
                      onClick={() => onDeleteField(f.id)}
                      className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            Select a field on the canvas or list to edit its template, geometry (mm), typography, conditional rules, and CMYK ink.
          </div>
        ) : (
          <div className="space-y-4">
            {/* Name + Page */}
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-2 block">
                <span className="text-xs font-medium text-[var(--text-secondary)]">Field name</span>
                <input
                  type="text"
                  value={selected.name}
                  onChange={(e) => onUpdateField(selected.id, { name: e.target.value })}
                  className="mt-1 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs font-medium text-[var(--text)]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[var(--text-secondary)]">Page</span>
                <select
                  value={selected.pageIndex}
                  onChange={(e) => onUpdateField(selected.id, { pageIndex: Number(e.target.value) })}
                  className="mt-1 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)]"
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
              <label
                htmlFor="field-template-textarea"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                {selected.type === 'text' ? 'Template content' : 'Encoded value template'}
              </label>
              <textarea
                id="field-template-textarea"
                ref={templateRef}
                rows={selected.type === 'text' ? 3 : 2}
                value={selected.template}
                onChange={(e) => onUpdateField(selected.id, { template: e.target.value })}
                placeholder="{{FirstName}} {{LastName}}"
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]"
              />
              {placeholders.length > 0 && (
                <div className="mt-2">
                  <span className="text-xs text-[var(--text-muted)]">Insert placeholder:</span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {placeholders.map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => insertPlaceholder(p.key)}
                        className={`min-h-6 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                          p.source === 'numbering'
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:opacity-85'
                            : 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success)] hover:opacity-85'
                        }`}
                      >
                        {`{{${p.key}}}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selected.type === 'text' && (
                <label className="mt-2.5 flex min-h-7 cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={selected.suppressBlankLines}
                    onChange={(e) =>
                      onUpdateField(selected.id, { suppressBlankLines: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-[var(--border)]"
                  />
                  <span>Suppress blank lines (address blocks)</span>
                </label>
              )}
            </div>

            {/* Position & Size in mm */}
            <div className="border-t border-[var(--border-subtle)] pt-3">
              <h3 className="text-xs font-semibold text-[var(--text)]">Geometry (mm)</h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)]">X (mm)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={roundMm(selected.xMm, 2)}
                    onChange={(e) => onUpdateField(selected.id, { xMm: Number(e.target.value) || 0 })}
                    className="mt-0.5 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)]">Y (mm)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={roundMm(selected.yMm, 2)}
                    onChange={(e) => onUpdateField(selected.id, { yMm: Number(e.target.value) || 0 })}
                    className="mt-0.5 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)]">Width (mm)</span>
                  <input
                    type="number"
                    min={4}
                    step={0.5}
                    value={roundMm(selected.widthMm, 2)}
                    onChange={(e) =>
                      onUpdateField(selected.id, { widthMm: Math.max(4, Number(e.target.value) || 4) })
                    }
                    className="mt-0.5 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)]">Height (mm)</span>
                  <input
                    type="number"
                    min={4}
                    step={0.5}
                    value={roundMm(selected.heightMm, 2)}
                    onChange={(e) =>
                      onUpdateField(selected.id, { heightMm: Math.max(4, Number(e.target.value) || 4) })
                    }
                    className="mt-0.5 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                  />
                </label>
              </div>

              {/* Rotation */}
              <div className="mt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="field-rotation-input" className="text-xs text-[var(--text-muted)]">
                    Rotation (°)
                  </label>
                  <div className="flex gap-1">
                    {[0, 90, 180, 270].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => onUpdateField(selected.id, { rotation: deg })}
                        aria-pressed={Math.round(selected.rotation) % 360 === deg}
                        className={`min-h-6 min-w-7 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                          Math.round(selected.rotation) % 360 === deg
                            ? 'bg-[var(--accent)] text-white'
                            : 'border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="field-rotation-input"
                  type="number"
                  step={1}
                  value={Math.round(selected.rotation * 10) / 10}
                  onChange={(e) =>
                    onUpdateField(selected.id, {
                      rotation: ((Number(e.target.value) || 0) % 360 + 360) % 360,
                    })
                  }
                  className="mt-1 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                />
              </div>
            </div>

            {/* Typography (for text fields) */}
            {selected.type === 'text' && (
              <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="field-font-select" className="text-xs font-semibold text-[var(--text)]">
                    Typography
                  </label>
                  <button
                    type="button"
                    onClick={() => fontInputRef.current?.click()}
                    className="flex min-h-6 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  >
                    <Upload className="h-3 w-3" aria-hidden="true" />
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
                  id="field-font-select"
                  value={selected.fontId}
                  onChange={(e) => onUpdateField(selected.id, { fontId: e.target.value })}
                  className="min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)]"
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

                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-xs text-[var(--text-muted)]">
                      {selected.fitToBox ? 'Max size (pt)' : 'Size (pt)'}
                    </span>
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
                      className="mt-0.5 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--text-muted)]">Line height</span>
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
                      className="mt-0.5 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                    />
                  </label>
                </div>

                {/* Horizontal & Vertical Alignment */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-xs text-[var(--text-muted)]">Horizontal align</span>
                    <div
                      role="group"
                      aria-label="Horizontal text alignment"
                      className="mt-0.5 flex overflow-hidden rounded-md border border-[var(--border)]"
                    >
                      {(['left', 'center', 'right'] as const).map((a) => {
                        const Icon = a === 'left' ? AlignLeft : a === 'center' ? AlignCenter : AlignRight;
                        const label = a === 'left' ? 'Align left' : a === 'center' ? 'Align center' : 'Align right';
                        return (
                          <button
                            key={a}
                            type="button"
                            aria-label={label}
                            title={label}
                            aria-pressed={selected.align === a}
                            onClick={() => onUpdateField(selected.id, { align: a })}
                            className={`flex min-h-7 flex-1 items-center justify-center transition-colors ${
                              selected.align === a
                                ? 'bg-[var(--accent)] text-white'
                                : 'bg-[var(--bg)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs text-[var(--text-muted)]">Vertical align</span>
                    <div
                      role="group"
                      aria-label="Vertical text alignment"
                      className="mt-0.5 flex overflow-hidden rounded-md border border-[var(--border)]"
                    >
                      {(['top', 'middle', 'bottom'] as VerticalAlign[]).map((va) => {
                        const Icon =
                          va === 'top'
                            ? AlignVerticalJustifyStart
                            : va === 'middle'
                              ? AlignVerticalJustifyCenter
                              : AlignVerticalJustifyEnd;
                        const label =
                          va === 'top' ? 'Align top' : va === 'middle' ? 'Align middle' : 'Align bottom';
                        const isActive = (selected.verticalAlign ?? 'top') === va;
                        return (
                          <button
                            key={va}
                            type="button"
                            aria-label={label}
                            title={label}
                            aria-pressed={isActive}
                            onClick={() => onUpdateField(selected.id, { verticalAlign: va })}
                            className={`flex min-h-7 flex-1 items-center justify-center transition-colors ${
                              isActive
                                ? 'bg-[var(--accent)] text-white'
                                : 'bg-[var(--bg)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Fit to box (auto-shrink) */}
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text)]">
                      <input
                        type="checkbox"
                        checked={Boolean(selected.fitToBox)}
                        onChange={(e) =>
                          onUpdateField(selected.id, {
                            fitToBox: e.target.checked,
                            minFontSizePt: selected.minFontSizePt ?? 4,
                          })
                        }
                        className="h-4 w-4 rounded border-[var(--border)]"
                      />
                      <span>Fit to box (auto-shrink)</span>
                    </label>
                    {selected.fitToBox && fittedPt !== undefined && fittedPt < selected.fontSizePt && (
                      <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--accent-text)]">
                        {fittedPt.toFixed(1)} pt
                      </span>
                    )}
                  </div>
                  {selected.fitToBox && (
                    <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                      <span className="text-[var(--text-muted)]">Minimum size (pt)</span>
                      <input
                        type="number"
                        min={2}
                        max={selected.fontSizePt}
                        step={0.5}
                        value={selected.minFontSizePt ?? 4}
                        onChange={(e) =>
                          onUpdateField(selected.id, {
                            minFontSizePt: Math.max(2, Number(e.target.value) || 4),
                          })
                        }
                        className="min-h-6 w-16 rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-xs tabular-nums text-[var(--text)]"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* QR / Barcode specific options */}
            {selected.type === 'qrcode' && (
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <span className="text-xs font-semibold text-[var(--text)]">QR error correction</span>
                <div className="mt-1.5 grid grid-cols-4 gap-1" role="group" aria-label="QR error correction level">
                  {(['L', 'M', 'Q', 'H'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      aria-pressed={(selected.qrErrorCorrection ?? 'M') === lvl}
                      onClick={() => onUpdateField(selected.id, { qrErrorCorrection: lvl })}
                      className={`min-h-7 rounded-md py-1 text-xs font-bold transition-colors ${
                        (selected.qrErrorCorrection ?? 'M') === lvl
                          ? 'bg-[var(--accent)] text-white'
                          : 'border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selected.type === 'barcode128' && (
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <label className="flex min-h-7 cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={selected.barcodeShowText !== false}
                    onChange={(e) =>
                      onUpdateField(selected.id, { barcodeShowText: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-[var(--border)]"
                  />
                  <span>Show human-readable text below bars</span>
                </label>
              </div>
            )}

            {/* True CMYK Color Picker */}
            <div className="border-t border-[var(--border-subtle)] pt-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[var(--text)]">Default CMYK ink (%)</h3>
                <div className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 rounded border border-[var(--border)] shadow-inner"
                    style={{ backgroundColor: cmykToPreviewCss(selected.color) }}
                  />
                  <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                    {selected.color.c}/{selected.color.m}/{selected.color.y}/{selected.color.k}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {(['c', 'm', 'y', 'k'] as const).map((channel) => (
                  <label key={channel} className="block">
                    <span className="font-mono text-xs font-semibold uppercase text-[var(--text-muted)]">
                      {channel}
                    </span>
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
                      className="mt-0.5 min-h-7 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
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
                    className="flex min-h-6 items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  >
                    {/* unslop-anything-ignore status-dot */}
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-sm border border-[var(--border)]"
                      style={{ backgroundColor: cmykToPreviewCss(sw.color) }}
                    />
                    {sw.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Conditional Rules */}
            <div className="border-t border-[var(--border-subtle)] pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-[var(--text)]">Conditional rules</h3>
                </div>
                <button
                  type="button"
                  onClick={addConditionalRule}
                  className="flex min-h-6 items-center gap-1 rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-text)] transition-colors hover:opacity-90"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Add rule
                </button>
              </div>

              {(selected.conditionalRules ?? []).length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Change ink colour or hide this field when a column matches a condition.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {(selected.conditionalRules ?? []).map((rule, idx) => {
                    const opMeta =
                      OPERATOR_LABELS.find((o) => o.value === rule.operator) ?? OPERATOR_LABELS[0];
                    const isMatched = evaluateConditionalRule(rule, activeRecord);
                    const ruleColor = rule.color ?? selected.color;

                    return (
                      <div
                        key={rule.id}
                        className={`rounded-md border p-2.5 text-xs ${
                          isMatched
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-[var(--text-secondary)]">
                              Rule {idx + 1}
                            </span>
                            {isMatched && (
                              <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-white">
                                Active
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-label={`Delete conditional rule ${idx + 1}`}
                            onClick={() => removeConditionalRule(rule.id)}
                            className="flex min-h-6 min-w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          <div className="grid grid-cols-2 gap-1.5">
                            <label className="block">
                              <span className="text-[11px] text-[var(--text-muted)]">If column</span>
                              {placeholders.length > 0 ? (
                                <select
                                  value={rule.column}
                                  onChange={(e) =>
                                    updateConditionalRule(rule.id, { column: e.target.value })
                                  }
                                  className="mt-0.5 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs text-[var(--text)]"
                                >
                                  <option value="">Select column…</option>
                                  {placeholders.map((p) => (
                                    <option key={p.key} value={p.key}>
                                      {p.key}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={rule.column}
                                  placeholder="Column name"
                                  onChange={(e) =>
                                    updateConditionalRule(rule.id, { column: e.target.value })
                                  }
                                  className="mt-0.5 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs text-[var(--text)]"
                                />
                              )}
                            </label>
                            <label className="block">
                              <span className="text-[11px] text-[var(--text-muted)]">Condition</span>
                              <select
                                value={rule.operator}
                                onChange={(e) =>
                                  updateConditionalRule(rule.id, {
                                    operator: e.target.value as ConditionalOperator,
                                  })
                                }
                                className="mt-0.5 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs text-[var(--text)]"
                              >
                                {OPERATOR_LABELS.map((op) => (
                                  <option key={op.value} value={op.value}>
                                    {op.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>

                          {opMeta.needsValue && (
                            <input
                              type="text"
                              value={rule.value}
                              placeholder="Match value (e.g. VIP)"
                              onChange={(e) =>
                                updateConditionalRule(rule.id, { value: e.target.value })
                              }
                              className="min-h-7 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-xs text-[var(--text)]"
                            />
                          )}

                          <label className="flex cursor-pointer items-center gap-1.5 pt-0.5 text-[11px] text-[var(--text-secondary)]">
                            <input
                              type="checkbox"
                              checked={Boolean(rule.hideField)}
                              onChange={(e) =>
                                updateConditionalRule(rule.id, { hideField: e.target.checked })
                              }
                              className="h-3.5 w-3.5 rounded border-[var(--border)]"
                            />
                            <span>Hide field when matched</span>
                          </label>

                          {!rule.hideField && (
                            <div className="pt-1">
                              <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                                <span>Then set CMYK ink</span>
                                <span
                                  aria-hidden="true"
                                  className="h-3.5 w-3.5 rounded border border-[var(--border)]"
                                  style={{ backgroundColor: cmykToPreviewCss(ruleColor) }}
                                />
                              </div>
                              <div className="grid grid-cols-4 gap-1">
                                {(['c', 'm', 'y', 'k'] as const).map((ch) => (
                                  <input
                                    key={ch}
                                    type="number"
                                    aria-label={`Rule ${idx + 1} ${ch.toUpperCase()}`}
                                    min={0}
                                    max={100}
                                    value={ruleColor[ch]}
                                    onChange={(e) =>
                                      updateConditionalRule(rule.id, {
                                        color: {
                                          ...ruleColor,
                                          [ch]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                        },
                                      })
                                    }
                                    className="min-h-6 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-1 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text)]"
                                  />
                                ))}
                              </div>
                              <div className="mt-1 flex flex-wrap gap-1">
                                {CMYK_SWATCHES.map((sw) => (
                                  <button
                                    key={sw.label}
                                    type="button"
                                    title={sw.label}
                                    onClick={() =>
                                      updateConditionalRule(rule.id, { color: { ...sw.color } })
                                    }
                                    className="flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="h-2 w-2 rounded-sm border border-[var(--border)]"
                                      style={{ backgroundColor: cmykToPreviewCss(sw.color) }}
                                    />
                                    {sw.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
