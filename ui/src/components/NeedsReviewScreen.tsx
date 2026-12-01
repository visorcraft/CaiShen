import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatInvalidPasteForInput,
  formatRelativeAge,
  getCachedCollator,
  minorUnitsToEditableString,
  parseBalanceExpressionToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { createIdempotencyKey, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  NeedsReviewDto,
  PersonDto,
  SaveBalanceResponseDto,
  ViewMode,
} from "@/ipc/types";
import { buildAccountContextMenuEntries, useContextMenu } from "./ContextMenu";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { confirmDeleteAction, ownerAccentColor } from "./formHelpers";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, ScreenHeader, withScreenChrome } from "./ScreenHeader";
import { StalenessBadge, localizeKind, normalizeStaleness } from "./StalenessBadge";
import { balanceConflictBanner, StatusBanner } from "./StatusBanner";
import { isClosedOnDate } from "./StatusFilterBar";
import { useToast } from "./ToastProvider";
import {
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  ViewModeToggle,
  compareStrings,
  useSheetSort,
} from "./spreadsheet";
import { useScreenActions } from "./useScreenActions";

interface ReviewDraft {
  value: string;
  baseVersion: number;
  dirty: boolean;
}

function buildReviewDrafts(
  rows: readonly AccountRowDto[],
  prev?: Record<number, ReviewDraft>,
): Record<number, ReviewDraft> {
  const next: Record<number, ReviewDraft> = {};
  for (const row of rows) {
    const existing = prev?.[row.id];
    if (existing && existing.dirty) {
      // Preserve in-progress user draft AND the original baseVersion observed when editing started
      // so a background refresh never silently bypasses optimistic concurrency conflict detection.
      next[row.id] = existing;
    } else {
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
      next[row.id] = {
        value: minorUnitsToEditableString(row.balance_minor, scale),
        baseVersion: row.version,
        dirty: false,
      };
    }
  }
  return next;
}

interface NeedsReviewRowCardProps {
  row: AccountRowDto;
  today: string;
  draftValue: string;
  errorText: string | undefined;
  isBusy: boolean;
  readOnly: boolean;
  maskAmounts: boolean;
  registerInputRef: (accountId: number, el: HTMLInputElement | null) => void;
  onDraftChange: (row: AccountRowDto, nextVal: string) => void;
  onRevertDraft: (row: AccountRowDto) => void;
  onPaste: (row: AccountRowDto, e: ClipboardEvent<HTMLInputElement>) => void;
  onSave: (row: AccountRowDto, forceClear?: boolean, fromKeyboard?: boolean) => void;
  onConfirmUnchanged: (row: AccountRowDto, fromKeyboard?: boolean) => void;
  onMoveRowFocus: (rowId: number, delta: 1 | -1) => void;
  onCloseAccount: (row: AccountRowDto) => void;
  onReopenAccount: (row: AccountRowDto) => void;
  onOpenLogin: (url: string) => void;
  onSelectRow: (row: AccountRowDto) => void;
  onContextMenu: (e: ReactMouseEvent, row: AccountRowDto) => void;
}

const NeedsReviewRowCard = memo(function NeedsReviewRowCard({
  row,
  today,
  draftValue,
  errorText,
  isBusy,
  readOnly,
  maskAmounts,
  registerInputRef,
  onDraftChange,
  onRevertDraft,
  onPaste,
  onSave,
  onConfirmUnchanged,
  onMoveRowFocus,
  onCloseAccount,
  onReopenAccount,
  onOpenLogin,
  onSelectRow,
  onContextMenu,
}: NeedsReviewRowCardProps) {
  const { locale, t, formatMoney, formatDate } = useI18n();
  const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
  const accentColor = ownerAccentColor(row.is_joint, row.primary_owner_color);
  const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
  const isClosed = isClosedOnDate(row.closed_on, today);
  const relativeAge = row.last_checked ? formatRelativeAge(row.last_checked, today, t) : null;
  const handleInputRef = useCallback(
    (el: HTMLInputElement | null) => {
      registerInputRef(row.id, el);
    },
    [registerInputRef, row.id],
  );
  const exprPreview = useMemo(() => {
    if (maskAmounts) {
      return null;
    }
    const parsed = parseBalanceExpressionToMinor(draftValue, scale, locale);
    if (!parsed.ok || !parsed.isExpression) {
      return null;
    }
    return t("balance-expression-preview", {
      value: formatMoney(parsed.minor.toString(), row.currency, scale),
    });
  }, [draftValue, formatMoney, locale, maskAmounts, row.currency, scale, t]);

  return (
    <article
      className="review-card"
      style={cardStyle}
      data-testid={`review-row-${row.id}`}
      onContextMenu={(e) => onContextMenu(e, row)}
    >
      <div className="review-card-info">
        <div className="review-card-title-row">
          {!row.is_joint && row.primary_owner_color && (
            <span
              className="owner-dot"
              style={{ background: row.primary_owner_color }}
              aria-hidden="true"
            />
          )}
          <strong>{row.name}</strong>
          <StalenessBadge staleness={row.staleness} />
          {row.is_joint && (
            <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
          )}
          {row.closed_on && <span className="tag-badge">{t("badge-closed")}</span>}
        </div>
        <div className="field-hint">
          {localizeKind(row.kind, t)} · {row.owner_names.join(", ")} ·{" "}
          {row.last_checked ? (
            <>
              {t("review-last-checked", { date: formatDate(row.last_checked) })}
              {relativeAge && (
                <span className="checked-age-hint" title={relativeAge}>
                  ({relativeAge})
                </span>
              )}
            </>
          ) : (
            t("review-never-checked")
          )}
        </div>
        <div className="mono-num">
          {t("col-balance")}:{" "}
          <strong className={maskAmounts ? "amount-masked" : undefined}>
            {formatMoney(row.balance_minor, row.currency, scale)}
          </strong>
        </div>
      </div>

      <div className="review-card-controls">
        <div className="review-input-row">
          <input
            ref={handleInputRef}
            type="text"
            className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
            aria-label={`${row.name} ${t("review-balance-label", { currency: row.currency })}`}
            aria-invalid={Boolean(errorText)}
            placeholder={t("review-balance-placeholder")}
            title={t("balance-expression-hint")}
            data-testid={`review-card-input-${row.id}`}
            value={draftValue}
            disabled={isBusy || readOnly}
            onChange={(e) => onDraftChange(row, e.target.value)}
            onPaste={(e) => onPaste(row, e)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !readOnly) {
                e.preventDefault();
                if (e.shiftKey) {
                  onConfirmUnchanged(row, true);
                } else {
                  onSave(row, false, true);
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                onRevertDraft(row);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                onMoveRowFocus(row.id, 1);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                onMoveRowFocus(row.id, -1);
              }
            }}
          />
          {exprPreview && (
            <span
              className="balance-expr-preview mono-num"
              data-testid={`review-balance-preview-${row.id}`}
              aria-live="polite"
            >
              {exprPreview}
            </span>
          )}
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={isBusy || readOnly}
            onClick={() => onSave(row, false)}
          >
            {t("review-save")}
          </button>
          <button
            type="button"
            className="btn-sm"
            disabled={isBusy || readOnly}
            onClick={() => onConfirmUnchanged(row)}
          >
            {t("review-confirm-unchanged")}
          </button>
          <button
            type="button"
            className="btn-sm btn-subtle"
            disabled={isBusy || readOnly}
            onClick={() => onSave(row, true)}
          >
            {t("review-clear-balance")}
          </button>
          {row.login_url && (
            <button
              type="button"
              className="btn-sm btn-subtle"
              onClick={() => onOpenLogin(row.login_url!)}
            >
              {t("register-open-login")}
            </button>
          )}
          <button
            type="button"
            className="btn-sm btn-subtle"
            onClick={() => onSelectRow(row)}
          >
            {t("register-inspect-row")}
          </button>
          {isClosed ? (
            <button
              type="button"
              className="btn-sm btn-subtle"
              disabled={isBusy || readOnly}
              data-testid={`review-reopen-account-${row.id}`}
              onClick={() => onReopenAccount(row)}
            >
              {t("review-reopen-account")}
            </button>
          ) : (
            <button
              type="button"
              className="btn-sm btn-danger"
              disabled={isBusy || readOnly}
              data-testid={`review-close-account-${row.id}`}
              onClick={() => onCloseAccount(row)}
            >
              {t("review-mark-closed")}
            </button>
          )}
        </div>
        {errorText && (
          <div
            role="alert"
            className="field-hint"
            style={{ color: "var(--status-stale-text)", fontWeight: 600 }}
          >
            {errorText}
          </div>
        )}
      </div>
    </article>
  );
});

