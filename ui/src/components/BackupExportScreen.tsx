import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  BackupResultDto,
  ExportRegisterCsvDto,
  ExportableRegistersDto,
} from "@/ipc/types";

const REGISTER_LABEL_KEYS: Record<string, StaticMessageId> = {
  account: "ccol-reg-account",
  balance_observation: "bk-reg-balance-observation",
  benefits_record: "bk-reg-benefits-record",
  budget_line: "ccol-reg-budget-line",
  contribution_entry: "bk-reg-contribution-entry",
  contribution_limit: "bk-reg-contribution-limit",
  credit_score: "bk-reg-credit-score",
  employment: "ccol-reg-employment",
  identity_document: "ccol-reg-identity-document",
  income_line: "bk-reg-income-line",
  institution: "bk-reg-institution",
  login: "bk-reg-login",
  loyalty_activity: "bk-reg-loyalty-activity",
  loyalty_program: "ccol-reg-loyalty-program",
  person: "ccol-reg-person",
  pinned_link: "bk-reg-pinned-link",
  policy: "ccol-reg-policy",
  property: "ccol-reg-property",
  quote: "bk-reg-quote",
  service: "ccol-reg-service",
  snapshot: "bk-reg-snapshot",
  tax_installment: "bk-reg-tax-installment",
  tax_payment: "bk-reg-tax-payment",
  tax_year: "ccol-reg-tax-year",
  vehicle: "ccol-reg-vehicle",
};

function countCsvDataRows(csv: string): number {
  const lines = csv.replace(/\r\n/g, "\n").split("\n").filter((l) => l.length > 0);
  return Math.max(0, lines.length - 1);
}

export interface BackupExportScreenProps {
  client: CaiShenClient;
  exportable: ExportableRegistersDto;
  mode?: "embedded" | "hosted";
  readOnly?: boolean;
  lockEpoch: number;
  sessionGenRef?: MutableRefObject<number>;
  onLockedError: () => void;
}

