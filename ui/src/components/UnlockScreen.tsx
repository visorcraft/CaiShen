import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import { normalizeIpcError } from "@/ipc/client";
import type { BookStatusDto, DeviceSettingsDto, PassphraseValidationDto } from "@/ipc/types";
import { FolderPathInput } from "./FolderPathInput";
import { QuickAppearanceBar } from "./SettingsModal";
import { StatusBanner } from "./StatusBanner";
import { TabBar, type TabOption } from "./TabBar";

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
  if (Array.from(first).length < 8) {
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

type AuthTabId = "unlock" | "create" | "hosted";

export const UnlockScreen = memo(function UnlockScreen({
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
  const [tab, setTab] = useState<AuthTabId>(isMobile ? "hosted" : "unlock");
  const [showMobileManualConnect, setShowMobileManualConnect] = useState(
    !keychainHasToken,
  );
  const [path, setPath] = useState(initialPath ?? "");
  const [passphrase, setPassphrase] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [showSecretInput, setShowSecretInput] = useState(false);
  const [acknowledgedLoss, setAcknowledgedLoss] = useState(false);
  const [timeZone, setTimeZone] = useState<string>(() => detectLocalTimeZone());
  const [validation, setValidation] = useState<PassphraseValidationDto>(() =>
    localPassphraseCheck("", ""),
  );

  // Hosted connect state (token only - NEVER book passphrase)
  const [hostUrl, setHostUrl] = useState(initialHostUrl ?? "");
  const [hostToken, setHostToken] = useState("");
  const [trustedCertPem, setTrustedCertPem] = useState("");
  const [saveToKeychain, setSaveToKeychain] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const unlockPathInputRef = useRef<HTMLInputElement | null>(null);
  const createPathInputRef = useRef<HTMLInputElement | null>(null);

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

  const authTabs = useMemo<readonly TabOption<AuthTabId>[]>(
    () => [
      { id: "unlock", label: t("auth-tab-unlock") },
      { id: "create", label: t("auth-tab-create") },
      { id: "hosted", label: t("auth-tab-hosted"), testId: "auth-tab-hosted" },
    ],
    [t],
  );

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
    setShowSecretInput(false);
  };

  const handleTabSelect = (nextTab: AuthTabId) => {
    setTab(nextTab);
    setErrorCode(null);
    clearPassphrases();
  };

  const handleBrowseDirectory = async (mode: "open" | "create") => {
    if (browsing || submitting) {
      return;
    }
    setBrowsing(true);
    try {
      const picked = await client.pickBookDirectory(mode, path.trim() || null);
      if (picked && picked.trim().length > 0) {
        setPath(picked);
        setErrorCode(null);
        const inputEl =
          mode === "open" ? unlockPathInputRef.current : createPathInputRef.current;
        if (inputEl) {
          inputEl.focus();
          const len = picked.length;
          inputEl.setSelectionRange(len, len);
        }
      }
    } catch {
      // Leave existing editable path intact if native dialog is unavailable.
    } finally {
      setBrowsing(false);
    }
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
    setShowSecretInput(false);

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

  const errorBanner = errorCode ? { kind: "error" as const, text: formatError(errorCode) } : null;

  return (
    <div className="auth-page" data-testid={isMobile ? "mobile-unlock-screen" : "unlock-screen"}>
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
        <section className="auth-card">
          {!isMobile ? (
            <TabBar
              tabs={authTabs}
              activeTab={tab}
              variant="auth"
              ariaLabel={t("app-name")}
              onSelect={handleTabSelect}
            />
          ) : (
            <h2 style={{ margin: 0 }}>{t("auth-mobile-title")}</h2>
          )}

          <StatusBanner banner={errorBanner} testId="auth-error-banner" role="alert" />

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
                <div className="password-input-wrap">
                  <input
                    id="hosted-token"
                    className="password-input"
                    type={showSecretInput ? "text" : "password"}
                    data-testid="hosted-token-input"
                    value={hostToken}
                    onChange={(e) => setHostToken(e.target.value)}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    aria-pressed={showSecretInput}
                    data-testid="hosted-token-toggle-btn"
                    onClick={() => setShowSecretInput((prev) => !prev)}
                  >
                    {showSecretInput ? t("secret-hide") : t("secret-reveal")}
                  </button>
                </div>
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
                <FolderPathInput
                  id="unlock-path"
                  inputRef={unlockPathInputRef}
                  value={path}
                  placeholder={t("auth-book-path-placeholder")}
                  inputTestId="unlock-path-input"
                  browseTestId="unlock-browse-btn"
                  browseTitle={t("auth-browse-folder-aria")}
                  browseLabel={t("auth-browse-folder")}
                  disabled={submitting || browsing}
                  onChange={setPath}
                  onBrowse={() => void handleBrowseDirectory("open")}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="unlock-passphrase">
                  {t("auth-passphrase")}
                </label>
                <div className="password-input-wrap">
                  <input
                    id="unlock-passphrase"
                    className="password-input"
                    type={showSecretInput ? "text" : "password"}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    aria-pressed={showSecretInput}
                    data-testid="unlock-passphrase-toggle-btn"
                    onClick={() => setShowSecretInput((prev) => !prev)}
                  >
                    {showSecretInput ? t("secret-hide") : t("secret-reveal")}
                  </button>
                </div>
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
                <FolderPathInput
                  id="create-path"
                  inputRef={createPathInputRef}
                  value={path}
                  placeholder={t("auth-book-path-placeholder")}
                  inputTestId="create-path-input"
                  browseTestId="create-browse-btn"
                  browseTitle={t("auth-browse-folder-aria")}
                  browseLabel={t("auth-browse-folder")}
                  disabled={submitting || browsing}
                  onChange={setPath}
                  onBrowse={() => void handleBrowseDirectory("create")}
                />
                <div className="field-hint">{t("auth-book-create-path-hint")}</div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-passphrase">
                  {t("auth-passphrase")}
                </label>
                <div className="password-input-wrap">
                  <input
                    id="create-passphrase"
                    className="password-input"
                    type={showSecretInput ? "text" : "password"}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    aria-pressed={showSecretInput}
                    data-testid="create-passphrase-toggle-btn"
                    onClick={() => setShowSecretInput((prev) => !prev)}
                  >
                    {showSecretInput ? t("secret-hide") : t("secret-reveal")}
                  </button>
                </div>
                <div className="field-hint">{t("auth-passphrase-hint")}</div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-passphrase-confirm">
                  {t("auth-passphrase-confirm")}
                </label>
                <input
                  id="create-passphrase-confirm"
                  type={showSecretInput ? "text" : "password"}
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
});
