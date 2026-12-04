import { memo, useCallback, useMemo, useState, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, getCachedCollator } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  BeneficiaryDto,
  RetirementEducationRowDto,
} from "@/ipc/types";
import { Last4CopyPill } from "../Last4CopyPill";
import { MaskedPercentValue } from "../MaskedValue";
import { localizeKind } from "../StalenessBadge";
import type { BannerMessage } from "../StatusBanner";
import { ClosedBadge, isClosedOnDate } from "../StatusFilterBar";
import { buildAccountContextMenuEntries, useContextMenu } from "../ContextMenu";
import { useToast } from "../ToastProvider";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { formatBpsPercent, ownerAccentColor } from "../formHelpers";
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

type RetSortCol =
  | "account"
  | "subtype"
  | "last4"
  | "owner"
  | "balance"
  | "share"
  | "checked"
  | "beneficiaries"
  | "notes"
  | "status";

/** Exportable columns in `buildTsv` order. */
const TSV_COLUMN_IDS = [
  "account",
  "subtype",
  "last4",
  "owner",
  "balance",
  "share",
  "checked",
  "beneficiaries",
  "notes",
  "status",
] as const satisfies readonly RetSortCol[];

export interface RetirementSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly RetirementEducationRowDto[];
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

function formatBeneficiariesSummary(beneficiaries: readonly BeneficiaryDto[]): string {
  if (beneficiaries.length === 0) {
    return "";
  }
  return beneficiaries
    .map((b) => {
      const pct = formatBpsPercent(b.percent_bps);
      return pct ? `${b.person_name} (${pct})` : b.person_name;
    })
    .join(", ");
}