type ReviewSortCol = "account" | "type" | "owner" | "status" | "checked" | "balance";
type ReviewStalenessFilter = "all" | "stale" | "unknown";
export type ReviewSortPreset = "default" | "oldest" | "highest-balance";

function parseReviewMinorBigInt(value: string | null | undefined): bigint | null {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return null;
  }
  return BigInt(trimmed);
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/**
 * Reporting-currency minor units used for ranking.
 * Quoted rows use `converted_balance_minor`. Same-currency rows may fall back
 * to native `balance_minor` when no conversion was stored. Unquoted foreign
 * balances stay null so JPY scale 0 never mixes with USD scale 2.
 */
function comparableReviewBalanceMinor(
  row: AccountRowDto,
  reportingCurrency: string,
): bigint | null {
  if (row.converted_balance_minor != null) {
    return parseReviewMinorBigInt(row.converted_balance_minor);
  }
  const reporting = reportingCurrency.trim().toUpperCase();
  if (row.currency.trim().toUpperCase() !== reporting || row.balance_minor == null) {
    return null;
  }
  return parseReviewMinorBigInt(row.balance_minor);
}

function hasSavedLoginUrl(row: AccountRowDto): boolean {
  return Boolean(row.login_url && row.login_url.trim().length > 0);
}

export function sortNeedsReviewRows(
  rows: readonly AccountRowDto[],
  preset: ReviewSortPreset,
  collator?: Intl.Collator,
  reportingCurrency = "USD",
): AccountRowDto[] {
  const copy = rows.slice();
  if (preset === "default") {
    return copy;
  }

  const compareTieBreaker = (a: AccountRowDto, b: AccountRowDto): number => {
    const nameCmp = collator
      ? compareStrings(a.name, b.name, collator)
      : a.name.localeCompare(b.name);
    if (nameCmp !== 0) {
      return nameCmp;
    }
    return a.id - b.id;
  };

  if (preset === "oldest") {
    copy.sort((a, b) => {
      const dateA = a.last_checked?.trim() || null;
      const dateB = b.last_checked?.trim() || null;
      if (dateA === null && dateB !== null) {
        return -1;
      }
      if (dateA !== null && dateB === null) {
        return 1;
      }
      if (dateA !== null && dateB !== null && dateA !== dateB) {
        return dateA < dateB ? -1 : 1;
      }
      return compareTieBreaker(a, b);
    });
    return copy;
  }

  copy.sort((a, b) => {
    const valA = comparableReviewBalanceMinor(a, reportingCurrency);
    const valB = comparableReviewBalanceMinor(b, reportingCurrency);
    if (valA === null && valB !== null) {
      return 1;
    }
    if (valA !== null && valB === null) {
      return -1;
    }
    if (valA !== null && valB !== null) {
      const absA = absBigInt(valA);
      const absB = absBigInt(valB);
      if (absA !== absB) {
        return absA > absB ? -1 : 1;
      }
    }
    return compareTieBreaker(a, b);
  });
  return copy;
}

const EMPTY_PEOPLE: readonly PersonDto[] = [];

