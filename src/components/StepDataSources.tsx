import React, { useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Hash,
  Plus,
  Trash2,
  ArrowRight,
  ArrowLeft,
  X,
} from 'lucide-react';
import type { NumberingRule, SpreadsheetData } from '../types/vdp';
import {
  createDefaultNumberingRule,
  formatSequentialValue,
  getTotalRecordCount,
} from '../lib/dataSources';

interface StepDataSourcesProps {
  spreadsheet: SpreadsheetData | null;
  numberingRules: NumberingRule[];
  onUploadSpreadsheet: (file: File) => void;
  onClearSpreadsheet: () => void;
  onLoadSampleSpreadsheet: () => void;
  onChangeNumberingRules: (rules: NumberingRule[]) => void;
  onBack: () => void;
  onNext: () => void;
  error: string | null;
}

export const StepDataSources: React.FC<StepDataSourcesProps> = ({
  spreadsheet,
  numberingRules,
  onUploadSpreadsheet,
  onClearSpreadsheet,
  onLoadSampleSpreadsheet,
  onChangeNumberingRules,
  onBack,
  onNext,
  error,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const totalRecords = getTotalRecordCount(spreadsheet, numberingRules);

  const handleAddRule = () => {
    onChangeNumberingRules([...numberingRules, createDefaultNumberingRule(numberingRules.length)]);
  };

  const updateRule = (id: string, patch: Partial<NumberingRule>) => {
    onChangeNumberingRules(
      numberingRules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );
  };

  const removeRule = (id: string) => {
    onChangeNumberingRules(numberingRules.filter((r) => r.id !== id));
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--text)]">
            Data sources & sequential numbering
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Import a spreadsheet (.csv, .xlsx, .xls), configure standalone counters, or combine both.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Base PDF
          </button>
          <button
            type="button"
            onClick={onNext}
            className="flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
          >
            Place Fields & Preview
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Record count summary strip */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold text-[var(--text-secondary)]">Total output records</span>
          <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-sm font-bold tabular-nums text-[var(--accent-text)]">
            {totalRecords.toLocaleString()}
          </span>
          {spreadsheet && numberingRules.length > 0 && (
            <span className="text-[var(--text-muted)]">
              Spreadsheet rows + {numberingRules.length} sequential counter{numberingRules.length > 1 ? 's' : ''}
            </span>
          )}
        </div>
        {totalRecords === 0 && (
          <span className="text-xs font-medium text-[var(--warning-text)]">
            Upload a spreadsheet or add a numbering rule to generate records.
          </span>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs font-medium text-[var(--danger)]"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Spreadsheet Import */}
        <section className="lg:col-span-7">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[var(--text)]">
                  Spreadsheet (.csv, .xlsx, .xls)
                </h2>
              </div>
              {!spreadsheet ? (
                <button
                  type="button"
                  onClick={onLoadSampleSpreadsheet}
                  className="min-h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
                >
                  Load sample CSV
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClearSpreadsheet}
                  className="flex min-h-7 items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-semibold text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </button>
              )}
            </div>

            {!spreadsheet ? (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  className="hidden"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadSpreadsheet(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) onUploadSpreadsheet(file);
                  }}
                  onClick={() => fileRef.current?.click()}
                  className={`flex w-full cursor-pointer flex-col items-center rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors ${
                    dragging
                      ? 'border-[var(--success)] bg-[var(--success-soft)]'
                      : 'border-[var(--border)] bg-[var(--surface-subtle)] hover:border-[var(--success)]'
                  }`}
                >
                  <FileSpreadsheet className="h-6 w-6 text-[var(--success)]" aria-hidden="true" />
                  <span className="mt-2.5 text-xs font-semibold text-[var(--text)]">
                    Drop .csv, .xlsx, or .xls file here, or click to browse
                  </span>
                  <span className="mt-1 text-xs text-[var(--text-muted)]">
                    First row defines column names for {'{{Placeholder}}'} merge fields
                  </span>
                </button>
              </>
            ) : (
              <div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--success-border)] bg-[var(--success-soft)] px-3 py-2 text-xs">
                  <span className="font-semibold text-[var(--text)]">{spreadsheet.fileName}</span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[var(--success)]">
                    {spreadsheet.rows.length.toLocaleString()} rows · {spreadsheet.columns.length} columns
                  </span>
                </div>

                {/* Column chips */}
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {spreadsheet.columns.map((col) => (
                    <span
                      key={col}
                      className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-xs text-[var(--text-secondary)]"
                    >
                      {`{{${col}}}`}
                    </span>
                  ))}
                </div>

                {/* Preview Table */}
                <div className="max-h-80 overflow-auto rounded-md border border-[var(--border)]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-[var(--surface-subtle)] text-xs font-semibold text-[var(--text-secondary)]">
                      <tr>
                        <th className="border-b border-[var(--border)] px-2.5 py-1.5 font-mono text-[var(--text-muted)]">
                          #
                        </th>
                        {spreadsheet.columns.map((col) => (
                          <th key={col} className="whitespace-nowrap border-b border-[var(--border)] px-2.5 py-1.5">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {spreadsheet.rows.slice(0, 50).map((row, idx) => (
                        <tr key={idx} className="hover:bg-[var(--surface-subtle)]">
                          <td className="px-2.5 py-1.5 font-mono tabular-nums text-[var(--text-muted)]">
                            {idx + 1}
                          </td>
                          {spreadsheet.columns.map((col) => (
                            <td
                              key={col}
                              title={row[col] || undefined}
                              className="max-w-[180px] truncate px-2.5 py-1.5 text-[var(--text)]"
                            >
                              {row[col] || <span className="text-[var(--text-muted)]">—</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {spreadsheet.rows.length > 50 && (
                  <p className="mt-1.5 text-right font-mono text-xs tabular-nums text-[var(--text-muted)]">
                    Showing first 50 of {spreadsheet.rows.length.toLocaleString()} rows
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Sequential Numbering Rules */}
        <section className="lg:col-span-5">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Hash className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[var(--text)]">Sequential numbering</h2>
              </div>
              <button
                type="button"
                onClick={handleAddRule}
                className="flex min-h-8 items-center gap-1 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add counter
              </button>
            </div>

            {numberingRules.length === 0 ? (
              <div className="rounded-md border border-dashed border-[var(--border)] bg-[var(--surface-subtle)] p-6 text-center">
                <p className="text-xs font-medium text-[var(--text-secondary)]">
                  No numbering rules configured.
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Add independent counters for tickets, vouchers, or paired stubs.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {numberingRules.map((rule) => {
                  const previewCount =
                    spreadsheet && spreadsheet.rows.length > 0
                      ? spreadsheet.rows.length
                      : Math.max(1, rule.count);
                  const firstVal = formatSequentialValue(rule, 0);
                  const lastVal = formatSequentialValue(rule, Math.max(0, previewCount - 1));
                  const endNum = rule.start + (Math.max(1, rule.count) - 1) * rule.step;
                  const keyInputId = `rule-key-${rule.id}`;

                  return (
                    <div
                      key={rule.id}
                      className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5"
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <label
                            htmlFor={keyInputId}
                            className="text-xs font-medium text-[var(--text-secondary)]"
                          >
                            Placeholder
                          </label>
                          <input
                            id={keyInputId}
                            type="text"
                            value={rule.key}
                            onChange={(e) =>
                              updateRule(rule.id, { key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') })
                            }
                            className="min-h-7 w-28 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs font-bold text-[var(--accent-text)]"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeRule(rule.id)}
                          aria-label={`Delete numbering rule ${rule.key}`}
                          title="Delete rule"
                          className="flex min-h-7 min-w-7 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <label className="block">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">Prefix</span>
                          <input
                            type="text"
                            value={rule.prefix}
                            onChange={(e) => updateRule(rule.id, { prefix: e.target.value })}
                            placeholder="No. "
                            className="mt-1 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">Start #</span>
                          <input
                            type="number"
                            value={rule.start}
                            onChange={(e) => updateRule(rule.id, { start: Number(e.target.value) || 0 })}
                            className="mt-1 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">Step</span>
                          <input
                            type="number"
                            value={rule.step}
                            onChange={(e) => updateRule(rule.id, { step: Number(e.target.value) || 1 })}
                            className="mt-1 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">Zero-pad</span>
                          <input
                            type="number"
                            min={0}
                            max={12}
                            value={rule.padLength}
                            onChange={(e) =>
                              updateRule(rule.id, {
                                padLength: Math.max(0, Math.min(12, Number(e.target.value) || 0)),
                              })
                            }
                            className="mt-1 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)]"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">
                            {spreadsheet ? 'Count (sheet)' : 'Count'}
                          </span>
                          <input
                            type="number"
                            min={1}
                            disabled={Boolean(spreadsheet && spreadsheet.rows.length > 0)}
                            value={spreadsheet && spreadsheet.rows.length > 0 ? spreadsheet.rows.length : rule.count}
                            onChange={(e) =>
                              updateRule(rule.id, { count: Math.max(1, Number(e.target.value) || 1) })
                            }
                            className="mt-1 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs tabular-nums text-[var(--text)] disabled:opacity-60"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">Suffix</span>
                          <input
                            type="text"
                            value={rule.suffix}
                            onChange={(e) => updateRule(rule.id, { suffix: e.target.value })}
                            placeholder="/2026"
                            className="mt-1 min-h-7 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
                          />
                        </label>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--surface)] px-2.5 py-1.5 text-xs">
                        <span className="font-mono font-semibold tabular-nums text-[var(--text)]">
                          {firstVal} <span className="text-[var(--text-muted)]">→</span> {lastVal}
                        </span>
                        {!spreadsheet && (
                          <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                            End #: {endNum}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
