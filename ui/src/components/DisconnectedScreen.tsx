import { memo, useState } from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import { useI18n } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import { QuickAppearanceBar } from "./SettingsModal";

export interface DisconnectedScreenProps {
  hostUrl?: string | null;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onRetry: () => Promise<void>;
  onChangeHost: () => Promise<void>;
}

export const DisconnectedScreen = memo(function DisconnectedScreen({
  hostUrl,
  settings,
  onUpdateSettings,
  onOpenSettings,
  onOpenAbout,
  onRetry,
  onChangeHost,
}: DisconnectedScreenProps) {
  const { t } = useI18n();
  const [retrying, setRetrying] = useState(false);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="auth-page" data-testid="disconnected-screen">
      <header className="auth-topbar">
        <div className="brand-lockup">
          <img
            src={caishenIconUrl}
            alt=""
            aria-hidden="true"
            width={28}
            height={28}
            className="brand-emblem"
          />
          <div className="brand-copy">
            <h1 className="brand-title">{t("app-name")}</h1>
            <div className="brand-tagline">{t("app-tagline")}</div>
          </div>
        </div>
        <QuickAppearanceBar
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenFullSettings={onOpenSettings}
        />
      </header>

      <main className="auth-center">
        <section className="lock-curtain-card" role="alert">
          <div aria-hidden="true">
            <svg
              width="42"
              height="42"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M2 8.82a15 15 0 0 1 20 0" />
              <path d="M5 12.86a10 10 0 0 1 14 0" />
              <path d="M8.5 16.43a5 5 0 0 1 7 0" />
              <line x1="2" y1="2" x2="22" y2="22" />
            </svg>
          </div>
          <h2 className="curtain-title">{t("disconnected-title")}</h2>
          <p className="curtain-subtitle">{t("disconnected-subtitle")}</p>
          <p className="curtain-detail">{t("disconnected-detail")}</p>
          {hostUrl && (
            <p className="mono-num curtain-detail">
              {t("disconnected-host", { url: hostUrl })}
            </p>
          )}
          <div className="curtain-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={retrying}
              aria-busy={retrying || undefined}
              data-testid="disconnected-retry-btn"
              onClick={() => void handleRetry()}
            >
              {retrying ? t("disconnected-retrying") : t("disconnected-retry")}
            </button>
            <button
              type="button"
              className="btn-subtle"
              disabled={retrying}
              data-testid="disconnected-change-host-btn"
              onClick={() => void onChangeHost()}
            >
              {t("disconnected-change-host")}
            </button>
          </div>
        </section>
      </main>

      <footer className="auth-origin">
        <span>{t("app-about-origin")}</span>
        <button
          type="button"
          className="btn-sm btn-subtle auth-origin-btn"
          onClick={onOpenAbout}
        >
          {t("nav-about")}
        </button>
      </footer>
    </div>
  );
});
