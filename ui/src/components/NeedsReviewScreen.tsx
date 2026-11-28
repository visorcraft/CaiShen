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
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { createIdempotencyKey, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  NeedsReviewDto,
  SaveBalanceResponseDto,
  ViewMode,
} from "@/ipc/types";
import { buildAccountContextMenuEntries, useContextMenu } from "./ContextMenu";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { ownerAccentColor } from "./formHelpers";
import { ScreenHeader } from "./ScreenHeader";
import { StalenessBadge, localizeKind } from "./StalenessBadge";
import { StatusBanner } from "./StatusBanner";
import { isClosedOnDate } from "./StatusFilterBar";
import { useToast } from "./ToastProvider";
import {
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetToolbar,
  ViewModeToggle,
  advanceSheetFocus,
  compareMinorUnits,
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
  onDraftChange: (row: AccountRowDto, nextVal: string) => void;
  onRevertDraft: (row: AccountRowDto) => void;
  onPaste: (row: AccountRowDto, e: ClipboardEvent<HTMLInputElement>) => void;
  onSave: (row: AccountRowDto, forceClear?: boolean) => void;
  onConfirmUnchanged: (row: AccountRowDto) => void;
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
  onDraftChange,
  onRevertDraft,
  onPaste,
  onSave,
  onConfirmUnchanged,
  onCloseAccount,
  onReopenAccount,
  onOpenLogin,
  onSelectRow,
  onContextMenu,
}: NeedsReviewRowCardProps) {
  const { t, formatMoney, formatDate } = useI18n();
  const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
  const accentColor = ownerAccentColor(row.is_joint, row.primary_owner_color);
  const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
  const isClosed = isClosedOnDate(row.closed_on, today);
  const relativeAge = row.last_checked ? formatRelativeAge(row.last_checked, today, t) : null;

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
            type="text"
            className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
            aria-label={`${row.name} ${t("review-balance-label", { currency: row.currency })}`}
            aria-invalid={Boolean(errorText)}
            placeholder={t("review-balance-placeholder")}
            value={draftValue}
            disabled={isBusy || readOnly}
            onChange={(e) => onDraftChange(row, e.target.value)}
            onPaste={(e) => onPaste(row, e)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !readOnly) {
                e.preventDefault();
                onSave(row, false);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onRevertDraft(row);
              }
            }}
          />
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

