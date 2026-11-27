import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeLanguagePreference, resolveLocale } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { DeviceSettingsDto, RegisterLayoutDto } from "@/ipc/types";
import {
  applyVisualPreferences,
  normalizeDensity,
  normalizeThemeId,
} from "@/themes/themes";
import {
  DEFAULT_SETTINGS,
  areStringArraysEqual,
  normalizeRecentBooks,
  recordRecentBookPath,
} from "./appDefaults";

const LAYOUT_SAVE_DEBOUNCE_MS = 300;

function normalizeSettings(raw: Partial<DeviceSettingsDto>): DeviceSettingsDto {
  return {
    theme: normalizeThemeId(raw.theme),
    language: normalizeLanguagePreference(raw.language),
    high_contrast: Boolean(raw.high_contrast),
    reduced_motion: Boolean(raw.reduced_motion),
    density: normalizeDensity(raw.density),
    register_layouts: raw.register_layouts ?? {},
    recent_books: normalizeRecentBooks(raw.recent_books),
  };
}

function applySettingsToDom(settings: DeviceSettingsDto): void {
  applyVisualPreferences({
    theme: settings.theme,
    highContrast: settings.high_contrast,
    reducedMotion: settings.reduced_motion,
    density: settings.density,
  });
}

export interface UseDevicePreferencesResult {
  settings: DeviceSettingsDto;
  localeReady: string;
  updateSettings: (next: DeviceSettingsDto) => void;
  saveRegisterLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  recordRecentBook: (bookPath: string) => void;
  flushPendingSettingsSave: () => void;
}

/**
 * Hydrates and persists per-device visual, locale, and register-layout preferences.
 *
 * Visual and language changes persist immediately; rapid column-layout edits are
 * debounced (300ms) and flushed synchronously on unmount or before locking the book.
 * A local-mutation counter prevents a slow initial `getDeviceSettings()` response
 * from overwriting a preference the user already changed.
 */
export function useDevicePreferences(client: CaiShenClient): UseDevicePreferencesResult {
  const [settings, setSettings] = useState<DeviceSettingsDto>(DEFAULT_SETTINGS);
  const [localeReady, setLocaleReady] = useState<string>("en");
  const settingsRef = useRef<DeviceSettingsDto>(DEFAULT_SETTINGS);
  const localEditGenRef = useRef(0);
  const pendingLayoutSaveRef = useRef<{
    timer: number;
    settings: DeviceSettingsDto;
  } | null>(null);

  const flushPendingSettingsSave = useCallback(() => {
    const pending = pendingLayoutSaveRef.current;
    if (!pending) {
      return;
    }
    window.clearTimeout(pending.timer);
    pendingLayoutSaveRef.current = null;
    void client.saveDeviceSettings(pending.settings).catch(() => {
      // Settings apply live in DOM even if persistence fails in an isolated test.
    });
  }, [client]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return () => {
        flushPendingSettingsSave();
      };
    }
    window.addEventListener("pagehide", flushPendingSettingsSave);
    return () => {
      window.removeEventListener("pagehide", flushPendingSettingsSave);
      flushPendingSettingsSave();
    };
  }, [flushPendingSettingsSave]);

  useEffect(() => {
    let cancelled = false;
    const hydrateBaselineGen = localEditGenRef.current;
    void client
      .getDeviceSettings()
      .then((loaded) => {
        if (cancelled || localEditGenRef.current !== hydrateBaselineGen) {
          return;
        }
        const normalized = normalizeSettings(loaded);
        settingsRef.current = normalized;
        setSettings(normalized);
        setLocaleReady(resolveLocale(normalized.language));
        applySettingsToDom(normalized);
      })
      .catch(() => {
        if (cancelled || localEditGenRef.current !== hydrateBaselineGen) {
          return;
        }
        applySettingsToDom(DEFAULT_SETTINGS);
      });

    return () => {
      cancelled = true;
    };
  }, [client]);

  const updateSettings = useCallback(
    (next: DeviceSettingsDto) => {
      const normalized = normalizeSettings(next);
      const prev = settingsRef.current;
      const visualChanged =
        normalized.theme !== prev.theme ||
        normalized.high_contrast !== prev.high_contrast ||
        normalized.reduced_motion !== prev.reduced_motion ||
        normalized.density !== prev.density;
      const languageChanged = normalized.language !== prev.language;
      const recentBooksChanged = !areStringArraysEqual(
        normalized.recent_books,
        prev.recent_books,
      );
      if (
        !visualChanged &&
        !languageChanged &&
        !recentBooksChanged &&
        normalized.register_layouts === prev.register_layouts
      ) {
        return;
      }

      localEditGenRef.current += 1;
      settingsRef.current = normalized;
      setSettings(normalized);

      if (languageChanged) {
        setLocaleReady(resolveLocale(normalized.language));
      }
      if (visualChanged) {
        applySettingsToDom(normalized);
      }

      if (visualChanged || languageChanged || recentBooksChanged) {
        if (pendingLayoutSaveRef.current) {
          window.clearTimeout(pendingLayoutSaveRef.current.timer);
          pendingLayoutSaveRef.current = null;
        }
        void client.saveDeviceSettings(normalized).catch(() => {
          // Settings apply live in DOM even if persistence fails in an isolated test.
        });
      } else {
        if (pendingLayoutSaveRef.current) {
          window.clearTimeout(pendingLayoutSaveRef.current.timer);
        }
        const timer = window.setTimeout(() => {
          pendingLayoutSaveRef.current = null;
          void client.saveDeviceSettings(normalized).catch(() => {
            // Settings apply live in DOM even if persistence fails in an isolated test.
          });
        }, LAYOUT_SAVE_DEBOUNCE_MS);
        pendingLayoutSaveRef.current = { timer, settings: normalized };
      }
    },
    [client],
  );

  const saveRegisterLayout = useCallback(
    (registerKey: string, layout: RegisterLayoutDto) => {
      const current = settingsRef.current;
      updateSettings({
        ...current,
        register_layouts: {
          ...current.register_layouts,
          [registerKey]: layout,
        },
      });
    },
    [updateSettings],
  );

  const recordRecentBook = useCallback((bookPath: string) => {
    const prev = settingsRef.current;
    const nextRecent = recordRecentBookPath(prev.recent_books, bookPath);
    if (areStringArraysEqual(nextRecent, prev.recent_books)) {
      return;
    }
    localEditGenRef.current += 1;
    const updated: DeviceSettingsDto = {
      ...prev,
      recent_books: nextRecent,
    };
    settingsRef.current = updated;
    setSettings(updated);
    if (pendingLayoutSaveRef.current) {
      pendingLayoutSaveRef.current = {
        ...pendingLayoutSaveRef.current,
        settings: {
          ...pendingLayoutSaveRef.current.settings,
          recent_books: nextRecent,
        },
      };
    }
  }, []);

  return {
    settings,
    localeReady,
    updateSettings,
    saveRegisterLayout,
    recordRecentBook,
    flushPendingSettingsSave,
  };
}
