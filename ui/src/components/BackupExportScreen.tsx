import {
  memo,
  useEffect,
  useLayoutEffect,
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
import { FolderPathInput } from "./FolderPathInput";
import { ScreenHeader } from "./ScreenHeader";
import { useToast } from "./ToastProvider";
import { formatByteSize } from "./formHelpers";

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

/**
 * Counts RFC 4180 CSV data records (excluding the header row), respecting
 * quoted fields containing embedded newlines and doubled `""` quotes.
 */
export function countCsvDataRows(csv: string): number {
  if (!csv) {
    return 0;
  }
  let inQuotes = false;
  let records = 0;
  let currentRecordHasContent = false;
  for (let i = 0; i < csv.length; i += 1) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csv[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      currentRecordHasContent = true;
    } else if (ch === "\r") {
      if (csv[i + 1] === "\n") {
        i += 1;
      }
      if (currentRecordHasContent) {
        records += 1;
        currentRecordHasContent = false;
      }
    } else if (ch === "\n") {
      if (currentRecordHasContent) {
        records += 1;
        currentRecordHasContent = false;
      }
    } else {
      currentRecordHasContent = true;
    }
  }
  if (currentRecordHasContent) {
    records += 1;
  }
  return Math.max(0, records - 1);
}

interface ScopedExportState {
  lockEpoch: number;
  destPath: string;
  backupResult: BackupResultDto | null;
  hostedBackupDone: boolean | null;
  backupError: string | null;
  outputPath: string;
  includeSecrets: boolean;
  plaintextConfirmed: boolean;
  typedBookName: string;
  csvResult: ExportRegisterCsvDto | null;
  csvError: string | null;
}

