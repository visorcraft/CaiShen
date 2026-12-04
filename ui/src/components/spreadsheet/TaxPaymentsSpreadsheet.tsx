import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator, parseStrictBigInt } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, MinorUnitsString, TaxInstallmentDto, TaxPaymentDto } from "@/ipc/types";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "../ContextMenu";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { TaxRefCopyPill } from "../TaxRefCopyPill";
import {
  InlineDateCell,
  InlineMoneyCell,
  InlineNotesCell,
  InlineSelectCell,
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareStrings,
  useSheetSort,
} from "./SpreadsheetPrimitives";

type TaxPaySortCol =
  | "date"
  | "installment"
  | "tax_paid"
  | "fee"
  | "total_charged"
  | "method"
  | "conf_eft"
  | "notes";

/** Exportable columns in `buildTsv` order. */
const TSV_COLUMN_IDS = [
  "date",
  "installment",
  "tax_paid",
  "fee",
  "total_charged",
  "method",
  "notes",
] as const;

type TaxPaymentWithTotal = TaxPaymentDto & {
  total_charged_minor?: MinorUnitsString | null;
};

/**
 * Exact BigInt computation of `total_charged_minor = amount_minor + processor_fee_minor`,
 * matching the corrected tax payment math where processor fees sit on top of IRS tax paid.
 */
function paymentTotalChargedMinor(payment: TaxPaymentWithTotal): MinorUnitsString {
  if (
    payment.total_charged_minor !== null &&
    payment.total_charged_minor !== undefined &&
    payment.total_charged_minor.trim() !== ""
  ) {
    return payment.total_charged_minor;
  }
  const amt = parseStrictBigInt(payment.amount_minor) ?? 0n;
  const fee = parseStrictBigInt(payment.processor_fee_minor) ?? 0n;
  return (amt + fee).toString();
}

export interface TaxPaymentsSpreadsheetProps {
  rows: readonly TaxPaymentDto[];
  installments?: readonly TaxInstallmentDto[];
  paymentMethodAccounts?: readonly AccountRowDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  client?: CaiShenClient;
  lockEpoch?: number;
  enterAdvancesRow?: boolean;
  onLockedError?: () => void;
  onUpdatePaymentInline?: (
    row: TaxPaymentDto,
    patch: {
      paid_on?: string;
      amount_minor?: MinorUnitsString;
      processor_fee_minor?: MinorUnitsString | null;
      installment_id?: number | null;
      method_account_id?: number | null;
      notes?: string | null;
    },
  ) => Promise<void | boolean>;
  onEditPayment?: (payment: TaxPaymentDto) => void;
  onDeletePayment?: (id: number) => void | Promise<void>;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
}

