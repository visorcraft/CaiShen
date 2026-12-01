import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, getCachedCollator } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  CashAccountRowDto,
  SignupBonusViewDto,
} from "@/ipc/types";
import { localizeKind } from "../StalenessBadge";
import { computeAccountEstimatedAnnualInterestMinor } from "../BankAccountsKpiStrip";
import { BankPromoCountdownBadge } from "../BankPromoCountdownBadge";
import { Last4CopyPill } from "../Last4CopyPill";
import type { BannerMessage } from "../StatusBanner";
import { ClosedBadge, isClosedOnDate } from "../StatusFilterBar";
import { buildAccountContextMenuEntries, useContextMenu } from "../ContextMenu";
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
  isZeroMinorUnits,
  sumMinorUnits,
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
  summarizeActiveSignupBonus,
} from "./sheetActions";

type BankSortCol =
  | "bank"
  | "type"
  | "owner"
  | "apy"
  | "balance"
  | "checked"
  | "last4"
  | "sub"
  | "notes"
  | "status";

export interface BankAccountsSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly CashAccountRowDto[];
  signupBonuses?: readonly SignupBonusViewDto[];
  today: string;
  lockEpoch?: number;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  emptyMessage?: string;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onUpdateLoginUrl?: (row: AccountRowDto, nextUrl: string | null) => Promise<void | boolean>;
  onOpenLogin?: (url: string) => void;
  onSelectRow?: (row: AccountRowDto) => void;
  onEditAccount?: (row: CashAccountRowDto) => void;
}

