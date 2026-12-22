import React, { createContext, useContext, useEffect, useState } from 'react';
import { BACKGROUND_OPTIONS, type BackgroundOptionItem } from 'virtual:backgrounds';
import { listenForOutput, setSoundVolume } from '../lib/outputSound';

export type BackgroundOption = string;
export { BACKGROUND_OPTIONS, type BackgroundOptionItem };

/** Special backgroundImage value meaning "no photo, plain background". */
export const PLAIN_BACKGROUND: BackgroundOption = 'none';

export type ThumbnailMode = 'always' | 'auto' | 'never';

const DEFAULT_BACKGROUND: BackgroundOption =
  BACKGROUND_OPTIONS.find((bg) => bg.id === 'lumen')?.src ||
  BACKGROUND_OPTIONS[0]?.src ||
  PLAIN_BACKGROUND;

export interface SettingsState {
  glassEffect: boolean;
  reduceMotion: boolean;
  backgroundImage: BackgroundOption;
  animatedBackground: boolean;
  autoDownload: boolean;
  soundEffects: boolean;
  soundVolume: number;
  scrubMetadata: boolean;
  rememberRecentTools: boolean;
  recentTools: string[];
  pinnedTools: string[];
  thumbnailMode: ThumbnailMode;
  rememberToolChoices: boolean;
}

const defaultSettings: SettingsState = {
  glassEffect: true,
  reduceMotion: false,
  backgroundImage: DEFAULT_BACKGROUND,
  animatedBackground: true,
  autoDownload: false,
  soundEffects: true,
  soundVolume: 100,
  scrubMetadata: true,
  rememberRecentTools: true,
  recentTools: [],
  pinnedTools: [],
  thumbnailMode: 'auto',
  rememberToolChoices: true,
};

const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');

function subscribeMotion(change: () => void) {
  motionPreference.addEventListener('change', change);
  return () => motionPreference.removeEventListener('change', change);
}

export function useBackground(settings: SettingsState) {
  const reduced = React.useSyncExternalStore(subscribeMotion, () => motionPreference.matches);
  const src = settings.backgroundImage;
  const paused = reduced || settings.reduceMotion;
  const animated = settings.animatedBackground && !paused && src.endsWith('.svg');
  // Separate the animated image from the static thumbnail in browser image caches.
  return { paused, animated, src: animated ? src + '?animated#motion' : src };
}

interface SettingsContextType {
  settings: SettingsState;
  updateSetting: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void;
  resetSettings: () => void;
  addRecentTool: (toolId: string) => void;
  clearRecentTools: () => void;
}

const SettingsContext = createContext<SettingsContextType | null>(null);

const STORAGE_KEY = 'opensuite_settings_v3';
// Older saves, migrated on load (removed fields such as language/pdfCompression
// are dropped by normalizeSettings below).
const LEGACY_STORAGE_KEYS = ['opensuite_settings_v2', 'opensuite_settings_v1'];

// The old defaults seeded never-clicked users with fake "recent" tools.
const SEEDED_RECENT_TOOLS = ['merge-pdf', 'split-pdf'];