export interface NeedsReviewScreenProps {
  client: CaiShenClient;
  data: NeedsReviewDto;
  people?: readonly PersonDto[];
  reportingCurrency: string;
  reportingScale: number;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  readOnly?: boolean;
  confirmBeforeDelete?: boolean;
  lockEpoch?: number;
  manualRefreshVersion?: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

export const NeedsReviewScreen = withScreenChrome(function NeedsReviewScreen({
  client,
  data,
  people = EMPTY_PEOPLE,
  reportingCurrency,
  reportingScale,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  readOnly = false,
  confirmBeforeDelete = true,
  lockEpoch = 0,
  manualRefreshVersion,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: NeedsReviewScreenProps) {
  const { locale, t, formatDate, formatMoney } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const { pushToast } = useToast();
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const selectedPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setSelectedPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [stalenessFilter, setStalenessFilter] = useState<ReviewStalenessFilter>("all");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [sortPreset, setSortPreset] = useState<ReviewSortPreset>("default");
  const [onlyWithLogin, setOnlyWithLogin] = useState(false);
  const [sheetQuery, setSheetQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<ReviewSortCol>("account");
  const handleSheetToggleSort = useCallback(
    (col: ReviewSortCol) => {
      setSortPreset("default");
      toggleSort(col);
    },
    [toggleSort],
  );
  const activeSheetSortCol: ReviewSortCol =
    sortPreset === "oldest"
      ? "checked"
      : sortPreset === "highest-balance"
        ? "balance"
        : sortCol;
  const activeSheetSortDir =
    sortPreset === "oldest"
      ? "asc"
      : sortPreset === "highest-balance"
        ? "desc"
        : sortDir;
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const dash = t("balance-unknown-dash");
  const sheetTableRef = useRef<HTMLTableElement | null>(null);
  const [drafts, setDrafts] = useState<Record<number, ReviewDraft>>(() =>
    buildReviewDrafts(data.rows),
  );
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [busyRowId, setBusyRowId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState<"confirm" | "close" | null>(null);
  const [reviewedCount, setReviewedCount] = useState<number>(0);
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });

  const prevRowsRef = useRef(data.rows);
  const draftsRef = useRef(drafts);
  const rowErrorsRef = useRef(rowErrors);
  const inFlightRowsRef = useRef<Set<number>>(new Set());
  const lastToggledRowIdRef = useRef<number | null>(null);
  const shiftHeldRef = useRef(false);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const balanceInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const pendingFocusAccountIdRef = useRef<number | null>(null);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const visibleRowsRef = useRef<readonly AccountRowDto[]>(data.rows);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const prevLockEpochRef = useRef(lockEpoch);

  useEffect(() => {
    if (prevLockEpochRef.current === lockEpoch) {
      return;
    }
    prevLockEpochRef.current = lockEpoch;
    pendingFocusAccountIdRef.current = null;
    setLocalPersonId(null);
    setStalenessFilter("all");
    setKindFilter("all");
    setSortPreset("default");
    setOnlyWithLogin(false);
    setSheetQuery("");
    setReviewedCount(0);
    setSelectedIds(new Set());
    setRowErrors({});
    setBanner(null);
    setBulkBusy(null);
    lastToggledRowIdRef.current = null;
    setDrafts(buildReviewDrafts(data.rows));
  }, [data.rows, lockEpoch]);

  useEffect(() => {
    if (localPersonId !== null && !activePeople.some((p) => p.id === localPersonId)) {
      setLocalPersonId(null);
    }
  }, [activePeople, localPersonId]);

  const registerBalanceInputRef = useCallback(
    (accountId: number, el: HTMLInputElement | null) => {
      if (el) {
        balanceInputRefs.current.set(accountId, el);
      } else {
        balanceInputRefs.current.delete(accountId);
      }
    },
    [],
  );

  const focusBalanceInput = useCallback((accountId: number): boolean => {
    const input = balanceInputRefs.current.get(accountId);
    if (!input || input.disabled) {
      return false;
    }
    input.focus();
    input.select();
    return true;
  }, []);

  const computeNextRowId = useCallback((rowId: number): number | null => {
    const rows = visibleRowsRef.current;
    const idx = rows.findIndex((r) => r.id === rowId);
    if (idx === -1) {
      return null;
    }
    return rows[idx + 1]?.id ?? rows[idx - 1]?.id ?? null;
  }, []);

  const handleMoveRowFocus = useCallback(
    (rowId: number, delta: 1 | -1) => {
      const rows = visibleRowsRef.current;
      const idx = rows.findIndex((r) => r.id === rowId);
      if (idx === -1) {
        return;
      }
      const target = rows[idx + delta];
      if (!target) {
        return;
      }
      focusBalanceInput(target.id);
    },
    [focusBalanceInput],
  );

  useLayoutEffect(() => {
    draftsRef.current = drafts;
    rowErrorsRef.current = rowErrors;
  });

  useEffect(() => {
    if (prevRowsRef.current === data.rows) {
      return;
    }
    prevRowsRef.current = data.rows;
    setDrafts((prev) => buildReviewDrafts(data.rows, prev));
  }, [data.rows]);

  const handleOutcome = useCallback(
    async (row: AccountRowDto, res: SaveBalanceResponseDto, cleared: boolean, keptDraft = false) => {
      if (res.outcome === "conflict") {
        const refreshedVersion = res.current_version ?? res.row.version;
        setBanner(keptDraft ? balanceConflictBanner(t, formatMoney, res.row) : {
          kind: "warning",
          text: t("register-conflict-banner", { name: row.name, version: refreshedVersion }),
        });
        // Keep the user's draft value for explicit retry after inspecting the refreshed row,
        // advancing its baseVersion to the latest acknowledged version.
        setDrafts((prev) => {
          const current = prev[row.id];
          if (!current || !current.dirty) {
            const next = { ...prev };
            delete next[row.id];
            return next;
          }
          return {
            ...prev,
            [row.id]: {
              ...current,
              baseVersion: refreshedVersion,
            },
          };
        });
        await onDataUpdated();
        return;
      }

      if (res.outcome === "confirmed") {
        const msg = t("review-saved-confirmed", { name: row.name });
        setBanner({
          kind: "success",
          text: msg,
        });
        pushToast({ kind: "success", text: msg });
      } else if (res.outcome === "replay") {
        const msg = t("review-saved-replay", { name: row.name });
        setBanner({
          kind: "success",
          text: msg,
        });
        pushToast({ kind: "success", text: msg });
      } else if (cleared) {
        const msg = t("review-saved-cleared", { name: row.name });
        setBanner({
          kind: "success",
          text: msg,
        });
        pushToast({ kind: "success", text: msg });
      } else {
        const msg = t("review-saved-applied", { name: row.name });
        setBanner({
          kind: "success",
          text: msg,
        });
        pushToast({ kind: "success", text: msg });
      }
      if (res.outcome !== "replay") {
        setReviewedCount((prev) => prev + 1);
      }
      setRowErrors((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      setDrafts((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      await onDataUpdated();
    },
    [formatMoney, onDataUpdated, pushToast, t],
  );

  const handleSave = useCallback(
    async (row: AccountRowDto, forceClear = false, advanceToAccountId: number | null = null) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
      const draft = draftsRef.current[row.id];
      const rawValue = forceClear ? "" : (draft?.value ?? "");
      const expectedVersion = draft?.baseVersion ?? row.version;
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);

      let amountMinor: string | null = null;
      if (rawValue.length > 0 && rawValue.trim().length > 0) {
        const parsed = parseBalanceExpressionToMinor(rawValue, scale, locale);
        if (!parsed.ok) {
          setRowErrors((prev) => ({
            ...prev,
            [row.id]: parsed.multiCell
              ? t("register-invalid-money-multicell")
              : t("register-invalid-money"),
          }));
          return;
        }
        amountMinor = parsed.minor.toString();
      } else if (!forceClear && (rawValue.includes("\t") || rawValue.includes("\r") || rawValue.includes("\n"))) {
        setRowErrors((prev) => ({
          ...prev,
          [row.id]: t("register-invalid-money-multicell"),
        }));
        return;
      }

      const startLockEpoch = lockEpochRef.current;
      inFlightRowsRef.current.add(row.id);
      setBusyRowId(row.id);
      setBanner(null);

      try {
        const res = await client.saveBalance({
          account_id: row.id,
          expected_version: expectedVersion,
          idempotency_key: createIdempotencyKey(),
          edit: {
            kind: "set",
            amount_minor: amountMinor,
            as_of: data.today,
          },
        }, row.version === expectedVersion ? row : undefined);
        if (!mountedRef.current || lockEpochRef.current !== startLockEpoch) {
          return;
        }
        if (res.outcome !== "conflict" && advanceToAccountId !== null) {
          pendingFocusAccountIdRef.current = advanceToAccountId;
        }
        await handleOutcome(row, res, amountMinor === null, true);
        if (
          mountedRef.current &&
          lockEpochRef.current === startLockEpoch &&
          advanceToAccountId !== null &&
          pendingFocusAccountIdRef.current === advanceToAccountId &&
          focusBalanceInput(advanceToAccountId)
        ) {
          pendingFocusAccountIdRef.current = null;
        }
      } catch (err) {
        handleError(err);
      } finally {
        inFlightRowsRef.current.delete(row.id);
        if (mountedRef.current) {
          setBusyRowId(null);
        }
      }
    },
    [client, data.today, focusBalanceInput, handleError, handleOutcome, locale, readOnly, t],
  );

  const handleConfirmUnchanged = useCallback(
    async (row: AccountRowDto, advanceToAccountId: number | null = null) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
      const startLockEpoch = lockEpochRef.current;
      const expectedVersion = draftsRef.current[row.id]?.baseVersion ?? row.version;
      inFlightRowsRef.current.add(row.id);
      setBusyRowId(row.id);
      setBanner(null);
      try {
        const res = await client.saveBalance({
          account_id: row.id,
          expected_version: expectedVersion,
          idempotency_key: createIdempotencyKey(),
          edit: { kind: "confirm_unchanged" },
        }, row.version === expectedVersion ? row : undefined);
        if (!mountedRef.current || lockEpochRef.current !== startLockEpoch) {
          return;
        }
        if (res.outcome !== "conflict" && advanceToAccountId !== null) {
          pendingFocusAccountIdRef.current = advanceToAccountId;
        }
        await handleOutcome(row, res, false);
        if (
          mountedRef.current &&
          lockEpochRef.current === startLockEpoch &&
          advanceToAccountId !== null &&
          pendingFocusAccountIdRef.current === advanceToAccountId &&
          focusBalanceInput(advanceToAccountId)
        ) {
          pendingFocusAccountIdRef.current = null;
        }
      } catch (err) {
        handleError(err);
      } finally {
        inFlightRowsRef.current.delete(row.id);
        if (mountedRef.current) {
          setBusyRowId(null);
        }
      }
    },
    [client, focusBalanceInput, handleError, handleOutcome, readOnly],
  );

  const handleDraftChange = useCallback((row: AccountRowDto, nextVal: string) => {
    setDrafts((prev) => ({
      ...prev,
      [row.id]: {
        value: nextVal,
        baseVersion: prev[row.id]?.baseVersion ?? row.version,
        dirty: true,
      },
    }));
    if (rowErrorsRef.current[row.id]) {
      setRowErrors((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  }, []);

  const handleRevertDraft = useCallback((row: AccountRowDto) => {
    const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
    setDrafts((prev) => ({
      ...prev,
      [row.id]: {
        value: minorUnitsToEditableString(row.balance_minor, scale),
        baseVersion: row.version,
        dirty: false,
      },
    }));
    if (rowErrorsRef.current[row.id]) {
      setRowErrors((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  }, []);

  const handlePaste = useCallback(
    (row: AccountRowDto, e: ClipboardEvent<HTMLInputElement>) => {
      const pasted = e.clipboardData.getData("text");
      if (!pasted) {
        return;
      }
      e.preventDefault();
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
      const res = trySanitizeMoneyInput(pasted, locale);
      if (res.ok) {
        setDrafts((prev) => ({
          ...prev,
          [row.id]: {
            value: res.value,
            baseVersion: prev[row.id]?.baseVersion ?? row.version,
            dirty: true,
          },
        }));
        if (rowErrorsRef.current[row.id]) {
          setRowErrors((prev) => {
            if (!(row.id in prev)) return prev;
            const next = { ...prev };
            delete next[row.id];
            return next;
          });
        }
      } else {
        const exprRes =
          res.reason !== "multi_cell"
            ? parseBalanceExpressionToMinor(pasted, scale, locale)
            : null;
        if (exprRes?.ok) {
          setDrafts((prev) => ({
            ...prev,
            [row.id]: {
              value: pasted.trim(),
              baseVersion: prev[row.id]?.baseVersion ?? row.version,
              dirty: true,
            },
          }));
          if (rowErrorsRef.current[row.id]) {
            setRowErrors((prev) => {
              if (!(row.id in prev)) return prev;
              const next = { ...prev };
              delete next[row.id];
              return next;
            });
          }
          return;
        }
        const preserved = formatInvalidPasteForInput(pasted);
        setDrafts((prev) => ({
          ...prev,
          [row.id]: {
            value: preserved,
            baseVersion: prev[row.id]?.baseVersion ?? row.version,
            dirty: true,
          },
        }));
        setRowErrors((prev) => ({
          ...prev,
          [row.id]:
            res.reason === "multi_cell"
              ? t("register-invalid-money-multicell")
              : t("register-invalid-money"),
        }));
      }
    },
    [locale, t],
  );

  const handleSaveCard = useCallback(
    (row: AccountRowDto, forceClear = false, fromKeyboard = false) => {
      const nextId = fromKeyboard && enterAdvancesRow ? computeNextRowId(row.id) : null;
      void handleSave(row, forceClear, nextId);
    },
    [computeNextRowId, enterAdvancesRow, handleSave],
  );

  const handleConfirmCard = useCallback(
    (row: AccountRowDto, fromKeyboard = false) => {
      const nextId = fromKeyboard && enterAdvancesRow ? computeNextRowId(row.id) : null;
      void handleConfirmUnchanged(row, nextId);
    },
    [computeNextRowId, enterAdvancesRow, handleConfirmUnchanged],
  );

  const handleOpenLoginCard = useCallback(
    (url: string) => {
      void handleOpenLogin(url);
    },
    [handleOpenLogin],
  );

  const handleReopenAccount = useCallback(
    async (row: AccountRowDto) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
      inFlightRowsRef.current.add(row.id);
      setBusyRowId(row.id);
      setBanner(null);
      try {
        await client.reopenAccount(row.id, row.version);
        const msg = t("review-reopened-success", { name: row.name });
        setBanner({
          kind: "success",
          text: msg,
        });
        pushToast({ kind: "success", text: msg });
        await onDataUpdated();
      } catch (err) {
        handleError(err);
      } finally {
        inFlightRowsRef.current.delete(row.id);
        setBusyRowId(null);
      }
    },
    [client, handleError, onDataUpdated, pushToast, readOnly, t],
  );

  const handleCloseAccount = useCallback(
    async (row: AccountRowDto) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
      inFlightRowsRef.current.add(row.id);
      setBusyRowId(row.id);
      setBanner(null);
      try {
        const closedRow = await client.closeAccount(row.id, data.today, row.version);
        const reopenTarget: AccountRowDto = closedRow ?? {
          ...row,
          closed_on: data.today,
          version: row.version + 1,
        };
        const msg = t("review-closed-success", { name: row.name });
        setReviewedCount((prev) => prev + 1);
        setBanner({
          kind: "success",
          text: msg,
        });
        pushToast({
          kind: "success",
          text: msg,
          actionLabel: t("toast-action-reopen"),
          onAction: () => {
            void handleReopenAccount(reopenTarget);
          },
          durationMs: 6000,
        });
        await onDataUpdated();
      } catch (err) {
        handleError(err);
      } finally {
        inFlightRowsRef.current.delete(row.id);
        setBusyRowId(null);
      }
    },
    [client, data.today, handleError, handleReopenAccount, onDataUpdated, pushToast, readOnly, t],
  );

  const handleCloseCard = useCallback(
    (row: AccountRowDto) => {
      void handleCloseAccount(row);
    },
    [handleCloseAccount],
  );

  const handleReopenCard = useCallback(
    (row: AccountRowDto) => {
      void handleReopenAccount(row);
    },
    [handleReopenAccount],
  );

  const buildRowMenuEntries = useCallback(
    (row: AccountRowDto) =>
      buildAccountContextMenuEntries({
        account: row,
        today: data.today,
        readOnly,
        maskAmounts,
        formatMoney,
        t,
        onSaveBalance: () => handleSave(row, false),
        onConfirmUnchanged: () => handleConfirmUnchanged(row),
        onClearBalance: () => handleSave(row, true),
        onOpenDetails: () => onSelectRow(row),
        onOpenLogin: handleOpenLogin,
        onCloseAccount: () => handleCloseAccount(row),
        onReopenAccount: () => handleReopenAccount(row),
      }),
    [
      data.today,
      formatMoney,
      handleCloseAccount,
      handleConfirmUnchanged,
      handleOpenLogin,
      handleReopenAccount,
      handleSave,
      maskAmounts,
      onSelectRow,
      readOnly,
      t,
    ],
  );

  const handleRowContextMenu = useCallback(
    (e: ReactMouseEvent, row: AccountRowDto) => {
      openContextMenu(e, buildRowMenuEntries(row));
    },
    [buildRowMenuEntries, openContextMenu],
  );

  const handleOpenRowMenuAtButton = useCallback(
    (anchor: HTMLElement, row: AccountRowDto) => {
      openMenuAtElement(anchor, buildRowMenuEntries(row));
    },
    [buildRowMenuEntries, openMenuAtElement],
  );

  const countsByPersonId = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of data.rows) {
      for (const ownerId of row.owner_ids) {
        map.set(ownerId, (map.get(ownerId) ?? 0) + 1);
      }
    }
    return map;
  }, [data.rows]);

  const stalenessCounts = useMemo(() => {
    let stale = 0;
    let unknown = 0;
    for (const row of data.rows) {
      const code = normalizeStaleness(row.staleness);
      if (code === "stale") {
        stale += 1;
      } else if (code === "unknown") {
        unknown += 1;
      }
    }
    return { stale, unknown };
  }, [data.rows]);

  const kindCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of data.rows) {
      const normalized = row.kind.toLowerCase();
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([kind, count]) => ({
        kind,
        label: localizeKind(kind, t),
        count,
      }))
      .sort((a, b) => compareStrings(a.label, b.label, collator));
  }, [collator, data.rows, t]);

  useEffect(() => {
    if (kindFilter !== "all" && !kindCounts.some((k) => k.kind === kindFilter)) {
      setKindFilter("all");
    }
  }, [kindCounts, kindFilter]);

  const withLoginCount = useMemo(() => {
    let count = 0;
    for (const row of data.rows) {
      if (hasSavedLoginUrl(row)) {
        count += 1;
      }
    }
    return count;
  }, [data.rows]);

  const filteredRows = useMemo(() => {
    return data.rows.filter((row) => {
      if (selectedPersonId !== null && !row.owner_ids.includes(selectedPersonId)) {
        return false;
      }
      if (stalenessFilter !== "all" && normalizeStaleness(row.staleness) !== stalenessFilter) {
        return false;
      }
      if (kindFilter !== "all" && row.kind.toLowerCase() !== kindFilter) {
        return false;
      }
      if (onlyWithLogin && !hasSavedLoginUrl(row)) {
        return false;
      }
      return true;
    });
  }, [data.rows, kindFilter, onlyWithLogin, selectedPersonId, stalenessFilter]);

  const sortedFilteredRows = useMemo(
    () => sortNeedsReviewRows(filteredRows, sortPreset, collator, reportingCurrency),
    [collator, filteredRows, reportingCurrency, sortPreset],
  );

  useEffect(() => {
    if (filteredRows.length === 0) {
      setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastToggledRowIdRef.current = null;
      return;
    }
    const validIds = new Set(filteredRows.map((r) => r.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (lastToggledRowIdRef.current !== null && !validIds.has(lastToggledRowIdRef.current)) {
      lastToggledRowIdRef.current = null;
    }
  }, [filteredRows]);

  const handleClearFilters = useCallback(() => {
    setSelectedPersonId(null);
    setStalenessFilter("all");
    setKindFilter("all");
    setOnlyWithLogin(false);
    setSheetQuery("");
  }, [setSelectedPersonId]);

  const visibleSheetRows = useMemo(() => {
    const q = sheetQuery.trim().toLowerCase();
    const filtered = filteredRows.filter((row) => {
      if (!q) return true;
      const hay = [
        row.name,
        localizeKind(row.kind, t),
        row.owner_names.join(" "),
        row.staleness,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    if (sortPreset !== "default") {
      return sortNeedsReviewRows(filtered, sortPreset, collator, reportingCurrency);
    }
    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      if (sortCol === "balance") {
        const valA = comparableReviewBalanceMinor(a, reportingCurrency);
        const valB = comparableReviewBalanceMinor(b, reportingCurrency);
        if (valA === null || valB === null) {
          if (valA === null && valB === null) {
            return compareStrings(a.name, b.name, collator);
          }
          return valA === null ? 1 : -1;
        }
        if (valA !== valB) {
          const numeric = valA < valB ? -1 : 1;
          return numeric * dir;
        }
        return compareStrings(a.name, b.name, collator);
      }
      let cmp = 0;
      switch (sortCol) {
        case "account":
          cmp = compareStrings(a.name, b.name, collator);
          break;
        case "type":
          cmp = compareStrings(localizeKind(a.kind, t), localizeKind(b.kind, t), collator);
          break;
        case "owner":
          cmp = compareStrings(a.owner_names.join(", "), b.owner_names.join(", "), collator);
          break;
        case "status":
          cmp = compareStrings(a.staleness, b.staleness, collator);
          break;
        case "checked":
          cmp = compareStrings(a.last_checked, b.last_checked, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.name, b.name, collator);
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, filteredRows, reportingCurrency, sheetQuery, sortCol, sortDir, sortPreset, t]);

  const visibleRows = viewMode === "spreadsheet" ? visibleSheetRows : sortedFilteredRows;

  useLayoutEffect(() => {
    visibleRowsRef.current = visibleRows;
  }, [visibleRows]);

  useEffect(() => {
    const targetId = pendingFocusAccountIdRef.current;
    if (targetId === null) {
      return;
    }
    if (visibleRows.some((r) => r.id === targetId)) {
      if (focusBalanceInput(targetId)) {
        pendingFocusAccountIdRef.current = null;
      }
    } else if (visibleRows.length === 0) {
      pendingFocusAccountIdRef.current = null;
    }
  }, [focusBalanceInput, lockEpoch, viewMode, visibleRows]);

  const visibleSelectedCount = useMemo(() => {
    let count = 0;
    for (const row of visibleSheetRows) {
      if (selectedIds.has(row.id)) {
        count += 1;
      }
    }
    return count;
  }, [selectedIds, visibleSheetRows]);

  const allVisibleSelected =
    visibleSheetRows.length > 0 && visibleSelectedCount === visibleSheetRows.length;
  const someVisibleSelected =
    visibleSelectedCount > 0 && visibleSelectedCount < visibleSheetRows.length;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const selectedOpenCount = useMemo(() => {
    let count = 0;
    for (const row of data.rows) {
      if (selectedIds.has(row.id) && !isClosedOnDate(row.closed_on, data.today)) {
        count += 1;
      }
    }
    return count;
  }, [data.rows, data.today, selectedIds]);

  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastToggledRowIdRef.current = null;
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    if (readOnly || bulkBusy !== null || visibleSheetRows.length === 0) {
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const row of visibleSheetRows) {
          next.delete(row.id);
        }
      } else {
        for (const row of visibleSheetRows) {
          next.add(row.id);
        }
      }
      return next;
    });
    lastToggledRowIdRef.current = null;
  }, [allVisibleSelected, bulkBusy, readOnly, visibleSheetRows]);

  const handleToggleRowSelect = useCallback(
    (rowId: number, idx: number, shiftKey: boolean) => {
      if (readOnly || bulkBusy !== null) {
        return;
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        const anchorId = lastToggledRowIdRef.current;
        if (shiftKey && anchorId !== null) {
          const anchorIdx = visibleSheetRows.findIndex((r) => r.id === anchorId);
          if (anchorIdx !== -1) {
            const targetSelected = !prev.has(rowId);
            const start = Math.min(anchorIdx, idx);
            const end = Math.max(anchorIdx, idx);
            for (let i = start; i <= end; i += 1) {
              const entry = visibleSheetRows[i];
              if (!entry) continue;
              if (targetSelected) {
                next.add(entry.id);
              } else {
                next.delete(entry.id);
              }
            }
            return next;
          }
        }
        if (next.has(rowId)) {
          next.delete(rowId);
        } else {
          next.add(rowId);
        }
        return next;
      });
      lastToggledRowIdRef.current = rowId;
    },
    [bulkBusy, readOnly, visibleSheetRows],
  );

  const handleBulkConfirm = useCallback(async () => {
    if (readOnly || bulkBusy !== null || selectedIds.size === 0) {
      return;
    }
    const targets = data.rows.filter((row) => selectedIds.has(row.id));
    if (targets.length === 0) {
      return;
    }
    const startEpoch = lockEpochRef.current;
    setBulkBusy("confirm");
    setBanner(null);

    let succeeded = 0;
    let failed = 0;
    let aborted = false;
    const succeededIds: number[] = [];
    const batchStillCurrent = () =>
      mountedRef.current && lockEpochRef.current === startEpoch;

    try {
      for (const row of targets) {
        if (!batchStillCurrent()) {
          aborted = true;
          break;
        }
        const expectedVersion = draftsRef.current[row.id]?.baseVersion ?? row.version;
        try {
          const res = await client.saveBalance({
            account_id: row.id,
            expected_version: expectedVersion,
            idempotency_key: createIdempotencyKey(),
            edit: { kind: "confirm_unchanged" },
          }, row.version === expectedVersion ? row : undefined);
          if (!batchStillCurrent()) {
            aborted = true;
            break;
          }
          if (res.outcome === "conflict") {
            failed += 1;
          } else {
            succeeded += 1;
            succeededIds.push(row.id);
          }
        } catch (err) {
          if (!batchStillCurrent()) {
            aborted = true;
            break;
          }
          const ipcErr = normalizeIpcError(err);
          if (ipcErr.code === "locked" || ipcErr.code === "disconnected") {
            aborted = true;
            if (ipcErr.code === "locked") {
              onLockedError();
            } else {
              handleError(err);
            }
            break;
          }
          failed += 1;
        }
      }

      if (!batchStillCurrent() || aborted) {
        return;
      }

      if (succeededIds.length > 0) {
        setReviewedCount((prev) => prev + succeededIds.length);
        const doneSet = new Set(succeededIds);
        setDrafts((prev) => {
          const next = { ...prev };
          for (const id of doneSet) {
            delete next[id];
          }
          return next;
        });
        setRowErrors((prev) => {
          const next = { ...prev };
          for (const id of doneSet) {
            delete next[id];
          }
          return next;
        });
      }

      setSelectedIds(new Set());
      lastToggledRowIdRef.current = null;
      await onDataUpdated();

      if (!batchStillCurrent()) {
        return;
      }

      if (failed === 0 && succeeded > 0) {
        const msg = t("review-bulk-confirmed-result", { count: succeeded });
        setBanner({ kind: "success", text: msg });
        pushToast({ kind: "success", text: msg });
      } else if (failed > 0) {
        const msg = t("review-bulk-partial-error", { succeeded, failed });
        const kind = succeeded > 0 ? "warning" : "error";
        setBanner({ kind, text: msg });
        pushToast({ kind, text: msg });
      }
    } finally {
      if (batchStillCurrent()) {
        setBulkBusy(null);
      }
    }
  }, [bulkBusy, client, data.rows, handleError, onDataUpdated, onLockedError, pushToast, readOnly, selectedIds, t]);

  const handleBulkClose = useCallback(async () => {
    if (readOnly || bulkBusy !== null || selectedIds.size === 0) {
      return;
    }
    const targets = data.rows.filter(
      (row) => selectedIds.has(row.id) && !isClosedOnDate(row.closed_on, data.today),
    );
    if (targets.length === 0) {
      return;
    }
    if (!confirmDeleteAction(confirmBeforeDelete, t("review-bulk-close-confirm", { count: targets.length }))) {
      return;
    }
    const startEpoch = lockEpochRef.current;
    setBulkBusy("close");
    setBanner(null);

    let succeeded = 0;
    let failed = 0;
    let aborted = false;
    const batchStillCurrent = () =>
      mountedRef.current && lockEpochRef.current === startEpoch;

    try {
      for (const row of targets) {
        if (!batchStillCurrent()) {
          aborted = true;
          break;
        }
        try {
          await client.closeAccount(row.id, data.today, row.version);
          if (!batchStillCurrent()) {
            aborted = true;
            break;
          }
          succeeded += 1;
        } catch (err) {
          if (!batchStillCurrent()) {
            aborted = true;
            break;
          }
          const ipcErr = normalizeIpcError(err);
          if (ipcErr.code === "locked" || ipcErr.code === "disconnected") {
            aborted = true;
            if (ipcErr.code === "locked") {
              onLockedError();
            } else {
              handleError(err);
            }
            break;
          }
          failed += 1;
        }
      }

      if (!batchStillCurrent() || aborted) {
        return;
      }

      if (succeeded > 0) {
        setReviewedCount((prev) => prev + succeeded);
      }

      setSelectedIds(new Set());
      lastToggledRowIdRef.current = null;
      await onDataUpdated();

      if (!batchStillCurrent()) {
        return;
      }

      if (failed === 0 && succeeded > 0) {
        const msg = t("review-bulk-closed-result", { count: succeeded });
        setBanner({ kind: "success", text: msg });
        pushToast({ kind: "success", text: msg });
      } else if (failed > 0) {
        const msg = t("review-bulk-partial-error", { succeeded, failed });
        const kind = succeeded > 0 ? "warning" : "error";
        setBanner({ kind, text: msg });
        pushToast({ kind, text: msg });
      }
    } finally {
      if (batchStillCurrent()) {
        setBulkBusy(null);
      }
    }
  }, [bulkBusy, client, confirmBeforeDelete, data.rows, data.today, handleError, onDataUpdated, onLockedError, pushToast, readOnly, selectedIds, t]);

  const remainingCount = data.rows.length;
  const sessionTotalCount = reviewedCount + remainingCount;
  const progressPct =
    sessionTotalCount > 0
      ? Math.min(100, Math.round((reviewedCount / sessionTotalCount) * 100))
      : 0;
  const isSessionComplete = reviewedCount > 0 && remainingCount === 0;
  const progressSummaryText = isSessionComplete
    ? t("review-progress-complete", { reviewed: reviewedCount })
    : t("review-progress-summary", {
        reviewed: reviewedCount,
        remaining: remainingCount,
      });

  const buildSheetTsv = useCallback(
    () => ({
      headers: [
        t("sheet-col-account"),
        t("sheet-col-type"),
        t("sheet-col-owner"),
        t("sheet-col-status"),
        t("sheet-col-checked"),
        t("sheet-col-balance"),
      ],
      rows: visibleSheetRows.map((row) => {
        const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
        const stalenessCode = normalizeStaleness(row.staleness);
        const stalenessLabel =
          stalenessCode === "fresh"
            ? t("staleness-fresh")
            : stalenessCode === "aging"
              ? t("staleness-aging")
              : stalenessCode === "stale"
                ? t("staleness-stale")
                : t("staleness-unknown");
        return [
          row.name,
          localizeKind(row.kind, t),
          row.owner_names.join(", ") || dash,
          stalenessLabel,
          row.last_checked ? formatDate(row.last_checked) : t("sheet-never"),
          formatMoney(row.balance_minor, row.currency, scale),
        ];
      }),
    }),
    [dash, formatDate, formatMoney, t, visibleSheetRows],
  );

  useReportGlobalPersonCounts(data.rows.length, countsByPersonId);

  return (
    <section className="screen-shell screen-shell--fixed">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{t("register-row-count", { count: visibleRows.length })}</span>
            {selectedPersonId !== null && <span className="tag-badge">{activePeople.find((person) => person.id === selectedPersonId)?.preferred_name}</span>}
            {stalenessFilter !== "all" && <span className="tag-badge">{t(`staleness-${stalenessFilter}`)}</span>}
            {kindFilter !== "all" && <span className="tag-badge">{kindCounts.find((entry) => entry.kind === kindFilter)?.label}</span>}
            {onlyWithLogin && <span className="tag-badge">{t("review-filter-has-login")}</span>}
            {sheetQuery.trim().length > 0 && (
              <span className="tag-badge" data-testid="review-active-sheet-query">
                {sheetQuery.trim()}
              </span>
            )}
          </>
        }
        title={t("review-title")}
        subtitle={t("review-subtitle", { today: formatDate(data.today) })}
        actions={
          <div className="row-wrap">
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="needs-review-view-mode"
              />
            )}
            <span className="tag-badge" data-testid="review-count-badge">
              {t("review-count", { count: data.rows.length })}
            </span>
          </div>
        }
      />

