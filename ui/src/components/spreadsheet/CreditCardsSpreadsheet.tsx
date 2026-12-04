import { useLedgerReadOnly } from "../LedgerWriteControls";
import { memo, useCallback, useMemo, useState, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  computeUtilizationDecimalString,
  defaultCurrencyScale,
  formatUtilizationFromMinorUnits,
  getCachedCollator,
  parseStrictBigInt,
} from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  CardRowDto,
  SecretFieldReq,
  SignupBonusViewDto,
} from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import { SecretFieldControl } from "../SecretFieldControl";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { useSecretActions, type SecretActionsController } from "../useSecretActions";
import { ClosedBadge, isClosedOnDate } from "../StatusFilterBar";
import { buildAccountContextMenuEntries, useContextMenu } from "../ContextMenu";
import { useToast } from "../ToastProvider";
import { AnnualFeeCountdownPill } from "../AnnualFeeCountdownPill";
import {
  CardAutopayBadge,
  CardStatementClosePill,
  classifyAutopayBadge,
  daysUntilStatementClose,
} from "../CardAutopayAndCloseBadges";
import { CardDueCountdownPill } from "../CardDueCountdownPill";
import { CreditCardUtilizationBar } from "../CreditCardUtilizationBar";
import { Last4CopyPill } from "../Last4CopyPill";
import { MaskedPercentValue } from "../MaskedValue";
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
  isZeroMinorUnits,
  sumMinorUnits,
  useSheetSort,
} from "./SpreadsheetPrimitives";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  localizeSheetAutopay,
  openInlineLoginUrl,
  reopenInlineAccount,
  reportingAmountForAccount,
  saveInlineAccountBalance,
  saveInlineAccountNotes,
  summarizeActiveSignupBonus,
} from "./sheetActions";

type CardSortCol =
  | "card"
  | "last4"
  | "owner"
  | "due"
  | "limit"
  | "balance"
  | "util"
  | "checked"
  | "opened"
  | "af"
  | "autopay"
  | "sub"
  | "notes"
  | "status";

/** Exportable columns in `buildTsv` order. Secret-backed columns are never exported. */
const TSV_COLUMN_IDS = [
  "card",
  "last4",
  "owner",
  "due",
  "limit",
  "balance",
  "util",
  "checked",
  "opened",
  "af",
  "autopay",
  "sub",
  "notes",
  "status",
] as const satisfies readonly CardSortCol[];

export interface CreditCardsSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly CardRowDto[];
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
  onEditCard?: (row: CardRowDto) => void;
  /**
   * Optional shared secret controller. The screen passes its own so a card edit that hides the
   * screen's revealed secrets also clears the ones revealed in this sheet.
   */
  secretActions?: SecretActionsController;
}