function normalizeBackground(value: unknown): BackgroundOption {
  if (typeof value === 'string') {
    if (value === PLAIN_BACKGROUND) {
      return PLAIN_BACKGROUND;
    }
    if (value === '/backgrounds/pearl.svg') {
      return BACKGROUND_OPTIONS.find((bg) => bg.id === 'lumen')?.src || DEFAULT_BACKGROUND;
    }
    if (value === '/assets/1712.jpg') {
      return BACKGROUND_OPTIONS.find((bg) => bg.id === 'horizon')?.src || DEFAULT_BACKGROUND;
    }
    if (value === '/assets/floral-hero.png') {
      return BACKGROUND_OPTIONS.find((bg) => bg.id === 'bloom')?.src || DEFAULT_BACKGROUND;
    }
    if (BACKGROUND_OPTIONS.some((bg) => bg.src === value)) {
      return value;
    }
  }
  return DEFAULT_BACKGROUND;
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeThumbnailMode(value: unknown): ThumbnailMode {
  return value === 'always' || value === 'never' ? value : 'auto';
}

function normalizeRecentTools(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tools = value.filter((item): item is string => typeof item === 'string').slice(0, 8);
  // Exact old seed = the user never actually clicked a tool; don't show fakes.
  if (tools.join(',') === SEEDED_RECENT_TOOLS.join(',')) return [];
  return tools;
}

function normalizeSettings(parsed: any): SettingsState {
  return {
    glassEffect: normalizeBoolean(parsed?.glassEffect, defaultSettings.glassEffect),
    reduceMotion: normalizeBoolean(parsed?.reduceMotion, defaultSettings.reduceMotion),
    backgroundImage: normalizeBackground(parsed?.backgroundImage),
    animatedBackground: normalizeBoolean(parsed?.animatedBackground, defaultSettings.animatedBackground),
    autoDownload: normalizeBoolean(parsed?.autoDownload, defaultSettings.autoDownload),
    soundVolume: Number.isFinite(parsed?.soundVolume)
      ? Math.max(0, Math.min(100, Math.round(parsed.soundVolume)))
      : defaultSettings.soundVolume,
    // Keep the combined setting muted if either previous sound was disabled.
    soundEffects: normalizeBoolean(parsed?.soundEffects,
      parsed?.outputSound === false || parsed?.switchSounds === false ? false : defaultSettings.soundEffects),
    scrubMetadata: normalizeBoolean(parsed?.scrubMetadata, defaultSettings.scrubMetadata),
    rememberRecentTools: normalizeBoolean(
      parsed?.rememberRecentTools,
      defaultSettings.rememberRecentTools
    ),
    recentTools: parsed?.rememberRecentTools === false ? [] : normalizeRecentTools(parsed?.recentTools),
    pinnedTools: Array.isArray(parsed?.pinnedTools)
      ? [...new Set<string>(parsed.pinnedTools.filter((id: unknown) => typeof id === 'string'))]
      : [],
    thumbnailMode: normalizeThumbnailMode(parsed?.thumbnailMode),
    rememberToolChoices: normalizeBoolean(
      parsed?.rememberToolChoices,
      defaultSettings.rememberToolChoices
    ),
  };
}

function loadInitialSettings(): SettingsState {
  try {
    const keys = [STORAGE_KEY, ...LEGACY_STORAGE_KEYS];
    for (const key of keys) {
      const saved = localStorage.getItem(key);
      if (saved) {
        return normalizeSettings(JSON.parse(saved));
      }
    }
  } catch (e) {
    console.error('Failed to load settings', e);
  }
  return defaultSettings;
}

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<SettingsState>(loadInitialSettings);

  useEffect(() => {
    setSoundVolume(settings.soundVolume);
  }, [settings.soundVolume]);

  useEffect(() => {
    if (settings.soundEffects) return listenForOutput();
  }, [settings.soundEffects]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {
      console.error('Failed to save settings', e);
    }

    const root = document.documentElement;
    root.setAttribute('data-theme', 'dark');
    root.classList.toggle('glass-off', !settings.glassEffect);

    if (settings.reduceMotion) {
      root.classList.add('reduce-motion');
    } else {
      root.classList.remove('reduce-motion');
    }
  }, [settings]);

  const updateSetting = <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const resetSettings = () => {
    setSettings(defaultSettings);
  };

  const addRecentTool = (toolId: string) => {
    if (!settings.rememberRecentTools) return;
    setSettings((prev) => {
      const filtered = prev.recentTools.filter((id) => id !== toolId);
      return { ...prev, recentTools: [toolId, ...filtered].slice(0, 8) };
    });
  };

  const clearRecentTools = () => {
    setSettings((prev) => ({ ...prev, recentTools: [] }));
  };

  return (
    <SettingsContext.Provider
      value={{
        settings,
        updateSetting,
        resetSettings,
        addRecentTool,
        clearRecentTools,
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
};

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (!context) {
    throw new Error('useSettings must be used within SettingsProvider');
  }
  return context;
};

