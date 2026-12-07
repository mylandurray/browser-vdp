import React, { useRef, useState } from 'react';
import {
  FileText,
  Database,
  LayoutTemplate,
  Printer,
  Bookmark,
  Download,
  Upload,
  Trash2,
  Check,
  ChevronDown,
} from 'lucide-react';
import type { VdpPreset, WorkflowStep } from '../types/vdp';

interface StepNavProps {
  currentStep: WorkflowStep;
  onStepChange: (step: WorkflowStep) => void;
  hasBasePdf: boolean;
  recordCount: number;
  fieldCount: number;
  recentPresets: VdpPreset[];
  onSavePreset: (name: string, downloadJson: boolean) => void;
  onImportPresetFile: (file: File) => void;
  onApplyPreset: (preset: VdpPreset) => void;
  onDeleteRecentPreset: (id: string) => void;
}

const STEPS: { step: WorkflowStep; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { step: 1, label: 'Base PDF', icon: FileText },
  { step: 2, label: 'Data / Numbering', icon: Database },
  { step: 3, label: 'Place Fields & Preview', icon: LayoutTemplate },
  { step: 4, label: 'Export', icon: Printer },
];

export const StepNav: React.FC<StepNavProps> = ({
  currentStep,
  onStepChange,
  hasBasePdf,
  recordCount,
  fieldCount,
  recentPresets,
  onSavePreset,
  onImportPresetFile,
  onApplyPreset,
  onDeleteRecentPreset,
}) => {
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isStepComplete = (step: WorkflowStep) => {
    if (step === 1) return hasBasePdf;
    if (step === 2) return recordCount > 0;
    if (step === 3) return hasBasePdf && fieldCount > 0;
    return false;
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1680px] items-center justify-between gap-4 px-4">
        {/* Brand */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
            <Printer className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-slate-900">PressFlow VDP</div>
            <div className="text-[10px] font-medium text-slate-500">Non-Destructive CMYK Print Engine</div>
          </div>
        </div>

        {/* Guided 4-Step Progress */}
        <nav className="flex items-center gap-1" aria-label="VDP Workflow Steps">
          {STEPS.map(({ step, label, icon: Icon }, idx) => {
            const active = currentStep === step;
            const complete = isStepComplete(step);
            const disabled = (step === 3 || step === 4) && !hasBasePdf;

            return (
              <React.Fragment key={step}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onStepChange(step)}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : disabled
                        ? 'cursor-not-allowed text-slate-300'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                      active
                        ? 'bg-white/20 text-white'
                        : complete
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {complete && !active ? <Check className="h-3 w-3" /> : step}
                  </span>
                  <Icon className="hidden h-3.5 w-3.5 sm:block" />
                  <span className="hidden md:inline">{label}</span>
                </button>
                {idx < STEPS.length - 1 && (
                  <div className="h-px w-3 bg-slate-200 sm:w-5" />
                )}
              </React.Fragment>
            );
          })}
        </nav>

        {/* Presets Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setPresetMenuOpen((o) => !o)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
          >
            <Bookmark className="h-3.5 w-3.5 text-indigo-600" />
            <span>Presets</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          </button>

          {presetMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setPresetMenuOpen(false)}
              />
              <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
                <div className="mb-2 text-xs font-bold text-slate-800">Save Current Job as Preset</div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="e.g. A6 Event Tickets"
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onSavePreset(presetName || 'VDP Job Preset', false);
                      setPresetName('');
                    }}
                    className="flex-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Save to Browser
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSavePreset(presetName || 'VDP Job Preset', true);
                      setPresetName('');
                    }}
                    className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    .JSON
                  </button>
                </div>

                <div className="my-3 border-t border-slate-100" />

                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">Load Preset</span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    <Upload className="h-3 w-3" />
                    Import .JSON
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        onImportPresetFile(file);
                        setPresetMenuOpen(false);
                      }
                      e.target.value = '';
                    }}
                  />
                </div>

                {recentPresets.length === 0 ? (
                  <p className="py-3 text-center text-[11px] text-slate-400">
                    No saved presets yet. Save a job layout to reuse it on future runs.
                  </p>
                ) : (
                  <div className="max-h-52 space-y-1 overflow-y-auto">
                    {recentPresets.map((preset) => (
                      <div
                        key={preset.id}
                        className="group flex items-center justify-between rounded-lg border border-slate-100 px-2.5 py-1.5 hover:border-indigo-200 hover:bg-indigo-50/40"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onApplyPreset(preset);
                            setPresetMenuOpen(false);
                          }}
                          className="flex-1 text-left"
                        >
                          <div className="text-xs font-semibold text-slate-800">{preset.name}</div>
                          <div className="text-[10px] text-slate-400">
                            {preset.fields.length} field{preset.fields.length === 1 ? '' : 's'} ·{' '}
                            {preset.numberingRules.length} seq ·{' '}
                            {new Date(preset.savedAt).toLocaleDateString()}
                          </div>
                        </button>
                        <button
                          type="button"
                          title="Delete preset"
                          onClick={() => onDeleteRecentPreset(preset.id)}
                          className="rounded p-1 text-slate-300 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
};
