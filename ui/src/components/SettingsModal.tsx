import { useI18n, type LocaleCode } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import {
  GREXA_THEMES,
  type DensityMode,
  type ThemeId,
} from "@/themes/themes";

export interface SettingsUpdateHandlers {
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
}

export function QuickAppearanceBar({
  settings,
  onUpdateSettings,
  onOpenFullSettings,
}: SettingsUpdateHandlers & { onOpenFullSettings?: () => void }) {
  const { t, locale, setLocale } = useI18n();

  const handleThemeChange = (theme: ThemeId) => {
    onUpdateSettings({ ...settings, theme });
  };

  const handleLanguageChange = (nextLang: LocaleCode) => {
    setLocale(nextLang);
    onUpdateSettings({ ...settings, language: nextLang });
  };

  return (
    <div className="quick-appearance-bar" role="region" aria-label={t("settings-title")}>
      <label>
        <span>{t("settings-theme")}</span>
        <select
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
      </label>

      <label>
        <span>{t("settings-language")}</span>
        <select
          aria-label={t("settings-language")}
          value={locale}
          onChange={(e) => handleLanguageChange(e.target.value as LocaleCode)}
        >
          <option value="en">{t("settings-language-en")}</option>
          <option value="th">{t("settings-language-th")}</option>
        </select>
      </label>

      {onOpenFullSettings && (
        <button type="button" className="btn-subtle btn-sm" onClick={onOpenFullSettings}>
          {t("nav-settings")}
        </button>
      )}
    </div>
  );
}

export interface SettingsModalProps extends SettingsUpdateHandlers {
  open: boolean;
  onClose: () => void;
}

export function SettingsModal({
  open,
  settings,
  onUpdateSettings,
  onClose,
}: SettingsModalProps) {
  const { t, locale, setLocale } = useI18n();

  if (!open) {
    return null;
  }

  const update = (patch: Partial<DeviceSettingsDto>) => {
    if (patch.language === "en" || patch.language === "th") {
      setLocale(patch.language);
    }
    onUpdateSettings({ ...settings, ...patch });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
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
            value={locale}
            onChange={(e) => update({ language: e.target.value as LocaleCode })}
          >
            <option value="en">{t("settings-language-en")}</option>
            <option value="th">{t("settings-language-th")}</option>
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

          <div className="theme-swatch-grid" role="group" aria-label={t("settings-theme")}>
            {GREXA_THEMES.map((theme) => (
              <button
                key={theme.id}
                type="button"
                className="theme-card"
                aria-pressed={settings.theme === theme.id}
                data-theme-choice={theme.id}
                onClick={() => update({ theme: theme.id })}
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
}