function emptyScopedExportState(lockEpoch: number): ScopedExportState {
  return {
    lockEpoch,
    destPath: "",
    backupResult: null,
    hostedBackupDone: null,
    backupError: null,
    outputPath: "",
    includeSecrets: false,
    plaintextConfirmed: false,
    typedBookName: "",
    csvResult: null,
    csvError: null,
  };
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

export const BackupExportScreen = memo(function BackupExportScreen({
  client,
  exportable,
  mode = "embedded",
  readOnly = false,
  lockEpoch,
  sessionGenRef,
  onLockedError,
}: BackupExportScreenProps) {
  const { locale, t, formatError } = useI18n();
  const { pushToast } = useToast();
  const numFmt = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const isHosted = mode === "hosted";
  const localGenRef = useRef(0);
  const latestLockEpochRef = useRef(lockEpoch);
  const mountedRef = useRef(true);

  const [scoped, setScoped] = useState<ScopedExportState>(() =>
    emptyScopedExportState(lockEpoch),
  );
  const [browsingDest, setBrowsingDest] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const destPathInputRef = useRef<HTMLInputElement | null>(null);

  // Pure render-time derivation: never leak stale CSV previews or paths across lockEpoch under StrictMode.
  const viewState =
    scoped.lockEpoch === lockEpoch ? scoped : emptyScopedExportState(lockEpoch);

  const patchScoped = (patch: Partial<Omit<ScopedExportState, "lockEpoch">>) => {
    setScoped((prev) => {
      const base =
        prev.lockEpoch === latestLockEpochRef.current
          ? prev
          : emptyScopedExportState(latestLockEpochRef.current);
      return { ...base, ...patch };
    });
  };

  useLayoutEffect(() => {
    if (latestLockEpochRef.current !== lockEpoch) {
      latestLockEpochRef.current = lockEpoch;
      localGenRef.current += 1;
      setScoped(emptyScopedExportState(lockEpoch));
    }
  }, [lockEpoch]);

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
    lockEpoch: latestLockEpochRef.current,
  });

  const isSessionTokenValid = (token: {
    sessionGen: number;
    localGen: number;
    lockEpoch: number;
  }) =>
    mountedRef.current &&
    (sessionGenRef ? sessionGenRef.current === token.sessionGen : true) &&
    localGenRef.current === token.localGen &&
    latestLockEpochRef.current === token.lockEpoch;

  // Per-register CSV export state (include_secrets STRICTLY defaults false)
  const safeRegisters = useMemo(
    () => exportable.registers.filter((r) => !r.startsWith("__kit_")),
    [exportable.registers],
  );
  const [selectedRegister, setSelectedRegister] = useState<string>(
    safeRegisters[0] ?? "account",
  );

  // Keep selected register valid when exportable list updates.
  useEffect(() => {
    if (safeRegisters.length > 0 && !safeRegisters.includes(selectedRegister)) {
      setSelectedRegister(safeRegisters[0]!);
    }
  }, [safeRegisters, selectedRegister]);

  const localizeRegister = (reg: string): string => {
    const key = REGISTER_LABEL_KEYS[reg];
    return key ? t(key) : reg;
  };

  // SPEC.md §19 & PLAN.md Task 9:
  // Export button stays disabled until typed book name matches EXACTLY (no `.trim()`)
  // AND plaintext confirmation is accepted.
  const secretsGuardSatisfied =
    !viewState.includeSecrets ||
    (viewState.plaintextConfirmed &&
      exportable.book_name.length > 0 &&
      viewState.typedBookName === exportable.book_name);
  const canExportCsv = !csvBusy && selectedRegister.length > 0 && secretsGuardSatisfied;

  const handleBrowseBackupDest = async () => {
    if (browsingDest || backupBusy || readOnly) {
      return;
    }
    const token = captureSessionToken();
    setBrowsingDest(true);
    try {
      const picked = await client.pickBookDirectory("backup", viewState.destPath.trim() || null);
      if (!isSessionTokenValid(token)) {
        return;
      }
      if (picked && picked.trim().length > 0) {
        patchScoped({ destPath: picked, backupError: null });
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
    const trimmed = viewState.destPath.trim();
    if (!trimmed || backupBusy || readOnly) {
      return;
    }
    const token = captureSessionToken();
    setBackupBusy(true);
    patchScoped({ backupError: null, backupResult: null });
    try {
      const res = await client.backupBook(trimmed);
      if (!isSessionTokenValid(token)) {
        return;
      }
      patchScoped({ backupResult: res });
      pushToast({
        kind: "success",
        text: t("backup-guide-toast-backup-ok", {
          files: res.files_copied,
          size: formatByteSize(res.bytes_copied, t, numFmt),
        }),
      });
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      patchScoped({ backupError: formatError(ipcErr.code) });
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
    patchScoped({ backupError: null, hostedBackupDone: null });
    try {
      const res = await client.hostedRequestBackup();
      if (!isSessionTokenValid(token)) {
        return;
      }
      if (res.backup_completed) {
        patchScoped({ hostedBackupDone: true });
        pushToast({
          kind: "success",
          text: t("backup-guide-toast-hosted-backup-ok"),
        });
      } else {
        patchScoped({ backupError: t("bk-hosted-backup-failed") });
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
      patchScoped({ backupError: formatError(ipcErr.code) });
    } finally {
      if (mountedRef.current) {
        setBackupBusy(false);
      }
    }
  };

  const handleToggleIncludeSecrets = (checked: boolean) => {
    patchScoped({
      includeSecrets: checked,
      csvError: null,
      ...(checked ? {} : { plaintextConfirmed: false, typedBookName: "" }),
    });
  };

  const handleExportCsv = async (e: FormEvent) => {
    e.preventDefault();
    // Defense-in-depth: NEVER invoke export_register_csv with include_secrets: true prematurely.
    if (!canExportCsv) {
      return;
    }
    if (
      viewState.includeSecrets &&
      (!viewState.plaintextConfirmed || viewState.typedBookName !== exportable.book_name)
    ) {
      return;
    }

    const token = captureSessionToken();
    setCsvBusy(true);
    patchScoped({ csvError: null, csvResult: null });
    try {
      const trimmedOut = viewState.outputPath.trim();
      const res = await client.exportRegisterCsv({
        register: selectedRegister,
        include_secrets: viewState.includeSecrets,
        typed_book_name: viewState.includeSecrets ? viewState.typedBookName : null,
        plaintext_confirmed: viewState.includeSecrets ? viewState.plaintextConfirmed : false,
        output_path: trimmedOut.length > 0 ? trimmedOut : null,
      });
      if (!isSessionTokenValid(token)) {
        return;
      }
      patchScoped({ csvResult: res });
      pushToast({
        kind: viewState.includeSecrets ? "warning" : "success",
        text: t("backup-guide-toast-csv-ok", {
          register: localizeRegister(res.register),
          rows: countCsvDataRows(res.csv),
        }),
      });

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
      patchScoped({ csvError: formatError(ipcErr.code) });
    } finally {
      if (mountedRef.current) {
        setCsvBusy(false);
      }
    }
  };

  return (
    <section className="screen-shell" data-testid="backup-export-screen">
      <ScreenHeader title={t("bk-title")} subtitle={t("bk-subtitle")} />

      <div className="banner banner--info" data-testid="bk-policy-note">
        <span>{t("bk-policy-note")}</span>
      </div>

      <div className="backup-guided-grid">
        {/* Section 1: Encrypted Backup (embedded picks local path; hosted requests server backup without path) */}
        {isHosted ? (
          <section
            className="panel backup-guided-card backup-guided-card--encrypted"
            data-testid="bk-hosted-backup-section"
          >
            <div className="backup-card-header">
              <h3>{t("bk-hosted-backup-title")}</h3>
              <span
                className="badge badge--fresh"
                data-testid="backup-encrypted-badge"
              >
                {t("backup-guide-encrypted-badge")}
              </span>
            </div>
            <p className="muted-text" data-testid="bk-hosted-backup-note">
              {t("bk-hosted-backup-note")}
            </p>
            <ul className="backup-checklist">
              <li>
                <span className="backup-checklist-mark" aria-hidden="true">
                  ✓
                </span>
                <span>{t("backup-guide-hosted-item-server")}</span>
              </li>
              <li>
                <span className="backup-checklist-mark" aria-hidden="true">
                  ✓
                </span>
                <span>{t("backup-guide-hosted-item-encrypted")}</span>
              </li>
              <li>
                <span className="backup-checklist-mark" aria-hidden="true">
                  ✓
                </span>
                <span>{t("backup-guide-encrypted-item-passphrase")}</span>
              </li>
            </ul>

            {viewState.backupError && (
              <div className="banner banner--error" role="alert" data-testid="bk-backup-error">
                <span>{viewState.backupError}</span>
              </div>
            )}

            {viewState.hostedBackupDone && (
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
                aria-busy={backupBusy || undefined}
                data-testid="bk-hosted-backup-btn"
                onClick={() => void handleHostedRequestBackup()}
              >
                {t("bk-hosted-backup-action")}
              </button>
            </div>
          </section>
        ) : (
          <form
            className="panel backup-guided-card backup-guided-card--encrypted"
            data-testid="bk-backup-form"
            aria-busy={backupBusy || undefined}
            onSubmit={(e) => void handleRunBackup(e)}
          >
            <div className="backup-card-header">
              <h3>{t("bk-backup-title")}</h3>
              <span
                className="badge badge--fresh"
                data-testid="backup-encrypted-badge"
              >
                {t("backup-guide-encrypted-badge")}
              </span>
            </div>
            <p className="muted-text">{t("backup-guide-encrypted-summary")}</p>
            <ul className="backup-checklist">
              <li>
                <span className="backup-checklist-mark" aria-hidden="true">
                  ✓
                </span>
                <span>{t("backup-guide-encrypted-item-tables")}</span>
              </li>
              <li>
                <span className="backup-checklist-mark" aria-hidden="true">
                  ✓
                </span>
                <span>{t("backup-guide-encrypted-item-attachments")}</span>
              </li>
              <li>
                <span className="backup-checklist-mark" aria-hidden="true">
                  ✓
                </span>
                <span>{t("backup-guide-encrypted-item-passphrase")}</span>
              </li>
            </ul>
            <p className="muted-text" data-testid="bk-backup-security-note">
              {t("bk-backup-security-note")}
            </p>

            {viewState.backupError && (
              <div className="banner banner--error" role="alert" data-testid="bk-backup-error">
                <span>{viewState.backupError}</span>
              </div>
            )}

            {viewState.backupResult && (
              <div className="banner banner--success" role="status" data-testid="bk-backup-result">
                <span>
                  {t("bk-backup-success", {
                    path: viewState.backupResult.dest_path,
                    files: viewState.backupResult.files_copied,
                    size: formatByteSize(viewState.backupResult.bytes_copied, t, numFmt),
                  })}
                </span>
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="bk-dest-path">
                  {t("bk-dest-path-label")}
                </label>
                <FolderPathInput
                  id="bk-dest-path"
                  inputRef={destPathInputRef}
                  value={viewState.destPath}
                  placeholder={t("bk-dest-path-placeholder")}
                  inputTestId="bk-dest-path-input"
                  browseTestId="bk-dest-browse-btn"
                  browseTitle={t("bk-browse-folder-aria")}
                  browseLabel={t("auth-browse-folder")}
                  disabled={backupBusy || browsingDest || readOnly}
                  onChange={(nextValue) => patchScoped({ destPath: nextValue })}
                  onBrowse={() => void handleBrowseBackupDest()}
                />
              </div>
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="btn-primary"
                disabled={backupBusy || readOnly || viewState.destPath.trim().length === 0}
                data-testid="bk-run-backup-btn"
              >
                {t("bk-run-backup")}
              </button>
            </div>
          </form>
        )}

        {/* Section 2: Per-register CSV Export */}
        <form
          className="panel backup-guided-card backup-guided-card--plaintext"
          data-testid="bk-csv-form"
          aria-busy={csvBusy || undefined}
          onSubmit={(e) => void handleExportCsv(e)}
        >
          <div className="backup-card-header">
            <h3>{t("bk-csv-title")}</h3>
            <span
              className="badge badge--aging"
              data-testid="csv-plaintext-badge"
            >
              {t("backup-guide-csv-badge")}
            </span>
          </div>

          <div
            className={
              viewState.includeSecrets
                ? "backup-warning-callout backup-warning-callout--danger"
                : "backup-warning-callout"
            }
            role={viewState.includeSecrets ? "alert" : "note"}
            data-testid="csv-secrets-warning"
          >
            <div className="backup-warning-callout-title">
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 1.5L15 14H1L8 1.5Z" fill="currentColor" />
              </svg>
              <span>
                {viewState.includeSecrets
                  ? t("backup-guide-csv-danger-title")
                  : t("backup-guide-csv-warning-title")}
              </span>
            </div>
            <p className="backup-warning-callout-body">
              {viewState.includeSecrets
                ? t("backup-guide-csv-danger-body")
                : t("backup-guide-csv-warning-body")}
            </p>
          </div>

          {viewState.csvError && (
            <div className="banner banner--error" role="alert" data-testid="bk-csv-error">
              <span>{viewState.csvError}</span>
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
                  value={viewState.outputPath}
                  onChange={(e) => patchScoped({ outputPath: e.target.value })}
                />
              </label>
            )}
          </div>

          <div className="field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                data-testid="bk-include-secrets-toggle"
                checked={viewState.includeSecrets}
                onChange={(e) => handleToggleIncludeSecrets(e.target.checked)}
              />
              <span>{t("bk-include-secrets")}</span>
            </label>
            {!viewState.includeSecrets && (
              <p className="muted-text" data-testid="bk-secrets-omitted-note">
                {t("bk-secrets-omitted-note")}
              </p>
            )}
          </div>

          {viewState.includeSecrets && (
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
                  checked={viewState.plaintextConfirmed}
                  onChange={(e) => patchScoped({ plaintextConfirmed: e.target.checked })}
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
                  value={viewState.typedBookName}
                  onChange={(e) => patchScoped({ typedBookName: e.target.value })}
                />
              </label>
            </div>
          )}

          <div className="form-actions">
            <button
              type="submit"
              className={viewState.includeSecrets ? "btn-danger" : "btn-primary"}
              disabled={!canExportCsv}
              data-testid="bk-export-csv-btn"
            >
              {viewState.includeSecrets ? t("bk-export-csv-with-secrets") : t("bk-export-csv")}
            </button>
          </div>

          {viewState.csvResult && (
            <div className="secret-box" data-testid="bk-csv-result">
              <div className="banner banner--success" role="status">
                <span>
                  {viewState.csvResult.saved_path
                    ? t("bk-csv-saved", {
                        register: localizeRegister(viewState.csvResult.register),
                        path: viewState.csvResult.saved_path,
                        rows: countCsvDataRows(viewState.csvResult.csv),
                      })
                    : t("bk-csv-downloaded", {
                        register: localizeRegister(viewState.csvResult.register),
                        rows: countCsvDataRows(viewState.csvResult.csv),
                      })}
                </span>
              </div>
              <div className="field-label">
                {t("bk-csv-preview-label", {
                  register: localizeRegister(viewState.csvResult.register),
                })}
              </div>
              <pre
                className="mono"
                style={{ overflowX: "auto", maxHeight: "220px" }}
                data-testid="bk-csv-preview"
              >
                {viewState.csvResult.csv}
              </pre>
            </div>
          )}
        </form>
      </div>
    </section>
  );
});