export const TaxPaymentsSpreadsheet = memo(function TaxPaymentsSpreadsheet({
  rows,
  installments,
  paymentMethodAccounts,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  client,
  lockEpoch = 0,
  enterAdvancesRow = true,
  onLockedError,
  onUpdatePaymentInline,
  onEditPayment,
  onDeletePayment,
  emptyMessage,
  emptyActionLabel,
  onEmptyAction,
}: TaxPaymentsSpreadsheetProps) {
  const { locale, t, formatDate, formatMoney } = useI18n();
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
  const { sortCol, sortDir, toggleSort } = useSheetSort<TaxPaySortCol>("date", "desc");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const installmentOptions = installments && [
    { value: "", label: t("tax-pay-installment-unlinked") },
    ...installments.map((inst) => ({
      value: String(inst.id),
      label: `${inst.period_label} (${inst.due_date})`,
    })),
  ];
  const methodOptions = paymentMethodAccounts && [
    { value: "", label: t("lp-loan-linked-none") },
    ...paymentMethodAccounts.map((account) => ({ value: String(account.id), label: account.name })),
  ];

  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "date", label: t("sheet-col-date"), locked: true },
      { id: "installment", label: t("sheet-col-installment") },
      { id: "tax_paid", label: t("sheet-col-tax-paid") },
      { id: "fee", label: t("sheet-col-processor-fee") },
      { id: "total_charged", label: t("sheet-col-total-charged") },
      { id: "method", label: t("sheet-col-method-processor") },
      { id: "conf_eft", label: t("sheet-col-conf-eft") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("tax-payments", columns, lockEpoch);

  const methodProcessorLabel = (row: TaxPaymentDto): string => {
    const parts = [row.method_account_name, row.processor_name].filter(
      (p): p is string => Boolean(p && p.trim()),
    );
    return parts.join(" / ");
  };

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (!q) {
        return true;
      }
      const hay = [
        row.paid_on,
        row.installment_label ?? "",
        row.method_account_name ?? "",
        row.processor_name ?? "",
        row.notes ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "date":
          cmp = compareStrings(a.paid_on, b.paid_on, collator);
          break;
        case "installment":
          cmp = compareStrings(a.installment_label, b.installment_label, collator);
          break;
        case "tax_paid":
          cmp = compareMinorUnits(a.amount_minor, b.amount_minor);
          break;
        case "fee":
          cmp = compareMinorUnits(a.processor_fee_minor, b.processor_fee_minor);
          break;
        case "total_charged":
          cmp = compareMinorUnits(
            paymentTotalChargedMinor(a),
            paymentTotalChargedMinor(b),
          );
          break;
        case "method":
          cmp = compareStrings(
            methodProcessorLabel(a),
            methodProcessorLabel(b),
            collator,
          );
          break;
        case "conf_eft":
          cmp =
            Number(a.has_confirmation_number || a.has_eft_number) -
            Number(b.has_confirmation_number || b.has_eft_number);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = a.id - b.id;
      }
      return cmp * dir;
    });

    return filtered;
  }, [collator, query, rows, sortCol, sortDir]);

  const totals = useMemo(() => {
    let taxPaid = 0n;
    let fee = 0n;
    for (const r of visibleRows) {
      taxPaid += parseStrictBigInt(r.amount_minor) ?? 0n;
      fee += parseStrictBigInt(r.processor_fee_minor) ?? 0n;
    }
    return {
      taxPaidMinor: taxPaid.toString(),
      feeMinor: fee.toString(),
      totalChargedMinor: (taxPaid + fee).toString(),
    };
  }, [visibleRows]);

  const buildTsv = useCallback(
    () => {
      const keep = TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-date"),
          t("sheet-col-installment"),
          t("sheet-col-tax-paid"),
          t("sheet-col-processor-fee"),
          t("sheet-col-total-charged"),
          t("sheet-col-method-processor"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => [
          formatDate(row.paid_on),
          row.installment_label || t("tax-pay-installment-unlinked"),
          formatMoney(row.amount_minor, reportingCurrency, reportingScale),
          formatMoney(row.processor_fee_minor, reportingCurrency, reportingScale),
          formatMoney(paymentTotalChargedMinor(row), reportingCurrency, reportingScale),
          methodProcessorLabel(row) || dash,
          (row.notes ?? "").trim() || dash,
        ].filter((_, index) => keep[index])),
      };
    },
    [cols, dash, formatDate, formatMoney, reportingCurrency, reportingScale, t, visibleRows],
  );

  /** Visible columns before the first total column; the totals label spans them. */
  const taxPaidIndex = cols.visibleIds.indexOf("tax_paid");
  const feeIndex = cols.visibleIds.indexOf("fee");
  const totalChargedIndex = cols.visibleIds.indexOf("total_charged");
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["tax_paid", "fee", "total_charged"]);
  /** The trailing spacer covers every visible column after the last total. */
  const trailingStartIndex = Math.max(
    totalsLabelSpan,
    taxPaidIndex + 1,
    feeIndex + 1,
    totalChargedIndex + 1,
  );

  return (
    <div className="spreadsheet-section" data-testid="tax-payments-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="tax-payments-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="tax-payments">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "date":
                    return <SortableHeader key={colId} column="date" label={t("sheet-col-date")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "installment":
                    return <SortableHeader key={colId} column="installment" label={t("sheet-col-installment")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "tax_paid":
                    return <SortableHeader key={colId} column="tax_paid" label={t("sheet-col-tax-paid")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "fee":
                    return <SortableHeader key={colId} column="fee" label={t("sheet-col-processor-fee")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "total_charged":
                    return <SortableHeader key={colId} column="total_charged" label={t("sheet-col-total-charged")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "method":
                    return <SortableHeader key={colId} column="method" label={t("sheet-col-method-processor")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "conf_eft":
                    return <SortableHeader key={colId} column="conf_eft" label={t("sheet-col-conf-eft")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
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
                  <span>{rows.length === 0 && emptyMessage ? emptyMessage : t("sheet-empty")}</span>
                  {rows.length === 0 && emptyActionLabel && onEmptyAction && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="btn-sm"
                        data-testid="tax-sheet-clear-filter-btn"
                        onClick={onEmptyAction}
                      >
                        {emptyActionLabel}
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, rowIndex) => {
                const chargedMinor = paymentTotalChargedMinor(row);
                const feeMinorBigInt = parseStrictBigInt(row.processor_fee_minor) ?? 0n;
                const hasProcessorFee = feeMinorBigInt > 0n;
                const methodLabel = methodProcessorLabel(row);

                const buildMenuEntries = (): ContextMenuEntry[] => {
                  const entries: ContextMenuEntry[] = [];
                  if (onEditPayment) {
                    entries.push({
                      id: "edit",
                      requiresWrite: true,
                      label: t("ctx-edit"),
                      onSelect: () => onEditPayment(row),
                    });
                  }
                  entries.push({
                    id: "copy",
                    label: t("ctx-copy"),
                    onSelect: () => {
                      void copyPlainText(
                        maskAmounts
                          ? formatDate(row.paid_on)
                          : `${formatDate(row.paid_on)}: ${formatMoney(row.amount_minor, reportingCurrency, reportingScale)}`,
                      );
                    },
                  });
                  if (onDeletePayment) {
                    entries.push({ id: "div-del", kind: "divider" });
                    entries.push({
                      id: "delete",
                      requiresWrite: true,
                      label: t("ctx-delete"),
                      danger: true,
                      onSelect: () => onDeletePayment(row.id),
                    });
                  }
                  return entries;
                };

                const feeCell = onUpdatePaymentInline ? (
                  <InlineMoneyCell
                    valueMinor={row.processor_fee_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    ariaLabel={t("sheet-col-processor-fee")}
                    allowEmpty
                    maskAmounts={maskAmounts}
                    enterAdvancesRow={enterAdvancesRow}
                    sheetCol="fee"
                    rowIndex={rowIndex}
                    testId={`tax-sheet-fee-${row.id}`}
                    onSave={(next) => onUpdatePaymentInline(row, { processor_fee_minor: next ?? "0" })}
                  />
                ) : (
                  <MaskedMoneyValue
                    valueMinor={row.processor_fee_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                );

                return (
                  <tr
                    key={row.id}
                    className="spreadsheet-row"
                    data-testid={`tax-pay-sheet-row-${row.id}`}
                    data-search-record={`tax_payment:${row.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildMenuEntries())}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "date":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePaymentInline
                                  ? "spreadsheet-col-sticky spreadsheet-td--editable spreadsheet-cell-nowrap mono-num"
                                  : "spreadsheet-col-sticky spreadsheet-cell-nowrap mono-num"
                              }
                              data-copy-value={row.paid_on}
                            >
                              {onUpdatePaymentInline ? (
                                <InlineDateCell
                                  value={row.paid_on}
                                  ariaLabel={t("sheet-col-date")}
                                  allowEmpty={false}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="paid_on"
                                  rowIndex={rowIndex}
                                  testId={`tax-sheet-date-${row.id}`}
                                  onSave={(paid_on) => paid_on === null ? Promise.resolve(false) : onUpdatePaymentInline(row, { paid_on })}
                                />
                              ) : (
                                <LedgerWriteButton
                                  type="button"
                                  className="spreadsheet-link-btn mono-num"
                                  data-sheet-row-edit="true"
                                  disabled={!onEditPayment}
                                  title={t("ctx-edit")}
                                  onClick={() => onEditPayment?.(row)}
                                >
                                  {formatDate(row.paid_on)}
                                </LedgerWriteButton>
                              )}
                            </td>
                          );
                        case "installment":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePaymentInline && installmentOptions
                                  ? "spreadsheet-td--editable spreadsheet-cell-nowrap"
                                  : "spreadsheet-cell-nowrap"
                              }
                            >
                              {onUpdatePaymentInline && installmentOptions ? (
                                <InlineSelectCell
                                  value={row.installment_id?.toString() ?? ""}
                                  options={installmentOptions}
                                  ariaLabel={t("tax-pay-installment")}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="installment"
                                  rowIndex={rowIndex}
                                  testId={`tax-sheet-installment-${row.id}`}
                                  onSave={(id) => onUpdatePaymentInline(row, { installment_id: id ? Number(id) : null })}
                                />
                              ) : row.installment_label || t("tax-pay-installment-unlinked")}
                            </td>
                          );
                        case "tax_paid":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePaymentInline
                                  ? "spreadsheet-td--editable spreadsheet-td--num"
                                  : "spreadsheet-td--num"
                              }
                            >
                              {onUpdatePaymentInline ? (
                                <InlineMoneyCell
                                  valueMinor={row.amount_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  ariaLabel={t("sheet-col-tax-paid")}
                                  allowEmpty={false}
                                  maskAmounts={maskAmounts}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="amount"
                                  rowIndex={rowIndex}
                                  testId={`tax-sheet-amount-${row.id}`}
                                  onSave={(amount_minor) => amount_minor === null ? Promise.resolve(false) : onUpdatePaymentInline(row, { amount_minor })}
                                />
                              ) : (
                                <MaskedMoneyValue
                                  valueMinor={row.amount_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  maskAmounts={maskAmounts}
                                />
                              )}
                            </td>
                          );
                        case "fee":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePaymentInline
                                  ? "spreadsheet-td--editable spreadsheet-td--num"
                                  : "spreadsheet-td--num"
                              }
                            >
                              {hasProcessorFee && !maskAmounts ? (
                                <div
                                  className="badge badge--aging tax-fee-pill tax-fee-pill--compact"
                                  title={t("tax-fee-on-top-tooltip")}
                                  data-testid={`sheet-tax-fee-pill-${row.id}`}
                                >
                                  <span data-sheet-copy-ignore>+</span>
                                  {feeCell}
                                </div>
                              ) : feeCell}
                            </td>
                          );
                        case "total_charged":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={chargedMinor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "method":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePaymentInline && methodOptions
                                  ? "spreadsheet-td--editable spreadsheet-cell-truncate"
                                  : "spreadsheet-cell-truncate"
                              }
                              title={methodLabel || undefined}
                            >
                              {onUpdatePaymentInline && methodOptions ? (
                                <>
                                  <InlineSelectCell
                                    value={row.method_account_id?.toString() ?? ""}
                                    options={row.method_account_id != null && !methodOptions.some((option) =>
                                      option.value === String(row.method_account_id))
                                      ? [...methodOptions, {
                                        value: String(row.method_account_id),
                                        label: row.method_account_name || dash,
                                      }]
                                      : methodOptions}
                                    ariaLabel={t("tax-pay-method")}
                                    enterAdvancesRow={enterAdvancesRow}
                                    sheetCol="method"
                                    rowIndex={rowIndex}
                                    testId={`tax-sheet-method-${row.id}`}
                                    onSave={(id) => onUpdatePaymentInline(row, { method_account_id: id ? Number(id) : null })}
                                  />
                                  {row.processor_name && <span className="spreadsheet-muted">{row.processor_name}</span>}
                                </>
                              ) : methodLabel || <span className="spreadsheet-muted">{dash}</span>}
                            </td>
                          );
                        case "conf_eft":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap mono-num" data-masked={row.has_confirmation_number || row.has_eft_number ? "true" : undefined}>
                              {row.has_confirmation_number || row.has_eft_number ? (
                                <span className="spreadsheet-conf-eft-cell">
                                  {row.has_confirmation_number && (
                                    <TaxRefCopyPill
                                      hasConfirmationNumber={row.has_confirmation_number}
                                      paymentId={row.id}
                                      client={client}
                                      lockEpoch={lockEpoch}
                                      onLockedError={onLockedError}
                                      compact
                                      testId={`sheet-tax-copy-ref-${row.id}`}
                                    />
                                  )}
                                  {row.has_eft_number && (
                                    <TaxRefCopyPill
                                      field="eft_number"
                                      hasConfirmationNumber={row.has_eft_number}
                                      paymentId={row.id}
                                      client={client}
                                      lockEpoch={lockEpoch}
                                      onLockedError={onLockedError}
                                      compact
                                      testId={`sheet-tax-copy-eft-${row.id}`}
                                    />
                                  )}
                                </span>
                              ) : (
                                <span className="spreadsheet-muted">{dash}</span>
                              )}
                            </td>
                          );
                        case "notes":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePaymentInline
                                  ? "spreadsheet-td--editable spreadsheet-cell-truncate"
                                  : "spreadsheet-cell-truncate"
                              }
                              title={row.notes ?? undefined}
                            >
                              {onUpdatePaymentInline ? (
                                <InlineNotesCell
                                  value={row.notes}
                                  ariaLabel={t("sheet-col-notes")}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="notes"
                                  rowIndex={rowIndex}
                                  testId={`tax-sheet-notes-${row.id}`}
                                  onSave={(notes) => onUpdatePaymentInline(row, { notes })}
                                />
                              ) : row.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                            </td>
                          );
                        case "actions":
                          return (
                            <td key={colId} className="spreadsheet-td--actions">
                              <div className="spreadsheet-action-group">
                                {onEditPayment && (
                                  <LedgerWriteButton
                                    type="button"
                                    className="spreadsheet-action-btn"
                                    data-sheet-row-edit="true"
                                    data-testid={`tax-sheet-edit-${row.id}`}
                                    onClick={() => onEditPayment(row)}
                                  >
                                    {t("ctx-edit")}
                                  </LedgerWriteButton>
                                )}
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                  aria-label={`${formatDate(row.paid_on)} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  title={t("sheet-more-actions")}
                                  data-testid={`tax-sheet-more-${row.id}`}
                                  onClick={(e) => openMenuAtElement(e.currentTarget, buildMenuEntries())}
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
            <tfoot className="spreadsheet-tfoot" data-testid="tax-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="tax-pay-sheet-totals">
                {cols.visibleIds.map((colId, index) => {
                  // The label cell spans the visible columns before the first total.
                  if (index < totalsLabelSpan) {
                    return index === 0 ? (
                      <td
                        key={colId}
                        className="spreadsheet-col-sticky"
                        colSpan={totalsLabelSpan}
                      >
                        <strong>{t("sheet-total-payments", { count: visibleRows.length })}</strong>
                      </td>
                    ) : null;
                  }
                  if (colId === "tax_paid") {
                    return (
                      <td
                        key={colId}
                        className="spreadsheet-td--num mono-num"
                        data-testid="tax-sheet-total-credited"
                      >
                        <MaskedMoneyValue
                          valueMinor={totals.taxPaidMinor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      </td>
                    );
                  }
                  if (colId === "fee") {
                    return (
                      <td
                        key={colId}
                        className="spreadsheet-td--num mono-num"
                        data-testid="tax-sheet-total-fees"
                      >
                        <MaskedMoneyValue
                          valueMinor={totals.feeMinor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      </td>
                    );
                  }
                  if (colId === "total_charged") {
                    return (
                      <td
                        key={colId}
                        className="spreadsheet-td--num mono-num"
                        data-testid="tax-sheet-total-outlay"
                      >
                        <MaskedMoneyValue
                          valueMinor={totals.totalChargedMinor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      </td>
                    );
                  }
                  // The trailing spacer covers every visible column after the last total.
                  if (index === trailingStartIndex) {
                    return (
                      <td
                        key={colId}
                        colSpan={Math.max(1, cols.visibleCount - trailingStartIndex)}
                      />
                    );
                  }
                  return index > trailingStartIndex ? null : <td key={colId} />;
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
