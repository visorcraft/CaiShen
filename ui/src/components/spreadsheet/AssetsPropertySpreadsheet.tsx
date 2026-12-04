import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useMemo, useState, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatInteger,
  getCachedCollator,
  parseStrictBigInt,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import {
  isConflictIpcError,
  isLockedIpcError,
  isStaleSessionError,
  normalizeIpcError,
  type CaiShenClient,
} from "@/ipc/client";
import type {
  AccountRowDto,
  LoanRowDto,
  MinorUnitsString,
  PropertyRowDto,
  VehicleRowDto,
} from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import { Last4CopyPill } from "../Last4CopyPill";
import { ClosedBadge, isClosedOnDate } from "../StatusFilterBar";
import {
  LoanAprPill,
  LoanPayoffBadge,
  computeLoansSummaryMetrics,
} from "../LoanSummaryTelemetry";
import {
  LoanDueCountdownPill,
  LoanMaturityCountdownPill,
} from "../LoanCountdownPills";
import { PropertyEquityBar } from "../PropertyEquityBar";
import { MaskedPercentValue, MaskedValue } from "../MaskedValue";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { VehicleWarrantyTelemetry } from "../VehicleWarrantyTelemetry";
import {
  buildAccountContextMenuEntries,
  copyPlainText,
  useContextMenu,
  type ContextMenuEntry,
} from "../ContextMenu";
import { useToast } from "../ToastProvider";
import { formatBpsPercent, ownerAccentColor } from "../formHelpers";
import {
  InlineIntegerCell,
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
  useSheetSort,
} from "./SpreadsheetPrimitives";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  localizeSheetCadence,
  openInlineLoginUrl,
  reopenInlineAccount,
  reportingAmountForAccount,
  saveInlineAccountBalance,
  saveInlineAccountNotes,
} from "./sheetActions";

const PROPERTY_KIND_KEYS: Record<string, StaticMessageId> = {
  primary_residence: "prop-kind-primary-residence",
  rental: "prop-kind-rental",
  land: "prop-kind-land",
  other: "prop-kind-other",
};

export interface PropertyEquityMetrics {
  linkedDebtMinor: MinorUnitsString | null;
  linkedLoanNames: string[];
  netEquityMinor: MinorUnitsString | null;
  ltvBps: number | null;
}

/**
 * Exact BigInt computation of a property's linked debt, net equity
 * (`value - linked_debt`), and Loan-to-Value ratio in basis points
 * (`linked_debt / value`, rounded half-up via `computeShareBps`).
 *
 * Cross-references `loans` matching `loan.linked_property_id === prop.id` or
 * `prop.linked_loan_id === loan.account.id`, falling back to
 * `prop.linked_loan_balance_minor` when the primary linked loan is not in `loans`.
 */
export function computePropertyEquityAndLtv(
  prop: PropertyRowDto,
  loans: readonly LoanRowDto[] | undefined,
  reportingCurrency: string,
): PropertyEquityMetrics {
  const matchedLoans: LoanRowDto[] = [];
  const seenLoanIds = new Set<number>();
  for (const loan of loans ?? []) {
    const matchesProperty =
      loan.linked_property_id === prop.id ||
      (prop.linked_loan_id != null && loan.account.id === prop.linked_loan_id);
    if (matchesProperty && !seenLoanIds.has(loan.account.id)) {
      seenLoanIds.add(loan.account.id);
      matchedLoans.push(loan);
    }
  }

  const seenPrimaryLinkedLoan =
    prop.linked_loan_id != null && seenLoanIds.has(prop.linked_loan_id);

  const linkedLoanNames: string[] = [];
  for (const loan of matchedLoans) {
    if (loan.account.name) {
      linkedLoanNames.push(loan.account.name);
    }
  }
  if (!seenPrimaryLinkedLoan && prop.linked_loan_name) {
    linkedLoanNames.push(prop.linked_loan_name);
  }

  let linkedDebtBig: bigint | null = 0n;
  if (matchedLoans.length > 0) {
    let debtSum = 0n;
    let unknownDebt = false;
    for (const loan of matchedLoans) {
      const balRaw = reportingAmountForAccount(loan.account, reportingCurrency);
      const parsed = balRaw != null ? parseStrictBigInt(balRaw) : null;
      if (parsed === null) {
        unknownDebt = true;
        break;
      }
      debtSum += parsed;
    }
    if (!unknownDebt && !seenPrimaryLinkedLoan && prop.linked_loan_id != null) {
      const fallback =
        prop.linked_loan_balance_minor != null
          ? parseStrictBigInt(prop.linked_loan_balance_minor)
          : null;
      if (fallback === null) {
        unknownDebt = true;
      } else {
        debtSum += fallback;
      }
    }
    linkedDebtBig = unknownDebt ? null : debtSum;
  } else if (prop.linked_loan_balance_minor != null) {
    linkedDebtBig = parseStrictBigInt(prop.linked_loan_balance_minor);
  } else if (prop.linked_loan_id != null) {
    linkedDebtBig = null;
  } else {
    linkedDebtBig = 0n;
  }

  const valueBig = prop.value_minor != null ? parseStrictBigInt(prop.value_minor) : null;
  const linkedDebtMinor = linkedDebtBig !== null ? linkedDebtBig.toString() : null;
  const netEquityMinor =
    valueBig !== null && linkedDebtBig !== null
      ? (valueBig - linkedDebtBig).toString()
      : null;
  const ltvBps =
    valueBig !== null && valueBig > 0n && linkedDebtMinor !== null
      ? computeShareBps(linkedDebtMinor, valueBig)
      : null;

  return {
    linkedDebtMinor,
    linkedLoanNames,
    netEquityMinor,
    ltvBps,
  };
}

