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

export interface UnlockScreenProps {
  client: CaiShenClient;
  initialPath?: string | null;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  onOpenSettings: () => void;
  onOpenAbout?: () => void;
  onUnlocked: (status: BookStatusDto) => void;
}

export function UnlockScreen({
  client,
  initialPath,
  settings,
  onUpdateSettings,
  onOpenSettings,
  onOpenAbout,
  onUnlocked,
}: UnlockScreenProps) {
  const { t, formatError } = useI18n();
  const [tab, setTab] = useState<"unlock" | "create">("unlock");
  const [path, setPath] = useState(initialPath ?? "");
  const [passphrase, setPassphrase] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [acknowledgedLoss, setAcknowledgedLoss] = useState(false);
  const [timeZone, setTimeZone] = useState<string>(() => detectLocalTimeZone());
  const [validation, setValidation] = useState<PassphraseValidationDto>(() =>
    localPassphraseCheck("", ""),
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== "create") {
      return;
    }
    const local = localPassphraseCheck(passphrase, confirmed);
    setValidation(local);

    let cancelled = false;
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

    return () => {
      cancelled = true;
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

  const clearPassphrases = () => {
    setPassphrase("");
    setConfirmed("");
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

  return (
    <div className="auth-page">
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
          </div>

          {errorCode && (
            <div className="banner banner--error" role="alert">
              <span>{formatError(errorCode)}</span>
            </div>
          )}

          {tab === "unlock" ? (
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
                {!validation.ok && validation.error && (passphrase.length > 0 || confirmed.length > 0) && (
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
