import { useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'nizal_theme_mode_v1';

type ThemeListener = (mode: ThemeMode) => void;

const listeners = new Set<ThemeListener>();

function readStoredTheme(): ThemeMode {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') {
        return saved;
      }
    }
  } catch {
    // ignore storage access errors
  }
  return 'light';
}

function applyThemeToDocument(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const isDark = mode === 'dark';
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', isDark ? '#0F1411' : '#14543D');
  }

  const appleStatus = document.querySelector(
    'meta[name="apple-mobile-web-app-status-bar-style"]'
  );
  if (appleStatus) {
    appleStatus.setAttribute('content', isDark ? 'black-translucent' : 'default');
  }
}

let currentTheme: ThemeMode = readStoredTheme();
applyThemeToDocument(currentTheme);

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY) {
      const next: ThemeMode = event.newValue === 'dark' ? 'dark' : 'light';
      if (next !== currentTheme) {
        currentTheme = next;
        applyThemeToDocument(next);
        listeners.forEach((cb) => cb(next));
      }
    }
  });
}

export const themeService = {
  getTheme(): ThemeMode {
    return currentTheme;
  },

  isDark(): boolean {
    return currentTheme === 'dark';
  },

  setTheme(mode: ThemeMode): void {
    currentTheme = mode;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(THEME_STORAGE_KEY, mode);
      }
    } catch {
      // ignore storage errors
    }
    applyThemeToDocument(mode);
    listeners.forEach((cb) => cb(mode));
  },

  toggle(): ThemeMode {
    const next: ThemeMode = currentTheme === 'dark' ? 'light' : 'dark';
    this.setTheme(next);
    return next;
  },

  subscribe(listener: ThemeListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useThemeMode() {
  const [theme, setThemeState] = useState<ThemeMode>(() => themeService.getTheme());

  useEffect(() => {
    return themeService.subscribe(setThemeState);
  }, []);

  return {
    theme,
    isDark: theme === 'dark',
    setTheme: (mode: ThemeMode) => themeService.setTheme(mode),
    toggleTheme: () => themeService.toggle(),
  };
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const srgb = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
}

export function getAdaptiveTextColor(hexColor: string, isDark: boolean): string {
  if (!isDark || !hexColor) return hexColor;
  const rgb = parseHexRgb(hexColor);
  if (!rgb) return hexColor;
  if (hexColor.trim().toLowerCase() === '#14543d') {
    return '#5CE0A4';
  }
  const lum = relativeLuminance(rgb);
  if (lum >= 0.22) return hexColor;
  const mix = lum < 0.09 ? 0.56 : 0.42;
  const [r, g, b] = rgb.map((c) => Math.round(c + (255 - c) * mix));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b
    .toString(16)
    .padStart(2, '0')}`;
}

export function getAdaptiveCategorySurface(
  accentColor: string,
  lightBgTint: string,
  lightBorderTint: string,
  isDark: boolean
): { backgroundColor: string; borderColor: string; accentTextColor: string } {
  if (!isDark) {
    return {
      backgroundColor: lightBgTint,
      borderColor: lightBorderTint,
      accentTextColor: accentColor,
    };
  }
  const rgb = parseHexRgb(accentColor) || [92, 224, 164];
  return {
    backgroundColor: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.16)`,
    borderColor: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.42)`,
    accentTextColor: getAdaptiveTextColor(accentColor, true),
  };
}

