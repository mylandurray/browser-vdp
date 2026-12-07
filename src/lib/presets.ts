import {
  DEFAULT_EXPORT_SETTINGS,
  type ExportSettings,
  type NumberingRule,
  type PageSheetAssignments,
  type RulerGuide,
  type VdpField,
  type VdpPreset,
} from '../types/vdp';

const RECENT_PRESETS_KEY = 'pressflow_vdp_recent_presets_v1';
const MAX_RECENT_PRESETS = 12;

export function createPresetObject(
  name: string,
  fields: VdpField[],
  numberingRules: NumberingRule[],
  exportSettings: ExportSettings,
  basePdfName?: string,
  pageSheetAssignments?: PageSheetAssignments,
  guides?: RulerGuide[],
): VdpPreset {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: name.trim() || 'Untitled Preset',
    savedAt: new Date().toISOString(),
    basePdfName,
    fields,
    numberingRules,
    exportSettings,
    pageSheetAssignments,
    ...(guides && guides.length > 0 ? { guides } : {}),
  };
}

export function serializePreset(preset: VdpPreset): string {
  return JSON.stringify(preset, null, 2);
}

export function parsePresetJson(raw: string): VdpPreset {
  const parsed = JSON.parse(raw) as Partial<VdpPreset>;
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.fields)) {
    throw new Error('Invalid VDP preset file format (expected version 1 preset JSON).');
  }
  const rawExport = parsed.exportSettings as Partial<ExportSettings> | undefined;
  return {
    version: 1,
    id: parsed.id || crypto.randomUUID(),
    name: parsed.name || 'Imported Preset',
    savedAt: parsed.savedAt || new Date().toISOString(),
    basePdfName: parsed.basePdfName,
    fields: parsed.fields,
    numberingRules: Array.isArray(parsed.numberingRules) ? parsed.numberingRules : [],
    exportSettings: {
      chunkSize:
        typeof rawExport?.chunkSize === 'number'
          ? rawExport.chunkSize
          : DEFAULT_EXPORT_SETTINGS.chunkSize,
      fileNamePrefix:
        typeof rawExport?.fileNamePrefix === 'string'
          ? rawExport.fileNamePrefix
          : DEFAULT_EXPORT_SETTINGS.fileNamePrefix,
    },
    pageSheetAssignments: parsed.pageSheetAssignments,
    guides: Array.isArray(parsed.guides)
      ? parsed.guides.filter(
          (g): g is RulerGuide =>
            Boolean(g) &&
            typeof g.id === 'string' &&
            typeof g.pageIndex === 'number' &&
            (g.orientation === 'horizontal' || g.orientation === 'vertical') &&
            typeof g.posMm === 'number' &&
            Number.isFinite(g.posMm),
        )
      : undefined,
  };
}

export function loadRecentPresets(): VdpPreset[] {
  try {
    const raw = localStorage.getItem(RECENT_PRESETS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveRecentPreset(preset: VdpPreset): VdpPreset[] {
  const existing = loadRecentPresets().filter((p) => p.id !== preset.id && p.name !== preset.name);
  const next = [preset, ...existing].slice(0, MAX_RECENT_PRESETS);
  try {
    localStorage.setItem(RECENT_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function deleteRecentPreset(id: string): VdpPreset[] {
  const next = loadRecentPresets().filter((p) => p.id !== id);
  try {
    localStorage.setItem(RECENT_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function downloadJsonFile(content: string, fileName: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
