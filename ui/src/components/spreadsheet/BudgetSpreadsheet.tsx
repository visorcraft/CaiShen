import { LedgerWriteButton } from "../LedgerWriteControls";
import { Fragment, memo, useCallback, useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator, parseStrictBigInt } from "@/i18n/format";
import {
  isConflictIpcError,
  isLockedIpcError,
  isStaleSessionError,
  normalizeIpcError,
  type CaiShenClient,
} from "@/ipc/client";
import type {
  BudgetLineDto,
  IncomeLineDto,
  ServiceDto,
  UpdateBudgetLineReq,
  UpdateIncomeLineReq,
  UpdateServiceReq,
} from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "../ContextMenu";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import {
  InlineMoneyCell,
  InlineNotesCell,
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareStrings,
  sumMinorUnits,
  useSheetSort,
} from "./SpreadsheetPrimitives";
import { localizeSheetCadence } from "./sheetActions";

function useBudgetRowMenu() {
  const { t } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();

  function buildEntries(copyText: () => string, edit?: () => void, remove?: () => void | Promise<void>) {
    const entries: ContextMenuEntry[] = [];
    if (edit) {
      entries.push({ id: "edit", requiresWrite: true, label: t("ctx-edit"), onSelect: edit });
    }
    entries.push({
      id: "copy",
      label: t("ctx-copy"),
      onSelect: () => { void copyPlainText(copyText()); },
    });
    if (remove) {
      entries.push({ id: "div-del", kind: "divider" });
      entries.push({ id: "delete", requiresWrite: true, label: t("ctx-delete"), danger: true, onSelect: remove });
    }
    return entries;
  }

  function renderActions(name: string, entries: ContextMenuEntry[]) {
    return (
      <td className="spreadsheet-td--actions">
        <div className="spreadsheet-action-group">
          <button
            type="button"
            className="spreadsheet-action-btn spreadsheet-action-btn--icon"
            title={t("sheet-more-actions")}
            aria-label={`${name} ${t("sheet-more-actions")}`}
            aria-haspopup="menu"
            onClick={(e) => openMenuAtElement(e.currentTarget, entries)}
          >
            ⋯
          </button>
        </div>
      </td>
    );
  }

  return { buildEntries, openContextMenu, renderActions };
}

type BudgetSortCol =
  | "name"
  | "kind"
  | "category"
  | "amount"
  | "cadence"
  | "monthly"
  | "due"
  | "autopay"
  | "included"
  | "notes";

/** Exportable columns in `buildTsv` order. */
const BUDGET_TSV_COLUMN_IDS = [
  "name",
  "kind",
  "category",
  "amount",
  "cadence",
  "monthly",
  "due",
  "autopay",
  "included",
  "notes",
] as const;

/** Exportable columns in `buildTsv` order. */
const BUDGET_INCOME_TSV_COLUMN_IDS = [
  "name",
  "person",
  "amount",
  "cadence",
  "monthly",
  "included",
  "notes",
] as const;

type UnifiedRow =
  | { readonly kind: "bill"; readonly key: string; readonly line: BudgetLineDto }
  | { readonly kind: "service"; readonly key: string; readonly service: ServiceDto };

type DueSortKey =
  | { readonly group: 0; readonly iso: string }
  | { readonly group: 1; readonly day: number }
  | { readonly group: 2 };

