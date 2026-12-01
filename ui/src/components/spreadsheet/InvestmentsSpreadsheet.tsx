import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, getCachedCollator } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, InvestmentRowDto } from "@/ipc/types";
import { Last4CopyPill } from "../Last4CopyPill";
import { localizeKind } from "../StalenessBadge";
import type { BannerMessage } from "../StatusBanner";
import { ClosedBadge, isClosedOnDate } from "../StatusFilterBar";
import { buildAccountContextMenuEntries, useContextMenu } from "../ContextMenu";
import { ownerAccentColor } from "../formHelpers";
import {
  InlineMoneyCell,
  InlineNotesCell,
  InlineUrlCell,
  MaskedMoneyValue,
  QuickConfirmCell,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetAccountEmpty,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareNullableNumbers,
  compareStrings,
  computeShareBps,
  formatSharePercent,
  isZeroMinorUnits,
  sumMinorUnits,
  sumPositiveMinorUnits,
  useSheetSort,
} from "./SpreadsheetPrimitives";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  openInlineLoginUrl,
  reopenInlineAccount,
  reportingAmountForAccount,
  saveInlineAccountBalance,
  saveInlineAccountNotes,
} from "./sheetActions";

type InvSortCol =
  | "account"
  | "type"
  | "owner"
  | "currency"
  | "balance"
  | "reporting"
  | "share"
  | "checked"
  | "notes"
  | "status";

export interface InvestmentsSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly InvestmentRowDto[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  emptyMessage?: string;
  lockEpoch?: number;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onUpdateLoginUrl?: (row: AccountRowDto, nextUrl: string | null) => Promise<void | boolean>;
  onOpenLogin?: (url: string) => void;
  onSelectRow?: (row: AccountRowDto) => void;
}

