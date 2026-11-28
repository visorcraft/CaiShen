import { memo, useRef, type KeyboardEvent, type ReactNode } from "react";
import {
  getLocaleDisplayName,
  resolveLocale,
  useI18n,
} from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import {
  GREXA_THEMES,
  getThemeById,
  type DensityMode,
  type ThemeId,
} from "@/themes/themes";
import { useDialogA11y } from "./useDialogA11y";

export interface SettingsUpdateHandlers {
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
}

function UtilityChevron() {
  return (
    <svg
      className="utility-chevron"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 4.5L6 7.5L9 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const QuickAppearanceBar = memo(function QuickAppearanceBar({
  settings,
  onUpdateSettings,
  onToggleMaskAmounts,
  onOpenFullSettings,
  onOpenShortcuts,
  onOpenAbout,
  leadingAction,
}: SettingsUpdateHandlers & {
  onToggleMaskAmounts?: () => void;
  onOpenFullSettings?: () => void;
  onOpenShortcuts?: () => void;
  onOpenAbout?: () => void;
  leadingAction?: ReactNode;
}) {
  const { t } = useI18n();

  const handleThemeChange = (theme: ThemeId) => {
    onUpdateSettings({ ...settings, theme });
  };

  const activeThemeDef = getThemeById(settings.theme);
  const maskAmounts = Boolean(settings.mask_amounts);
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
        <div className="utility-segment" title={t("settings-theme")}>
          <span className="utility-icon-group" aria-hidden="true">
            <svg
              className="utility-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="13.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
              <circle cx="17.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
              <circle cx="8.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
              <circle cx="6.5" cy="12.5" r="1" fill="currentColor" stroke="none" />
              <path d="M12 2a10 10 0 0 0 0 20c1.4 0 2.5-1.1 2.5-2.5 0-.6-.2-1.2-.6-1.6-.4-.4-.6-1-.6-1.6 0-1.4 1.1-2.5 2.5-2.5H18a4 4 0 0 0 4-4c0-4.4-4.5-7.8-10-7.8Z" />
            </svg>
            <span
              className="utility-swatch-dot"
              style={{ background: activeThemeDef.swatch.accent }}
            />
          </span>
          <select
            className="utility-select utility-select--theme"
            aria-label={t("settings-theme")}
            value={settings.theme}
            onChange={(e) => handleThemeChange(e.target.value as ThemeId)}
          >
            {GREXA_THEMES.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {t(theme.labelKey)}
              </option>
            ))}
          </select>
          <UtilityChevron />
        </div>

        {onToggleMaskAmounts && (
          <>
            <span className="utility-divider" aria-hidden="true" />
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
          </>
        )}

        {onOpenFullSettings && (
          <>
            <span className="utility-divider" aria-hidden="true" />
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
          </>
        )}

        {onOpenShortcuts && (
          <>
            <span className="utility-divider" aria-hidden="true" />
            <button
              type="button"
              className="utility-icon-btn"
              aria-label={t("nav-shortcuts")}
              title={t("nav-shortcuts")}
              data-testid="topbar-shortcuts-btn"
              onClick={onOpenShortcuts}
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
                <rect x="2" y="5" width="20" height="14" rx="2.5" />
                <line x1="6" y1="9.5" x2="6.01" y2="9.5" />
                <line x1="10" y1="9.5" x2="10.01" y2="9.5" />
                <line x1="14" y1="9.5" x2="14.01" y2="9.5" />
                <line x1="18" y1="9.5" x2="18.01" y2="9.5" />
                <line x1="7" y1="14.5" x2="17" y2="14.5" />
              </svg>
            </button>
          </>
        )}

        {onOpenAbout && (
          <>
            <span className="utility-divider" aria-hidden="true" />
            <button
              type="button"
              className="utility-icon-btn"
              aria-label={t("nav-about")}
              title={t("nav-about")}
              data-testid="topbar-about-btn"
              onClick={onOpenAbout}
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
                <circle cx="12" cy="12" r="9.5" />
                <line x1="12" y1="11.5" x2="12" y2="16.5" />
                <circle cx="12" cy="8" r="1" fill="currentColor" stroke="none" />
              </svg>
            </button>
          </>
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
