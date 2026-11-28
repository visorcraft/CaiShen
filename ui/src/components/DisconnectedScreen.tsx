import { memo, useEffect, useRef, useState } from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import { useI18n } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import { copyPlainText } from "./ContextMenu";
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
  const [retryAttempts, setRetryAttempts] = useState(0);
  const [retryFailed, setRetryFailed] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyHost = async () => {
    if (!hostUrl) return;
    const ok = await copyPlainText(hostUrl);
    if (!ok || !mountedRef.current) return;
    setCopiedHost(true);
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      if (mountedRef.current) {
        setCopiedHost(false);
      }
    }, 1500);
  };

  const handleRetry = async () => {
    setRetrying(true);
    setRetryFailed(false);
    setRetryAttempts((prev) => prev + 1);
    try {
      await onRetry();
    } catch {
      if (mountedRef.current) {
        setRetryFailed(true);
      }
    } finally {
      if (mountedRef.current) {
        setRetrying(false);
      }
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
          onOpenAbout={onOpenAbout}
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
            <div className="disconnected-host-row">
              <p className="mono-num disconnected-host-pill">
                {t("disconnected-host", { url: hostUrl })}
              </p>
              <button
                type="button"
                className="btn-sm btn-subtle disconnected-copy-btn"
                data-testid="disconnected-copy-host-btn"
                onClick={() => void handleCopyHost()}
              >
                {copiedHost ? t("settings-mcp-copied") : t("disconnected-copy-host")}
              </button>
            </div>
          )}
          {retryFailed && (
            <div
              className="banner banner--error disconnected-retry-error"
              role="alert"
              data-testid="disconnected-retry-error"
            >
              {t("disconnected-retry-failed")}
            </div>
          )}
          {retryAttempts >= 2 && (
            <p
              className="curtain-detail disconnected-retry-count"
              data-testid="disconnected-retry-count"
            >
              {t("disconnected-retry-count", { count: retryAttempts })}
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
      </footer>
    </div>
  );
});