export const InvestmentsSpreadsheet = memo(function InvestmentsSpreadsheet({
  client,
  rows,
  today,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  emptyMessage,
  lockEpoch = 0,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onSelectRow,
  onUpdateLoginUrl,
  onOpenLogin,
}: InvestmentsSpreadsheetProps) {
  const { locale, t, formatDate, formatError, formatMoney } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const [query, setQuery] = useState("");
  const [busyConfirmId, setBusyConfirmId] = useState<number | null>(null);
  const mountedRef = useRef(true);
  const { sortCol, sortDir, toggleSort } = useSheetSort<InvSortCol>("account");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const mutationCtx = useMemo(
    () => ({
      client,
      today,
      onDataUpdated,
      onLockedError,
      onBanner,
      t,
      formatError,
    }),
    [client, formatError, onBanner, onDataUpdated, onLockedError, t, today],
  );

  const buildRowMenuEntries = useCallback(
    (row: InvestmentRowDto) => {
      const { account } = row;
      return buildAccountContextMenuEntries({
        account,
        today,
        maskAmounts,
        formatMoney,
        t,
        onConfirmUnchanged: () => confirmInlineAccountUnchanged(mutationCtx, account),
        onClearBalance: () => saveInlineAccountBalance(mutationCtx, account, null),
        onOpenDetails: onSelectRow ? () => onSelectRow(account) : undefined,
        onOpenLogin: (url) => openInlineLoginUrl(mutationCtx, url),
        onCloseAccount: () => closeInlineAccount(mutationCtx, account),
        onReopenAccount: () => reopenInlineAccount(mutationCtx, account),
      });
    },
    [formatMoney, maskAmounts, mutationCtx, onSelectRow, t, today],
  );

  const handleConfirmUnchanged = useCallback(
    async (account: AccountRowDto) => {
      if (busyConfirmId !== null) {
        return;
      }
      setBusyConfirmId(account.id);
      try {
        await confirmInlineAccountUnchanged(mutationCtx, account);
      } catch {
        // Error banner and lock handling are already performed by confirmInlineAccountUnchanged.
      } finally {
        if (mountedRef.current) {
          setBusyConfirmId(null);
        }
      }
    },
    [busyConfirmId, mutationCtx],
  );

  const { visibleRows, hiddenZeroCount, totalPositiveReportingMinor } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: InvestmentRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.account.balance_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.account.name,
          row.account.kind,
          row.account.currency,
          row.account.owner_names.join(" "),
          row.counterparty_name ?? "",
          row.inflow_reason ?? "",
          row.account.notes ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) {
          continue;
        }
      }
      filtered.push(row);
    }

    const positiveTotal = sumPositiveMinorUnits(
      filtered.map((r) =>
        r.missing_quote ? null : reportingAmountForAccount(r.account, reportingCurrency),
      ),
    );

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "account":
          cmp = compareStrings(a.account.name, b.account.name, collator);
          break;
        case "type":
          cmp = compareStrings(
            localizeKind(a.account.kind, t),
            localizeKind(b.account.kind, t),
            collator,
          );
          break;
        case "owner":
          cmp = compareStrings(
            a.account.owner_names.join(", "),
            b.account.owner_names.join(", "),
            collator,
          );
          break;
        case "currency":
          cmp = compareStrings(a.account.currency, b.account.currency, collator);
          break;
        case "balance":
          cmp = compareMinorUnits(a.account.balance_minor, b.account.balance_minor);
          break;
        case "reporting":
          cmp = compareMinorUnits(
            a.missing_quote ? null : reportingAmountForAccount(a.account, reportingCurrency),
            b.missing_quote ? null : reportingAmountForAccount(b.account, reportingCurrency),
          );
          break;
        case "share":
          cmp = compareNullableNumbers(
            computeShareBps(
              a.missing_quote ? null : reportingAmountForAccount(a.account, reportingCurrency),
              positiveTotal,
            ),
            computeShareBps(
              b.missing_quote ? null : reportingAmountForAccount(b.account, reportingCurrency),
              positiveTotal,
            ),
          );
          break;
        case "checked":
          cmp = compareStrings(a.account.last_checked, b.account.last_checked, collator);
          break;
        case "notes":
          cmp = compareStrings(a.account.notes, b.account.notes, collator);
          break;
        case "status":
          cmp =
            Number(isClosedOnDate(a.account.closed_on, today)) -
            Number(isClosedOnDate(b.account.closed_on, today));
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.account.name, b.account.name, collator);
      }
      return cmp * dir;
    });

    return {
      visibleRows: filtered,
      hiddenZeroCount: zeroHidden,
      totalPositiveReportingMinor: positiveTotal,
    };
  }, [collator, query, reportingCurrency, rows, showZeroBalances, sortCol, sortDir, t, today]);

  const totalReportingMinor = useMemo(
    () =>
      sumMinorUnits(
        visibleRows.map((r) => reportingAmountForAccount(r.account, reportingCurrency)),
      ),
    [reportingCurrency, visibleRows],
  );

  const buildTsv = useCallback(
    () => ({
      headers: [
        t("sheet-col-account"),
        t("sheet-col-type"),
        t("sheet-col-account-number"),
        t("sheet-col-owner"),
        t("sheet-col-currency"),
        t("sheet-col-balance"),
        t("sheet-col-reporting-value"),
        t("sheet-col-share"),
        t("sheet-col-checked"),
        t("sheet-col-notes"),
        t("sheet-col-status"),
      ],
      rows: visibleRows.map((row) => {
        const { account } = row;
        const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
        const closed = isClosedOnDate(account.closed_on, today);
        const reportingMinor = row.missing_quote
          ? null
          : reportingAmountForAccount(account, reportingCurrency);
        const shareBps = computeShareBps(reportingMinor, totalPositiveReportingMinor);
        return [
          account.name,
          localizeKind(account.kind, t),
          account.last4 ? `••••${account.last4}` : dash,
          account.owner_names.join(", ") || dash,
          account.currency,
          formatMoney(account.balance_minor, account.currency, scale),
          row.missing_quote
            ? t("inv-missing-quote")
            : formatMoney(reportingMinor, reportingCurrency, reportingScale),
          formatSharePercent(shareBps, dash),
          account.last_checked ? formatDate(account.last_checked) : t("sheet-never"),
          (account.notes ?? "").trim() || dash,
          closed ? t("badge-closed") : t("status-filter-open"),
        ];
      }),
    }),
    [
      dash,
      formatDate,
      formatMoney,
      reportingCurrency,
      reportingScale,
      t,
      today,
      totalPositiveReportingMinor,
      visibleRows,
    ],
  );

  return (
    <div className="spreadsheet-section" data-testid="investments-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="investments-sheet-toolbar"
      />
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="investments">
          <thead>
            <tr>
              <SortableHeader column="account" label={t("sheet-col-account")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />
              <SortableHeader column="type" label={t("sheet-col-type")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <th scope="col">{t("sheet-col-account-number")}</th>
              <SortableHeader column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="currency" label={t("sheet-col-currency")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="reporting" label={t("sheet-col-reporting-value")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="share" label={t("sheet-col-share")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="checked" label={t("sheet-col-checked")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <th scope="col">{t("sheet-col-login")}</th>
              <th scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={13} className="spreadsheet-empty-cell">
                  <SpreadsheetAccountEmpty message={query.trim() ? undefined : emptyMessage} />
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const { account } = row;
                const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
                const closed = isClosedOnDate(account.closed_on, today);
                const accent = ownerAccentColor(account.is_joint, account.primary_owner_color);
                const reportingMinor = row.missing_quote
                  ? null
                  : reportingAmountForAccount(account, reportingCurrency);
                const shareBps = computeShareBps(reportingMinor, totalPositiveReportingMinor);

                return (
                  <tr
                    key={account.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`inv-sheet-row-${account.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildRowMenuEntries(row))}
                  >
                    <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                      <button
                        type="button"
                        className="spreadsheet-link-btn"
                        title={t("sheet-edit-row")}
                        onClick={() => onSelectRow?.(account)}
                      >
                        <span className="spreadsheet-name-text">{account.name}</span>
                      </button>
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      {localizeKind(account.kind, t)}
                    </td>
                    <td className="spreadsheet-cell-nowrap mono-num">
                      <Last4CopyPill
                        last4={account.last4}
                        fullNumber={account.account_number}
                        privacyMode={maskAmounts}
                        accountName={account.name}
                        lockEpoch={lockEpoch}
                        compact
                        showUnmaskedSuffix
                        emptyText={dash}
                      />
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      <span className="spreadsheet-owner-cell">
                        <span
                          className="owner-dot"
                          style={{ background: accent }}
                          aria-hidden="true"
                        />
                        <span>{account.owner_names.join(", ") || dash}</span>
                      </span>
                    </td>
                    <td className="spreadsheet-cell-nowrap mono-num">
                      {account.currency}
                    </td>
                    <td className="spreadsheet-td--editable spreadsheet-td--num">
                      <InlineMoneyCell
                        valueMinor={account.balance_minor}
                        currency={account.currency}
                        scale={scale}
                        ariaLabel={`${account.name} ${t("sheet-col-balance")}`}
                        maskAmounts={maskAmounts}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="balance"
                        rowIndex={idx}
                        testId={`inv-sheet-balance-${account.id}`}
                        onSave={(nextMinor, expectedVersion) =>
                          saveInlineAccountBalance(mutationCtx, account, nextMinor, expectedVersion)
                        }
                      />
                    </td>
                    <td className="spreadsheet-td--num">
                      {row.missing_quote ? (
                        <span className="badge badge--aging">
                          {t("inv-missing-quote")}
                        </span>
                      ) : (
                        <MaskedMoneyValue
                          valueMinor={reportingMinor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      )}
                    </td>
                    <td
                      className="spreadsheet-td--num mono-num"
                      data-testid={`inv-sheet-share-${account.id}`}
                    >
                      {formatSharePercent(shareBps, dash)}
                    </td>
                    <td className="spreadsheet-td--compact">
                      <QuickConfirmCell
                        lastChecked={account.last_checked}
                        staleness={account.staleness}
                        itemLabel={account.name}
                        testId={`inv-sheet-confirm-${account.id}`}
                        onConfirm={() => confirmInlineAccountUnchanged(mutationCtx, account)}
                      />
                    </td>
                    <td className="spreadsheet-td--editable">
                      <InlineNotesCell
                        value={account.notes}
                        ariaLabel={`${account.name} ${t("sheet-col-notes")}`}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="notes"
                        rowIndex={idx}
                        testId={`inv-sheet-notes-${account.id}`}
                        onSave={(nextNotes) =>
                          saveInlineAccountNotes(mutationCtx, account, nextNotes)
                        }
                      />
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      {closed ? (
                        <ClosedBadge closedOn={account.closed_on} compact />
                      ) : (
                        <span className="badge badge--fresh">
                          {t("status-filter-open")}
                        </span>
                      )}
                    </td>
                    <td className="spreadsheet-cell-nowrap" data-copy-value={account.login_url ?? ""}>
                      <InlineUrlCell
                        value={account.login_url}
                        ariaLabel={`${account.name} ${t("detail-login-url")}`}
                        testId={`sheet-account-login-${account.id}`}
                        rowIndex={idx}
                        allowEmpty
                        onOpenUrl={onOpenLogin}
                        onSave={onUpdateLoginUrl && ((url) => onUpdateLoginUrl(account, url))}
                      />
                    </td>
                    <td className="spreadsheet-td--actions">
                      <div className="spreadsheet-action-group">
                        <LedgerWriteButton
                          type="button"
                          className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                          disabled={closed || busyConfirmId !== null}
                          title={t("review-confirm-unchanged")}
                          aria-label={`${account.name} ${t("review-confirm-unchanged")}`}
                          data-testid={`inv-sheet-action-confirm-${account.id}`}
                          onClick={() => void handleConfirmUnchanged(account)}
                        >
                          ✓
                        </LedgerWriteButton>
                        <button
                          type="button"
                          className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                          title={t("sheet-more-actions")}
                          aria-label={`${account.name} ${t("sheet-more-actions")}`}
                          aria-haspopup="menu"
                          data-testid={`inv-sheet-more-${account.id}`}
                          onClick={(e) => openMenuAtElement(e.currentTarget, buildRowMenuEntries(row))}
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
          {visibleRows.length > 0 && (
            <tfoot>
              <tr className="spreadsheet-totals-row" data-testid="inv-sheet-totals">
                <td className="spreadsheet-col-sticky" colSpan={6}>
                  <strong>{t("sheet-totals")}</strong>
                </td>
                <td className="spreadsheet-td--num">
                  <MaskedMoneyValue
                    valueMinor={totalReportingMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </td>
                <td
                  className="spreadsheet-td--num mono-num"
                  data-testid="inv-sheet-total-share"
                >
                  {totalPositiveReportingMinor > 0n
                    ? formatSharePercent(10000, dash)
                    : dash}
                </td>
                <td colSpan={5} />
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
