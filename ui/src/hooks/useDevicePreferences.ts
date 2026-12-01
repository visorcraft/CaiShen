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
  normalizeAccountStatusDefault,
  normalizeClipboardClearSeconds,
  normalizeDateFormat,
  normalizeMaskAmountsMode,
  normalizeRecentBooks,
  normalizeIgnoredPersonIds,
  normalizeIgnoredPeopleByScreen,
  normalizeStartScreen,
  normalizeViewMode,
  recordRecentBookPath,
} from "./appDefaults";
import { normalizeHiddenNavScreens } from "./appNav";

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
    recent_hosted_books: raw.recent_hosted_books,
    last_opened_mode: raw.last_opened_mode,
    view_mode: normalizeViewMode(raw.view_mode),
    default_start_screen: normalizeStartScreen(raw.default_start_screen),
    default_account_status: normalizeAccountStatusDefault(raw.default_account_status),
    show_zero_balances: raw.show_zero_balances !== false,
    show_sidebar_counts: raw.show_sidebar_counts !== false,
    hidden_nav_screens: normalizeHiddenNavScreens(raw.hidden_nav_screens),
    ignored_person_ids_by_screen: normalizeIgnoredPeopleByScreen(raw.ignored_person_ids_by_screen),
    contributions_ignored_person_ids: normalizeIgnoredPersonIds(raw.contributions_ignored_person_ids),
    auto_collapse_sidebar_in_spreadsheet: raw.auto_collapse_sidebar_in_spreadsheet === true,
    auto_collapse_header_in_spreadsheet: raw.auto_collapse_header_in_spreadsheet === true,
    confirm_before_delete: raw.confirm_before_delete !== false,
    inline_quick_save_on_enter: raw.inline_quick_save_on_enter !== false,
    date_format: normalizeDateFormat(raw.date_format),
    mask_amounts: Boolean(raw.mask_amounts),
    mask_amounts_mode: normalizeMaskAmountsMode(raw.mask_amounts_mode),
    clipboard_clear_seconds: normalizeClipboardClearSeconds(raw.clipboard_clear_seconds),
  };
}

function applySettingsToDom(settings: DeviceSettingsDto): void {
  applyVisualPreferences({
    theme: settings.theme,
    highContrast: settings.high_contrast,
    reducedMotion: settings.reduced_motion,
    density: settings.density,
  });
  if (typeof document !== "undefined") {
    document.documentElement.dataset.viewMode = settings.view_mode ?? "boxes";
    document.documentElement.dataset.maskAmounts = settings.mask_amounts ? "true" : "false";
    document.documentElement.dataset.maskAmountsMode = settings.mask_amounts_mode ?? "hover_peek";
  }
}

export interface UseDevicePreferencesResult {
  settings: DeviceSettingsDto;
  localeReady: string;
  updateSettings: (next: DeviceSettingsDto) => void;
  saveRegisterLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  recordRecentBook: (bookPath: string) => void;
  refreshHostedRecents: () => void;
  flushPendingSettingsSave: () => void;
}

/**
 * Hydrates and persists per-device visual, workflow, locale, and register-layout preferences.
 *
 * Visual, workflow, and language changes persist immediately; rapid column-layout edits are
 * debounced (300ms) and flushed synchronously on unmount or before locking the book.
 * A local-mutation counter prevents a slow initial `getDeviceSettings()` response
 * from overwriting a preference the user already changed.
 */