export const CreditCardsSpreadsheet = memo(function CreditCardsSpreadsheet({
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
  onEditCard,
  secretActions: sharedSecretActions,
}: CreditCardsSpreadsheetProps) {
  const { locale, t, formatDate, formatError, formatMoney } = useI18n();
  const readOnly = useLedgerReadOnly();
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
  const { sortCol, sortDir, toggleSort } = useSheetSort<CardSortCol>("card");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const { pushToast } = useToast();
  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "card", label: t("sheet-col-card"), locked: true },
      { id: "last4", label: t("sheet-col-account-number") },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "due", label: t("sheet-col-due") },
      { id: "limit", label: t("sheet-col-limit") },
      { id: "balance", label: t("sheet-col-balance") },
      { id: "util", label: t("sheet-col-util") },
      { id: "checked", label: t("sheet-col-checked") },
      { id: "opened", label: t("sheet-col-opened") },
      { id: "af", label: t("sheet-col-af") },
      { id: "autopay", label: t("sheet-col-autopay") },
      { id: "sub", label: t("sheet-col-sub") },
      // Secret-backed columns: opt-in, never sortable, searchable, or exported.
      { id: "expiration", label: t("sheet-col-expiration"), defaultHidden: true },
      { id: "cvv", label: t("sheet-col-cvv"), defaultHidden: true },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "status", label: t("sheet-col-status") },
      { id: "login", label: t("sheet-col-login") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("credit-cards", columns, lockEpoch);

  const ownSecretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: (notice) => {
      if (onBanner) {
        onBanner(notice);
      } else {
        pushToast(notice);
      }
    },
  });
  const secretActions = sharedSecretActions ?? ownSecretActions;

  const renderSecretCell = useCallback(
    (req: SecretFieldReq, hasSecret: boolean, testId: string, columnLabel: string, name: string) => {
      const revealed = secretActions.isRevealed(req);
      const suffix = ` ${columnLabel} - ${name}`;
      return (
        <SecretFieldControl
          hasSecret={hasSecret}
          isRevealed={revealed}
          revealedValue={secretActions.getValue(req)}
          emptyText={dash}
          revealBusy={secretActions.isRevealBusy(req)}
          copyBusy={secretActions.isCopyBusy(req)}
          revealedSecondsLeft={secretActions.revealedSecondsLeftFor(req)}
          copiedSecondsLeft={secretActions.copiedSecondsLeftFor(req)}
          valueTestId={`${testId}-value`}
          revealTestId={`${testId}-reveal`}
          copyTestId={`${testId}-copy`}
          revealAriaLabel={`${revealed ? t("secret-hide") : t("secret-reveal")}${suffix}`}
          copyAriaLabel={`${t("secret-copy")}${suffix}`}
          managedCopy
          onToggleReveal={() => void secretActions.toggleReveal(req)}
          onCopy={() => void secretActions.copySecret(req)}
        />
      );
    },
    [dash, secretActions, t],
  );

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
    (row: CardRowDto) => {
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
        onEdit: onEditCard ? () => onEditCard(row) : undefined,
        onOpenLogin: (url) => openInlineLoginUrl(mutationCtx, url),
        onCloseAccount: () => closeInlineAccount(mutationCtx, account),
        onReopenAccount: () => reopenInlineAccount(mutationCtx, account),
      });
    },
    [formatMoney, maskAmounts, mutationCtx, onEditCard, onSelectRow, t, today],
  );

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: CardRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.account.balance_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.account.name,
          row.account.owner_names.join(" "),
          row.account.last4 ?? "",
          row.network ?? "",
          row.product ?? "",
          row.account.notes ?? "",
          row.signup_bonus_reward_text ?? "",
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
        case "card":
          cmp = compareStrings(a.account.name, b.account.name, collator);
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
        case "due":
          cmp = compareNullableNumbers(a.account.due_day, b.account.due_day);
          break;
        case "limit":
          cmp = compareMinorUnits(a.account.credit_limit_minor, b.account.credit_limit_minor);
          break;
        case "balance":
          cmp = compareMinorUnits(a.account.balance_minor, b.account.balance_minor);
          break;
        case "util": {
          const ua = computeUtilizationDecimalString(
            a.account.balance_minor,
            a.account.credit_limit_minor,
            4,
          );
          const ub = computeUtilizationDecimalString(
            b.account.balance_minor,
            b.account.credit_limit_minor,
            4,
          );
          cmp = compareNullableNumbers(
            ua !== null ? Number(ua) : null,
            ub !== null ? Number(ub) : null,
          );
          break;
        }
        case "checked":
          cmp = compareStrings(a.account.last_checked, b.account.last_checked, collator);
          break;
        case "opened":
          cmp = compareStrings(a.account.opened_on, b.account.opened_on, collator);
          break;
        case "af":
          cmp = compareMinorUnits(a.account.annual_fee_minor, b.account.annual_fee_minor);
          break;
        case "autopay":
          cmp = compareStrings(a.autopay_kind, b.autopay_kind, collator);
          break;
        case "sub":
          cmp = compareStrings(
            summarizeActiveSignupBonus(a.account.id, signupBonuses, t, a).text,
            summarizeActiveSignupBonus(b.account.id, signupBonuses, t, b).text,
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

  const totals = useMemo(() => {
    const repUpper = reportingCurrency.toUpperCase();
    const balanceMinor = sumMinorUnits(
      visibleRows.map((r) => reportingAmountForAccount(r.account, reportingCurrency)),
    );
    const sameCurrencyRows = visibleRows.filter(
      (r) => r.account.currency.toUpperCase() === repUpper,
    );
    const limitMinor = sumMinorUnits(sameCurrencyRows.map((r) => r.account.credit_limit_minor));
    const afMinor = sumMinorUnits(sameCurrencyRows.map((r) => r.account.annual_fee_minor));

    // Aggregate utilization over visible cards with positive credit limits in reporting currency.
    let utilBal = 0n;
    let utilLim = 0n;
    for (const r of sameCurrencyRows) {
      const lim = r.account.credit_limit_minor
        ? parseStrictBigInt(r.account.credit_limit_minor)
        : null;
      if (lim !== null && lim > 0n) {
        utilLim += lim;
        const bal = r.account.balance_minor ? parseStrictBigInt(r.account.balance_minor) : null;
        if (bal !== null) {
          utilBal += bal;
        }
      }
    }
    const aggregateUtil =
      utilLim > 0n
        ? formatUtilizationFromMinorUnits(utilBal.toString(), utilLim.toString(), locale, dash)
        : dash;

    return { balanceMinor, limitMinor, afMinor, aggregateUtil };
  }, [dash, locale, reportingCurrency, visibleRows]);

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, "limit");

  const buildTsv = useCallback(
    () => {
      const keep = TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-card"),
          t("sheet-col-account-number"),
          t("sheet-col-owner"),
          t("sheet-col-due"),
          t("sheet-col-limit"),
          t("sheet-col-balance"),
          t("sheet-col-util"),
          t("sheet-col-checked"),
          t("sheet-col-opened"),
          t("sheet-col-af"),
          t("sheet-col-autopay"),
          t("sheet-col-sub"),
          t("sheet-col-notes"),
          t("sheet-col-status"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const { account } = row;
          const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
          const closed = isClosedOnDate(account.closed_on, today);
          const utilStr = formatUtilizationFromMinorUnits(
            account.balance_minor,
            account.credit_limit_minor,
            locale,
            dash,
          );
          const sub = summarizeActiveSignupBonus(account.id, signupBonuses, t, row);
          return [
            account.name,
            account.last4 ? `••••${account.last4}` : dash,
            account.owner_names.join(", ") || dash,
            account.due_day != null ? String(account.due_day) : dash,
            formatMoney(account.credit_limit_minor, account.currency, scale),
            formatMoney(account.balance_minor, account.currency, scale),
            utilStr,
            account.last_checked ? formatDate(account.last_checked) : t("sheet-never"),
            account.opened_on ? formatDate(account.opened_on) : dash,
            formatMoney(account.annual_fee_minor, account.currency, scale),
            localizeSheetAutopay(row.autopay_kind, row.autopay_day, t),
            sub.text,
            (account.notes ?? "").trim() || dash,
            closed ? t("badge-closed") : t("status-filter-open"),
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDate, formatMoney, locale, signupBonuses, t, today, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="credit-cards-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="credit-cards-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="credit-cards">
          <thead>
            <tr>
              <SortableHeader column="card" label={t("sheet-col-card")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />
              {cols.isVisible("last4") && <SortableHeader column="last4" label={t("sheet-col-account-number")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("owner") && <SortableHeader column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("due") && <SortableHeader column="due" label={t("sheet-col-due")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />}
              {cols.isVisible("limit") && <SortableHeader column="limit" label={t("sheet-col-limit")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />}
              {cols.isVisible("balance") && <SortableHeader column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />}
              {cols.isVisible("util") && <SortableHeader column="util" label={t("sheet-col-util")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />}
              {cols.isVisible("checked") && <SortableHeader column="checked" label={t("sheet-col-checked")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("opened") && <SortableHeader column="opened" label={t("sheet-col-opened")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("af") && <SortableHeader column="af" label={t("sheet-col-af")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />}
              {cols.isVisible("autopay") && <SortableHeader column="autopay" label={t("sheet-col-autopay")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("sub") && <SortableHeader column="sub" label={t("sheet-col-sub")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("expiration") && <th scope="col">{t("sheet-col-expiration")}</th>}
              {cols.isVisible("cvv") && <th scope="col">{t("sheet-col-cvv")}</th>}
              {cols.isVisible("notes") && <SortableHeader column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("status") && <SortableHeader column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />}
              {cols.isVisible("login") && <th scope="col">{t("sheet-col-login")}</th>}
              <th scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>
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
                const sub = summarizeActiveSignupBonus(account.id, signupBonuses, t, row);
                const handleNameClick = () => {
                  if (!readOnly && onEditCard) {
                    onEditCard(row);
                  } else {
                    onSelectRow?.(account);
                  }
                };

                return (
                  <tr
                    key={account.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`cc-sheet-row-${account.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildRowMenuEntries(row))}
                  >
                    <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                      <button
                        type="button"
                        className="spreadsheet-link-btn"
                        title={!readOnly && onEditCard ? t("sheet-edit-row") : t("ctx-open-details")}
                        onClick={handleNameClick}
                      >
                        <span className="spreadsheet-name-text">{account.name}</span>
                      </button>
                    </td>
                    {cols.isVisible("last4") && (
                      <td className="spreadsheet-cell-nowrap mono-num">
                        <Last4CopyPill
                          last4={account.last4}
                          fullNumber={row.full_number ?? account.account_number}
                          cardAccountId={account.id}
                          client={client}
                          privacyMode={maskAmounts}
                          accountName={account.name}
                          lockEpoch={lockEpoch}
                          compact
                          emptyText={dash}
                          testId={`sheet-last4-pill-${account.id}`}
                        />
                      </td>
                    )}
                    {cols.isVisible("owner") && (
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
                    )}
                    {cols.isVisible("due") && (
                      <td className="spreadsheet-td--num spreadsheet-td--due mono-num">
                        {account.due_day != null ||
                        (!closed &&
                          daysUntilStatementClose(account.statement_close_day, today) !== null) ? (
                          <span className="spreadsheet-due-cell">
                            {account.due_day != null && (
                              <>
                                <span>{account.due_day}</span>
                                <CardDueCountdownPill
                                  dueDay={account.due_day}
                                  today={today}
                                  closed={closed}
                                  compact
                                  testId={`sheet-card-due-countdown-${account.id}`}
                                />
                              </>
                            )}
                            <CardStatementClosePill
                              closeDay={account.statement_close_day}
                              today={today}
                              closed={closed}
                              compact
                              testId={`sheet-card-close-pill-${account.id}`}
                            />
                          </span>
                        ) : (
                          dash
                        )}
                      </td>
                    )}
                    {cols.isVisible("limit") && (
                      <td className="spreadsheet-td--num">
                        <MaskedMoneyValue
                          valueMinor={account.credit_limit_minor}
                          currency={account.currency}
                          scale={scale}
                          maskAmounts={maskAmounts}
                        />
                      </td>
                    )}
                    {cols.isVisible("balance") && (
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
                          testId={`cc-sheet-balance-${account.id}`}
                          onSave={(nextMinor, expectedVersion) =>
                            saveInlineAccountBalance(mutationCtx, account, nextMinor, expectedVersion)
                          }
                        />
                      </td>
                    )}
                    {cols.isVisible("util") && (
                      <td className="spreadsheet-td--num spreadsheet-td--util">
                        <CreditCardUtilizationBar
                          balanceMinor={account.balance_minor}
                          creditLimitMinor={account.credit_limit_minor}
                          cardName={account.name}
                          compact
                          maskAmounts={maskAmounts}
                          testId={`sheet-card-util-bar-${account.id}`}
                        />
                      </td>
                    )}
                    {cols.isVisible("checked") && (
                      <td className="spreadsheet-td--compact">
                        <QuickConfirmCell
                          lastChecked={account.last_checked}
                          staleness={account.staleness}
                          itemLabel={account.name}
                          disabled={closed}
                          testId={`cc-sheet-confirm-${account.id}`}
                          onConfirm={() => confirmInlineAccountUnchanged(mutationCtx, account)}
                        />
                      </td>
                    )}
                    {cols.isVisible("opened") && (
                      <td className="spreadsheet-cell-nowrap mono-num">
                        {account.opened_on ? formatDate(account.opened_on) : dash}
                      </td>
                    )}
                    {cols.isVisible("af") && (
                      <td className="spreadsheet-td--num spreadsheet-td--af">
                        <span className="spreadsheet-af-cell">
                          <MaskedMoneyValue
                            valueMinor={account.annual_fee_minor}
                            currency={account.currency}
                            scale={scale}
                            maskAmounts={maskAmounts}
                          />
                          <AnnualFeeCountdownPill
                            annualFeeDueOn={row.annual_fee_due_on}
                            today={today}
                            closed={closed}
                            compact
                            testId={`sheet-card-af-countdown-${account.id}`}
                          />
                        </span>
                      </td>
                    )}
                    {cols.isVisible("autopay") && (
                      <td className="spreadsheet-cell-nowrap">
                        {(() => {
                          const apClass = classifyAutopayBadge(row, today);
                          if (!apClass) {
                            return localizeSheetAutopay(row.autopay_kind, row.autopay_day, t);
                          }
                          return (
                            <span className="spreadsheet-autopay-cell">
                              <CardAutopayBadge
                                card={row}
                                today={today}
                                compact
                                testId={`sheet-card-autopay-badge-${account.id}`}
                              />
                              {apClass.status === "autopay" && (
                                <span className="spreadsheet-autopay-detail">
                                  {localizeSheetAutopay(row.autopay_kind, row.autopay_day, t)}
                                </span>
                              )}
                            </span>
                          );
                        })()}
                      </td>
                    )}
                    {cols.isVisible("sub") && (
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
                    )}
                    {cols.isVisible("expiration") && (
                      <td className="spreadsheet-cell-nowrap">
                        {renderSecretCell(
                          { entity: "card_extras", id: account.id, field: "expiration" },
                          row.has_expiration,
                          `cc-sheet-expiration-${account.id}`,
                          t("sheet-col-expiration"),
                          account.name,
                        )}
                      </td>
                    )}
                    {cols.isVisible("cvv") && (
                      <td className="spreadsheet-cell-nowrap">
                        {renderSecretCell(
                          { entity: "card_extras", id: account.id, field: "cvv" },
                          row.has_cvv,
                          `cc-sheet-cvv-${account.id}`,
                          t("sheet-col-cvv"),
                          account.name,
                        )}
                      </td>
                    )}
                    {cols.isVisible("notes") && (
                      <td className="spreadsheet-td--editable">
                        <InlineNotesCell
                          value={account.notes}
                          ariaLabel={`${account.name} ${t("sheet-col-notes")}`}
                          enterAdvancesRow={enterAdvancesRow}
                          sheetCol="notes"
                          rowIndex={idx}
                          testId={`cc-sheet-notes-${account.id}`}
                          onSave={(nextNotes) =>
                            saveInlineAccountNotes(mutationCtx, account, nextNotes)
                          }
                        />
                      </td>
                    )}
                    {cols.isVisible("status") && (
                      <td className="spreadsheet-cell-nowrap">
                        {closed ? (
                          <ClosedBadge closedOn={account.closed_on} compact />
                        ) : (
                          <span className="badge badge--fresh">
                            {t("status-filter-open")}
                          </span>
                        )}
                      </td>
                    )}
                    {cols.isVisible("login") && (
                      <td className="spreadsheet-cell-nowrap" data-copy-value={account.login_url ?? ""}>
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
                    )}
                    <td className="spreadsheet-td--actions">
                      <div className="spreadsheet-action-group">
                        <button
                          type="button"
                          className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                          title={t("sheet-more-actions")}
                          aria-label={`${account.name} ${t("sheet-more-actions")}`}
                          aria-haspopup="menu"
                          data-testid={`cc-sheet-more-${account.id}`}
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
            <tfoot className="spreadsheet-tfoot" data-testid="cc-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="cc-sheet-totals">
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
                    case "limit":
                      return (
                        <td key={colId} className="spreadsheet-td--num">
                          <MaskedMoneyValue
                            valueMinor={totals.limitMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "balance":
                      return (
                        <td key={colId} className="spreadsheet-td--num">
                          <MaskedMoneyValue
                            valueMinor={totals.balanceMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "util":
                      return (
                        <td key={colId} className="spreadsheet-td--num mono-num">
                          <MaskedPercentValue
                            value={totals.aggregateUtil}
                            maskAmounts={maskAmounts && totals.aggregateUtil !== dash}
                          />
                        </td>
                      );
                    case "af":
                      return (
                        <td key={colId} className="spreadsheet-td--num">
                          <MaskedMoneyValue
                            valueMinor={totals.afMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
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