export function BackupExportScreen({
  client,
  exportable,
  mode = "embedded",
  readOnly = false,
  lockEpoch,
  sessionGenRef,
  onLockedError,
}: BackupExportScreenProps) {
  const { locale, t, formatError } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const isHosted = mode === "hosted";
  const localGenRef = useRef(0);
  const prevLockEpochRef = useRef(lockEpoch);
  const mountedRef = useRef(true);

  if (prevLockEpochRef.current !== lockEpoch) {
    prevLockEpochRef.current = lockEpoch;
    localGenRef.current += 1;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      localGenRef.current += 1;
    };
  }, []);

  const captureSessionToken = () => ({
    sessionGen: sessionGenRef?.current ?? 0,
    localGen: localGenRef.current,
  });

  const isSessionTokenValid = (token: { sessionGen: number; localGen: number }) =>
    mountedRef.current &&
    (sessionGenRef ? sessionGenRef.current === token.sessionGen : true) &&
    localGenRef.current === token.localGen;

  // Encrypted backup state
  const [destPath, setDestPath] = useState("");
  const [browsingDest, setBrowsingDest] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupResult, setBackupResult] = useState<BackupResultDto | null>(null);
  const [hostedBackupDone, setHostedBackupDone] = useState<boolean | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const destPathInputRef = useRef<HTMLInputElement | null>(null);

  // Per-register CSV export state (include_secrets STRICTLY defaults false)
  const safeRegisters = useMemo(
    () => exportable.registers.filter((r) => !r.startsWith("__kit_")),
    [exportable.registers],
  );
  const [selectedRegister, setSelectedRegister] = useState<string>(
    safeRegisters[0] ?? "account",
  );
  const [outputPath, setOutputPath] = useState("");
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [plaintextConfirmed, setPlaintextConfirmed] = useState(false);
  const [typedBookName, setTypedBookName] = useState("");
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvResult, setCsvResult] = useState<ExportRegisterCsvDto | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);

  // Keep selected register valid when exportable list updates.
  useEffect(() => {
    if (safeRegisters.length > 0 && !safeRegisters.includes(selectedRegister)) {
      setSelectedRegister(safeRegisters[0]!);
    }
  }, [safeRegisters, selectedRegister]);

  // Wipe exported CSV previews, paths, and secret confirmations immediately on lock.
  useEffect(() => {
    setDestPath("");
    setBackupResult(null);
    setHostedBackupDone(null);
    setBackupError(null);
    setOutputPath("");
    setIncludeSecrets(false);
    setPlaintextConfirmed(false);
    setTypedBookName("");
    setCsvResult(null);
    setCsvError(null);
  }, [lockEpoch]);

  const formatByteLen = (byteLen: number): string => {
    if (byteLen >= 1024 * 1024) {
      const whole = Math.floor(byteLen / (1024 * 1024));
      const tenths = Math.floor(((byteLen % (1024 * 1024)) * 10) / (1024 * 1024));
      return t("att-size-mb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
    }
    if (byteLen >= 1024) {
      const whole = Math.floor(byteLen / 1024);
      const tenths = Math.floor(((byteLen % 1024) * 10) / 1024);
      return t("att-size-kb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
    }
    return t("att-size-bytes", { value: numFmt.format(byteLen) });
  };

  const localizeRegister = (reg: string): string => {
    const key = REGISTER_LABEL_KEYS[reg];
    return key ? t(key) : reg;
  };

  // SPEC.md §19 & PLAN.md Task 9:
  // Export button stays disabled until typed book name matches EXACTLY (no `.trim()`)
  // AND plaintext confirmation is accepted.
  const secretsGuardSatisfied =
    !includeSecrets ||
    (plaintextConfirmed &&
      exportable.book_name.length > 0 &&
      typedBookName === exportable.book_name);
  const canExportCsv = !csvBusy && selectedRegister.length > 0 && secretsGuardSatisfied;

  const handleBrowseBackupDest = async () => {
    if (browsingDest || backupBusy || readOnly) {
      return;
    }
    const token = captureSessionToken();
    setBrowsingDest(true);
    try {
      const picked = await client.pickBookDirectory("backup", destPath.trim() || null);
      if (!isSessionTokenValid(token)) {
        return;
      }
      if (picked && picked.trim().length > 0) {
        setDestPath(picked);
        setBackupError(null);
        const inputEl = destPathInputRef.current;
        if (inputEl) {
          inputEl.focus();
          const len = picked.length;
          inputEl.setSelectionRange(len, len);
        }
      }
    } catch {
      // Keep existing editable path intact if native dialog is unavailable.
    } finally {
      if (mountedRef.current) {
        setBrowsingDest(false);
      }
    }
  };

  const handleRunBackup = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = destPath.trim();
    if (!trimmed || backupBusy || readOnly) {
      return;
    }
    const token = captureSessionToken();
    setBackupBusy(true);
    setBackupError(null);
    setBackupResult(null);
    try {
      const res = await client.backupBook(trimmed);
      if (!isSessionTokenValid(token)) {
        return;
      }
      setBackupResult(res);
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBackupError(formatError(ipcErr.code));
    } finally {
      if (mountedRef.current) {
        setBackupBusy(false);
      }
    }
  };

  const handleHostedRequestBackup = async () => {
    if (backupBusy || readOnly) {
      return;
    }
    const token = captureSessionToken();
    setBackupBusy(true);
    setBackupError(null);
    setHostedBackupDone(null);
    try {
      const res = await client.hostedRequestBackup();
      if (!isSessionTokenValid(token)) {
        return;
      }
      if (res.backup_completed) {
        setHostedBackupDone(true);
      } else {
        setBackupError(t("bk-hosted-backup-failed"));
      }
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBackupError(formatError(ipcErr.code));
    } finally {
      if (mountedRef.current) {
        setBackupBusy(false);
      }
    }
  };

  const handleToggleIncludeSecrets = (checked: boolean) => {
    setIncludeSecrets(checked);
    setCsvError(null);
    if (!checked) {
      setPlaintextConfirmed(false);
      setTypedBookName("");
    }
  };

  const handleExportCsv = async (e: FormEvent) => {
    e.preventDefault();
    // Defense-in-depth: NEVER invoke export_register_csv with include_secrets: true prematurely.
    if (!canExportCsv) {
      return;
    }
    if (
      includeSecrets &&
      (!plaintextConfirmed || typedBookName !== exportable.book_name)
    ) {
      return;
    }

    const token = captureSessionToken();
    setCsvBusy(true);
    setCsvError(null);
    setCsvResult(null);
    try {
      const trimmedOut = outputPath.trim();
      const res = await client.exportRegisterCsv({
        register: selectedRegister,
        include_secrets: includeSecrets,
        typed_book_name: includeSecrets ? typedBookName : null,
        plaintext_confirmed: includeSecrets ? plaintextConfirmed : false,
        output_path: trimmedOut.length > 0 ? trimmedOut : null,
      });
      if (!isSessionTokenValid(token)) {
        return;
      }
      setCsvResult(res);

      // Browser/WebView download fallback when no desktop file path was specified.
      if (
        !res.saved_path &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
      ) {
        const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8" });
        const objectUrl = URL.createObjectURL(blob);
        try {
          if (!isSessionTokenValid(token)) {
            return;
          }
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = `${res.register}.csv`;
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } finally {
          if (typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objectUrl);
          }
        }
      }
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setCsvError(formatError(ipcErr.code));
    } finally {
      if (mountedRef.current) {
        setCsvBusy(false);
      }
    }
  };

  return (
    <section className="screen-shell" data-testid="backup-export-screen">
      <div className="screen-header">
        <div>
          <h2 className="screen-title">{t("bk-title")}</h2>
          <p className="screen-subtitle">{t("bk-subtitle")}</p>
        </div>
      </div>

      <div className="banner banner--info" data-testid="bk-policy-note">
        <span>{t("bk-policy-note")}</span>
      </div>

      {/* Section 1: Encrypted Backup (embedded picks local path; hosted requests server backup without path) */}
      {isHosted ? (
        <section className="panel" data-testid="bk-hosted-backup-section">
          <h3>{t("bk-hosted-backup-title")}</h3>
          <p className="muted-text" data-testid="bk-hosted-backup-note">
            {t("bk-hosted-backup-note")}
          </p>

          {backupError && (
            <div className="banner banner--error" role="alert" data-testid="bk-backup-error">
              <span>{backupError}</span>
            </div>
          )}

          {hostedBackupDone && (
            <div
              className="banner banner--success"
              role="status"
              data-testid="bk-hosted-backup-result"
            >
              <span>{t("bk-hosted-backup-success")}</span>
            </div>
          )}

          <div className="form-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={backupBusy || readOnly}
              data-testid="bk-hosted-backup-btn"
              onClick={() => void handleHostedRequestBackup()}
            >
              {t("bk-hosted-backup-action")}
            </button>
          </div>
        </section>
      ) : (
        <form
          className="panel"
          data-testid="bk-backup-form"
          onSubmit={(e) => void handleRunBackup(e)}
        >
          <h3>{t("bk-backup-title")}</h3>
          <p className="muted-text" data-testid="bk-backup-security-note">
            {t("bk-backup-security-note")}
          </p>

          {backupError && (
            <div className="banner banner--error" role="alert" data-testid="bk-backup-error">
              <span>{backupError}</span>
            </div>
          )}

          {backupResult && (
            <div className="banner banner--success" role="status" data-testid="bk-backup-result">
              <span>
                {t("bk-backup-success", {
                  path: backupResult.dest_path,
                  files: backupResult.files_copied,
                  size: formatByteLen(backupResult.bytes_copied),
                })}
              </span>
            </div>
          )}

          <div className="form-grid">
            <div className="field">
              <label className="field-label" htmlFor="bk-dest-path">
                {t("bk-dest-path-label")}
              </label>
              <div className="path-picker">
                <input
                  ref={destPathInputRef}
                  id="bk-dest-path"
                  type="text"
                  className="path-picker-input"
                  data-testid="bk-dest-path-input"
                  placeholder={t("bk-dest-path-placeholder")}
                  value={destPath}
                  onChange={(e) => setDestPath(e.target.value)}
                />
                <button
                  type="button"
                  className="path-picker-btn"
                  data-testid="bk-dest-browse-btn"
                  title={t("bk-browse-folder-aria")}
                  disabled={backupBusy || browsingDest || readOnly}
                  onClick={() => void handleBrowseBackupDest()}
                >
                  <svg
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
                    <path d="M3 7a2 2 0 0 1 2-2h4.6a2 2 0 0 1 1.5.7l1.4 1.6a2 2 0 0 0 1.5.7H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
                  </svg>
                  <span>{t("auth-browse-folder")}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="form-actions">
            <button
              type="submit"
              className="btn-primary"
              disabled={backupBusy || readOnly || destPath.trim().length === 0}
              data-testid="bk-run-backup-btn"
            >
              {t("bk-run-backup")}
            </button>
          </div>
        </form>
      )}

      {/* Section 2: Per-register CSV Export */}
      <form
        className="panel"
        data-testid="bk-csv-form"
        onSubmit={(e) => void handleExportCsv(e)}
      >
        <h3>{t("bk-csv-title")}</h3>

        {csvError && (
          <div className="banner banner--error" role="alert" data-testid="bk-csv-error">
            <span>{csvError}</span>
          </div>
        )}

        <div className="form-grid">
          <label className="field">
            <span>{t("bk-register-label")}</span>
            <select
              data-testid="bk-register-select"
              value={selectedRegister}
              onChange={(e) => setSelectedRegister(e.target.value)}
            >
              {safeRegisters.map((reg) => (
                <option key={reg} value={reg}>
                  {localizeRegister(reg)}
                </option>
              ))}
            </select>
          </label>

          {!isHosted && (
            <label className="field">
              <span>{t("bk-output-path-label")}</span>
              <input
                type="text"
                data-testid="bk-output-path-input"
                placeholder={t("bk-output-path-placeholder")}
                value={outputPath}
                onChange={(e) => setOutputPath(e.target.value)}
              />
            </label>
          )}
        </div>

        <div className="field">
          <label className="checkbox-row">
            <input
              type="checkbox"
              data-testid="bk-include-secrets-toggle"
              checked={includeSecrets}
              onChange={(e) => handleToggleIncludeSecrets(e.target.checked)}
            />
            <span>{t("bk-include-secrets")}</span>
          </label>
          {!includeSecrets && (
            <p className="muted-text" data-testid="bk-secrets-omitted-note">
              {t("bk-secrets-omitted-note")}
            </p>
          )}
        </div>

        {includeSecrets && (
          <div className="secret-box" data-testid="bk-secrets-guard">
            <div className="banner banner--error" role="alert" data-testid="bk-plaintext-warning">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 1.5L15 14H1L8 1.5Z" fill="currentColor" />
              </svg>
              <span>{t("bk-plaintext-warning")}</span>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                data-testid="bk-plaintext-confirm-checkbox"
                checked={plaintextConfirmed}
                onChange={(e) => setPlaintextConfirmed(e.target.checked)}
              />
              <span>{t("bk-plaintext-confirm")}</span>
            </label>

            <label className="field">
              <span>{t("bk-type-book-name", { bookName: exportable.book_name })}</span>
              <input
                type="text"
                autoComplete="off"
                data-testid="bk-typed-book-name-input"
                placeholder={t("bk-type-book-name-placeholder", {
                  bookName: exportable.book_name,
                })}
                value={typedBookName}
                onChange={(e) => setTypedBookName(e.target.value)}
              />
            </label>
          </div>
        )}

        <div className="form-actions">
          <button
            type="submit"
            className={includeSecrets ? "btn-danger" : "btn-primary"}
            disabled={!canExportCsv}
            data-testid="bk-export-csv-btn"
          >
            {includeSecrets ? t("bk-export-csv-with-secrets") : t("bk-export-csv")}
          </button>
        </div>

        {csvResult && (
          <div className="secret-box" data-testid="bk-csv-result">
            <div className="banner banner--success" role="status">
              <span>
                {csvResult.saved_path
                  ? t("bk-csv-saved", {
                      register: localizeRegister(csvResult.register),
                      path: csvResult.saved_path,
                      rows: countCsvDataRows(csvResult.csv),
                    })
                  : t("bk-csv-downloaded", {
                      register: localizeRegister(csvResult.register),
                      rows: countCsvDataRows(csvResult.csv),
                    })}
              </span>
            </div>
            <div className="field-label">
              {t("bk-csv-preview-label", { register: localizeRegister(csvResult.register) })}
            </div>
            <pre
              className="mono"
              style={{ overflowX: "auto", maxHeight: "220px" }}
              data-testid="bk-csv-preview"
            >
              {csvResult.csv}
            </pre>
          </div>
        )}
      </form>
    </section>
  );
}
