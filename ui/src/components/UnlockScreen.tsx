import { useEffect, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import { normalizeIpcError } from "@/ipc/client";
import type { BookStatusDto, DeviceSettingsDto, PassphraseValidationDto } from "@/ipc/types";
import { QuickAppearanceBar } from "./SettingsModal";

const COMMON_TIME_ZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Asia/Bangkok",
  "Asia/Tokyo",
  "Europe/London",
  "Europe/Berlin",
  "UTC",
];

function detectLocalTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      return tz;
    }
  } catch {
    // Fallback below
  }
  return "UTC";
}

function localPassphraseCheck(first: string, second: string): PassphraseValidationDto {
  if (first.length === 0) {
    return { ok: false, error: "empty" };
  }
  if (Array.from(first).length < 12) {
    return { ok: false, error: "too_short" };
  }
  if (first !== second) {
    return { ok: false, error: "mismatch" };
  }
  return { ok: true, error: null };
}

function isHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https:\/\//i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export interface UnlockScreenProps {
  client: CaiShenClient;
  initialPath?: string | null;
  initialHostUrl?: string | null;
  isMobile?: boolean;
  keychainHasToken?: boolean;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  onOpenSettings: () => void;
  onOpenAbout?: () => void;
  onKeychainCleared?: () => void;
  onUnlocked: (status: BookStatusDto) => void;
}