type PropSortCol =
  | "property"
  | "type"
  | "owner"
  | "value"
  | "loan"
  | "equity"
  | "ltv"
  | "notes"
  | "status";

/** Exportable columns in `buildTsv` order. */
const PROPERTY_TSV_COLUMN_IDS = [
  "property",
  "type",
  "owner",
  "value",
  "loan",
  "equity",
  "ltv",
  "notes",
  "status",
] as const satisfies readonly PropSortCol[];

export interface PropertiesSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly PropertyRowDto[];
  loans?: readonly LoanRowDto[];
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
  onEditProperty?: (row: PropertyRowDto) => void;
  onDeleteProperty?: (row: PropertyRowDto) => void | Promise<void>;
}

export const PropertiesSpreadsheet = memo(function PropertiesSpreadsheet({
  client,
  rows,
  loans,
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
  onEditProperty,
  onDeleteProperty,
}: PropertiesSpreadsheetProps) {
  const { locale, t, formatError, formatMoney } = useI18n();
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
  const { sortCol, sortDir, toggleSort } = useSheetSort<PropSortCol>("property");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "property", label: t("sheet-col-property"), locked: true },
      { id: "type", label: t("sheet-col-type") },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "value", label: t("sheet-col-value") },
      { id: "loan", label: t("sheet-col-linked-loan") },
      { id: "equity", label: t("sheet-col-net-equity") },
      { id: "ltv", label: t("sheet-col-ltv") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "status", label: t("sheet-col-status") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("properties", columns, lockEpoch);

  const buildPropertyMenuEntries = useCallback(
    (row: PropertyRowDto): ContextMenuEntry[] => {
      const entries: ContextMenuEntry[] = [];
      if (onEditProperty) {
        entries.push({
          id: "edit",
          requiresWrite: true,
          label: t("ctx-edit"),
          onSelect: () => onEditProperty(row),
        });
      }
      entries.push({
        id: "copy",
        label: t("ctx-copy"),
        onSelect: () => {
          void copyPlainText(
            maskAmounts
              ? row.nickname
              : `${row.nickname}: ${formatMoney(row.value_minor, reportingCurrency, reportingScale)}`,
          );
        },
      });
      if (onDeleteProperty) {
        entries.push({ id: "div-del", kind: "divider" });
        entries.push({
          id: "delete",
          requiresWrite: true,
          label: t("ctx-delete"),
          danger: true,
          onSelect: () => onDeleteProperty(row),
        });
      }
      return entries;
    },
    [formatMoney, maskAmounts, onDeleteProperty, onEditProperty, reportingCurrency, reportingScale, t],
  );

  const savePropertyVal = useCallback(
    async (prop: PropertyRowDto, nextMinor: MinorUnitsString | null) => {
      try {
        await client.savePropertyValue({
          property_id: prop.id,
          expected_version: prop.version,
          amount_minor: nextMinor,
          as_of: today,
        });
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError, today],
  );

  const savePropertyNotes = useCallback(
    async (prop: PropertyRowDto, nextNotes: string | null) => {
      const primaryOwnerId = prop.owner_ids[0];
      if (!primaryOwnerId) {
        return;
      }
      try {
        await client.updateProperty({
          id: prop.id,
          expected_version: prop.version,
          nickname: prop.nickname,
          kind: prop.kind,
          street: prop.street ?? null,
          locality: prop.locality ?? null,
          region: prop.region ?? null,
          postal_code: prop.postal_code ?? null,
          country: prop.country ?? null,
          primary_owner_id: primaryOwnerId,
          additional_owner_ids: prop.owner_ids.slice(1),
          acquired_on: prop.acquired_on ?? null,
          closed_on: prop.closed_on ?? null,
          value_basis: prop.value_basis ?? null,
          hoa_amount_minor: prop.hoa_amount_minor ?? null,
          hoa_cadence: prop.hoa_cadence ?? null,
          property_tax_amount_minor: prop.property_tax_amount_minor ?? null,
          property_tax_cadence: prop.property_tax_cadence ?? null,
          linked_loan_id: prop.linked_loan_id ?? null,
          linked_policy_id: prop.linked_policy_id ?? null,
          bucket: prop.bucket,
          counts_toward_net_worth: prop.counts_toward_net_worth,
          business: prop.business,
          notes: nextNotes,
        });
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const metricsByPropertyId = useMemo(() => {
    const map = new Map<number, PropertyEquityMetrics>();
    for (const row of rows) {
      map.set(row.id, computePropertyEquityAndLtv(row, loans, reportingCurrency));
    }
    return map;
  }, [loans, reportingCurrency, rows]);

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: PropertyRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.value_minor)) {
        zeroHidden += 1;
        continue;
      }
      const metrics = metricsByPropertyId.get(row.id);
      if (q) {
        const hay = [
          row.nickname,
          row.kind,
          row.owner_names.join(" "),
          row.street ?? "",
          row.locality ?? "",
          ...(metrics?.linkedLoanNames ?? []),
          row.linked_loan_name ?? "",
          row.notes ?? "",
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
      const ma = metricsByPropertyId.get(a.id);
      const mb = metricsByPropertyId.get(b.id);
      let cmp = 0;
      switch (sortCol) {
        case "property":
          cmp = compareStrings(a.nickname, b.nickname, collator);
          break;
        case "type":
          cmp = compareStrings(a.kind, b.kind, collator);
          break;
        case "owner":
          cmp = compareStrings(
            a.owner_names.join(", "),
            b.owner_names.join(", "),
            collator,
          );
          break;
        case "value":
          cmp = compareMinorUnits(a.value_minor, b.value_minor);
          break;
        case "loan":
          cmp = compareMinorUnits(
            ma?.linkedDebtMinor ?? a.linked_loan_balance_minor,
            mb?.linkedDebtMinor ?? b.linked_loan_balance_minor,
          );
          break;
        case "equity":
          cmp = compareMinorUnits(
            ma?.netEquityMinor ?? a.equity_minor,
            mb?.netEquityMinor ?? b.equity_minor,
          );
          break;
        case "ltv":
          cmp = compareNullableNumbers(ma?.ltvBps, mb?.ltvBps);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
        case "status":
          cmp =
            Number(isClosedOnDate(a.closed_on, today)) -
            Number(isClosedOnDate(b.closed_on, today));
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.nickname, b.nickname, collator);
      }
      return cmp * dir;
    });

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, metricsByPropertyId, query, rows, showZeroBalances, sortCol, sortDir, today]);

  const totals = useMemo(() => {
    let valueSum = 0n;
    let valueCount = 0;
    let loanSum = 0n;
    let loanCount = 0;
    let equitySum = 0n;
    let equityCount = 0;
    let positiveValueTotal = 0n;

    for (const row of visibleRows) {
      const val = row.value_minor != null ? parseStrictBigInt(row.value_minor) : null;
      if (val !== null) {
        valueSum += val;
        valueCount += 1;
        if (val > 0n) {
          positiveValueTotal += val;
        }
      }
      const metrics = metricsByPropertyId.get(row.id);
      const debt =
        metrics?.linkedDebtMinor != null ? parseStrictBigInt(metrics.linkedDebtMinor) : null;
      if (debt !== null) {
        loanSum += debt;
        loanCount += 1;
      }
      const eq =
        metrics?.netEquityMinor != null ? parseStrictBigInt(metrics.netEquityMinor) : null;
      if (eq !== null) {
        equitySum += eq;
        equityCount += 1;
      }
    }

    const valueMinor = valueCount > 0 ? valueSum.toString() : null;
    const loanMinor = loanCount > 0 ? loanSum.toString() : null;
    const equityMinor = equityCount > 0 ? equitySum.toString() : null;
    const ltvBps =
      positiveValueTotal > 0n && loanMinor !== null
        ? computeShareBps(loanMinor, positiveValueTotal)
        : null;
    return { valueMinor, loanMinor, equityMinor, ltvBps };
  }, [metricsByPropertyId, visibleRows]);

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["value", "loan", "equity", "ltv"]);

  const buildTsv = useCallback(
    () => {
      const keep = PROPERTY_TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-property"),
          t("sheet-col-type"),
          t("sheet-col-owner"),
          t("sheet-col-value"),
          t("sheet-col-linked-loan"),
          t("sheet-col-net-equity"),
          t("sheet-col-ltv"),
          t("sheet-col-notes"),
          t("sheet-col-status"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const closed = isClosedOnDate(row.closed_on, today);
          const kindKey = PROPERTY_KIND_KEYS[row.kind];
          const kindLabel = kindKey ? t(kindKey) : row.kind;
          const metrics =
            metricsByPropertyId.get(row.id) ??
            computePropertyEquityAndLtv(row, loans, reportingCurrency);
          const hasLinkedLoans = metrics.linkedLoanNames.length > 0;
          return [
            row.nickname,
            kindLabel,
            row.owner_names.join(", ") || dash,
            formatMoney(row.value_minor, reportingCurrency, reportingScale),
            hasLinkedLoans
              ? `${metrics.linkedLoanNames.join(", ")}: ${formatMoney(metrics.linkedDebtMinor, reportingCurrency, reportingScale)}`
              : dash,
            formatMoney(metrics.netEquityMinor, reportingCurrency, reportingScale),
            formatSharePercent(metrics.ltvBps, dash),
            (row.notes ?? "").trim() || dash,
            closed ? t("badge-closed") : t("status-filter-open"),
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatMoney, loans, metricsByPropertyId, reportingCurrency, reportingScale, t, today, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="properties-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="properties-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="properties">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "property":
                    return <SortableHeader key={colId} column="property" label={t("sheet-col-property")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "type":
                    return <SortableHeader key={colId} column="type" label={t("sheet-col-type")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "owner":
                    return <SortableHeader key={colId} column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "value":
                    return <SortableHeader key={colId} column="value" label={t("sheet-col-value")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "loan":
                    return <SortableHeader key={colId} column="loan" label={t("sheet-col-linked-loan")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "equity":
                    return <SortableHeader key={colId} column="equity" label={t("sheet-col-net-equity")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "ltv":
                    return <SortableHeader key={colId} column="ltv" label={t("sheet-col-ltv")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "notes":
                    return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "status":
                    return <SortableHeader key={colId} column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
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
                  {query.trim() ? t("sheet-empty") : (emptyMessage ?? t("sheet-empty"))}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const closed = isClosedOnDate(row.closed_on, today);
                const accent = ownerAccentColor(row.is_joint, row.primary_owner_color);
                const kindKey = PROPERTY_KIND_KEYS[row.kind];
                const kindLabel = kindKey ? t(kindKey) : row.kind;
                const metrics =
                  metricsByPropertyId.get(row.id) ??
                  computePropertyEquityAndLtv(row, loans, reportingCurrency);
                const hasLinkedLoans = metrics.linkedLoanNames.length > 0;

                return (
                  <tr
                    key={row.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`prop-sheet-row-${row.id}`}
                    data-search-record={`property:${row.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildPropertyMenuEntries(row))}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "property":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                              <LedgerWriteButton
                                type="button"
                                className="spreadsheet-link-btn"
                                title={t("ctx-edit")}
                                onClick={() => onEditProperty?.(row)}
                              >
                                <span className="spreadsheet-name-text">{row.nickname}</span>
                              </LedgerWriteButton>
                            </td>
                          );
                        case "type":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">{kindLabel}</td>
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
                                <span>{row.owner_names.join(", ") || dash}</span>
                              </span>
                            </td>
                          );
                        case "value":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineMoneyCell
                                valueMinor={row.value_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                ariaLabel={`${row.nickname} ${t("sheet-col-value")}`}
                                maskAmounts={maskAmounts}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="value"
                                rowIndex={idx}
                                testId={`prop-sheet-value-${row.id}`}
                                onSave={(nextMinor) => savePropertyVal(row, nextMinor)}
                              />
                            </td>
                          );
                        case "loan":
                          return (
                            <td key={colId} className="spreadsheet-td--num" data-testid={`prop-sheet-loan-${row.id}`}>
                              {hasLinkedLoans ? (
                                <span className="spreadsheet-loan-pair">
                                  <span className="spreadsheet-sub-meta">
                                    {metrics.linkedLoanNames.join(", ")}
                                  </span>
                                  <MaskedMoneyValue
                                    valueMinor={metrics.linkedDebtMinor}
                                    currency={reportingCurrency}
                                    scale={reportingScale}
                                    maskAmounts={maskAmounts}
                                  />
                                </span>
                              ) : (
                                <span className="spreadsheet-muted">{dash}</span>
                              )}
                            </td>
                          );
                        case "equity":
                          return (
                            <td key={colId} className="spreadsheet-td--num" data-testid={`prop-sheet-equity-${row.id}`}>
                              <MaskedMoneyValue
                                valueMinor={metrics.netEquityMinor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "ltv":
                          return (
                            <td
                              key={colId}
                              className="spreadsheet-td--num mono-num"
                              data-testid={`prop-sheet-ltv-${row.id}`}
                            >
                              {metrics.linkedDebtMinor !== null && metrics.ltvBps !== null ? (
                                <PropertyEquityBar
                                  estimatedValueMinor={row.value_minor}
                                  debtMinor={metrics.linkedDebtMinor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  maskAmounts={maskAmounts}
                                  compact
                                  propertyName={row.nickname}
                                  testId={`prop-sheet-equity-bar-${row.id}`}
                                />
                              ) : (
                                dash
                              )}
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={row.notes}
                                ariaLabel={`${row.nickname} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`prop-sheet-notes-${row.id}`}
                                onSave={(nextNotes) => savePropertyNotes(row, nextNotes)}
                              />
                            </td>
                          );
                        case "status":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {closed ? (
                                <ClosedBadge closedOn={row.closed_on} compact />
                              ) : (
                                <span className="badge badge--fresh">
                                  {t("status-filter-open")}
                                </span>
                              )}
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
                                  aria-label={`${row.nickname} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  data-testid={`prop-sheet-more-${row.id}`}
                                  onClick={(e) =>
                                    openMenuAtElement(e.currentTarget, buildPropertyMenuEntries(row))
                                  }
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
            <tfoot className="spreadsheet-tfoot" data-testid="prop-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="prop-sheet-totals">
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
                    case "value":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="prop-sheet-total-value"
                        >
                          <MaskedMoneyValue
                            valueMinor={totals.valueMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "loan":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="prop-sheet-total-loan"
                        >
                          <MaskedMoneyValue
                            valueMinor={totals.loanMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "equity":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="prop-sheet-total-equity"
                        >
                          <MaskedMoneyValue
                            valueMinor={totals.equityMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "ltv":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="prop-sheet-total-ltv"
                        >
                          {totals.ltvBps !== null ? (
                            <MaskedPercentValue
                              value={formatSharePercent(totals.ltvBps, dash)}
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

type VehSortCol =
  | "vehicle"
  | "owner"
  | "odometer"
  | "value"
  | "warranties"
  | "notes";

/** Exportable columns in `buildTsv` order. */
const VEHICLE_TSV_COLUMN_IDS = [
  "vehicle",
  "owner",
  "odometer",
  "value",
  "warranties",
  "notes",
] as const satisfies readonly VehSortCol[];

export interface VehiclesSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly VehicleRowDto[];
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
  onEditVehicle?: (row: VehicleRowDto) => void;
  onDeleteVehicle?: (row: VehicleRowDto) => void | Promise<void>;
}

export const VehiclesSpreadsheet = memo(function VehiclesSpreadsheet({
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
  onEditVehicle,
  onDeleteVehicle,
}: VehiclesSpreadsheetProps) {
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
  const { sortCol, sortDir, toggleSort } = useSheetSort<VehSortCol>("vehicle");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "vehicle", label: t("sheet-col-vehicle"), locked: true },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "odometer", label: t("sheet-col-odometer") },
      { id: "value", label: t("sheet-col-value") },
      { id: "warranties", label: t("sheet-col-warranties") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("vehicles", columns, lockEpoch);

  const buildVehicleMenuEntries = useCallback(
    (row: VehicleRowDto): ContextMenuEntry[] => {
      const entries: ContextMenuEntry[] = [];
      if (onEditVehicle) {
        entries.push({
          id: "edit",
          requiresWrite: true,
          label: t("ctx-edit"),
          onSelect: () => onEditVehicle(row),
        });
      }
      entries.push({
        id: "copy",
        label: t("ctx-copy"),
        onSelect: () => {
          void copyPlainText(
            maskAmounts
              ? row.nickname
              : `${row.nickname}: ${formatMoney(row.value_minor, reportingCurrency, reportingScale)}`,
          );
        },
      });
      if (onDeleteVehicle) {
        entries.push({ id: "div-del", kind: "divider" });
        entries.push({
          id: "delete",
          requiresWrite: true,
          label: t("ctx-delete"),
          danger: true,
          onSelect: () => onDeleteVehicle(row),
        });
      }
      return entries;
    },
    [formatMoney, maskAmounts, onDeleteVehicle, onEditVehicle, reportingCurrency, reportingScale, t],
  );

  const saveVehicleVal = useCallback(
    async (veh: VehicleRowDto, nextMinor: MinorUnitsString | null) => {
      try {
        await client.saveVehicleValue({
          vehicle_id: veh.id,
          expected_version: veh.version,
          amount_minor: nextMinor,
          as_of: today,
        });
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError, today],
  );

  const saveVehicleOdometer = useCallback(
    async (veh: VehicleRowDto, nextMilesStr: string | null) => {
      if (!nextMilesStr) {
        return;
      }
      const miles = Number(nextMilesStr);
      if (!Number.isSafeInteger(miles) || miles < 0) {
        return;
      }
      try {
        await client.addVehicleOdometer({
          vehicle_id: veh.id,
          miles,
          as_of: today,
        });
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError, today],
  );

  const saveVehicleNotes = useCallback(
    async (veh: VehicleRowDto, nextNotes: string | null) => {
      try {
        await client.updateVehicle({
          id: veh.id,
          expected_version: veh.version,
          nickname: veh.nickname,
          year: veh.year ?? null,
          make: veh.make ?? null,
          model: veh.model ?? null,
          vin_last: veh.vin_last ?? null,
          plate: veh.plate ?? null,
          plate_region: veh.plate_region ?? null,
          owner_person_id: veh.owner_person_id,
          bucket: veh.bucket,
          counts_toward_net_worth: veh.counts_toward_net_worth,
          business: veh.business,
          notes: nextNotes,
        });
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: VehicleRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.value_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.nickname,
          row.year != null ? String(row.year) : "",
          row.make ?? "",
          row.model ?? "",
          row.plate ?? "",
          row.owner_name,
          row.notes ?? "",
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
        case "vehicle":
          cmp = compareStrings(a.nickname, b.nickname, collator);
          break;
        case "owner":
          cmp = compareStrings(a.owner_name, b.owner_name, collator);
          break;
        case "odometer":
          cmp = compareNullableNumbers(a.current_odometer_miles, b.current_odometer_miles);
          break;
        case "value":
          cmp = compareMinorUnits(a.value_minor, b.value_minor);
          break;
        case "warranties":
          cmp = a.warranties.length - b.warranties.length;
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.nickname, b.nickname, collator);
      }
      return cmp * dir;
    });

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, query, rows, showZeroBalances, sortCol, sortDir]);

  const vehicleTotals = useMemo(() => {
    let valueSum = 0n;
    let valueCount = 0;
    let odometerSum = 0n;
    let odometerCount = 0;

    for (const row of visibleRows) {
      const val = row.value_minor != null ? parseStrictBigInt(row.value_minor) : null;
      if (val !== null) {
        valueSum += val;
        valueCount += 1;
      }
      if (
        typeof row.current_odometer_miles === "number" &&
        Number.isSafeInteger(row.current_odometer_miles) &&
        row.current_odometer_miles >= 0
      ) {
        odometerSum += BigInt(row.current_odometer_miles);
        odometerCount += 1;
      }
    }

    return {
      totalValueMinor: valueCount > 0 ? valueSum.toString() : null,
      totalOdometerStr: odometerCount > 0 ? odometerSum.toString() : null,
    };
  }, [visibleRows]);

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["odometer", "value"]);

  const buildTsv = useCallback(
    () => {
      const keep = VEHICLE_TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-vehicle"),
          t("sheet-col-owner"),
          t("sheet-col-odometer"),
          t("sheet-col-value"),
          t("sheet-col-warranties"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const ym = [row.year, row.make, row.model].filter(Boolean).join(" ");
          const warrantySummary =
            row.warranties.length === 0
              ? dash
              : row.warranties
                  .map((w) => (w.end_date ? `${w.name} (${formatDate(w.end_date)})` : w.name))
                  .join(", ");
          return [
            ym ? `${row.nickname} (${ym})` : row.nickname,
            row.owner_name || dash,
            row.current_odometer_miles != null
              ? formatInteger(locale, String(row.current_odometer_miles))
              : dash,
            formatMoney(row.value_minor, reportingCurrency, reportingScale),
            warrantySummary,
            (row.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDate, formatMoney, locale, reportingCurrency, reportingScale, t, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="vehicles-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="vehicles-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="vehicles">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "vehicle":
                    return <SortableHeader key={colId} column="vehicle" label={t("sheet-col-vehicle")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "owner":
                    return <SortableHeader key={colId} column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "odometer":
                    return <SortableHeader key={colId} column="odometer" label={t("sheet-col-odometer")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "value":
                    return <SortableHeader key={colId} column="value" label={t("sheet-col-value")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "warranties":
                    return <SortableHeader key={colId} column="warranties" label={t("sheet-col-warranties")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "notes":
                    return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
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
                  {query.trim() ? t("sheet-empty") : (emptyMessage ?? t("sheet-empty"))}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const accent = ownerAccentColor(false, row.owner_color);
                const ym = [row.year, row.make, row.model].filter(Boolean).join(" ");
                const warrantySummary =
                  row.warranties.length === 0
                    ? dash
                    : row.warranties
                        .map((w) =>
                          w.end_date ? `${w.name} (${formatDate(w.end_date)})` : w.name,
                        )
                        .join(", ");

                return (
                  <tr
                    key={row.id}
                    className="spreadsheet-row row-owner-bar"
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`veh-sheet-row-${row.id}`}
                    data-search-record={`vehicle:${row.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildVehicleMenuEntries(row))}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "vehicle":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                              <LedgerWriteButton
                                type="button"
                                className="spreadsheet-link-btn"
                                title={t("ctx-edit")}
                                onClick={() => onEditVehicle?.(row)}
                              >
                                <span className="spreadsheet-name-text">{row.nickname}</span>
                                {ym && <span className="spreadsheet-sub-meta">{ym}</span>}
                              </LedgerWriteButton>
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
                                <span>{row.owner_name || dash}</span>
                              </span>
                            </td>
                          );
                        case "odometer":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineIntegerCell
                                value={row.current_odometer_miles}
                                mode="nonneg-int"
                                allowEmpty={false}
                                ariaLabel={`${row.nickname} ${t("sheet-col-odometer")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="odometer"
                                rowIndex={idx}
                                testId={`veh-sheet-odometer-${row.id}`}
                                onSave={(nextMiles) => saveVehicleOdometer(row, nextMiles)}
                              />
                            </td>
                          );
                        case "value":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineMoneyCell
                                valueMinor={row.value_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                ariaLabel={`${row.nickname} ${t("sheet-col-value")}`}
                                maskAmounts={maskAmounts}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="value"
                                rowIndex={idx}
                                testId={`veh-sheet-value-${row.id}`}
                                onSave={(nextMinor) => saveVehicleVal(row, nextMinor)}
                              />
                            </td>
                          );
                        case "warranties":
                          return (
                            <td key={colId} className="spreadsheet-warranties-cell" title={warrantySummary}>
                              {row.warranties.length === 0 ? (
                                <span className="spreadsheet-muted">{dash}</span>
                              ) : (
                                <div className="spreadsheet-warranty-list">
                                  {row.warranties.map((w) => (
                                    <div
                                      key={w.id}
                                      className="spreadsheet-warranty-entry"
                                      data-testid={`veh-sheet-warranty-entry-${row.id}-${w.id}`}
                                    >
                                      <span className="spreadsheet-warranty-name">{w.name}</span>
                                      <VehicleWarrantyTelemetry
                                        warrantyName={w.name}
                                        odometerMiles={row.current_odometer_miles ?? null}
                                        warrantyMiles={w.mileage_cap ?? null}
                                        warrantyEndsOn={w.end_date ?? null}
                                        today={today}
                                        compact
                                        testIdPrefix={`veh-sheet-warranty-${row.id}-${w.id}`}
                                      />
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={row.notes}
                                ariaLabel={`${row.nickname} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`veh-sheet-notes-${row.id}`}
                                onSave={(nextNotes) => saveVehicleNotes(row, nextNotes)}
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
                                  aria-label={`${row.nickname} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  data-testid={`veh-sheet-more-${row.id}`}
                                  onClick={(e) =>
                                    openMenuAtElement(e.currentTarget, buildVehicleMenuEntries(row))
                                  }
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
            <tfoot className="spreadsheet-tfoot" data-testid="veh-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="veh-sheet-totals">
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
                    case "odometer":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="veh-sheet-total-odometer"
                        >
                          {vehicleTotals.totalOdometerStr !== null
                            ? formatInteger(locale, vehicleTotals.totalOdometerStr)
                            : dash}
                        </td>
                      );
                    case "value":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="veh-sheet-total-value"
                        >
                          <MaskedMoneyValue
                            valueMinor={vehicleTotals.totalValueMinor}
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

type LoanSortCol =
  | "account"
  | "last4"
  | "owner"
  | "apr"
  | "payment"
  | "balance"
  | "linked"
  | "checked"
  | "notes"
  | "status";

/** Exportable columns in `buildTsv` order. */
const LOAN_TSV_COLUMN_IDS = [
  "account",
  "last4",
  "owner",
  "apr",
  "payment",
  "balance",
  "linked",
  "checked",
  "notes",
  "status",
] as const satisfies readonly LoanSortCol[];

export interface LoansSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly LoanRowDto[];
  vehicles?: readonly VehicleRowDto[];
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
  onSelectLoanRow?: (row: AccountRowDto) => void;
}

export const LoansSpreadsheet = memo(function LoansSpreadsheet({
  client,
  rows,
  vehicles,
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
  onSelectLoanRow,
  onUpdateLoginUrl,
  onOpenLogin,
}: LoansSpreadsheetProps) {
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
  const { sortCol, sortDir, toggleSort } = useSheetSort<LoanSortCol>("account");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "account", label: t("sheet-col-account"), locked: true },
      { id: "last4", label: t("sheet-col-account-number") },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "apr", label: t("sheet-col-apr") },
      { id: "payment", label: t("sheet-col-payment") },
      { id: "balance", label: t("sheet-col-balance") },
      { id: "linked", label: t("sheet-col-linked-asset") },
      { id: "checked", label: t("sheet-col-checked") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "status", label: t("sheet-col-status") },
      { id: "login", label: t("sheet-col-login") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("loans", columns, lockEpoch);

  const vehicleNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const v of vehicles ?? []) {
      map.set(v.id, v.nickname);
    }
    return map;
  }, [vehicles]);

  const { pushToast } = useToast();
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

  const buildLoanMenuEntries = useCallback(
    (row: LoanRowDto) => {
      const { account } = row;
      return buildAccountContextMenuEntries({
        account,
        today,
        maskAmounts,
        formatMoney,
        t,
        onConfirmUnchanged: () => confirmInlineAccountUnchanged(mutationCtx, account),
        onClearBalance: () => saveInlineAccountBalance(mutationCtx, account, null),
        onOpenDetails: onSelectLoanRow ? () => onSelectLoanRow(account) : undefined,
        onOpenLogin: (url) => openInlineLoginUrl(mutationCtx, url),
        onCloseAccount: () => closeInlineAccount(mutationCtx, account),
        onReopenAccount: () => reopenInlineAccount(mutationCtx, account),
      });
    },
    [formatMoney, maskAmounts, mutationCtx, onSelectLoanRow, t, today],
  );

  const linkedAssetLabel = useCallback(
    (row: LoanRowDto): string => {
      if (row.linked_property_nickname) {
        return row.linked_property_nickname;
      }
      if (row.linked_vehicle_id != null) {
        return vehicleNameById.get(row.linked_vehicle_id) ?? `#${row.linked_vehicle_id}`;
      }
      return "";
    },
    [vehicleNameById],
  );

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: LoanRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.account.balance_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.account.name,
          row.account.owner_names.join(" "),
          linkedAssetLabel(row),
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

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "account":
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
        case "apr":
          cmp = compareNullableNumbers(a.interest_rate_bps, b.interest_rate_bps);
          break;
        case "payment":
          cmp = compareMinorUnits(a.payment_amount_minor, b.payment_amount_minor);
          break;
        case "balance":
          cmp = compareMinorUnits(a.account.balance_minor, b.account.balance_minor);
          break;
        case "linked":
          cmp = compareStrings(linkedAssetLabel(a), linkedAssetLabel(b), collator);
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

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, linkedAssetLabel, query, rows, showZeroBalances, sortCol, sortDir, today]);

  const totalBalanceMinor = useMemo(() => {
    let sum = 0n;
    let count = 0;
    for (const row of visibleRows) {
      const balRaw = reportingAmountForAccount(row.account, reportingCurrency);
      const parsed = balRaw != null ? parseStrictBigInt(balRaw) : null;
      if (parsed !== null) {
        sum += parsed;
        count += 1;
      }
    }
    return count > 0 ? sum.toString() : null;
  }, [reportingCurrency, visibleRows]);

  const loansSummary = useMemo(
    () => computeLoansSummaryMetrics(visibleRows, reportingCurrency, reportingScale),
    [reportingCurrency, reportingScale, visibleRows],
  );

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["apr", "payment", "balance"]);

  const buildTsv = useCallback(
    () => {
      const keep = LOAN_TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-account"),
          t("sheet-col-account-number"),
          t("sheet-col-owner"),
          t("sheet-col-apr"),
          t("sheet-col-payment"),
          t("sheet-col-balance"),
          t("sheet-col-linked-asset"),
          t("sheet-col-checked"),
          t("sheet-col-notes"),
          t("sheet-col-status"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const { account } = row;
          const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
          const closed = isClosedOnDate(account.closed_on, today);
          const aprDisplay = formatBpsPercent(row.interest_rate_bps) || dash;
          const linked = linkedAssetLabel(row);
          const paymentStr = row.payment_amount_minor
            ? row.payment_cadence
              ? `${formatMoney(row.payment_amount_minor, account.currency, scale)} ${localizeSheetCadence(row.payment_cadence, t)}`
              : formatMoney(row.payment_amount_minor, account.currency, scale)
            : dash;
          return [
            account.name,
            account.last4 ? `••••${account.last4}` : dash,
            account.owner_names.join(", ") || dash,
            aprDisplay,
            paymentStr,
            formatMoney(account.balance_minor, account.currency, scale),
            linked || dash,
            account.last_checked ? formatDate(account.last_checked) : t("sheet-never"),
            (account.notes ?? "").trim() || dash,
            closed ? t("badge-closed") : t("status-filter-open"),
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDate, formatMoney, linkedAssetLabel, t, today, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="loans-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="loans-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="loans">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "account":
                    return <SortableHeader key={colId} column="account" label={t("sheet-col-account")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "last4":
                    return <SortableHeader key={colId} column="last4" label={t("sheet-col-account-number")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "owner":
                    return <SortableHeader key={colId} column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "apr":
                    return <SortableHeader key={colId} column="apr" label={t("sheet-col-apr")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "payment":
                    return <SortableHeader key={colId} column="payment" label={t("sheet-col-payment")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "balance":
                    return <SortableHeader key={colId} column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "linked":
                    return <SortableHeader key={colId} column="linked" label={t("sheet-col-linked-asset")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "checked":
                    return <SortableHeader key={colId} column="checked" label={t("sheet-col-checked")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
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
                const linked = linkedAssetLabel(row);

                return (
                  <tr
                    key={account.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`loan-sheet-row-${account.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildLoanMenuEntries(row))}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "account":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                              <div className="spreadsheet-loan-name-cell">
                                <button
                                  type="button"
                                  className="spreadsheet-link-btn"
                                  title={t("ctx-open-details")}
                                  onClick={() => onSelectLoanRow?.(account)}
                                >
                                  <span className="spreadsheet-name-text">{account.name}</span>
                                </button>
                                <LoanPayoffBadge
                                  originalPrincipalMinor={row.original_amount_minor}
                                  currentBalanceMinor={account.balance_minor}
                                  maskAmounts={maskAmounts}
                                  testId={`loan-sheet-payoff-${account.id}`}
                                />
                                <LoanMaturityCountdownPill
                                  maturityDate={row.payoff_target_date}
                                  today={today}
                                  closed={closed}
                                  compact
                                  testId={`loan-sheet-maturity-pill-${account.id}`}
                                />
                              </div>
                            </td>
                          );
                        case "last4":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                              <Last4CopyPill
                                last4={account.last4}
                                fullNumber={account.account_number}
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
                        case "apr":
                          return (
                            <td key={colId} className="spreadsheet-td--num mono-num">
                              {row.interest_rate_bps != null ? (
                                <LoanAprPill
                                  aprBps={row.interest_rate_bps}
                                  compact
                                  testId={`loan-sheet-apr-${account.id}`}
                                />
                              ) : (
                                <span className="spreadsheet-muted">{dash}</span>
                              )}
                            </td>
                          );
                        case "payment":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <div className="spreadsheet-loan-payment-cell">
                                {row.payment_amount_minor ? (
                                  <span className="spreadsheet-loan-pair">
                                    <MaskedMoneyValue
                                      valueMinor={row.payment_amount_minor}
                                      currency={account.currency}
                                      scale={scale}
                                      maskAmounts={maskAmounts}
                                    />
                                    {row.payment_cadence && (
                                      <span className="spreadsheet-sub-meta">
                                        {localizeSheetCadence(row.payment_cadence, t)}
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="spreadsheet-muted">{dash}</span>
                                )}
                                <LoanDueCountdownPill
                                  dueDay={account.due_day}
                                  today={today}
                                  closed={closed}
                                  compact
                                  testId={`loan-sheet-due-pill-${account.id}`}
                                />
                              </div>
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
                                testId={`loan-sheet-balance-${account.id}`}
                                onSave={(nextMinor, expectedVersion) =>
                                  saveInlineAccountBalance(mutationCtx, account, nextMinor, expectedVersion)
                                }
                              />
                            </td>
                          );
                        case "linked":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {linked || <span className="spreadsheet-muted">{dash}</span>}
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
                                testId={`loan-sheet-confirm-${account.id}`}
                                onConfirm={() => confirmInlineAccountUnchanged(mutationCtx, account)}
                              />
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
                                testId={`loan-sheet-notes-${account.id}`}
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
                                  data-testid={`loan-sheet-more-${account.id}`}
                                  onClick={(e) =>
                                    openMenuAtElement(e.currentTarget, buildLoanMenuEntries(row))
                                  }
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
            <tfoot className="spreadsheet-tfoot" data-testid="loans-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="loan-sheet-totals">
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
                    case "apr":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="loans-sheet-avg-apr"
                        >
                          {loansSummary.weightedAvgAprBps !== null ? (
                            maskAmounts && loansSummary.aprIsWeighted ? (
                              <MaskedValue
                                value={formatBpsPercent(loansSummary.weightedAvgAprBps)}
                                masked
                              />
                            ) : (
                              <LoanAprPill aprBps={loansSummary.weightedAvgAprBps} compact />
                            )
                          ) : (
                            <span className="spreadsheet-muted">{dash}</span>
                          )}
                        </td>
                      );
                    case "payment":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="loans-sheet-total-monthly"
                        >
                          <MaskedMoneyValue
                            valueMinor={loansSummary.totalMonthlyPaymentMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "balance":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="loans-sheet-total-balance"
                        >
                          <MaskedMoneyValue
                            valueMinor={totalBalanceMinor}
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

export interface AssetsPropertySpreadsheetProps {
  client: CaiShenClient;
  tab: "properties" | "vehicles" | "loans";
  properties: readonly PropertyRowDto[];
  vehicles: readonly VehicleRowDto[];
  loans: readonly LoanRowDto[];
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
  onEditProperty?: (row: PropertyRowDto) => void;
  onDeleteProperty?: (row: PropertyRowDto) => void | Promise<void>;
  onEditVehicle?: (row: VehicleRowDto) => void;
  onDeleteVehicle?: (row: VehicleRowDto) => void | Promise<void>;
  onUpdateLoginUrl?: (row: AccountRowDto, nextUrl: string | null) => Promise<void | boolean>;
  onOpenLogin?: (url: string) => void;
  onSelectLoanRow?: (row: AccountRowDto) => void;
}

export const AssetsPropertySpreadsheet = memo(function AssetsPropertySpreadsheet({
  client,
  tab,
  properties,
  vehicles,
  loans,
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
  onEditProperty,
  onDeleteProperty,
  onEditVehicle,
  onDeleteVehicle,
  onSelectLoanRow,
  onUpdateLoginUrl,
  onOpenLogin,
}: AssetsPropertySpreadsheetProps) {
  if (tab === "vehicles") {
    return (
      <VehiclesSpreadsheet
        client={client}
        rows={vehicles}
        today={today}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        maskAmounts={maskAmounts}
        emptyMessage={emptyMessage}
        lockEpoch={lockEpoch}
        enterAdvancesRow={enterAdvancesRow}
        showZeroBalances={showZeroBalances}
        onDataUpdated={onDataUpdated}
        onLockedError={onLockedError}
        onBanner={onBanner}
        onEditVehicle={onEditVehicle}
        onDeleteVehicle={onDeleteVehicle}
      />
    );
  }
  if (tab === "loans") {
    return (
      <LoansSpreadsheet
        client={client}
        rows={loans}
        vehicles={vehicles}
        today={today}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        maskAmounts={maskAmounts}
        emptyMessage={emptyMessage}
        lockEpoch={lockEpoch}
        enterAdvancesRow={enterAdvancesRow}
        showZeroBalances={showZeroBalances}
        onDataUpdated={onDataUpdated}
        onLockedError={onLockedError}
        onBanner={onBanner}
        onSelectLoanRow={onSelectLoanRow}
        onUpdateLoginUrl={onUpdateLoginUrl}
        onOpenLogin={onOpenLogin}
      />
    );
  }
  return (
    <PropertiesSpreadsheet
      client={client}
      rows={properties}
      loans={loans}
      today={today}
      reportingCurrency={reportingCurrency}
      reportingScale={reportingScale}
      maskAmounts={maskAmounts}
      emptyMessage={emptyMessage}
      lockEpoch={lockEpoch}
      enterAdvancesRow={enterAdvancesRow}
      showZeroBalances={showZeroBalances}
      onDataUpdated={onDataUpdated}
      onLockedError={onLockedError}
      onBanner={onBanner}
      onEditProperty={onEditProperty}
      onDeleteProperty={onDeleteProperty}
    />
  );
});