export const BankAccountsSpreadsheet = memo(function BankAccountsSpreadsheet({
  client,
  rows,
  signupBonuses,
  today,
  lockEpoch = 0,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  emptyMessage,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onSelectRow,
  onUpdateLoginUrl,
  onOpenLogin,
  onEditAccount,
}: BankAccountsSpreadsheetProps) {
  const { locale, t, formatDate, formatError, formatMoney } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const [query, setQuery] = useState("");
  const [busyConfirmId, setBusyConfirmId] = useState<number | null>(null);
  const mountedRef = useRef(true);
  const { sortCol, sortDir, toggleSort } = useSheetSort<BankSortCol>("bank");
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
    (row: CashAccountRowDto) => {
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
        onEdit: onEditAccount ? () => onEditAccount(row) : undefined,
        onOpenLogin: (url) => openInlineLoginUrl(mutationCtx, url),
        onCloseAccount: () => closeInlineAccount(mutationCtx, account),
        onReopenAccount: () => reopenInlineAccount(mutationCtx, account),
      });
    },
    [formatMoney, maskAmounts, mutationCtx, onEditAccount, onSelectRow, t, today],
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

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: CashAccountRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.account.balance_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.account.name,
          row.account.kind,
          row.account.owner_names.join(" "),
          row.account.last4 ?? "",
          row.account.notes ?? "",
          row.promo_text ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) {
          continue;
        }
      }
      filtered.push(row);
    }

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "bank":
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
        case "apy":
          cmp = compareNullableNumbers(a.apy_bps, b.apy_bps);
          break;
        case "balance":
          cmp = compareMinorUnits(a.account.balance_minor, b.account.balance_minor);
          break;
        case "checked":
          cmp = compareStrings(a.account.last_checked, b.account.last_checked, collator);
          break;
        case "last4":
          cmp = compareStrings(a.account.last4, b.account.last4, collator);
          break;
        case "sub":
          cmp = compareStrings(
            summarizeActiveSignupBonus(a.account.id, signupBonuses, t).text,
            summarizeActiveSignupBonus(b.account.id, signupBonuses, t).text,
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

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, query, rows, showZeroBalances, signupBonuses, sortCol, sortDir, t, today]);

  const totalBalanceMinor = useMemo(
    () =>
      sumMinorUnits(
        visibleRows.map((r) => reportingAmountForAccount(r.account, reportingCurrency)),
      ),
    [reportingCurrency, visibleRows],
  );

  const buildTsv = useCallback(
    () => ({
      headers: [
        t("sheet-col-bank"),
        t("sheet-col-type"),
        t("sheet-col-account-number"),
        t("sheet-col-owner"),
        t("sheet-col-apy"),
        t("sheet-col-balance"),
        t("sheet-col-checked"),
        t("sheet-col-sub"),
        t("sheet-col-notes"),
        t("sheet-col-status"),
      ],
      rows: visibleRows.map((row) => {
        const { account } = row;
        const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
        const closed = isClosedOnDate(account.closed_on, today);
        const sub = summarizeActiveSignupBonus(account.id, signupBonuses, t);
        return [
          account.name,
          localizeKind(account.kind, t),
          account.last4 ? `••••${account.last4}` : dash,
          account.owner_names.join(", ") || dash,
          formatBpsPercent(row.apy_bps) || dash,
          formatMoney(account.balance_minor, account.currency, scale),
          account.last_checked ? formatDate(account.last_checked) : t("sheet-never"),
          sub.text,
          (account.notes ?? "").trim() || dash,
          closed ? t("badge-closed") : t("status-filter-open"),
        ];
      }),
    }),
    [dash, formatDate, formatMoney, signupBonuses, t, today, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="bank-accounts-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="bank-accounts-sheet-toolbar"
      />
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="bank-accounts">
          <thead>
            <tr>
              <SortableHeader column="bank" label={t("sheet-col-bank")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />
              <SortableHeader column="type" label={t("sheet-col-type")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="last4" label={t("sheet-col-account-number")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="apy" label={t("sheet-col-apy")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="checked" label={t("sheet-col-checked")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="sub" label={t("sheet-col-sub")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <th scope="col">{t("sheet-col-login")}</th>
              <th scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={12} className="spreadsheet-empty-cell">
                  <SpreadsheetAccountEmpty message={query.trim() ? undefined : emptyMessage} />
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const { account } = row;
                const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
                const closed = isClosedOnDate(account.closed_on, today);
                const accent = ownerAccentColor(account.is_joint, account.primary_owner_color);
                const sub = summarizeActiveSignupBonus(account.id, signupBonuses, t);
                const apyDisplay = formatBpsPercent(row.apy_bps) || dash;
                const apyTier =
                  row.apy_bps !== null && row.apy_bps !== undefined && row.apy_bps >= 300
                    ? "high"
                    : row.apy_bps !== null && row.apy_bps !== undefined && row.apy_bps > 0
                      ? "standard"
                      : null;
                const estAnnualMinor = computeAccountEstimatedAnnualInterestMinor(row, today);
                const estAnnualFormatted =
                  estAnnualMinor > 0n
                    ? maskAmounts
                      ? "••••"
                      : formatMoney(estAnnualMinor.toString(), account.currency, scale)
                    : null;

                return (
                  <tr
                    key={account.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`bank-sheet-row-${account.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildRowMenuEntries(row))}
                  >
                    <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                      <LedgerWriteButton
                        type="button"
                        className="spreadsheet-link-btn"
                        title={t("sheet-edit-row")}
                        onClick={() => {
                          if (onEditAccount) {
                            onEditAccount(row);
                          } else {
                            onSelectRow?.(account);
                          }
                        }}
                      >
                        <span className="spreadsheet-name-text">{account.name}</span>
                      </LedgerWriteButton>
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      {localizeKind(account.kind, t)}
                    </td>
                    <td className="spreadsheet-cell-nowrap mono-num">
                      <Last4CopyPill
                        last4={account.last4}
                        fullNumber={row.account_number ?? account.account_number}
                        privacyMode={maskAmounts}
                        accountName={account.name}
                        lockEpoch={lockEpoch}
                        compact
                        emptyText={dash}
                        testId={`sheet-last4-pill-${account.id}`}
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
                    <td className="spreadsheet-td--num mono-num">
                      <span className="spreadsheet-apy-cell">
                        {apyTier === "high" ? (
                          <span
                            className="badge badge--fresh mono-num"
                            data-apy-tier="high"
                          >
                            {apyDisplay}
                          </span>
                        ) : apyTier === "standard" ? (
                          <span className="mono-num" data-apy-tier="standard">
                            {apyDisplay}
                          </span>
                        ) : (
                          <span>{apyDisplay}</span>
                        )}
                        {estAnnualFormatted !== null && (
                          <span
                            className={
                              maskAmounts
                                ? "bank-est-interest-pill bank-est-interest-pill--compact mono-num amount-masked"
                                : "bank-est-interest-pill bank-est-interest-pill--compact mono-num"
                            }
                            data-mask-dots={maskAmounts ? "true" : undefined}
                            data-testid={`sheet-bank-est-interest-${account.id}`}
                          >
                            {t("bank-est-interest-per-year", { amount: estAnnualFormatted })}
                          </span>
                        )}
                        <BankPromoCountdownBadge
                          promoEndsOn={row.promo_ends_on}
                          promoText={row.promo_text}
                          today={today}
                          closed={closed}
                          compact
                          testId={`sheet-bank-promo-badge-${account.id}`}
                        />
                      </span>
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
                        testId={`bank-sheet-balance-${account.id}`}
                        onSave={(nextMinor, expectedVersion) =>
                          saveInlineAccountBalance(mutationCtx, account, nextMinor, expectedVersion)
                        }
                      />
                    </td>
                    <td className="spreadsheet-td--compact">
                      <QuickConfirmCell
                        lastChecked={account.last_checked}
                        staleness={account.staleness}
                        itemLabel={account.name}
                        testId={`bank-sheet-confirm-${account.id}`}
                        onConfirm={() => confirmInlineAccountUnchanged(mutationCtx, account)}
                      />
                    </td>
                    <td className="spreadsheet-cell-sub">
                      {sub.active ? (
                        <span
                          className={
                            sub.urgent
                              ? "badge badge--stale"
                              : "badge badge--aging"
                          }
                          title={sub.text}
                        >
                          {sub.text}
                        </span>
                      ) : (
                        <span className="spreadsheet-muted">{sub.text}</span>
                      )}
                    </td>
                    <td className="spreadsheet-td--editable">
                      <InlineNotesCell
                        value={account.notes}
                        ariaLabel={`${account.name} ${t("sheet-col-notes")}`}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="notes"
                        rowIndex={idx}
                        testId={`bank-sheet-notes-${account.id}`}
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
                          data-testid={`bank-sheet-action-confirm-${account.id}`}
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
                          data-testid={`bank-sheet-more-${account.id}`}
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
              <tr className="spreadsheet-totals-row" data-testid="bank-sheet-totals">
                <td className="spreadsheet-col-sticky" colSpan={5}>
                  <strong>{t("sheet-totals")}</strong>
                </td>
                <td className="spreadsheet-td--num">
                  <MaskedMoneyValue
                    valueMinor={totalBalanceMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </td>
                <td colSpan={6} />
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