export function useDevicePreferences(client: CaiShenClient): UseDevicePreferencesResult {
  const [settings, setSettings] = useState<DeviceSettingsDto>(DEFAULT_SETTINGS);
  const [localeReady, setLocaleReady] = useState<string>("en");
  const settingsRef = useRef<DeviceSettingsDto>(DEFAULT_SETTINGS);
  const localEditGenRef = useRef(0);
  const hostedRefreshGenRef = useRef(0);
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
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-contrast: more)");
    const onChange = () => applySettingsToDom(settingsRef.current);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);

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
      hostedRefreshGenRef.current += 1;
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
        normalized.density !== prev.density ||
        normalized.view_mode !== prev.view_mode ||
        normalized.mask_amounts !== prev.mask_amounts ||
        normalized.mask_amounts_mode !== prev.mask_amounts_mode;
      const languageChanged = normalized.language !== prev.language;
      const workflowChanged =
        normalized.default_start_screen !== prev.default_start_screen ||
        normalized.default_account_status !== prev.default_account_status ||
        normalized.show_zero_balances !== prev.show_zero_balances ||
        normalized.show_sidebar_counts !== prev.show_sidebar_counts ||
        (normalized.contributions_ignored_person_ids ?? []).join(",") !==
          (prev.contributions_ignored_person_ids ?? []).join(",") ||
        JSON.stringify(normalized.ignored_person_ids_by_screen) !== JSON.stringify(prev.ignored_person_ids_by_screen) ||
        !areStringArraysEqual(normalized.hidden_nav_screens, prev.hidden_nav_screens) ||
        normalized.auto_collapse_sidebar_in_spreadsheet !==
          prev.auto_collapse_sidebar_in_spreadsheet ||
        normalized.auto_collapse_header_in_spreadsheet !==
          prev.auto_collapse_header_in_spreadsheet ||
        normalized.confirm_before_delete !== prev.confirm_before_delete ||
        normalized.inline_quick_save_on_enter !== prev.inline_quick_save_on_enter ||
        normalized.date_format !== prev.date_format ||
        normalized.clipboard_clear_seconds !== prev.clipboard_clear_seconds;
      const recentBooksChanged =
        !areStringArraysEqual(normalized.recent_books, prev.recent_books) ||
        normalized.recent_hosted_books !== prev.recent_hosted_books ||
        normalized.last_opened_mode !== prev.last_opened_mode;
      if (
        !visualChanged &&
        !languageChanged &&
        !workflowChanged &&
        !recentBooksChanged &&
        normalized.register_layouts === prev.register_layouts
      ) {
        return;
      }

      if (recentBooksChanged) {
        hostedRefreshGenRef.current += 1;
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

      if (visualChanged || languageChanged || workflowChanged || recentBooksChanged) {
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
          const pending = pendingLayoutSaveRef.current;
          pendingLayoutSaveRef.current = null;
          if (!pending) {
            return;
          }
          void client.saveDeviceSettings(pending.settings).catch(() => {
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

  const applyRecentChanges = useCallback((changes: Pick<
    DeviceSettingsDto,
    "recent_books" | "recent_hosted_books" | "last_opened_mode"
  >) => {
    localEditGenRef.current += 1;
    const updated = { ...settingsRef.current, ...changes };
    settingsRef.current = updated;
    setSettings(updated);
    if (pendingLayoutSaveRef.current) {
      pendingLayoutSaveRef.current.settings = updated;
    }
  }, []);

  const recordRecentBook = useCallback((bookPath: string) => {
    hostedRefreshGenRef.current += 1;
    const prev = settingsRef.current;
    const nextRecent = recordRecentBookPath(prev.recent_books, bookPath);
    if (areStringArraysEqual(nextRecent, prev.recent_books) && prev.last_opened_mode === "embedded") {
      return;
    }
    applyRecentChanges({ recent_books: nextRecent, last_opened_mode: "embedded" });
  }, [applyRecentChanges]);

  const refreshHostedRecents = useCallback(() => {
    const generation = ++hostedRefreshGenRef.current;
    void client.getDeviceSettings().then((loaded) => {
      if (generation === hostedRefreshGenRef.current) {
        applyRecentChanges({
          recent_hosted_books: loaded.recent_hosted_books,
          last_opened_mode: loaded.last_opened_mode,
        });
      }
    }).catch(() => {
      // Existing recents remain usable if settings cannot be read.
    });
  }, [applyRecentChanges, client]);

  return {
    settings,
    localeReady,
    updateSettings,
    saveRegisterLayout,
    recordRecentBook,
    refreshHostedRecents,
    flushPendingSettingsSave,
  };
}