export const RetirementSpreadsheet = memo(function RetirementSpreadsheet({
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
}: RetirementSpreadsheetProps) {
  const { locale, t, formatDate, formatError, formatMoney } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const [queryState, setQueryState] = useState<{ epoch: number; value: string }>({
    epoch: lockEpoch,
    value: "",
  });
  const query = queryState.epoch === lockEpoch ? queryState.value : "";
  const setQuery = useCallback(
    (next: string) => setQueryState({ epoch: lockEpoch, value: next }),
    [lockEpoch],
  );
  const { sortCol, sortDir, toggleSort } = useSheetSort<RetSortCol>("account");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const { pushToast } = useToast();
  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "account", label: t("sheet-col-account"), locked: true },
      { id: "subtype", label: t("sheet-col-subtype") },
      { id: "last4", label: t("sheet-col-account-number") },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "balance", label: t("sheet-col-balance") },
      { id: "share", label: t("sheet-col-share") },
      { id: "checked", label: t("sheet-col-checked") },
      { id: "beneficiaries", label: t("sheet-col-beneficiaries") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "status", label: t("sheet-col-status") },
      { id: "login", label: t("sheet-col-login") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("retirement", columns, lockEpoch);

  const mutationCtx = useMemo(
    () => ({
      client,
      today,
      onDataUpdated,
      onLockedError,
      onBanner,
      pushToast,
      t,
      formatError,
    }),
    [client, formatError, onBanner, onDataUpdated, onLockedError, pushToast, t, today],
  );

  const buildRowMenuEntries = useCallback(
    (row: RetirementEducationRowDto) => {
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

  const { visibleRows, hiddenZeroCount, totalPositiveBalanceMinor } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: RetirementEducationRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.account.balance_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.account.name,
          row.subtype_label ?? row.account.subtype ?? "",
          row.account.owner_names.join(" "),
          formatBeneficiariesSummary(row.beneficiaries),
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
      filtered.map((r) => reportingAmountForAccount(r.account, reportingCurrency)),
    );

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "account":
          cmp = compareStrings(a.account.name, b.account.name, collator);
          break;
        case "subtype":
          cmp = compareStrings(
            a.subtype_label ?? a.account.subtype ?? localizeKind(a.account.kind, t),
            b.subtype_label ?? b.account.subtype ?? localizeKind(b.account.kind, t),
            collator,
          );
          break;
        case "last4":
          cmp = compareStrings(a.account.last4, b.account.last4, collator);
          break;
        case "owner":
          cmp = compareStrings(
            a.account.owner_names.join(", "),
            b.account.owner_names.join(", "),
            collator,
          );
          break;
        case "balance":
          cmp = compareMinorUnits(a.account.balance_minor, b.account.balance_minor);
          break;
        case "share":
          cmp = compareNullableNumbers(
            computeShareBps(
              reportingAmountForAccount(a.account, reportingCurrency),
              positiveTotal,
            ),
            computeShareBps(
              reportingAmountForAccount(b.account, reportingCurrency),
              positiveTotal,
            ),
          );
          break;
        case "checked":
          cmp = compareStrings(a.account.last_checked, b.account.last_checked, collator);
          break;
        case "beneficiaries":
          cmp = compareStrings(
            formatBeneficiariesSummary(a.beneficiaries),
            formatBeneficiariesSummary(b.beneficiaries),
            collator,
          );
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
      totalPositiveBalanceMinor: positiveTotal,
    };
  }, [collator, query, reportingCurrency, rows, showZeroBalances, sortCol, sortDir, t, today]);

  const totalBalanceMinor = useMemo(
    () =>
      sumMinorUnits(
        visibleRows.map((r) => reportingAmountForAccount(r.account, reportingCurrency)),
      ),
    [reportingCurrency, visibleRows],
  );

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["balance", "share"]);

  const buildTsv = useCallback(
    () => {
      const keep = TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-account"),
          t("sheet-col-subtype"),
          t("sheet-col-account-number"),
          t("sheet-col-owner"),
          t("sheet-col-balance"),
          t("sheet-col-share"),
          t("sheet-col-checked"),
          t("sheet-col-beneficiaries"),
          t("sheet-col-notes"),
          t("sheet-col-status"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const { account } = row;
          const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
          const closed = isClosedOnDate(account.closed_on, today);
          const subtypeDisplay =
            row.subtype_label ?? row.account.subtype ?? localizeKind(account.kind, t);
          const benSummary = formatBeneficiariesSummary(row.beneficiaries);
          const reportingMinor = reportingAmountForAccount(account, reportingCurrency);
          const shareBps = computeShareBps(reportingMinor, totalPositiveBalanceMinor);
          return [
            account.name,
            subtypeDisplay,
            account.last4 ? `••••${account.last4}` : dash,
            account.owner_names.join(", ") || dash,
            formatMoney(account.balance_minor, account.currency, scale),
            formatSharePercent(shareBps, dash),
            account.last_checked ? formatDate(account.last_checked) : t("sheet-never"),
            benSummary || dash,
            (account.notes ?? "").trim() || dash,
            closed ? t("badge-closed") : t("status-filter-open"),
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [
      cols,
      dash,
      formatDate,
      formatMoney,
      reportingCurrency,
      t,
      today,
      totalPositiveBalanceMinor,
      visibleRows,
    ],
  );

  return (
    <div className="spreadsheet-section" data-testid="retirement-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="retirement-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="retirement">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "account":
                    return <SortableHeader key={colId} column="account" label={t("sheet-col-account")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "subtype":
                    return <SortableHeader key={colId} column="subtype" label={t("sheet-col-subtype")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "last4":
                    return <SortableHeader key={colId} column="last4" label={t("sheet-col-account-number")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "owner":
                    return <SortableHeader key={colId} column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "balance":
                    return <SortableHeader key={colId} column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "share":
                    return <SortableHeader key={colId} column="share" label={t("sheet-col-share")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "checked":
                    return <SortableHeader key={colId} column="checked" label={t("sheet-col-checked")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "beneficiaries":
                    return <SortableHeader key={colId} column="beneficiaries" label={t("sheet-col-beneficiaries")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "notes":
                    return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "status":
                    return <SortableHeader key={colId} column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "login":
                    return <th key={colId} scope="col">{t("sheet-col-login")}</th>;
                  case "actions":
                    return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                  default:
                    return null;
                }
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={cols.visibleCount} className="spreadsheet-empty-cell">
                  <SpreadsheetAccountEmpty message={query.trim() ? undefined : emptyMessage} />
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const { account } = row;
                const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
                const closed = isClosedOnDate(account.closed_on, today);
                const accent = ownerAccentColor(account.is_joint, account.primary_owner_color);
                const subtypeDisplay =
                  row.subtype_label ?? row.account.subtype ?? localizeKind(account.kind, t);
                const benSummary = formatBeneficiariesSummary(row.beneficiaries);
                const reportingMinor = reportingAmountForAccount(account, reportingCurrency);
                const shareBps = computeShareBps(reportingMinor, totalPositiveBalanceMinor);

                return (
                  <tr
                    key={account.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`ret-sheet-row-${account.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildRowMenuEntries(row))}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "account":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                              <button
                                type="button"
                                className="spreadsheet-link-btn"
                                title={t("ctx-open-details")}
                                onClick={() => onSelectRow?.(account)}
                              >
                                <span className="spreadsheet-name-text">{account.name}</span>
                              </button>
                            </td>
                          );
                        case "subtype":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">{subtypeDisplay}</td>
                          );
                        case "last4":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                              <Last4CopyPill
                                last4={account.last4}
                                fullNumber={row.account_number?.trim() || account.account_number}
                                privacyMode={maskAmounts}
                                accountName={account.name}
                                lockEpoch={lockEpoch}
                                compact
                                emptyText={dash}
                              />
                            </td>
                          );
                        case "owner":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              <span className="spreadsheet-owner-cell">
                                <span
                                  className="owner-dot"
                                  style={{ background: accent }}
                                  aria-hidden="true"
                                />
                                <span>{account.owner_names.join(", ") || dash}</span>
                              </span>
                            </td>
                          );
                        case "balance":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineMoneyCell
                                valueMinor={account.balance_minor}
                                currency={account.currency}
                                scale={scale}
                                ariaLabel={`${account.name} ${t("sheet-col-balance")}`}
                                maskAmounts={maskAmounts}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="balance"
                                rowIndex={idx}
                                testId={`ret-sheet-balance-${account.id}`}
                                onSave={(nextMinor, expectedVersion) =>
                                  saveInlineAccountBalance(mutationCtx, account, nextMinor, expectedVersion)
                                }
                              />
                            </td>
                          );
                        case "share":
                          return (
                            <td
                              key={colId}
                              className="spreadsheet-td--num mono-num"
                              data-testid={`ret-sheet-share-${account.id}`}
                            >
                              {shareBps !== null ? (
                                <MaskedPercentValue
                                  value={formatSharePercent(shareBps, dash)}
                                  maskAmounts={maskAmounts}
                                />
                              ) : (
                                dash
                              )}
                            </td>
                          );
                        case "checked":
                          return (
                            <td key={colId} className="spreadsheet-td--compact">
                              <QuickConfirmCell
                                lastChecked={account.last_checked}
                                staleness={account.staleness}
                                itemLabel={account.name}
                                disabled={closed}
                                testId={`ret-sheet-confirm-${account.id}`}
                                onConfirm={() => confirmInlineAccountUnchanged(mutationCtx, account)}
                              />
                            </td>
                          );
                        case "beneficiaries":
                          return (
                            <td key={colId} className="spreadsheet-cell-truncate" title={benSummary || undefined}>
                              {benSummary || <span className="spreadsheet-muted">{dash}</span>}
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={account.notes}
                                ariaLabel={`${account.name} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`ret-sheet-notes-${account.id}`}
                                onSave={(nextNotes) =>
                                  saveInlineAccountNotes(mutationCtx, account, nextNotes)
                                }
                              />
                            </td>
                          );
                        case "status":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {closed ? (
                                <ClosedBadge closedOn={account.closed_on} compact />
                              ) : (
                                <span className="badge badge--fresh">
                                  {t("status-filter-open")}
                                </span>
                              )}
                            </td>
                          );
                        case "login":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap" data-copy-value={account.login_url ?? ""}>
                              <InlineUrlCell
                                value={account.login_url}
                                ariaLabel={`${account.name} ${t("detail-login-url")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                testId={`sheet-account-login-${account.id}`}
                                rowIndex={idx}
                                allowEmpty
                                onOpenUrl={onOpenLogin}
                                onSave={onUpdateLoginUrl && ((url) => onUpdateLoginUrl(account, url))}
                              />
                            </td>
                          );
                        case "actions":
                          return (
                            <td key={colId} className="spreadsheet-td--actions">
                              <div className="spreadsheet-action-group">
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                  title={t("sheet-more-actions")}
                                  aria-label={`${account.name} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  data-testid={`ret-sheet-more-${account.id}`}
                                  onClick={(e) => openMenuAtElement(e.currentTarget, buildRowMenuEntries(row))}
                                >
                                  ⋯
                                </button>
                              </div>
                            </td>
                          );
                        default:
                          return null;
                      }
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleRows.length > 0 && (
            <tfoot className="spreadsheet-tfoot" data-testid="ret-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="ret-sheet-totals">
                {cols.visibleIds.map((colId, index) => {
                  // The label cell spans the visible columns before the first total.
                  if (index < totalsLabelSpan) {
                    return index === 0 ? (
                      <td key={colId} className="spreadsheet-col-sticky" colSpan={totalsLabelSpan}>
                        <strong>{t("sheet-total-rows", { count: visibleRows.length })}</strong>
                      </td>
                    ) : null;
                  }
                  switch (colId) {
                    case "balance":
                      return (
                        <td key={colId} className="spreadsheet-td--num">
                          <MaskedMoneyValue
                            valueMinor={totalBalanceMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "share":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="ret-sheet-total-share"
                        >
                          {totalPositiveBalanceMinor > 0n ? (
                            <MaskedPercentValue
                              value={formatSharePercent(10000, dash)}
                              maskAmounts={maskAmounts}
                            />
                          ) : (
                            dash
                          )}
                        </td>
                      );
                    default:
                      return <td key={colId} />;
                  }
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
