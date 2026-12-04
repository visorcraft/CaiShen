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
import { localTodayIsoDate } from "@/i18n/format";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  BackupResultDto,
  ExportRegisterCsvDto,
  ExportableRegistersDto,
} from "@/ipc/types";
import { FolderPathInput, FolderPickerIcon } from "./FolderPathInput";
import { MASKED_DOTS, usePrivacyMask } from "./MaskedValue";
import { ScreenHeader } from "./ScreenHeader";
import { StatusBanner } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { formatByteSize } from "./formHelpers";

export type BackupFreshnessTier = "never" | "fresh" | "aging" | "overdue";

export interface BackupFreshnessInfo {
  tier: BackupFreshnessTier;
  daysAgo: number | null;
  lastBackupDate: string | null;
}

export type CsvRegisterPreset = "all" | "financial" | "household" | "safe";

const FINANCIAL_REGISTERS: ReadonlySet<string> = new Set([
  "account",
  "balance_observation",
  "budget_line",
  "income_line",
  "contribution_entry",
  "contribution_limit",
  "snapshot",
  "tax_year",
  "tax_installment",
  "tax_payment",
  "quote",
  "property",
]);

const REGISTERS_WITH_SECRETS: ReadonlySet<string> = new Set([
  "account",
  "login",
  "person",
  "policy",
  "vehicle",
  "service",
  "tax_payment",
  "identity_document",
]);

const POPULAR_CSV_REGISTERS: readonly string[] = [
  "account",
  "balance_observation",
  "budget_line",
  "snapshot",
  "tax_payment",
  "contribution_entry",
];

const MS_PER_UTC_DAY = 86_400_000;
const BACKUP_FRESH_MAX_DAYS = 7;
const BACKUP_AGING_MAX_DAYS = 30;

/**
 * Extracts a strict validated civil `YYYY-MM-DD` date from a civil date string
 * or ISO-8601 timestamp (e.g. `2026-11-28T18:22:37Z`).
 */
export function extractCivilDate(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(trimmed);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function civilDateToUtcMs(civilDate: string): number {
  const year = Number(civilDate.slice(0, 4));
  const month = Number(civilDate.slice(5, 7));
  const day = Number(civilDate.slice(8, 10));
  return Date.UTC(year, month - 1, day);
}

/**
 * Classifies backup freshness strictly in UTC civil days against book `today`:
 * - null / blank / invalid -> "never"
 * - 0..=7 days -> "fresh"
 * - 8..=30 days -> "aging"
 * - > 30 days -> "overdue"
 */
export function classifyBackupFreshness(
  lastBackupDateOrIso: string | null | undefined,
  today: string,
): BackupFreshnessInfo {
  const lastBackupDate = extractCivilDate(lastBackupDateOrIso);
  if (!lastBackupDate) {
    return { tier: "never", daysAgo: null, lastBackupDate: null };
  }
  const todayDate = extractCivilDate(today);
  if (!todayDate) {
    return { tier: "never", daysAgo: null, lastBackupDate };
  }
  const rawDelta = Math.floor(
    (civilDateToUtcMs(todayDate) - civilDateToUtcMs(lastBackupDate)) / MS_PER_UTC_DAY,
  );
  const daysAgo = Math.max(0, rawDelta);
  if (daysAgo <= BACKUP_FRESH_MAX_DAYS) {
    return { tier: "fresh", daysAgo, lastBackupDate };
  }
  if (daysAgo <= BACKUP_AGING_MAX_DAYS) {
    return { tier: "aging", daysAgo, lastBackupDate };
  }
  return { tier: "overdue", daysAgo, lastBackupDate };
}

export function filterRegistersByPreset(
  registers: readonly string[],
  preset: CsvRegisterPreset,
): string[] {
  switch (preset) {
    case "financial":
      return registers.filter((r) => FINANCIAL_REGISTERS.has(r));
    case "household":
      return registers.filter((r) => !FINANCIAL_REGISTERS.has(r));
    case "safe":
      return registers.filter((r) => !REGISTERS_WITH_SECRETS.has(r));
    case "all":
    default:
      return [...registers];
  }
}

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
  sessionBackupAt: string | null;
  auditBackupAt: string | null;
  csvPreset: CsvRegisterPreset;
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
    sessionBackupAt: null,
    auditBackupAt: null,
    csvPreset: "all",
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
  /** When mounted inside Settings -> Backup & Export, renders a settings-pane-header instead of ScreenHeader. */
  embeddedInSettings?: boolean;
  today?: string;
  lastBackupAt?: string | null;
  lockEpoch: number;
  sessionGenRef?: MutableRefObject<number>;
  onLockedError: () => void;
}

