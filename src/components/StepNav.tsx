import React, { useEffect, useRef, useState } from 'react';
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
  Sun,
  Moon,
} from 'lucide-react';
import type { VdpPreset, WorkflowStep } from '../types/vdp';
import type { Theme } from '../lib/theme';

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
  theme: Theme;
  onToggleTheme: () => void;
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
  theme,
  onToggleTheme,
}) => {
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const popoverContainerRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);

  const isStepComplete = (step: WorkflowStep) => {
    if (step === 1) return hasBasePdf;
    if (step === 2) return recordCount > 0;
    if (step === 3) return hasBasePdf && fieldCount > 0;
    return false;
  };

  // Close Presets popover on Escape or outside click, returning focus on Escape
  useEffect(() => {
    if (!presetMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPresetMenuOpen(false);
        triggerBtnRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (popoverContainerRef.current && !popoverContainerRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [presetMenuOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1680px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-4">
        {/* Brand */}
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--accent)] text-white">
            <Printer className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-[var(--text)]">PressFlow</div>
            <div className="hidden text-[11px] font-medium text-[var(--text-muted)] sm:block">
              CMYK Variable Data Print
            </div>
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
                  aria-current={active ? 'step' : undefined}
                  aria-label={`${step}. ${label}`}
                  title={label}
                  className={`flex min-h-8 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold transition-colors lg:px-2.5 ${
                    active
                      ? 'bg-[var(--accent)] text-white'
                      : disabled
                        ? 'cursor-not-allowed text-[var(--text-muted)] opacity-60'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : complete
                          ? 'bg-[var(--success-soft)] text-[var(--success)]'
                          : 'bg-[var(--surface-subtle)] text-[var(--text-muted)]'
                    }`}
                  >
                    {complete && !active ? <Check className="h-3 w-3" aria-hidden="true" /> : step}
                  </span>
                  <Icon className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden="true" />
                  <span className="hidden whitespace-nowrap lg:inline">{label}</span>
                </button>
                {idx < STEPS.length - 1 && (
                  <div className="hidden h-px w-3 bg-[var(--border)] sm:block lg:w-4" aria-hidden="true" />
                )}
              </React.Fragment>
            );
          })}
        </nav>

        {/* Right Actions: Theme Toggle & Presets Popover */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-pressed={theme === 'dark'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="flex min-h-8 min-w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <div className="relative" ref={popoverContainerRef}>
          <button
            ref={triggerBtnRef}
            type="button"
            aria-expanded={presetMenuOpen}
            aria-haspopup="dialog"
            aria-controls="presets-popover"
            onClick={() => setPresetMenuOpen((o) => !o)}
            className="flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            <Bookmark className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span className="hidden sm:inline">Presets</span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
          </button>

          {presetMenuOpen && (
            <div
              id="presets-popover"
              role="dialog"
              aria-label="Job Presets"
              className="absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5 shadow-xl sm:w-80"
            >
              <label
                htmlFor="preset-name-input"
                className="mb-1.5 block text-xs font-semibold text-[var(--text)]"
              >
                Save current job as preset
              </label>
              <input
                id="preset-name-input"
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="e.g. A6 Event Tickets"
                className="min-h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]"
              />
              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onSavePreset(presetName || 'VDP Job Preset', false);
                    setPresetName('');
                  }}
                  className="min-h-8 flex-1 rounded-md bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                >
                  Save to Browser
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSavePreset(presetName || 'VDP Job Preset', true);
                    setPresetName('');
                  }}
                  className="flex min-h-8 items-center justify-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  .JSON
                </button>
              </div>

              <div className="my-3 border-t border-[var(--border-subtle)]" />

              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text)]">Saved presets</span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <Upload className="h-3 w-3" aria-hidden="true" />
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
                <p className="py-3 text-center text-xs text-[var(--text-muted)]">
                  No saved presets yet. Save a layout to reuse it on future runs.
                </p>
              ) : (
                <div className="max-h-52 space-y-1 overflow-y-auto">
                  {recentPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="flex items-center justify-between gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1.5 transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--surface-subtle)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onApplyPreset(preset);
                          setPresetMenuOpen(false);
                        }}
                        className="min-h-8 flex-1 text-left"
                      >
                        <div className="text-xs font-semibold text-[var(--text)]">{preset.name}</div>
                        <div className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                          {preset.fields.length} field{preset.fields.length === 1 ? '' : 's'} ·{' '}
                          {preset.numberingRules.length} seq ·{' '}
                          {new Date(preset.savedAt).toLocaleDateString()}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete preset ${preset.name}`}
                        title="Delete preset"
                        onClick={() => onDeleteRecentPreset(preset.id)}
                        className="flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </div>
    </header>
  );
};
