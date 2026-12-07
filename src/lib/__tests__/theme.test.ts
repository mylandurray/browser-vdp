import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  getStoredTheme,
  resolveInitialTheme,
  saveTheme,
  toggleThemeValue,
} from '../theme';

describe('theme helpers', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;

  beforeEach(() => {
    const store = new Map<string, string>();
    const mockLocalStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => store.clear(),
    };

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: mockLocalStorage,
        matchMedia: () => ({ matches: false }),
      },
    });

    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: {
          dataset: {} as Record<string, string>,
          style: {} as Record<string, string>,
        },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: originalDocument,
    });
  });

  it('toggles between light and dark', () => {
    expect(toggleThemeValue('light')).toBe('dark');
    expect(toggleThemeValue('dark')).toBe('light');
  });

  it('persists and reads stored theme from localStorage', () => {
    expect(getStoredTheme()).toBeNull();
    saveTheme('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(getStoredTheme()).toBe('dark');
  });

  it('falls back to system preference when no stored theme exists', () => {
    expect(resolveInitialTheme()).toBe('light');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: true }),
    });
    expect(resolveInitialTheme()).toBe('dark');
  });

  it('prefers stored theme over system preference', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: true }),
    });
    saveTheme('light');
    expect(resolveInitialTheme()).toBe('light');
  });

  it('applies data-theme and colorScheme to documentElement', () => {
    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });
});