export const BackupExportScreen = memo(function BackupExportScreen({
  client,
  exportable,
  mode = "embedded",
  readOnly = false,
  embeddedInSettings = false,
  today,
  lastBackupAt,
  lockEpoch,
  sessionGenRef,
  onLockedError,
}: BackupExportScreenProps) {
  const { locale, t, formatError, formatDate } = useI18n();
  const { maskAmounts } = usePrivacyMask();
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
  const [browsingCsvPath, setBrowsingCsvPath] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const backupBusyRef = useRef(false);
  const destPathInputRef = useRef<HTMLInputElement | null>(null);
  const csvOutputPathInputRef = useRef<HTMLInputElement | null>(null);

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
      backupBusyRef.current = false;
      setBackupBusy(false);
      setCsvBusy(false);
      setBrowsingDest(false);
      setBrowsingCsvPath(false);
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

  // Discover most recent backup timestamp from encrypted audit_log when not explicitly provided.
  useEffect(() => {
    if (lastBackupAt !== undefined || typeof client.listAuditLog !== "function") {
      return;
    }
    const token = captureSessionToken();
    let cancelled = false;
    void client
      .listAuditLog({ limit: 50 })
      .then((entries) => {
        if (cancelled || !isSessionTokenValid(token) || !Array.isArray(entries)) {
          return;
        }
        const latestBackup = entries.find((entry) => {
          const action = (entry.action ?? "").toLowerCase();
          const tool = (entry.tool_name ?? "").toLowerCase();
          return action.includes("backup") || tool.includes("backup");
        });
        if (latestBackup?.recorded_at) {
          patchScoped({ auditBackupAt: latestBackup.recorded_at });
        }
      })
      .catch(() => {
        // Silently ignore audit-log lookup failures; freshness stays "never" until a backup runs.
      });
    return () => {
      cancelled = true;
    };
  }, [client, lockEpoch, lastBackupAt]);

  const effectiveToday = useMemo(
    () => extractCivilDate(today) ?? localTodayIsoDate(),
    [today],
  );
  const effectiveLastBackupAt =
    viewState.sessionBackupAt ?? lastBackupAt ?? viewState.auditBackupAt ?? null;
  const freshness = useMemo(
    () => classifyBackupFreshness(effectiveLastBackupAt, effectiveToday),
    [effectiveLastBackupAt, effectiveToday],
  );

  // Per-register CSV export state (include_secrets STRICTLY defaults false)
  const safeRegisters = useMemo(
    () => exportable.registers.filter((r) => !r.startsWith("__kit_")),
    [exportable.registers],
  );
  const filteredRegisters = useMemo(
    () => filterRegistersByPreset(safeRegisters, viewState.csvPreset),
    [safeRegisters, viewState.csvPreset],
  );
  const popularRegisters = useMemo(
    () => POPULAR_CSV_REGISTERS.filter((r) => safeRegisters.includes(r)),
    [safeRegisters],
  );
  const [selectedRegister, setSelectedRegister] = useState<string>(
    safeRegisters[0] ?? "account",
  );

  // Keep selected register valid when exportable list or preset filter updates.
  useEffect(() => {
    if (filteredRegisters.length > 0 && !filteredRegisters.includes(selectedRegister)) {
      setSelectedRegister(filteredRegisters[0]!);
    }
  }, [filteredRegisters, selectedRegister]);

  const handleSelectPreset = (preset: CsvRegisterPreset) => {
    patchScoped({ csvPreset: preset });
    const nextFiltered = filterRegistersByPreset(safeRegisters, preset);
    if (nextFiltered.length > 0 && !nextFiltered.includes(selectedRegister)) {
      setSelectedRegister(nextFiltered[0]!);
    }
  };

  const handlePickPopularRegister = (reg: string) => {
    if (!filteredRegisters.includes(reg)) {
      patchScoped({ csvPreset: "all" });
    }
    setSelectedRegister(reg);
  };

  const localizeRegister = (reg: string): string => {
    const key = REGISTER_LABEL_KEYS[reg];
    return key ? t(key) : reg;
  };

  // SPEC.md §19 & PLAN.md Task 9:
  // Export button stays disabled until typed book name matches EXACTLY (no `.trim()`)
  // AND plaintext confirmation is accepted.
  const hasTypedBookName = viewState.typedBookName.length > 0;
  const bookNameMatches =
    exportable.book_name.length > 0 && viewState.typedBookName === exportable.book_name;
  const secretsGuardSatisfied =
    !viewState.includeSecrets || (viewState.plaintextConfirmed && bookNameMatches);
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

  const handleBrowseCsvOutputPath = async () => {
    if (browsingCsvPath || csvBusy || isHosted) {
      return;
    }
    const token = captureSessionToken();
    setBrowsingCsvPath(true);
    try {
      const picked = await client.pickBookDirectory(
        "save_csv",
        viewState.outputPath.trim() || null,
      );
      if (!isSessionTokenValid(token)) {
        return;
      }
      if (picked && picked.trim().length > 0) {
        patchScoped({ outputPath: picked, csvError: null });
        const inputEl = csvOutputPathInputRef.current;
        if (inputEl) {
          inputEl.focus();
          const len = picked.length;
          inputEl.setSelectionRange(len, len);
        }
      }
    } catch {
      // Keep the existing editable file path intact if the native dialog is unavailable.
    } finally {
      if (isSessionTokenValid(token)) {
        setBrowsingCsvPath(false);
      }
    }
  };

  const handleRunBackup = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = viewState.destPath.trim();
    if (!trimmed || backupBusyRef.current || backupBusy || readOnly) {
      return;
    }
    const token = captureSessionToken();
    backupBusyRef.current = true;
    setBackupBusy(true);
    patchScoped({ backupError: null, backupResult: null });
    try {
      const res = await client.backupBook(trimmed);
      if (!isSessionTokenValid(token)) {
        return;
      }
      patchScoped({ backupResult: res, sessionBackupAt: effectiveToday });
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
      if (isSessionTokenValid(token)) {
        backupBusyRef.current = false;
        setBackupBusy(false);
      }
    }
  };

  const handleHostedRequestBackup = async () => {
    if (backupBusyRef.current || backupBusy || readOnly) {
      return;
    }
    const token = captureSessionToken();
    backupBusyRef.current = true;
    setBackupBusy(true);
    patchScoped({ backupError: null, hostedBackupDone: null });
    try {
      const res = await client.hostedRequestBackup();
      if (!isSessionTokenValid(token)) {
        return;
      }
      if (res.backup_completed) {
        patchScoped({ hostedBackupDone: true, sessionBackupAt: effectiveToday });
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
      if (isSessionTokenValid(token)) {
        backupBusyRef.current = false;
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

  const freshnessBadgeClass =
    freshness.tier === "fresh"
      ? "badge badge--fresh"
      : freshness.tier === "aging"
        ? "badge badge--aging"
        : "badge badge--stale";

  const freshnessBadgeText =
    freshness.tier === "never"
      ? t("bk-freshness-never")
      : freshness.tier === "fresh" && freshness.daysAgo === 0
        ? t("bk-freshness-today")
        : freshness.tier === "overdue"
          ? t("bk-freshness-overdue", { days: freshness.daysAgo ?? 0 })
          : t("bk-freshness-days-ago", { days: freshness.daysAgo ?? 0 });

  const freshnessHintText =
    freshness.tier === "never"
      ? t("bk-freshness-never-hint")
      : freshness.tier === "overdue"
        ? t("bk-freshness-overdue-hint")
        : freshness.tier === "aging"
          ? t("bk-freshness-aging-hint")
          : t("bk-freshness-fresh-hint");

  return (
    <section
      className={embeddedInSettings ? "backup-embedded-shell" : "screen-shell"}
      data-testid="backup-export-screen"
    >
      {embeddedInSettings ? (
        <header className="settings-pane-header">
          <div className="settings-pane-header-left">
            <h2 className="settings-pane-title">{t("bk-title")}</h2>
            <p className="settings-pane-subtitle">{t("bk-subtitle")}</p>
          </div>
        </header>
      ) : (
        <ScreenHeader title={t("bk-title")} subtitle={t("bk-subtitle")} />
      )}

      <div
        className={`backup-freshness-card backup-freshness-card--${freshness.tier}`}
        data-testid="bk-freshness-card"
        data-freshness={freshness.tier}
        role="status"
      >
        <div className="backup-freshness-meta">
          <div className="backup-freshness-title-row">
            <span className="backup-freshness-title">{t("bk-freshness-title")}</span>
            <span className={freshnessBadgeClass} data-testid="bk-freshness-badge">
              {freshnessBadgeText}
            </span>
          </div>
          <p className="backup-freshness-hint">{freshnessHintText}</p>
        </div>
        {freshness.lastBackupDate && (
          <span className="backup-freshness-date" data-testid="bk-freshness-date">
            {t("bk-freshness-last-date", {
              date: formatDate(freshness.lastBackupDate),
            })}
          </span>
        )}
      </div>

      <StatusBanner
        banner={{ kind: "info", text: t("bk-policy-note") }}
        role="note"
        testId="bk-policy-note"
      />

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

            <StatusBanner
              banner={viewState.backupError ? { kind: "error", text: viewState.backupError } : null}
              onDismiss={() => patchScoped({ backupError: null })}
              testId="bk-backup-error"
            />

            <StatusBanner
              banner={viewState.hostedBackupDone ? { kind: "success", text: t("bk-hosted-backup-success") } : null}
              onDismiss={() => patchScoped({ hostedBackupDone: false })}
              testId="bk-hosted-backup-result"
            />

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

            <StatusBanner
              banner={viewState.backupError ? { kind: "error", text: viewState.backupError } : null}
              onDismiss={() => patchScoped({ backupError: null })}
              testId="bk-backup-error"
            />

            <StatusBanner
              banner={
                viewState.backupResult
                  ? {
                      kind: "success",
                      text: t("bk-backup-success", {
                        path: viewState.backupResult.dest_path,
                        files: viewState.backupResult.files_copied,
                        size: formatByteSize(viewState.backupResult.bytes_copied, t, numFmt),
                      }),
                    }
                  : null
              }
              onDismiss={() => patchScoped({ backupResult: null })}
              testId="bk-backup-result"
            />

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

          <StatusBanner
            banner={viewState.csvError ? { kind: "error", text: viewState.csvError } : null}
            onDismiss={() => patchScoped({ csvError: null })}
            testId="bk-csv-error"
          />

          <div className="backup-csv-presets-bar" data-testid="bk-csv-presets-bar">
            <div className="backup-csv-presets-header">
              <span className="backup-csv-presets-label">{t("bk-csv-presets-label")}</span>
              <span
                className="badge badge--info backup-csv-count-badge"
                data-testid="bk-csv-table-count"
              >
                {t("bk-csv-table-count", {
                  shown: filteredRegisters.length,
                  total: safeRegisters.length,
                })}
              </span>
            </div>
            <div
              className="backup-csv-presets-row"
              role="group"
              aria-label={t("bk-csv-presets-label")}
              data-testid="bk-csv-presets"
            >
              {(
                [
                  ["all", "bk-csv-preset-all"],
                  ["financial", "bk-csv-preset-financial"],
                  ["household", "bk-csv-preset-household"],
                  ["safe", "bk-csv-preset-safe"],
                ] as const
              ).map(([presetId, labelKey]) => {
                const active = viewState.csvPreset === presetId;
                return (
                  <button
                    key={presetId}
                    type="button"
                    className={
                      active
                        ? "backup-csv-preset-btn backup-csv-preset-btn--active"
                        : "backup-csv-preset-btn"
                    }
                    aria-pressed={active}
                    data-testid={`bk-csv-preset-${presetId}`}
                    onClick={() => handleSelectPreset(presetId)}
                  >
                    {t(labelKey)}
                  </button>
                );
              })}
            </div>
            {popularRegisters.length > 0 && (
              <div className="backup-csv-popular-row" data-testid="bk-csv-popular-chips">
                <span className="backup-csv-presets-label">{t("bk-csv-popular-label")}:</span>
                {popularRegisters.map((reg) => {
                  const active = selectedRegister === reg;
                  return (
                    <button
                      key={reg}
                      type="button"
                      className={
                        active
                          ? "backup-csv-popular-chip backup-csv-popular-chip--active"
                          : "backup-csv-popular-chip"
                      }
                      aria-pressed={active}
                      data-testid={`bk-csv-popular-${reg}`}
                      onClick={() => handlePickPopularRegister(reg)}
                    >
                      {localizeRegister(reg)}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="backup-csv-format-row">
              <span
                className={
                  viewState.includeSecrets ? "badge badge--stale" : "badge badge--fresh"
                }
                data-testid="bk-csv-format-chip"
              >
                {viewState.includeSecrets
                  ? t("bk-csv-format-secrets")
                  : t("bk-csv-format-safe")}
              </span>
            </div>
          </div>

          <div className="form-grid">
            <label className="field">
              <span className="field-label">{t("bk-register-label")}</span>
              <select
                data-testid="bk-register-select"
                value={selectedRegister}
                onChange={(e) => setSelectedRegister(e.target.value)}
              >
                {filteredRegisters.map((reg) => (
                  <option key={reg} value={reg}>
                    {localizeRegister(reg)}
                  </option>
                ))}
              </select>
            </label>

            {!isHosted && (
              <div className="field">
                <label className="field-label" htmlFor="bk-output-path">
                  {t("bk-output-path-label")}
                </label>
                <div className="path-picker">
                  <input
                    ref={csvOutputPathInputRef}
                    id="bk-output-path"
                    type="text"
                    className="path-picker-input"
                    data-testid="bk-output-path-input"
                    placeholder={t("bk-output-path-placeholder")}
                    value={viewState.outputPath}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => patchScoped({ outputPath: e.target.value })}
                  />
                  <button
                    type="button"
                    className="path-picker-btn"
                    data-testid="bk-output-path-browse-btn"
                    aria-label={t("bk-browse-csv-aria")}
                    title={t("bk-browse-csv-aria")}
                    disabled={browsingCsvPath || csvBusy}
                    onClick={() => void handleBrowseCsvOutputPath()}
                  >
                    <FolderPickerIcon />
                    <span>{t("auth-browse-folder")}</span>
                  </button>
                </div>
              </div>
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
              <StatusBanner
                banner={{ kind: "error", text: t("bk-plaintext-warning") }}
                role="alert"
                testId="bk-plaintext-warning"
              />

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
                <span className="field-label">{t("bk-type-book-name", { bookName: exportable.book_name })}</span>
                <input
                  type="text"
                  autoComplete="off"
                  data-testid="bk-typed-book-name-input"
                  placeholder={t("bk-type-book-name-placeholder", {
                    bookName: exportable.book_name,
                  })}
                  value={viewState.typedBookName}
                  aria-invalid={hasTypedBookName && !bookNameMatches ? true : undefined}
                  aria-describedby={hasTypedBookName ? "bk-typed-book-name-status" : undefined}
                  onChange={(e) => patchScoped({ typedBookName: e.target.value })}
                />
                {hasTypedBookName && (
                  <span
                    id="bk-typed-book-name-status"
                    data-testid="bk-book-name-match-status"
                    role="status"
                    aria-live="polite"
                    className={bookNameMatches ? "field-hint" : "field-hint field-error"}
                  >
                    {bookNameMatches ? t("bk-book-name-match") : t("bk-book-name-mismatch")}
                  </span>
                )}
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
              <StatusBanner
                banner={{
                  kind: "success",
                  text: viewState.csvResult.saved_path
                    ? t("bk-csv-saved", {
                        register: localizeRegister(viewState.csvResult.register),
                        path: viewState.csvResult.saved_path,
                        rows: countCsvDataRows(viewState.csvResult.csv),
                      })
                    : t("bk-csv-downloaded", {
                        register: localizeRegister(viewState.csvResult.register),
                        rows: countCsvDataRows(viewState.csvResult.csv),
                      }),
                }}
              />
              <div className="field-label">
                {t("bk-csv-preview-label", {
                  register: localizeRegister(viewState.csvResult.register),
                })}
              </div>
              <pre
                className={maskAmounts ? "mono amount-masked" : "mono"}
                style={{ overflowX: "auto", maxHeight: "220px" }}
                data-masked={maskAmounts ? "true" : undefined}
                data-testid="bk-csv-preview"
              >
                {maskAmounts ? MASKED_DOTS : viewState.csvResult.csv}
              </pre>
            </div>
          )}
        </form>
      </div>
    </section>
  );
});