      <CollapsibleHeaderSection>
        {reviewedCount > 0 && (
          <div
            className={
              isSessionComplete
                ? "review-progress-card review-progress-card--complete"
                : "review-progress-card"
            }
            role="progressbar"
            aria-label={t("review-progress-aria")}
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={progressSummaryText}
            data-testid="review-progress-bar"
          >
            <div className="review-progress-header">
              <span className="review-progress-summary" data-testid="review-progress-summary">
                {progressSummaryText}
              </span>
              <span className="review-progress-pct mono-num" data-testid="review-progress-pct">
                {progressPct}%
              </span>
            </div>
            <div className="review-progress-track">
              <div
                className={
                  isSessionComplete
                    ? "review-progress-fill review-progress-fill--complete"
                    : "review-progress-fill"
                }
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </CollapsibleHeaderSection>

      <StatusBanner
        banner={banner}
        onDismiss={() => setBanner(null)}
        manualRefreshVersion={manualRefreshVersion}
      />

      <CollapsibleHeaderSection>
        {data.rows.length > 0 && (
          <div className="review-filter-bar" data-testid="review-filter-bar">
            {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
              <div className="review-filter-bar-row">
                <PersonFilterBar
                  people={activePeople}
                  selectedPersonId={selectedPersonId}
                  allLabel={t("register-person-all")}
                  ariaLabel={t("nav-people")}
                  toggleOffOnReselect={true}
                  chipDataAttr="person"
                  testId="review-person-filter"
                  totalCount={data.rows.length}
                  countsByPersonId={countsByPersonId}
                  onSelectPerson={setSelectedPersonId}
                />
              </div>
            )}
            <div className="review-filter-bar-row">
              <div
                className="chip-group"
                role="group"
                aria-label={t("review-staleness-filter-aria")}
                data-testid="review-staleness-filter"
              >
                <button
                  type="button"
                  className={
                    stalenessFilter === "all"
                      ? "chip person-chip chip--active person-chip--active"
                      : "chip person-chip"
                  }
                  aria-pressed={stalenessFilter === "all"}
                  data-testid="review-filter-all"
                  onClick={() => setStalenessFilter("all")}
                >
                  <span>{t("review-filter-all")}</span>
                  <span className="person-chip-count mono-num" aria-hidden="true">
                    {data.rows.length}
                  </span>
                </button>
                <button
                  type="button"
                  className={
                    stalenessFilter === "stale"
                      ? "chip person-chip chip--active person-chip--active"
                      : stalenessCounts.stale === 0
                        ? "chip person-chip person-chip--zero"
                        : "chip person-chip"
                  }
                  aria-pressed={stalenessFilter === "stale"}
                  data-testid="review-filter-stale"
                  onClick={() =>
                    setStalenessFilter((prev) => (prev === "stale" ? "all" : "stale"))
                  }
                >
                  <span>{t("staleness-stale")}</span>
                  <span className="person-chip-count mono-num" aria-hidden="true">
                    {stalenessCounts.stale}
                  </span>
                </button>
                <button
                  type="button"
                  className={
                    stalenessFilter === "unknown"
                      ? "chip person-chip chip--active person-chip--active"
                      : stalenessCounts.unknown === 0
                        ? "chip person-chip person-chip--zero"
                        : "chip person-chip"
                  }
                  aria-pressed={stalenessFilter === "unknown"}
                  data-testid="review-filter-unknown"
                  onClick={() =>
                    setStalenessFilter((prev) => (prev === "unknown" ? "all" : "unknown"))
                  }
                >
                  <span>{t("staleness-unknown")}</span>
                  <span className="person-chip-count mono-num" aria-hidden="true">
                    {stalenessCounts.unknown}
                  </span>
                </button>
              </div>

              {kindCounts.length >= 2 && (
                <div
                  className="chip-group"
                  role="group"
                  aria-label={t("review-kind-filter-aria")}
                  data-testid="review-kind-filter"
                >
                  <button
                    type="button"
                    className={
                      kindFilter === "all"
                        ? "chip person-chip chip--active person-chip--active"
                        : "chip person-chip"
                    }
                    aria-pressed={kindFilter === "all"}
                    data-testid="review-kind-filter-all"
                    onClick={() => setKindFilter("all")}
                  >
                    <span>{t("review-filter-all")}</span>
                    <span className="person-chip-count mono-num" aria-hidden="true">
                      {data.rows.length}
                    </span>
                  </button>
                  {kindCounts.map((entry) => {
                    const isActive = kindFilter === entry.kind;
                    return (
                      <button
                        key={entry.kind}
                        type="button"
                        className={
                          isActive
                            ? "chip person-chip chip--active person-chip--active"
                            : "chip person-chip"
                        }
                        aria-pressed={isActive}
                        data-testid={`review-kind-filter-${entry.kind}`}
                        onClick={() =>
                          setKindFilter((prev) => (prev === entry.kind ? "all" : entry.kind))
                        }
                      >
                        <span>{entry.label}</span>
                        <span className="person-chip-count mono-num" aria-hidden="true">
                          {entry.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="review-filter-bar-row">
              <div
                className="chip-group"
                role="group"
                aria-label={t("review-sort-aria")}
                data-testid="review-sort-presets"
              >
                <button
                  type="button"
                  className={
                    sortPreset === "default"
                      ? "chip person-chip chip--active person-chip--active"
                      : "chip person-chip"
                  }
                  aria-pressed={sortPreset === "default"}
                  data-testid="review-sort-default"
                  onClick={() => setSortPreset("default")}
                >
                  <span>{t("review-sort-default")}</span>
                </button>
                <button
                  type="button"
                  className={
                    sortPreset === "oldest"
                      ? "chip person-chip chip--active person-chip--active"
                      : "chip person-chip"
                  }
                  aria-pressed={sortPreset === "oldest"}
                  data-testid="review-sort-oldest"
                  onClick={() => setSortPreset("oldest")}
                >
                  <span>{t("review-sort-oldest")}</span>
                </button>
                <button
                  type="button"
                  className={
                    sortPreset === "highest-balance"
                      ? "chip person-chip chip--active person-chip--active"
                      : "chip person-chip"
                  }
                  aria-pressed={sortPreset === "highest-balance"}
                  data-testid="review-sort-balance"
                  onClick={() => setSortPreset("highest-balance")}
                >
                  <span>{t("review-sort-highest-balance")}</span>
                </button>
              </div>
              <button
                type="button"
                className={
                  onlyWithLogin
                    ? "chip person-chip chip--active person-chip--active"
                    : withLoginCount === 0
                      ? "chip person-chip person-chip--zero"
                      : "chip person-chip"
                }
                aria-pressed={onlyWithLogin}
                data-testid="review-filter-has-login"
                onClick={() => setOnlyWithLogin((prev) => !prev)}
              >
                <span>{t("review-filter-has-login")}</span>
                <span
                  className="person-chip-count mono-num"
                  aria-hidden="true"
                  data-testid="review-filter-has-login-count"
                >
                  {withLoginCount}
                </span>
              </button>
            </div>
          </div>
        )}

        {visibleRows.length > 0 && (
          <div className="review-kbd-hint" data-testid="review-kbd-hint">
            {t("review-kbd-triage-hint")}
          </div>
        )}
      </CollapsibleHeaderSection>

      <div className="review-list-scroll">
        {data.rows.length === 0 ? (
          <EmptyState
            variant="success"
            testId="review-empty"
            message={t("review-empty")}
          />
        ) : filteredRows.length === 0 ? (
          <EmptyState
            variant="filtered"
            testId="review-filter-empty"
            message={t("review-filter-empty")}
            actionLabel={t("review-clear-filters")}
            actionTestId="review-clear-filters-btn"
            onAction={handleClearFilters}
          />
        ) : viewMode === "spreadsheet" ? (
          <div className="spreadsheet-section" data-testid="needs-review-spreadsheet">
            <SpreadsheetToolbar
              query={sheetQuery}
              onQueryChange={setSheetQuery}
              rowCount={visibleSheetRows.length}
              totalCount={data.rows.length}
              onCopyTsv={buildSheetTsv}
              maskAmounts={maskAmounts}
              testId="needs-review-sheet-toolbar"
            />
            {sheetQuery.trim().length > 0 && (
              <button
                type="button"
                className="btn-sm btn-subtle"
                data-testid="review-clear-filters-btn"
                onClick={handleClearFilters}
              >
                {t("review-clear-filters")}
              </button>
            )}
            {selectedIds.size > 0 && !readOnly && (
              <div
                className="review-bulk-bar"
                role="region"
                aria-label={t("review-bulk-selected", { count: selectedIds.size })}
                data-testid="review-bulk-bar"
              >
                <span className="review-bulk-count" data-testid="review-bulk-count">
                  {t("review-bulk-selected", { count: selectedIds.size })}
                </span>
                <div className="review-bulk-actions">
                  <button
                    type="button"
                    className="spreadsheet-action-btn spreadsheet-action-btn--primary"
                    data-testid="review-bulk-confirm-btn"
                    disabled={bulkBusy !== null || busyRowId !== null}
                    onClick={() => void handleBulkConfirm()}
                  >
                    {t("review-bulk-confirm")}
                  </button>
                  <button
                    type="button"
                    className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                    data-testid="review-bulk-close-btn"
                    disabled={bulkBusy !== null || busyRowId !== null || selectedOpenCount === 0}
                    onClick={() => void handleBulkClose()}
                  >
                    {t("review-bulk-close")}
                  </button>
                  <button
                    type="button"
                    className="spreadsheet-action-btn"
                    data-testid="review-bulk-clear-btn"
                    disabled={bulkBusy !== null}
                    onClick={handleClearSelection}
                  >
                    {t("review-bulk-clear")}
                  </button>
                </div>
              </div>
            )}
            <SpreadsheetScrollFrame>
              <table
                ref={sheetTableRef}
                className="spreadsheet-table"
                data-spreadsheet-table="needs-review"
              >
                <thead>
                  <tr>
                    <th scope="col" className="spreadsheet-th--select">
                      <input
                        ref={selectAllCheckboxRef}
                        type="checkbox"
                        checked={allVisibleSelected}
                        disabled={readOnly || bulkBusy !== null || visibleSheetRows.length === 0}
                        aria-label={t("review-select-all")}
                        data-testid="review-select-all"
                        onChange={handleToggleSelectAll}
                      />
                    </th>
                    <SortableHeader
                      column="account"
                      label={t("sheet-col-account")}
                      activeCol={activeSheetSortCol}
                      direction={activeSheetSortDir}
                      onSort={handleSheetToggleSort}
                      className="spreadsheet-col-sticky"
                    />
                    <SortableHeader
                      column="type"
                      label={t("sheet-col-type")}
                      activeCol={activeSheetSortCol}
                      direction={activeSheetSortDir}
                      onSort={handleSheetToggleSort}
                    />
                    <SortableHeader
                      column="owner"
                      label={t("sheet-col-owner")}
                      activeCol={activeSheetSortCol}
                      direction={activeSheetSortDir}
                      onSort={handleSheetToggleSort}
                    />
                    <SortableHeader
                      column="status"
                      label={t("sheet-col-status")}
                      activeCol={activeSheetSortCol}
                      direction={activeSheetSortDir}
                      onSort={handleSheetToggleSort}
                    />
                    <SortableHeader
                      column="checked"
                      label={t("sheet-col-checked")}
                      activeCol={activeSheetSortCol}
                      direction={activeSheetSortDir}
                      onSort={handleSheetToggleSort}
                    />
                    <SortableHeader
                      column="balance"
                      label={t("sheet-col-balance")}
                      activeCol={activeSheetSortCol}
                      direction={activeSheetSortDir}
                      onSort={handleSheetToggleSort}
                      numeric
                    />
                    <th scope="col" className="spreadsheet-th--num">
                      {t("sheet-col-new-balance")}
                    </th>
                    <th scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSheetRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="spreadsheet-empty-cell">
                        {t("sheet-empty")}
                      </td>
                    </tr>
                  ) : (
                    visibleSheetRows.map((row, idx) => {
                      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
                      const draftValue =
                        drafts[row.id]?.value ?? minorUnitsToEditableString(row.balance_minor, scale);
                      const errorText = rowErrors[row.id];
                      const isBusy = busyRowId === row.id || bulkBusy !== null;
                      const isSelected = selectedIds.has(row.id);
                      const accent = ownerAccentColor(row.is_joint, row.primary_owner_color);
                      const isClosed = isClosedOnDate(row.closed_on, data.today);
                      const formattedCheckedDate = row.last_checked
                        ? formatDate(row.last_checked)
                        : t("sheet-never");
                      const relativeAge = row.last_checked
                        ? formatRelativeAge(row.last_checked, data.today, t)
                        : null;

                      return (
                        <tr
                          key={row.id}
                          className={
                            isSelected
                              ? "spreadsheet-row row-owner-bar spreadsheet-row--selected"
                              : "spreadsheet-row row-owner-bar"
                          }
                          style={{ "--owner-accent": accent } as CSSProperties}
                          data-testid={`review-row-${row.id}`}
                          onContextMenu={(e) => handleRowContextMenu(e, row)}
                        >
                          <td className="spreadsheet-td--select">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              disabled={isBusy || readOnly}
                              aria-label={t("review-select-row", { name: row.name })}
                              data-testid={`review-select-${row.id}`}
                              onClick={(e) => {
                                shiftHeldRef.current = e.shiftKey;
                              }}
                              onChange={() => {
                                const shiftKey = shiftHeldRef.current;
                                shiftHeldRef.current = false;
                                handleToggleRowSelect(row.id, idx, shiftKey);
                              }}
                            />
                          </td>
                          <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                            <button
                              type="button"
                              className="spreadsheet-link-btn"
                              onClick={() => onSelectRow(row)}
                            >
                              <span className="spreadsheet-name-text">{row.name}</span>
                            </button>
                          </td>
                          <td className="spreadsheet-cell-nowrap">{localizeKind(row.kind, t)}</td>
                          <td className="spreadsheet-cell-nowrap">
                            <span className="spreadsheet-owner-cell">
                              <span
                                className="owner-dot"
                                style={{ background: accent }}
                                aria-hidden="true"
                              />
                              <span>{row.owner_names.join(", ") || dash}</span>
                            </span>
                          </td>
                          <td className="spreadsheet-cell-nowrap">
                            <StalenessBadge staleness={row.staleness} />
                          </td>
                          <td
                            className="spreadsheet-cell-nowrap mono-num"
                            title={
                              row.last_checked && relativeAge
                                ? `${formattedCheckedDate} (${relativeAge})`
                                : formattedCheckedDate
                            }
                          >
                            {formattedCheckedDate}
                            {relativeAge && (
                              <span className="checked-age-pill checked-age-hint">
                                ({relativeAge})
                              </span>
                            )}
                          </td>
                          <td className="spreadsheet-td--num">
                            <MaskedMoneyValue
                              valueMinor={row.balance_minor}
                              currency={row.currency}
                              scale={scale}
                              maskAmounts={maskAmounts}
                            />
                          </td>
                          <td className="spreadsheet-td--editable spreadsheet-td--num">
                            <div
                              className={
                                errorText
                                  ? "spreadsheet-cell--inline spreadsheet-cell--error"
                                  : "spreadsheet-cell--inline"
                              }
                            >
                              <input
                                ref={(el) => registerBalanceInputRef(row.id, el)}
                                type="text"
                                inputMode="decimal"
                                className={
                                  maskAmounts
                                    ? "spreadsheet-inline-input spreadsheet-inline-input--num mono-num amount-masked"
                                    : "spreadsheet-inline-input spreadsheet-inline-input--num mono-num"
                                }
                                aria-label={`${row.name} ${t("review-balance-label", { currency: row.currency })}`}
                                aria-invalid={Boolean(errorText)}
                                placeholder={t("review-balance-placeholder")}
                                title={t("balance-expression-hint")}
                                value={draftValue}
                                disabled={isBusy || readOnly}
                                data-sheet-col="balance"
                                data-sheet-row={idx}
                                data-testid={`review-sheet-input-${row.id}`}
                                onChange={(e) => handleDraftChange(row, e.target.value)}
                                onPaste={(e) => handlePaste(row, e)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && !readOnly) {
                                    e.preventDefault();
                                    const nextId = enterAdvancesRow ? computeNextRowId(row.id) : null;
                                    if (e.shiftKey) {
                                      void handleConfirmUnchanged(row, nextId);
                                    } else {
                                      void handleSave(row, false, nextId);
                                    }
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    handleRevertDraft(row);
                                  } else if (e.key === "ArrowDown") {
                                    e.preventDefault();
                                    handleMoveRowFocus(row.id, 1);
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault();
                                    handleMoveRowFocus(row.id, -1);
                                  }
                                }}
                              />
                              {!maskAmounts && (() => {
                                const exprRes = parseBalanceExpressionToMinor(draftValue, scale, locale);
                                if (!exprRes.ok || !exprRes.isExpression) {
                                  return null;
                                }
                                return (
                                  <span
                                    className="balance-expr-preview mono-num"
                                    data-testid={`review-sheet-balance-preview-${row.id}`}
                                    aria-live="polite"
                                  >
                                    {t("balance-expression-preview", {
                                      value: formatMoney(exprRes.minor.toString(), row.currency, scale),
                                    })}
                                  </span>
                                );
                              })()}
                              {errorText && (
                                <span className="spreadsheet-cell-error-msg" role="alert">
                                  {errorText}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="spreadsheet-td--actions">
                            <div className="spreadsheet-action-group">
                              <button
                                type="button"
                                className="spreadsheet-action-btn spreadsheet-action-btn--primary"
                                disabled={isBusy || readOnly}
                                data-testid={`review-sheet-save-${row.id}`}
                                onClick={() => handleSaveCard(row, false)}
                              >
                                {t("review-save")}
                              </button>
                              <button
                                type="button"
                                className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                disabled={isBusy || readOnly}
                                title={t("review-confirm-unchanged")}
                                aria-label={t("review-confirm-unchanged")}
                                data-testid={`review-sheet-confirm-${row.id}`}
                                onClick={() => handleConfirmCard(row)}
                              >
                                ✓
                              </button>
                              {isClosed ? (
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn"
                                  disabled={isBusy || readOnly}
                                  title={t("review-reopen-account")}
                                  aria-label={`${row.name} ${t("review-reopen-account")}`}
                                  data-testid={`review-sheet-reopen-${row.id}`}
                                  onClick={() => handleReopenCard(row)}
                                >
                                  {t("review-sheet-reopen")}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn"
                                  disabled={isBusy || readOnly}
                                  title={t("review-mark-closed")}
                                  aria-label={`${row.name} ${t("review-mark-closed")}`}
                                  data-testid={`review-sheet-close-${row.id}`}
                                  onClick={() => handleCloseCard(row)}
                                >
                                  {t("review-sheet-close")}
                                </button>
                              )}
                              <button
                                type="button"
                                className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                title={t("sheet-more-actions")}
                                aria-label={`${row.name} ${t("sheet-more-actions")}`}
                                aria-haspopup="menu"
                                data-testid={`review-sheet-more-${row.id}`}
                                onClick={(e) => handleOpenRowMenuAtButton(e.currentTarget, row)}
                              >
                                ⋯
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </SpreadsheetScrollFrame>
          </div>
        ) : (
          sortedFilteredRows.map((row) => {
            const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
            const draftValue =
              drafts[row.id]?.value ?? minorUnitsToEditableString(row.balance_minor, scale);

            return (
              <NeedsReviewRowCard
                key={row.id}
                row={row}
                today={data.today}
                draftValue={draftValue}
                errorText={rowErrors[row.id]}
                isBusy={busyRowId === row.id}
                readOnly={readOnly}
                maskAmounts={maskAmounts}
                registerInputRef={registerBalanceInputRef}
                onDraftChange={handleDraftChange}
                onRevertDraft={handleRevertDraft}
                onPaste={handlePaste}
                onSave={handleSaveCard}
                onConfirmUnchanged={handleConfirmCard}
                onMoveRowFocus={handleMoveRowFocus}
                onCloseAccount={handleCloseCard}
                onReopenAccount={handleReopenCard}
                onOpenLogin={handleOpenLoginCard}
                onSelectRow={onSelectRow}
                onContextMenu={handleRowContextMenu}
              />
            );
          })
        )}
      </div>

      <FooterAndSnapshot
        footer={data.footer}
        snapshot={data.snapshot}
        rows={data.rows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={false}
        today={data.today}
        maskAmounts={maskAmounts}
      />
    </section>
  );
});