export function UnlockScreen({
  client,
  initialPath,
  initialHostUrl,
  isMobile = false,
  keychainHasToken = false,
  settings,
  onUpdateSettings,
  onOpenSettings,
  onOpenAbout,
  onKeychainCleared,
  onUnlocked,
}: UnlockScreenProps) {
  const { t, formatError } = useI18n();
  const [tab, setTab] = useState<"unlock" | "create" | "hosted">(
    isMobile ? "hosted" : "unlock",
  );
  const [showMobileManualConnect, setShowMobileManualConnect] = useState(
    !keychainHasToken,
  );
  const [path, setPath] = useState(initialPath ?? "");
  const [passphrase, setPassphrase] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [acknowledgedLoss, setAcknowledgedLoss] = useState(false);
  const [timeZone, setTimeZone] = useState<string>(() => detectLocalTimeZone());
  const [validation, setValidation] = useState<PassphraseValidationDto>(() =>
    localPassphraseCheck("", ""),
  );

  // Hosted connect state (token only — NEVER book passphrase)
  const [hostUrl, setHostUrl] = useState(initialHostUrl ?? "");
  const [hostToken, setHostToken] = useState("");
  const [trustedCertPem, setTrustedCertPem] = useState("");
  const [saveToKeychain, setSaveToKeychain] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  useEffect(() => {
    if (isMobile) {
      setTab("hosted");
      setSaveToKeychain(true);
    }
  }, [isMobile]);

  useEffect(() => {
    setShowMobileManualConnect(!keychainHasToken);
  }, [keychainHasToken]);

  useEffect(() => {
    if (tab !== "create") {
      return;
    }
    const local = localPassphraseCheck(passphrase, confirmed);
    setValidation(local);

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void client
        .validatePassphrase(passphrase, confirmed)
        .then((res) => {
          if (!cancelled) {
            setValidation(res);
          }
        })
        .catch(() => {
          // Keep local validation result if transport check is unavailable.
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, passphrase, confirmed, client]);

  const timeZoneOptions = COMMON_TIME_ZONES.includes(timeZone)
    ? COMMON_TIME_ZONES
    : [timeZone, ...COMMON_TIME_ZONES];

  const canCreate =
    !submitting &&
    path.trim().length > 0 &&
    validation.ok &&
    acknowledgedLoss;

  const canUnlock = !submitting && path.trim().length > 0 && passphrase.length > 0;

  const hostUrlTrimmed = hostUrl.trim();
  const hostSchemeInsecure =
    hostUrlTrimmed.length > 0 && !isHttpsUrl(hostUrlTrimmed);
  const canConnectHosted =
    !submitting &&
    isHttpsUrl(hostUrlTrimmed) &&
    hostToken.trim().length > 0 &&
    trustedCertPem.trim().length > 0;

  const clearPassphrases = () => {
    setPassphrase("");
    setConfirmed("");
    setHostToken("");
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canCreate) {
      return;
    }
    setSubmitting(true);
    setErrorCode(null);
    const reqPath = path.trim();
    const first = passphrase;
    const second = confirmed;
    clearPassphrases();

    try {
      const status = await client.createBook({
        path: reqPath,
        passphrase: first,
        confirmed: second,
        acknowledged_loss: acknowledgedLoss,
        time_zone: timeZone,
      });
      setAcknowledgedLoss(false);
      onUnlocked(status);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorCode(ipcErr.code);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlockSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canUnlock) {
      return;
    }
    setSubmitting(true);
    setErrorCode(null);
    const reqPath = path.trim();
    const secret = passphrase;
    clearPassphrases();

    try {
      const status = await client.openBook({
        path: reqPath,
        passphrase: secret,
      });
      onUnlocked(status);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorCode(ipcErr.code);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConnectHostedSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUrl = hostUrl.trim();
    if (!isHttpsUrl(trimmedUrl)) {
      setErrorCode("insecure_scheme");
      return;
    }
    if (!canConnectHosted) {
      return;
    }
    setSubmitting(true);
    setErrorCode(null);
    const token = hostToken.trim();
    const certPem = trustedCertPem.trim();
    setHostToken("");

    try {
      const status = await client.connectHosted({
        url: trimmedUrl,
        token,
        trusted_cert_pem: certPem,
        save_to_keychain: isMobile ? saveToKeychain : false,
      });
      onUnlocked(status);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorCode(ipcErr.code);
    } finally {
      setSubmitting(false);
    }
  };

  const handleMobileKeychainUnlock = async () => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorCode(null);
    try {
      // Explicit OS unlock prompt happens natively in the OS keychain backend.
      const status = await client.unlockFromKeychain();
      onUnlocked(status);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorCode(ipcErr.code);
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearKeychain = async () => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorCode(null);
    try {
      await client.clearMobileKeychainToken();
      setShowMobileManualConnect(true);
      onKeychainCleared?.();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorCode(ipcErr.code);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page" data-testid={isMobile ? "mobile-unlock-screen" : "unlock-screen"}>
      <header className="auth-topbar">
        <div>
          <h1 className="brand-title">{t("app-name")}</h1>
          <div className="brand-tagline">{t("app-tagline")}</div>
        </div>
        <QuickAppearanceBar
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenFullSettings={onOpenSettings}
        />
      </header>

      <main className="auth-center">
        <section className="auth-card">
          {!isMobile ? (
            <div className="auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "unlock"}
                className="auth-tab"
                onClick={() => {
                  setTab("unlock");
                  setErrorCode(null);
                  clearPassphrases();
                }}
              >
                {t("auth-tab-unlock")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "create"}
                className="auth-tab"
                onClick={() => {
                  setTab("create");
                  setErrorCode(null);
                  clearPassphrases();
                }}
              >
                {t("auth-tab-create")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "hosted"}
                className="auth-tab"
                data-testid="auth-tab-hosted"
                onClick={() => {
                  setTab("hosted");
                  setErrorCode(null);
                  clearPassphrases();
                }}
              >
                {t("auth-tab-hosted")}
              </button>
            </div>
          ) : (
            <h2 style={{ margin: 0 }}>{t("auth-mobile-title")}</h2>
          )}

          {errorCode && (
            <div className="banner banner--error" role="alert" data-testid="auth-error-banner">
              <span>{formatError(errorCode)}</span>
            </div>
          )}

          {isMobile && keychainHasToken && !showMobileManualConnect ? (
            <div className="form-grid" data-testid="mobile-keychain-unlock-card">
              <div className="secret-box">
                <strong>{t("auth-mobile-keychain-title")}</strong>
                <div className="field-hint">{t("auth-mobile-keychain-note")}</div>
                {hostUrl && (
                  <div className="mono-num" style={{ fontSize: "12px" }}>
                    {t("book-status-hosted", { url: hostUrl })}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn-primary"
                disabled={submitting}
                data-testid="mobile-os-unlock-btn"
                onClick={() => void handleMobileKeychainUnlock()}
              >
                {submitting ? t("auth-hosted-connecting") : t("auth-mobile-os-unlock-submit")}
              </button>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={submitting}
                  data-testid="mobile-new-host-btn"
                  onClick={() => {
                    setErrorCode(null);
                    setShowMobileManualConnect(true);
                  }}
                >
                  {t("auth-mobile-new-connection")}
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  disabled={submitting}
                  data-testid="mobile-clear-keychain-btn"
                  onClick={() => void handleClearKeychain()}
                >
                  {t("auth-mobile-clear-keychain")}
                </button>
              </div>
            </div>
          ) : tab === "hosted" || isMobile ? (
            <form
              className="form-grid"
              data-testid="hosted-connect-form"
              onSubmit={(e) => void handleConnectHostedSubmit(e)}
            >
              <div className="field-hint">{t("auth-hosted-notice")}</div>

              <div className="field">
                <label className="field-label" htmlFor="hosted-url">
                  {t("auth-hosted-url")}
                </label>
                <input
                  id="hosted-url"
                  type="url"
                  data-testid="hosted-url-input"
                  value={hostUrl}
                  onChange={(e) => {
                    setHostUrl(e.target.value);
                    if (errorCode === "insecure_scheme") {
                      setErrorCode(null);
                    }
                  }}
                  placeholder={t("auth-hosted-url-placeholder")}
                  autoComplete="url"
                />
                {hostSchemeInsecure && (
                  <div
                    className="field-hint"
                    style={{ color: "var(--status-stale-text)" }}
                    data-testid="hosted-insecure-scheme-hint"
                  >
                    {formatError("insecure_scheme")}
                  </div>
                )}
              </div>

              <div className="field">
                <label className="field-label" htmlFor="hosted-token">
                  {t("auth-hosted-token")}
                </label>
                <input
                  id="hosted-token"
                  type="password"
                  data-testid="hosted-token-input"
                  value={hostToken}
                  onChange={(e) => setHostToken(e.target.value)}
                  autoComplete="off"
                />
                <div className="field-hint">{t("auth-hosted-token-hint")}</div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="hosted-cert-pem">
                  {t("auth-hosted-cert-pem")}
                </label>
                <textarea
                  id="hosted-cert-pem"
                  rows={4}
                  data-testid="hosted-cert-input"
                  value={trustedCertPem}
                  onChange={(e) => setTrustedCertPem(e.target.value)}
                  placeholder={t("auth-hosted-cert-placeholder")}
                />
              </div>

              {isMobile && (
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="hosted-save-keychain-checkbox"
                    checked={saveToKeychain}
                    onChange={(e) => setSaveToKeychain(e.target.checked)}
                  />
                  <span>{t("auth-hosted-save-keychain")}</span>
                </label>
              )}

              <button
                type="submit"
                className="btn-primary"
                disabled={!canConnectHosted}
                data-testid="hosted-connect-submit-btn"
              >
                {submitting ? t("auth-hosted-connecting") : t("auth-hosted-connect-submit")}
              </button>

              {isMobile && keychainHasToken && (
                <button
                  type="button"
                  className="btn-subtle"
                  onClick={() => {
                    setErrorCode(null);
                    setShowMobileManualConnect(false);
                  }}
                >
                  {t("auth-mobile-os-unlock-submit")}
                </button>
              )}
            </form>
          ) : tab === "unlock" ? (
            <form className="form-grid" onSubmit={(e) => void handleUnlockSubmit(e)}>
              <div className="field-hint">{t("auth-unlock-notice")}</div>
              <div className="field">
                <label className="field-label" htmlFor="unlock-path">
                  {t("auth-book-path")}
                </label>
                <input
                  id="unlock-path"
                  type="text"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder={t("auth-book-path-placeholder")}
                  autoComplete="off"
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="unlock-passphrase">
                  {t("auth-passphrase")}
                </label>
                <input
                  id="unlock-passphrase"
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  autoComplete="current-password"
                />
              </div>

              <button type="submit" className="btn-primary" disabled={!canUnlock}>
                {submitting ? t("auth-unlocking") : t("auth-unlock-submit")}
              </button>
            </form>
          ) : (
            <form className="form-grid" onSubmit={(e) => void handleCreateSubmit(e)}>
              <div className="banner banner--warning" role="note">
                <span>{t("auth-loss-warning")}</span>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-path">
                  {t("auth-book-path")}
                </label>
                <input
                  id="create-path"
                  type="text"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder={t("auth-book-path-placeholder")}
                  autoComplete="off"
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-passphrase">
                  {t("auth-passphrase")}
                </label>
                <input
                  id="create-passphrase"
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  autoComplete="new-password"
                />
                <div className="field-hint">{t("auth-passphrase-hint")}</div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-passphrase-confirm">
                  {t("auth-passphrase-confirm")}
                </label>
                <input
                  id="create-passphrase-confirm"
                  type="password"
                  value={confirmed}
                  onChange={(e) => setConfirmed(e.target.value)}
                  autoComplete="new-password"
                />
                {!validation.ok &&
                  validation.error &&
                  (passphrase.length > 0 || confirmed.length > 0) && (
                    <div className="field-hint" style={{ color: "var(--status-stale-text)" }}>
                      {formatError(validation.error)}
                    </div>
                  )}
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-timezone">
                  {t("auth-time-zone")}
                </label>
                <select
                  id="create-timezone"
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                >
                  {timeZoneOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={acknowledgedLoss}
                  onChange={(e) => setAcknowledgedLoss(e.target.checked)}
                />
                <span>{t("auth-loss-acknowledge")}</span>
              </label>

              <button type="submit" className="btn-primary" disabled={!canCreate}>
                {submitting ? t("auth-creating") : t("auth-create-submit")}
              </button>
            </form>
          )}
        </section>
      </main>

      <footer className="auth-origin">
        <span>{t("app-about-origin")}</span>
        {onOpenAbout && (
          <button
            type="button"
            className="btn-sm btn-subtle"
            style={{ marginLeft: "10px" }}
            data-testid="unlock-about-btn"
            onClick={onOpenAbout}
          >
            {t("nav-about")}
          </button>
        )}
      </footer>
    </div>
  );
}
