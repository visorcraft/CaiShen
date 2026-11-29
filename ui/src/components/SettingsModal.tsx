import { memo, useRef, type KeyboardEvent, type ReactNode } from "react";
import {
  getLocaleDisplayName,
  resolveLocale,
  useI18n,
} from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import {
  GREXA_THEMES,
  type DensityMode,
  type ThemeId,
} from "@/themes/themes";
import { useDialogA11y } from "./useDialogA11y";

export interface SettingsUpdateHandlers {
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
}

export const QuickAppearanceBar = memo(function QuickAppearanceBar({
  maskAmounts = false,
  onToggleMaskAmounts,
  onOpenFullSettings,
  leadingAction,
}: {
  maskAmounts?: boolean;
  onToggleMaskAmounts?: () => void;
  onOpenFullSettings?: () => void;
  leadingAction?: ReactNode;
}) {
  const { t } = useI18n();
  const maskLabel = maskAmounts
    ? t("nav-mask-amounts-show")
    : t("nav-mask-amounts-hide");

  return (
    <div
      className="header-utility-cluster"
      role="region"
      aria-label={t("settings-title")}
      data-testid="header-utility-cluster"
    >
      {leadingAction && (
        <div className="utility-action-slot">{leadingAction}</div>
      )}

      <div className="utility-segmented-pill">
        {onToggleMaskAmounts && (
          <button
            type="button"
            className={
              maskAmounts
                ? "utility-icon-btn utility-icon-btn--active"
                : "utility-icon-btn"
            }
            aria-pressed={maskAmounts}
            aria-label={maskLabel}
            title={maskLabel}
            data-testid="topbar-mask-amounts-btn"
            onClick={onToggleMaskAmounts}
          >
            {maskAmounts ? (
              <svg
                className="utility-icon"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-10-8-10-8a19.77 19.77 0 0 1 5.06-5.94" />
                <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 10 8 10 8a19.77 19.77 0 0 1-2.16 3.19" />
                <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
            ) : (
              <svg
                className="utility-icon"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            )}
          </button>
        )}

        {onToggleMaskAmounts && onOpenFullSettings && (
          <span className="utility-divider" aria-hidden="true" />
        )}

        {onOpenFullSettings && (
          <button
            type="button"
            className="utility-icon-btn"
            aria-label={t("nav-settings")}
            title={t("nav-settings")}
            data-testid="topbar-settings-btn"
            onClick={onOpenFullSettings}
          >
            <svg
              className="utility-icon"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
});

export interface SettingsModalProps extends SettingsUpdateHandlers {
  open: boolean;
  onClose: () => void;
}

export const SettingsModal = memo(function SettingsModal({
  open,
  settings,
  onUpdateSettings,
  onClose,
}: SettingsModalProps) {
  const { t, locale, supportedLocales, setLocale } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const themeGridRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({
    open,
    containerRef: dialogRef,
    onClose,
  });

  if (!open) {
    return null;
  }

  const update = (patch: Partial<DeviceSettingsDto>) => {
    if (patch.language !== undefined) {
      setLocale(resolveLocale(patch.language));
    }
    onUpdateSettings({ ...settings, ...patch });
  };

  const selectedLanguageValue =
    settings.language === "system" ? "system" : locale;

  const handleThemeSwatchKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const total = GREXA_THEMES.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % total;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + total) % total;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = total - 1;
    }
    if (nextIndex === null) {
      return;
    }
    e.preventDefault();
    const cards = themeGridRef.current?.querySelectorAll<HTMLButtonElement>(".theme-card");
    cards?.[nextIndex]?.focus();
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="settings-modal-title">{t("settings-title")}</h2>
            <div className="field-hint">{t("settings-subtitle")}</div>
          </div>
          <button type="button" onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="settings-language-select">
            {t("settings-language")}
          </label>
          <select
            id="settings-language-select"
            value={selectedLanguageValue}
            onChange={(e) => update({ language: e.target.value })}
          >
            <option value="system">{t("settings-language-system")}</option>
            {supportedLocales.map((code) => (
              <option key={code} value={code}>
                {getLocaleDisplayName(code, locale)}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="settings-theme-select">
            {t("settings-theme")}
          </label>
          <select
            id="settings-theme-select"
            value={settings.theme}
            onChange={(e) => update({ theme: e.target.value as ThemeId })}
          >
            {GREXA_THEMES.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {t(theme.labelKey)}
              </option>
            ))}
          </select>

          <div
            ref={themeGridRef}
            className="theme-swatch-grid"
            role="group"
            aria-label={t("settings-theme")}
          >
            {GREXA_THEMES.map((theme, index) => (
              <button
                key={theme.id}
                type="button"
                className="theme-card"
                aria-pressed={settings.theme === theme.id}
                data-theme-choice={theme.id}
                onClick={() => update({ theme: theme.id })}
                onKeyDown={(e) => handleThemeSwatchKeyDown(index, e)}
              >
                <div className="theme-swatch-dots" aria-hidden="true">
                  <span
                    className="theme-swatch-dot"
                    style={{ background: theme.swatch.surface0 }}
                  />
                  <span
                    className="theme-swatch-dot"
                    style={{ background: theme.swatch.surface1 }}
                  />
                  <span
                    className="theme-swatch-dot"
                    style={{ background: theme.swatch.textPrimary }}
                  />
                  <span
                    className="theme-swatch-dot"
                    style={{ background: theme.swatch.accent }}
                  />
                </div>
                <span>{t(theme.labelKey)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="settings-density-select">
            {t("settings-density")}
          </label>
          <select
            id="settings-density-select"
            value={settings.density}
            onChange={(e) => update({ density: e.target.value as DensityMode })}
          >
            <option value="compact">{t("settings-density-compact")}</option>
            <option value="normal">{t("settings-density-normal")}</option>
            <option value="spacious">{t("settings-density-spacious")}</option>
          </select>
        </div>

        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={settings.high_contrast}
            onChange={(e) => update({ high_contrast: e.target.checked })}
          />
          <span>
            <strong>{t("settings-high-contrast")}</strong>
            <div className="field-hint">{t("settings-high-contrast-help")}</div>
          </span>
        </label>

        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={settings.reduced_motion}
            onChange={(e) => update({ reduced_motion: e.target.checked })}
          />
          <span>
            <strong>{t("settings-reduced-motion")}</strong>
            <div className="field-hint">{t("settings-reduced-motion-help")}</div>
          </span>
        </label>

        <div className="modal-footer">
          <button type="button" className="btn-primary" onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>
      </div>
    </div>
  );
});