export interface NeedsReviewScreenProps {
  client: CaiShenClient;
  data: NeedsReviewDto;
  reportingCurrency: string;
  reportingScale: number;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  readOnly?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

export const NeedsReviewScreen = memo(function NeedsReviewScreen({
  client,
  data,
  reportingCurrency,
  reportingScale,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  readOnly = false,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: NeedsReviewScreenProps) {
  const { locale, t, formatDate, formatMoney } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const { pushToast } = useToast();
  const [sheetQuery, setSheetQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<ReviewSortCol>("account");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const sheetTableRef = useRef<HTMLTableElement | null>(null);
  const [drafts, setDrafts] = useState<Record<number, ReviewDraft>>(() =>
    buildReviewDrafts(data.rows),
  );
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [busyRowId, setBusyRowId] = useState<number | null>(null);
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
    async (row: AccountRowDto, res: SaveBalanceResponseDto, cleared: boolean) => {
      if (res.outcome === "conflict") {
        const refreshedVersion = res.current_version ?? res.row.version;
        setBanner({
          kind: "warning",
          text: t("register-conflict-banner", {
            name: row.name,
            version: refreshedVersion,
          }),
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
    [onDataUpdated, pushToast, t],
  );

  const handleSave = useCallback(
    async (row: AccountRowDto, forceClear = false) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
      const draft = draftsRef.current[row.id];
      const rawValue = forceClear ? "" : (draft?.value ?? "");
      const expectedVersion = draft?.baseVersion ?? row.version;
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);

      let amountMinor: string | null = null;
      if (rawValue.length > 0 && rawValue.trim().length > 0) {
        const sanitizedRes = trySanitizeMoneyInput(rawValue, locale);
        if (!sanitizedRes.ok) {
          setRowErrors((prev) => ({
            ...prev,
            [row.id]:
              sanitizedRes.reason === "multi_cell"
                ? t("register-invalid-money-multicell")
                : t("register-invalid-money"),
          }));
          return;
        }
        const parsed = parseSanitizedDecimalToMinor(sanitizedRes.value, scale);
        if (!parsed.ok) {
          setRowErrors((prev) => ({
            ...prev,
            [row.id]: t("register-invalid-money"),
          }));
          return;
        }
        amountMinor = parsed.minorUnits;
      } else if (!forceClear && (rawValue.includes("\t") || rawValue.includes("\r") || rawValue.includes("\n"))) {
        setRowErrors((prev) => ({
          ...prev,
          [row.id]: t("register-invalid-money-multicell"),
        }));
        return;
      }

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
        });
        await handleOutcome(row, res, amountMinor === null);
      } catch (err) {
        handleError(err);
      } finally {
        inFlightRowsRef.current.delete(row.id);
        setBusyRowId(null);
      }
    },
    [client, data.today, handleError, handleOutcome, locale, readOnly, t],
  );

  const handleConfirmUnchanged = useCallback(
    async (row: AccountRowDto) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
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
        });
        await handleOutcome(row, res, false);
      } catch (err) {
        handleError(err);
      } finally {
        inFlightRowsRef.current.delete(row.id);
        setBusyRowId(null);
      }
    },
    [client, handleError, handleOutcome, readOnly],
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
    (row: AccountRowDto, forceClear = false) => {
      void handleSave(row, forceClear);
    },
    [handleSave],
  );

  const handleConfirmCard = useCallback(
    (row: AccountRowDto) => {
      void handleConfirmUnchanged(row);
    },
    [handleConfirmUnchanged],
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

  const visibleSheetRows = useMemo(() => {
    const q = sheetQuery.trim().toLowerCase();
    const filtered = data.rows.filter((row) => {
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
    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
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
        case "balance":
          cmp = compareMinorUnits(a.balance_minor, b.balance_minor);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.name, b.name, collator);
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, data.rows, sheetQuery, sortCol, sortDir, t]);

  return (
    <section className="screen-shell screen-shell--fixed">
      <ScreenHeader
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

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} />

      <div className="review-list-scroll">
        {data.rows.length === 0 ? (
          <div className="banner banner--success">{t("review-empty")}</div>
        ) : viewMode === "spreadsheet" ? (
          <div className="spreadsheet-section" data-testid="needs-review-spreadsheet">
            <SpreadsheetToolbar
              query={sheetQuery}
              onQueryChange={setSheetQuery}
              rowCount={visibleSheetRows.length}
              totalCount={data.rows.length}
              testId="needs-review-sheet-toolbar"
            />
            <div className="spreadsheet-wrap">
              <table
                ref={sheetTableRef}
                className="spreadsheet-table"
                data-spreadsheet-table="needs-review"
              >
                <thead>
                  <tr>
                    <SortableHeader
                      column="account"
                      label={t("sheet-col-account")}
                      activeCol={sortCol}
                      direction={sortDir}
                      onSort={toggleSort}
                      className="spreadsheet-col-sticky"
                    />
                    <SortableHeader
                      column="type"
                      label={t("sheet-col-type")}
                      activeCol={sortCol}
                      direction={sortDir}
                      onSort={toggleSort}
                    />
                    <SortableHeader
                      column="owner"
                      label={t("sheet-col-owner")}
                      activeCol={sortCol}
                      direction={sortDir}
                      onSort={toggleSort}
                    />
                    <SortableHeader
                      column="status"
                      label={t("sheet-col-status")}
                      activeCol={sortCol}
                      direction={sortDir}
                      onSort={toggleSort}
                    />
                    <SortableHeader
                      column="checked"
                      label={t("sheet-col-checked")}
                      activeCol={sortCol}
                      direction={sortDir}
                      onSort={toggleSort}
                    />
                    <SortableHeader
                      column="balance"
                      label={t("sheet-col-balance")}
                      activeCol={sortCol}
                      direction={sortDir}
                      onSort={toggleSort}
                      numeric
                    />
                    <th scope="col" className="spreadsheet-th--num">
                      {t("sheet-col-new-balance")}
                    </th>
                    <th scope="col">{t("sheet-col-actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSheetRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="spreadsheet-empty-cell">
                        {t("sheet-empty")}
                      </td>
                    </tr>
                  ) : (
                    visibleSheetRows.map((row, idx) => {
                      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
                      const draftValue =
                        drafts[row.id]?.value ?? minorUnitsToEditableString(row.balance_minor, scale);
                      const errorText = rowErrors[row.id];
                      const isBusy = busyRowId === row.id;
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
                          className="spreadsheet-row row-owner-bar"
                          style={{ "--owner-accent": accent } as CSSProperties}
                          data-testid={`review-row-${row.id}`}
                          onContextMenu={(e) => handleRowContextMenu(e, row)}
                        >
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
                                    void handleSave(row, false).then(() => {
                                      if (enterAdvancesRow) {
                                        advanceSheetFocus(sheetTableRef.current, "balance", idx, 1);
                                      }
                                    });
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    handleRevertDraft(row);
                                  } else if (e.key === "ArrowDown" && enterAdvancesRow) {
                                    e.preventDefault();
                                    advanceSheetFocus(sheetTableRef.current, "balance", idx, 1);
                                  } else if (e.key === "ArrowUp" && enterAdvancesRow) {
                                    e.preventDefault();
                                    advanceSheetFocus(sheetTableRef.current, "balance", idx, -1);
                                  }
                                }}
                              />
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
            </div>
          </div>
        ) : (
          data.rows.map((row) => {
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
                onDraftChange={handleDraftChange}
                onRevertDraft={handleRevertDraft}
                onPaste={handlePaste}
                onSave={handleSaveCard}
                onConfirmUnchanged={handleConfirmCard}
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
      />
    </section>
  );
});