function nonEmptyIso(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Language-independent due key: prepaid or civil date, then recurring day, else unknown. */
function dueSortKey(row: UnifiedRow): DueSortKey {
  if (row.kind === "bill") {
    const prepaid = nonEmptyIso(row.line.effective_prepaid_through);
    if (prepaid) {
      return { group: 0, iso: prepaid };
    }
    const due = nonEmptyIso(row.line.due_date);
    if (due) {
      return { group: 0, iso: due };
    }
    if (typeof row.line.due_day === "number") {
      return { group: 1, day: row.line.due_day };
    }
    return { group: 2 };
  }
  const prepaid = nonEmptyIso(row.service.prepaid_through);
  if (prepaid) {
    return { group: 0, iso: prepaid };
  }
  if (typeof row.service.autopay_day === "number") {
    return { group: 1, day: row.service.autopay_day };
  }
  return { group: 2 };
}

/**
 * Chronological due order. Unknowns stay last in both directions.
 * Dated rows stay before recurring days. Equal keys tie-break by name.
 */
function compareDueRows(
  a: UnifiedRow,
  b: UnifiedRow,
  nameA: string,
  nameB: string,
  dir: number,
  collator: Intl.Collator,
): number {
  const keyA = dueSortKey(a);
  const keyB = dueSortKey(b);
  if (keyA.group === 2 && keyB.group === 2) {
    return compareStrings(nameA, nameB, collator);
  }
  if (keyA.group === 2) {
    return 1;
  }
  if (keyB.group === 2) {
    return -1;
  }
  if (keyA.group !== keyB.group) {
    return keyA.group - keyB.group;
  }
  if (keyA.group === 0 && keyB.group === 0) {
    const isoCmp = keyA.iso < keyB.iso ? -1 : keyA.iso > keyB.iso ? 1 : 0;
    if (isoCmp !== 0) {
      return isoCmp * dir;
    }
    return compareStrings(nameA, nameB, collator);
  }
  if (keyA.group === 1 && keyB.group === 1) {
    const dayCmp = keyA.day - keyB.day;
    if (dayCmp !== 0) {
      return dayCmp * dir;
    }
    return compareStrings(nameA, nameB, collator);
  }
  return compareStrings(nameA, nameB, collator);
}

export interface BudgetSpreadsheetProps {
  client: CaiShenClient;
  lines: readonly BudgetLineDto[];
  services: readonly ServiceDto[];
  filterKind?: "all" | "bills" | "services";
  query?: string;
  onQueryChange?: (next: string) => void;
  emptyMessage?: string;
  totalCount?: number;
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onEditLine?: (line: BudgetLineDto) => void;
  onDeleteLine?: (id: number) => void | Promise<void>;
  onEditService?: (service: ServiceDto) => void;
  onDeleteService?: (id: number) => void | Promise<void>;
  /** Closes the Columns panel when the book locks. */
  lockEpoch?: number;
}

type BudgetLinePatch = Partial<Pick<UpdateBudgetLineReq, "name" | "amount_minor" | "included" | "notes">>;
type IncomeLinePatch = Partial<Pick<UpdateIncomeLineReq, "name" | "amount_minor" | "included" | "notes">>;
type ServicePatch = Partial<Pick<UpdateServiceReq, "name" | "rate_text" | "notes">>;

function buildUpdateLineReq(line: BudgetLineDto, overrides: BudgetLinePatch): UpdateBudgetLineReq {
  return {
    id: line.id,
    expected_version: line.version,
    name: line.name,
    amount_minor: line.amount_minor,
    amount_kind: line.amount_kind,
    cadence: line.cadence,
    times_per_year: line.times_per_year ?? null,
    due_rule_kind: line.due_rule_kind ?? null,
    due_day: line.due_day ?? null,
    due_date: line.due_date ?? null,
    pay_from_account_id: line.pay_from_account_id ?? null,
    autopay: line.autopay,
    url: line.url ?? null,
    category: line.category,
    tag: line.tag ?? null,
    included: line.included,
    prepaid_through: line.prepaid_through ?? null,
    link_kind: line.link_kind ?? null,
    linked_account_id: line.linked_account_id ?? null,
    linked_property_id: line.linked_property_id ?? null,
    linked_service_id: line.linked_service_id ?? null,
    linked_policy_ids: line.linked_policy_ids,
    linked_tax_year: line.linked_tax_year ?? null,
    notes: line.notes ?? null,
    ...overrides,
  };
}

export const BudgetSpreadsheet = memo(function BudgetSpreadsheet({
  client,
  lines,
  services,
  filterKind = "all",
  query,
  onQueryChange,
  emptyMessage,
  totalCount,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  enterAdvancesRow = true,
  lockEpoch = 0,
  onDataUpdated,
  onLockedError,
  onBanner,
  onEditLine,
  onDeleteLine,
  onEditService,
  onDeleteService,
}: BudgetSpreadsheetProps) {
  const { locale, t, formatDate, formatError, formatMoney } = useI18n();
  const { buildEntries, openContextMenu, renderActions } = useBudgetRowMenu();
  const [busyLineId, setBusyLineId] = useState<number | null>(null);
  const { sortCol, sortDir, toggleSort } = useSheetSort<BudgetSortCol>("name");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "name", label: t("sheet-col-name"), locked: true },
      { id: "kind", label: t("sheet-col-kind") },
      { id: "category", label: t("sheet-col-category") },
      { id: "amount", label: t("sheet-col-amount") },
      { id: "cadence", label: t("sheet-col-cadence") },
      { id: "monthly", label: t("sheet-col-monthly") },
      { id: "due", label: t("sheet-col-due-prepaid") },
      { id: "autopay", label: t("sheet-col-autopay") },
      { id: "included", label: t("sheet-col-included") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("budget", columns, lockEpoch);

  const saveLine = useCallback(
    async (line: BudgetLineDto, overrides: BudgetLinePatch) => {
      try {
        await client.updateBudgetLine(buildUpdateLineReq(line, overrides));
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

  const toggleLineIncluded = useCallback(
    async (line: BudgetLineDto) => {
      setBusyLineId(line.id);
      try {
        await client.updateBudgetLine(buildUpdateLineReq(line, { included: !line.included }));
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
      } finally {
        setBusyLineId(null);
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const saveService = useCallback(
    async (service: ServiceDto, overrides: ServicePatch) => {
      try {
        await client.updateService({
          id: service.id,
          expected_version: service.version,
          name: service.name,
          provider_name: service.provider_name,
          last4: service.last4 ?? null,
          login_url: service.login_url ?? null,
          login_username: service.login_username ?? null,
          service_address: service.service_address ?? null,
          property_id: service.property_id ?? null,
          started_on: service.started_on ?? null,
          rate_text: service.rate_text ?? null,
          rate_detail: service.rate_detail ?? null,
          rate_numeric_bps: service.rate_numeric_bps ?? null,
          rate_lock_ends_on: service.rate_lock_ends_on ?? null,
          autopay: service.autopay,
          pay_from_account_id: service.pay_from_account_id ?? null,
          autopay_day: service.autopay_day ?? null,
          prepaid_through: service.prepaid_through ?? null,
          url: service.url ?? null,
          notes: service.notes ?? null,
          ...overrides,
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

  const formatDueOrPrepaid = useCallback(
    (row: UnifiedRow): string => {
      if (row.kind === "bill") {
        const { line } = row;
        const prepaid = nonEmptyIso(line.effective_prepaid_through);
        if (prepaid) {
          return t("bgt-sheet-prepaid-through", {
            date: formatDate(prepaid),
          });
        }
        const due = nonEmptyIso(line.due_date);
        if (due) {
          return formatDate(due);
        }
        if (typeof line.due_day === "number") {
          return t("loan-due-day-value", { day: line.due_day });
        }
        return dash;
      }
      const { service } = row;
      const prepaid = nonEmptyIso(service.prepaid_through);
      if (prepaid) {
        return t("bgt-sheet-prepaid-through", {
          date: formatDate(prepaid),
        });
      }
      if (typeof service.autopay_day === "number") {
        return t("loan-due-day-value", { day: service.autopay_day });
      }
      return dash;
    },
    [dash, formatDate, t],
  );

  const visibleRows = useMemo(() => {
    const unified: UnifiedRow[] = [];
    const linkedServiceIds = new Set<number>();

    if (filterKind !== "services") {
      for (const line of lines) {
        if (line.linked_service_id != null) {
          linkedServiceIds.add(line.linked_service_id);
        }
        unified.push({ kind: "bill", key: `bill-${line.id}`, line });
      }
    }

    if (filterKind !== "bills") {
      for (const service of services) {
        if (filterKind === "all" && linkedServiceIds.has(service.id)) {
          continue;
        }
        unified.push({ kind: "service", key: `svc-${service.id}`, service });
      }
    }

    const dir = sortDir === "asc" ? 1 : -1;
    unified.sort((a, b) => {
      const nameA = a.kind === "bill" ? a.line.name : a.service.name;
      const nameB = b.kind === "bill" ? b.line.name : b.service.name;
      if (sortCol === "due") {
        return compareDueRows(a, b, nameA, nameB, dir, collator);
      }
      let cmp = 0;
      switch (sortCol) {
        case "name":
          cmp = compareStrings(nameA, nameB, collator);
          break;
        case "kind":
          cmp = compareStrings(a.kind, b.kind, collator);
          break;
        case "category":
          cmp = compareStrings(
            a.kind === "bill" ? a.line.category : a.service.provider_name,
            b.kind === "bill" ? b.line.category : b.service.provider_name,
            collator,
          );
          break;
        case "amount":
          cmp = compareMinorUnits(
            a.kind === "bill" ? a.line.amount_minor : null,
            b.kind === "bill" ? b.line.amount_minor : null,
          );
          break;
        case "cadence":
          cmp = compareStrings(
            a.kind === "bill" ? a.line.cadence : null,
            b.kind === "bill" ? b.line.cadence : null,
            collator,
          );
          break;
        case "monthly":
          cmp = compareMinorUnits(
            a.kind === "bill" ? a.line.effective_monthly_minor : null,
            b.kind === "bill" ? b.line.effective_monthly_minor : null,
          );
          break;
        case "autopay":
          cmp =
            Number(a.kind === "bill" ? a.line.autopay : a.service.autopay) -
            Number(b.kind === "bill" ? b.line.autopay : b.service.autopay);
          break;
        case "included":
          cmp =
            Number(a.kind === "bill" ? a.line.included : false) -
            Number(b.kind === "bill" ? b.line.included : false);
          break;
        case "notes":
          cmp = compareStrings(
            a.kind === "bill" ? a.line.notes : a.service.notes,
            b.kind === "bill" ? b.line.notes : b.service.notes,
            collator,
          );
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(nameA, nameB, collator);
      }
      return cmp * dir;
    });

    return unified;
  }, [collator, filterKind, lines, services, sortCol, sortDir]);

  const { monthlyTotalMinor, annualTotalMinor } = useMemo(() => {
    const monthlyMinor = sumMinorUnits(
      visibleRows.map((item) =>
        item.kind === "bill" && item.line.included
          ? item.line.effective_monthly_minor
          : null,
      ),
    );
    const parsedMonthly = parseStrictBigInt(monthlyMinor) ?? 0n;
    return {
      monthlyTotalMinor: monthlyMinor,
      annualTotalMinor: (parsedMonthly * 12n).toString(),
    };
  }, [visibleRows]);

  const buildTsv = useCallback(
    () => {
      const keep = BUDGET_TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-name"),
          t("sheet-col-kind"),
          t("sheet-col-category"),
          t("sheet-col-amount"),
          t("sheet-col-cadence"),
          t("sheet-col-monthly"),
          t("sheet-col-due-prepaid"),
          t("sheet-col-autopay"),
          t("sheet-col-included"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((item) => {
          if (item.kind === "bill") {
            const { line } = item;
            return [
              line.name,
              t("sheet-kind-bill"),
              line.category || dash,
              formatMoney(line.amount_minor, reportingCurrency, reportingScale),
              localizeSheetCadence(line.cadence, t),
              formatMoney(line.effective_monthly_minor, reportingCurrency, reportingScale),
              formatDueOrPrepaid(item),
              line.autopay ? t("ccol-bool-true") : t("ccol-bool-false"),
              line.included ? t("ccol-bool-true") : t("ccol-bool-false"),
              (line.notes ?? "").trim() || dash,
            ].filter((_, index) => keep[index]);
          }
          const { service } = item;
          return [
            service.name,
            t("sheet-kind-service"),
            service.provider_name || dash,
            service.rate_text?.trim() || dash,
            dash,
            dash,
            formatDueOrPrepaid(item),
            service.autopay ? t("ccol-bool-true") : t("ccol-bool-false"),
            dash,
            (service.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDueOrPrepaid, formatMoney, reportingCurrency, reportingScale, t, visibleRows],
  );

  /** Visible columns before the monthly total; the totals label spans them. */
  const monthlyIndex = cols.visibleIds.indexOf("monthly");
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["monthly"]);
  /** The annual total trails every visible column after the monthly total. */
  const annualStartIndex = Math.max(totalsLabelSpan, monthlyIndex + 1);

  return (
    <div className="spreadsheet-section" data-testid="budget-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={onQueryChange}
        rowCount={visibleRows.length}
        totalCount={totalCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="budget-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="budget">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "name":
                    return <SortableHeader key={colId} column="name" label={t("sheet-col-name")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "kind":
                    return <SortableHeader key={colId} column="kind" label={t("sheet-col-kind")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "category":
                    return <SortableHeader key={colId} column="category" label={t("sheet-col-category")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "amount":
                    return <SortableHeader key={colId} column="amount" label={t("sheet-col-amount")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "cadence":
                    return <SortableHeader key={colId} column="cadence" label={t("sheet-col-cadence")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "monthly":
                    return <SortableHeader key={colId} column="monthly" label={t("sheet-col-monthly")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "due":
                    return <SortableHeader key={colId} column="due" label={t("sheet-col-due-prepaid")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "autopay":
                    return <SortableHeader key={colId} column="autopay" label={t("sheet-col-autopay")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "included":
                    return <SortableHeader key={colId} column="included" label={t("sheet-col-included")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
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
                  {emptyMessage ?? t("sheet-empty")}
                </td>
              </tr>
            ) : (
              visibleRows.map((item, idx) => {
                if (item.kind === "bill") {
                  const { line } = item;
                  const entries = buildEntries(
                    () => maskAmounts
                      ? line.name
                      : `${line.name}: ${formatMoney(line.amount_minor, reportingCurrency, reportingScale)}`,
                    onEditLine ? () => onEditLine(line) : undefined,
                    onDeleteLine ? () => onDeleteLine(line.id) : undefined,
                  );
                  return (
                    <tr
                      key={item.key}
                      className={
                        line.included
                          ? "spreadsheet-row"
                          : "spreadsheet-row spreadsheet-row--closed"
                      }
                      data-testid={`bgt-sheet-bill-${line.id}`}
                      data-search-record={`budget_line:${line.id}`}
                      onContextMenu={(e) => openContextMenu(e, entries)}
                    >
                      {cols.visibleIds.map((colId) => {
                        switch (colId) {
                          case "name":
                            return (
                              <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name spreadsheet-td--editable">
                                <InlineNotesCell
                                  value={line.name}
                                  ariaLabel={`${line.name} ${t("sheet-col-name")}`}
                                  required
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="name"
                                  rowIndex={idx}
                                  testId={`bgt-sheet-name-${line.id}`}
                                  onSave={(name) => saveLine(line, { name: name ?? "" })}
                                />
                              </td>
                            );
                          case "kind":
                            return (
                              <td key={colId} className="spreadsheet-cell-nowrap">
                                <span className="badge badge--fresh">{t("sheet-kind-bill")}</span>
                              </td>
                            );
                          case "category":
                            return (
                              <td key={colId} className="spreadsheet-cell-nowrap">{line.category || dash}</td>
                            );
                          case "amount":
                            return (
                              <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                                <InlineMoneyCell
                                  valueMinor={line.amount_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  allowEmpty={false}
                                  ariaLabel={`${line.name} ${t("sheet-col-amount")}`}
                                  maskAmounts={maskAmounts}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="amount"
                                  rowIndex={idx}
                                  testId={`bgt-sheet-amount-${line.id}`}
                                  onSave={async (amount_minor) => {
                                    if (amount_minor !== null) await saveLine(line, { amount_minor });
                                  }}
                                />
                              </td>
                            );
                          case "cadence":
                            return (
                              <td key={colId} className="spreadsheet-cell-nowrap">
                                {localizeSheetCadence(line.cadence, t)}
                              </td>
                            );
                          case "monthly":
                            return (
                              <td key={colId} className="spreadsheet-td--num">
                                <MaskedMoneyValue
                                  valueMinor={line.effective_monthly_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  maskAmounts={maskAmounts}
                                />
                              </td>
                            );
                          case "due":
                            return (
                              <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                                {formatDueOrPrepaid(item)}
                              </td>
                            );
                          case "autopay":
                            return (
                              <td key={colId} className="spreadsheet-cell-nowrap">
                                {line.autopay ? t("ccol-bool-true") : t("ccol-bool-false")}
                              </td>
                            );
                          case "included":
                            return (
                              <td key={colId} className="spreadsheet-td--center">
                                <LedgerWriteButton
                                  type="button"
                                  role="checkbox"
                                  aria-checked={line.included}
                                  className={line.included
                                    ? "spreadsheet-confirm-btn spreadsheet-confirm-btn--done"
                                    : "spreadsheet-confirm-btn"}
                                  disabled={busyLineId === line.id}
                                  aria-label={`${line.name} ${t("sheet-col-included")}`}
                                  data-testid={`bgt-sheet-included-${line.id}`}
                                  onClick={() => void toggleLineIncluded(line)}
                                >
                                  {line.included ? "✓" : ""}
                                </LedgerWriteButton>
                              </td>
                            );
                          case "notes":
                            return (
                              <td key={colId} className="spreadsheet-td--editable">
                                <InlineNotesCell
                                  value={line.notes}
                                  ariaLabel={`${line.name} ${t("sheet-col-notes")}`}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="notes"
                                  rowIndex={idx}
                                  testId={`bgt-sheet-notes-${line.id}`}
                                  onSave={(notes) => saveLine(line, { notes })}
                                />
                              </td>
                            );
                          case "actions":
                            return <Fragment key={colId}>{renderActions(line.name, entries)}</Fragment>;
                          default:
                            return null;
                        }
                      })}
                    </tr>
                  );
                }

                const { service } = item;
                const entries = buildEntries(
                  () => `${service.name} (${service.provider_name})`,
                  onEditService ? () => onEditService(service) : undefined,
                  onDeleteService ? () => onDeleteService(service.id) : undefined,
                );
                return (
                  <tr
                    key={item.key}
                    className="spreadsheet-row"
                    data-testid={`bgt-sheet-svc-${service.id}`}
                    data-search-record={`service:${service.id}`}
                    onContextMenu={(e) => openContextMenu(e, entries)}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "name":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name spreadsheet-td--editable">
                              <InlineNotesCell
                                value={service.name}
                                ariaLabel={`${service.name} ${t("sheet-col-name")}`}
                                required
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="name"
                                rowIndex={idx}
                                testId={`bgt-sheet-svc-name-${service.id}`}
                                onSave={(name) => saveService(service, { name: name ?? "" })}
                              />
                            </td>
                          );
                        case "kind":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              <span className="badge badge--unknown">{t("sheet-kind-service")}</span>
                            </td>
                          );
                        case "category":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {service.provider_name || dash}
                            </td>
                          );
                        case "amount":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineNotesCell
                                value={service.rate_text}
                                maskValue={maskAmounts}
                                ariaLabel={`${service.name} ${t("bgt-svc-rate-text")}`}
                                placeholder={t("bgt-svc-rate-text")}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="amount"
                                rowIndex={idx}
                                testId={`bgt-sheet-svc-amount-${service.id}`}
                                onSave={(rate_text) => saveService(service, { rate_text })}
                              />
                            </td>
                          );
                        case "cadence":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              <span className="spreadsheet-muted">{dash}</span>
                            </td>
                          );
                        case "monthly":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <span className="spreadsheet-muted">{dash}</span>
                            </td>
                          );
                        case "due":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                              {formatDueOrPrepaid(item)}
                            </td>
                          );
                        case "autopay":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {service.autopay ? t("ccol-bool-true") : t("ccol-bool-false")}
                            </td>
                          );
                        case "included":
                          return (
                            <td key={colId} className="spreadsheet-td--center">
                              <span className="spreadsheet-muted">{dash}</span>
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={service.notes}
                                ariaLabel={`${service.name} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`bgt-sheet-svc-notes-${service.id}`}
                                onSave={(notes) => saveService(service, { notes })}
                              />
                            </td>
                          );
                        case "actions":
                          return <Fragment key={colId}>{renderActions(service.name, entries)}</Fragment>;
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
            <tfoot className="spreadsheet-tfoot" data-testid="budget-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="bgt-sheet-totals">
                {cols.visibleIds.map((colId, index) => {
                  // The label cell spans the visible columns before the monthly total.
                  if (index < totalsLabelSpan) {
                    return index === 0 ? (
                      <td
                        key={colId}
                        className="spreadsheet-col-sticky"
                        colSpan={totalsLabelSpan}
                      >
                        <strong>{t("sheet-total-rows", { count: visibleRows.length })}</strong>
                      </td>
                    ) : null;
                  }
                  if (colId === "monthly") {
                    return (
                      <td
                        key={colId}
                        className="spreadsheet-td--num mono-num"
                        data-testid="budget-sheet-total-monthly"
                      >
                        <MaskedMoneyValue
                          valueMinor={monthlyTotalMinor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      </td>
                    );
                  }
                  // The annual total trails every visible column after the monthly total.
                  if (index === annualStartIndex) {
                    return (
                      <td
                        key={colId}
                        colSpan={Math.max(1, cols.visibleCount - annualStartIndex)}
                        className="spreadsheet-td--num mono-num"
                      >
                        <span className="spreadsheet-total-inline">
                          <strong>{t("sheet-total-annual")}:</strong>{" "}
                          <MaskedMoneyValue
                            valueMinor={annualTotalMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </span>
                      </td>
                    );
                  }
                  return index > annualStartIndex ? null : <td key={colId} />;
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});

type BudgetIncomeSortCol =
  | "name"
  | "person"
  | "amount"
  | "cadence"
  | "monthly"
  | "included"
  | "notes";

export interface BudgetIncomeSpreadsheetProps {
  client: CaiShenClient;
  incomes: readonly IncomeLineDto[];
  query?: string;
  onQueryChange?: (next: string) => void;
  emptyMessage?: string;
  totalCount?: number;
  onClearFilters?: () => void;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onEditIncome?: (income: IncomeLineDto) => void;
  onDeleteIncome?: (id: number) => void | Promise<void>;
  /** Closes the Columns panel when the book locks. */
  lockEpoch?: number;
}

function buildUpdateIncomeReq(inc: IncomeLineDto, overrides: IncomeLinePatch): UpdateIncomeLineReq {
  return {
    id: inc.id,
    expected_version: inc.version,
    name: inc.name,
    person_id: inc.person_id ?? null,
    amount_minor: inc.amount_minor,
    cadence: inc.cadence,
    times_per_year: inc.times_per_year ?? null,
    included: inc.included,
    notes: inc.notes ?? null,
    ...overrides,
  };
}

export const BudgetIncomeSpreadsheet = memo(function BudgetIncomeSpreadsheet({
  client,
  incomes,
  query,
  onQueryChange,
  emptyMessage,
  totalCount,
  onClearFilters,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  enterAdvancesRow = true,
  lockEpoch = 0,
  onDataUpdated,
  onLockedError,
  onBanner,
  onEditIncome,
  onDeleteIncome,
}: BudgetIncomeSpreadsheetProps) {
  const { locale, t, formatError, formatMoney } = useI18n();
  const { buildEntries, openContextMenu, renderActions } = useBudgetRowMenu();
  const [busyIncId, setBusyIncId] = useState<number | null>(null);
  const { sortCol, sortDir, toggleSort } = useSheetSort<BudgetIncomeSortCol>("name");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "name", label: t("sheet-col-name"), locked: true },
      { id: "person", label: t("sheet-col-person") },
      { id: "amount", label: t("sheet-col-amount") },
      { id: "cadence", label: t("sheet-col-cadence") },
      { id: "monthly", label: t("sheet-col-monthly") },
      { id: "included", label: t("sheet-col-included") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("budget-income", columns, lockEpoch);

  const saveIncome = useCallback(
    async (inc: IncomeLineDto, overrides: IncomeLinePatch) => {
      try {
        await client.updateIncomeLine(buildUpdateIncomeReq(inc, overrides));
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

  const toggleIncomeIncluded = useCallback(
    async (inc: IncomeLineDto) => {
      setBusyIncId(inc.id);
      try {
        await client.updateIncomeLine(buildUpdateIncomeReq(inc, { included: !inc.included }));
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
      } finally {
        setBusyIncId(null);
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const visibleRows = useMemo(() => {
    const sorted = [...incomes];
    const dir = sortDir === "asc" ? 1 : -1;
    sorted.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "name":
          cmp = compareStrings(a.name, b.name, collator);
          break;
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "amount":
          cmp = compareMinorUnits(a.amount_minor, b.amount_minor);
          break;
        case "cadence":
          cmp = compareStrings(a.cadence, b.cadence, collator);
          break;
        case "monthly":
          cmp = compareMinorUnits(a.effective_monthly_minor, b.effective_monthly_minor);
          break;
        case "included":
          cmp = Number(a.included) - Number(b.included);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.name, b.name, collator);
      }
      return cmp * dir;
    });
    return sorted;
  }, [collator, incomes, sortCol, sortDir]);

  const { monthlyTotalMinor, annualTotalMinor } = useMemo(() => {
    const monthlyMinor = sumMinorUnits(
      visibleRows.map((inc) => (inc.included ? inc.effective_monthly_minor : null)),
    );
    const parsedMonthly = parseStrictBigInt(monthlyMinor) ?? 0n;
    return {
      monthlyTotalMinor: monthlyMinor,
      annualTotalMinor: (parsedMonthly * 12n).toString(),
    };
  }, [visibleRows]);

  const buildTsv = useCallback(
    () => {
      const keep = BUDGET_INCOME_TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-name"),
          t("sheet-col-person"),
          t("sheet-col-amount"),
          t("sheet-col-cadence"),
          t("sheet-col-monthly"),
          t("sheet-col-included"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((inc) => [
          inc.name,
          inc.person_name || dash,
          formatMoney(inc.amount_minor, reportingCurrency, reportingScale),
          localizeSheetCadence(inc.cadence, t),
          formatMoney(inc.effective_monthly_minor, reportingCurrency, reportingScale),
          inc.included ? t("ccol-bool-true") : t("ccol-bool-false"),
          (inc.notes ?? "").trim() || dash,
        ].filter((_, index) => keep[index])),
      };
    },
    [cols, dash, formatMoney, reportingCurrency, reportingScale, t, visibleRows],
  );

  /** Visible columns before the monthly total; the totals label spans them. */
  const monthlyIndex = cols.visibleIds.indexOf("monthly");
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["monthly"]);
  /** The annual total trails every visible column after the monthly total. */
  const annualStartIndex = Math.max(totalsLabelSpan, monthlyIndex + 1);

  return (
    <div className="spreadsheet-section" data-testid="budget-income-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={onQueryChange}
        rowCount={visibleRows.length}
        totalCount={totalCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="budget-income-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="budget-income">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "name":
                    return (
                      <SortableHeader
                        key={colId}
                        column="name"
                        label={t("sheet-col-name")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        className="spreadsheet-col-sticky"
                      />
                    );
                  case "person":
                    return (
                      <SortableHeader
                        key={colId}
                        column="person"
                        label={t("sheet-col-person")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                    );
                  case "amount":
                    return (
                      <SortableHeader
                        key={colId}
                        column="amount"
                        label={t("sheet-col-amount")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "cadence":
                    return (
                      <SortableHeader
                        key={colId}
                        column="cadence"
                        label={t("sheet-col-cadence")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                    );
                  case "monthly":
                    return (
                      <SortableHeader
                        key={colId}
                        column="monthly"
                        label={t("sheet-col-monthly")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "included":
                    return (
                      <SortableHeader
                        key={colId}
                        column="included"
                        label={t("sheet-col-included")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                    );
                  case "notes":
                    return (
                      <SortableHeader
                        key={colId}
                        column="notes"
                        label={t("sheet-col-notes")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                    );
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
                  <div>{emptyMessage ?? t("sheet-empty")}</div>
                  {onClearFilters && (
                    <button
                      type="button"
                      className="btn-sm"
                      style={{ marginTop: "8px" }}
                      data-testid="budget-income-sheet-clear-filters"
                      onClick={onClearFilters}
                    >
                      {t("budget-bills-clear-filters")}
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              visibleRows.map((inc, idx) => {
                const entries = buildEntries(
                  () => maskAmounts
                    ? inc.name
                    : `${inc.name}: ${formatMoney(inc.amount_minor, reportingCurrency, reportingScale)}`,
                  onEditIncome ? () => onEditIncome(inc) : undefined,
                  onDeleteIncome ? () => onDeleteIncome(inc.id) : undefined,
                );
                return (
                  <tr
                    key={inc.id}
                    className={
                      inc.included
                        ? "spreadsheet-row"
                        : "spreadsheet-row spreadsheet-row--closed"
                    }
                    data-testid={`bgt-sheet-inc-${inc.id}`}
                    data-search-record={`income_line:${inc.id}`}
                    onContextMenu={(e) => openContextMenu(e, entries)}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "name":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name spreadsheet-td--editable">
                              <InlineNotesCell
                                value={inc.name}
                                ariaLabel={`${inc.name} ${t("sheet-col-name")}`}
                                required
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="name"
                                rowIndex={idx}
                                testId={`bgt-sheet-inc-name-${inc.id}`}
                                onSave={(name) => saveIncome(inc, { name: name ?? "" })}
                              />
                            </td>
                          );
                        case "person":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {inc.person_name || <span className="spreadsheet-muted">{dash}</span>}
                            </td>
                          );
                        case "amount":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineMoneyCell
                                valueMinor={inc.amount_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                allowEmpty={false}
                                ariaLabel={`${inc.name} ${t("sheet-col-amount")}`}
                                maskAmounts={maskAmounts}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="amount"
                                rowIndex={idx}
                                testId={`bgt-sheet-inc-amount-${inc.id}`}
                                onSave={async (amount_minor) => {
                                  if (amount_minor !== null) await saveIncome(inc, { amount_minor });
                                }}
                              />
                            </td>
                          );
                        case "cadence":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {localizeSheetCadence(inc.cadence, t)}
                            </td>
                          );
                        case "monthly":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={inc.effective_monthly_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "included":
                          return (
                            <td key={colId} className="spreadsheet-td--center">
                              <LedgerWriteButton
                                type="button"
                                role="checkbox"
                                aria-checked={inc.included}
                                className={inc.included
                                  ? "spreadsheet-confirm-btn spreadsheet-confirm-btn--done"
                                  : "spreadsheet-confirm-btn"}
                                disabled={busyIncId === inc.id}
                                aria-label={`${inc.name} ${t("sheet-col-included")}`}
                                data-testid={`bgt-sheet-inc-included-${inc.id}`}
                                onClick={() => void toggleIncomeIncluded(inc)}
                              >
                                {inc.included ? "✓" : ""}
                              </LedgerWriteButton>
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={inc.notes}
                                ariaLabel={`${inc.name} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`bgt-sheet-inc-notes-${inc.id}`}
                                onSave={(notes) => saveIncome(inc, { notes })}
                              />
                            </td>
                          );
                        case "actions":
                          return <Fragment key={colId}>{renderActions(inc.name, entries)}</Fragment>;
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
            <tfoot className="spreadsheet-tfoot" data-testid="budget-income-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="bgt-income-sheet-totals">
                {cols.visibleIds.map((colId, index) => {
                  // The label cell spans the visible columns before the monthly total.
                  if (index < totalsLabelSpan) {
                    return index === 0 ? (
                      <td
                        key={colId}
                        className="spreadsheet-col-sticky"
                        colSpan={totalsLabelSpan}
                      >
                        <strong>{t("sheet-total-rows", { count: visibleRows.length })}</strong>
                      </td>
                    ) : null;
                  }
                  if (colId === "monthly") {
                    return (
                      <td
                        key={colId}
                        className="spreadsheet-td--num mono-num"
                        data-testid="budget-income-sheet-total-monthly"
                      >
                        <MaskedMoneyValue
                          valueMinor={monthlyTotalMinor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      </td>
                    );
                  }
                  // The annual total trails every visible column after the monthly total.
                  if (index === annualStartIndex) {
                    return (
                      <td
                        key={colId}
                        colSpan={Math.max(1, cols.visibleCount - annualStartIndex)}
                        className="spreadsheet-td--num mono-num"
                        data-testid="budget-income-sheet-total-annual"
                      >
                        <span className="spreadsheet-total-inline">
                          <strong>{t("sheet-total-annual")}:</strong>{" "}
                          <MaskedMoneyValue
                            valueMinor={annualTotalMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </span>
                      </td>
                    );
                  }
                  return index > annualStartIndex ? null : <td key={colId} />;
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
