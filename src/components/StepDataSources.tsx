import React, { useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Hash,
  Plus,
  Trash2,
  ArrowRight,
  ArrowLeft,
  Sparkles,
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
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">2. Data Sources & Sequential Numbering</h1>
          <p className="mt-1 text-sm text-slate-500">
            Import a spreadsheet (.csv, .xlsx, .xls), configure standalone sequential numbering, or combine both.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Base PDF
          </button>
          <button
            type="button"
            onClick={onNext}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
          >
            Place Fields & Preview
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Record count summary bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-semibold text-slate-500">Total Output Records:</span>
          <span className="rounded-full bg-indigo-50 px-3 py-0.5 font-mono text-sm font-bold text-indigo-700">
            {totalRecords.toLocaleString()}
          </span>
          {spreadsheet && numberingRules.length > 0 && (
            <span className="text-slate-500">
              (Spreadsheet rows + {numberingRules.length} sequential numbering field{numberingRules.length > 1 ? 's' : ''})
            </span>
          )}
        </div>
        {totalRecords === 0 && (
          <span className="text-xs font-medium text-amber-600">
            Upload a spreadsheet or add a sequential numbering rule to generate records.
          </span>
        )}
      </div>

      {error && (
        <div className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Spreadsheet Import */}
        <section className="lg:col-span-7">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-slate-900">Spreadsheet Data (.csv, .xlsx, .xls)</h2>
              </div>
              {!spreadsheet ? (
                <button
                  type="button"
                  onClick={onLoadSampleSpreadsheet}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <Sparkles className="h-3 w-3 text-indigo-500" />
                  Load Sample CSV
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClearSpreadsheet}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50"
                >
                  <X className="h-3 w-3" />
                  Remove
                </button>
              )}
            </div>

            {!spreadsheet ? (
              <div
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
                className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition-all ${
                  dragging
                    ? 'border-emerald-500 bg-emerald-50/50'
                    : 'border-slate-200 bg-slate-50/50 hover:border-emerald-400'
                }`}
              >
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadSpreadsheet(file);
                    e.target.value = '';
                  }}
                />
                <FileSpreadsheet className="mx-auto h-8 w-8 text-emerald-600" />
                <p className="mt-2 text-xs font-semibold text-slate-700">
                  Drop .csv, .xlsx, or .xls file here, or click to browse
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  First row is used as column names for {'{{Placeholder}}'} merge fields
                </p>
              </div>
            ) : (
              <div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50/70 px-3 py-2 text-xs">
                  <span className="font-semibold text-emerald-900">{spreadsheet.fileName}</span>
                  <span className="font-mono text-[11px] font-semibold text-emerald-700">
                    {spreadsheet.rows.length.toLocaleString()} rows · {spreadsheet.columns.length} columns
                  </span>
                </div>

                {/* Column chips */}
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {spreadsheet.columns.map((col) => (
                    <span
                      key={col}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                    >
                      {`{{${col}}}`}
                    </span>
                  ))}
                </div>

                {/* Preview Table */}
                <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-slate-100 text-[11px] font-semibold text-slate-600">
                      <tr>
                        <th className="border-b border-slate-200 px-2.5 py-1.5 text-slate-400">#</th>
                        {spreadsheet.columns.map((col) => (
                          <th key={col} className="whitespace-nowrap border-b border-slate-200 px-2.5 py-1.5">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {spreadsheet.rows.slice(0, 50).map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-400">{idx + 1}</td>
                          {spreadsheet.columns.map((col) => (
                            <td key={col} className="max-w-[180px] truncate px-2.5 py-1.5 text-slate-700">
                              {row[col] || <span className="text-slate-300">—</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {spreadsheet.rows.length > 50 && (
                  <p className="mt-1.5 text-right text-[11px] text-slate-400">
                    Showing first 50 of {spreadsheet.rows.length.toLocaleString()} rows
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Sequential Numbering Rules */}
        <section className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Hash className="h-4 w-4 text-indigo-600" />
                <h2 className="text-sm font-bold text-slate-900">Sequential Numbering</h2>
              </div>
              <button
                type="button"
                onClick={handleAddRule}
                className="flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Numbering Field
              </button>
            </div>

            {numberingRules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-6 text-center">
                <p className="text-xs font-medium text-slate-600">
                  No numbering rules configured.
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  Add one or more independent counters (e.g. for raffle tickets, vouchers, or stub + main ticket).
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {numberingRules.map((rule) => {
                  const previewCount = spreadsheet && spreadsheet.rows.length > 0
                    ? spreadsheet.rows.length
                    : Math.max(1, rule.count);
                  const firstVal = formatSequentialValue(rule, 0);
                  const lastVal = formatSequentialValue(rule, Math.max(0, previewCount - 1));
                  const endNum = rule.start + (Math.max(1, rule.count) - 1) * rule.step;

                  return (
                    <div key={rule.id} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-slate-500">Placeholder:</span>
                          <input
                            type="text"
                            value={rule.key}
                            onChange={(e) =>
                              updateRule(rule.id, { key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') })
                            }
                            className="w-28 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-xs font-bold text-indigo-700 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeRule(rule.id)}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Delete rule"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <label className="block">
                          <span className="text-[10px] font-semibold text-slate-500">Prefix</span>
                          <input
                            type="text"
                            value={rule.prefix}
                            onChange={(e) => updateRule(rule.id, { prefix: e.target.value })}
                            placeholder="No. "
                            className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] font-semibold text-slate-500">Start #</span>
                          <input
                            type="number"
                            value={rule.start}
                            onChange={(e) => updateRule(rule.id, { start: Number(e.target.value) || 0 })}
                            className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] font-semibold text-slate-500">Step</span>
                          <input
                            type="number"
                            value={rule.step}
                            onChange={(e) => updateRule(rule.id, { step: Number(e.target.value) || 1 })}
                            className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] font-semibold text-slate-500">Zero-Pad Digits</span>
                          <input
                            type="number"
                            min={0}
                            max={12}
                            value={rule.padLength}
                            onChange={(e) =>
                              updateRule(rule.id, { padLength: Math.max(0, Math.min(12, Number(e.target.value) || 0)) })
                            }
                            className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] font-semibold text-slate-500">
                            {spreadsheet ? 'Count (by sheet)' : 'Count'}
                          </span>
                          <input
                            type="number"
                            min={1}
                            disabled={Boolean(spreadsheet && spreadsheet.rows.length > 0)}
                            value={spreadsheet && spreadsheet.rows.length > 0 ? spreadsheet.rows.length : rule.count}
                            onChange={(e) =>
                              updateRule(rule.id, { count: Math.max(1, Number(e.target.value) || 1) })
                            }
                            className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs disabled:bg-slate-100 disabled:text-slate-400 focus:border-indigo-500 focus:outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] font-semibold text-slate-500">Suffix</span>
                          <input
                            type="text"
                            value={rule.suffix}
                            onChange={(e) => updateRule(rule.id, { suffix: e.target.value })}
                            placeholder="/2026"
                            className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                          />
                        </label>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 text-[11px]">
                        <span className="font-mono font-semibold text-slate-700">
                          {firstVal} <span className="text-slate-400">→</span> {lastVal}
                        </span>
                        {!spreadsheet && (
                          <span className="text-[10px] text-slate-400">End #: {endNum}</span>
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
