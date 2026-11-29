import { memo, useCallback, useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator, parseStrictBigInt } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type { MinorUnitsString, TaxPaymentDto } from "@/ipc/types";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "../ContextMenu";
import { TaxRefCopyPill } from "../TaxRefCopyPill";
import {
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
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  client?: CaiShenClient;
  lockEpoch?: number;
  onLockedError?: () => void;
  onEditPayment?: (payment: TaxPaymentDto) => void;
  onDeletePayment?: (id: number) => void | Promise<void>;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
}

export const TaxPaymentsSpreadsheet = memo(function TaxPaymentsSpreadsheet({
  rows,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  client,
  lockEpoch = 0,
  onLockedError,
  onEditPayment,
  onDeletePayment,
  emptyMessage,
  emptyActionLabel,
  onEmptyAction,
}: TaxPaymentsSpreadsheetProps) {
  const { locale, t, formatDate, formatMoney } = useI18n();
  const { openContextMenu } = useContextMenu();
  const [query, setQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<TaxPaySortCol>("date", "desc");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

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
    () => ({
      headers: [
        t("sheet-col-date"),
        t("sheet-col-installment"),
        t("sheet-col-tax-paid"),
        t("sheet-col-processor-fee"),
        t("sheet-col-total-charged"),
        t("sheet-col-method-processor"),
        t("sheet-col-notes"),
      ],
      rows: visibleRows.map((row) => [
        formatDate(row.paid_on),
        row.installment_label || t("tax-pay-installment-unlinked"),
        formatMoney(row.amount_minor, reportingCurrency, reportingScale),
        formatMoney(row.processor_fee_minor, reportingCurrency, reportingScale),
        formatMoney(paymentTotalChargedMinor(row), reportingCurrency, reportingScale),
        methodProcessorLabel(row) || dash,
        (row.notes ?? "").trim() || dash,
      ]),
    }),
    [dash, formatDate, formatMoney, reportingCurrency, reportingScale, t, visibleRows],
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
      />
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="tax-payments">
          <thead>
            <tr>
              <SortableHeader column="date" label={t("sheet-col-date")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />
              <SortableHeader column="installment" label={t("sheet-col-installment")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="tax_paid" label={t("sheet-col-tax-paid")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="fee" label={t("sheet-col-processor-fee")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="total_charged" label={t("sheet-col-total-charged")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="method" label={t("sheet-col-method-processor")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="conf_eft" label={t("sheet-col-conf-eft")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="spreadsheet-empty-cell">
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
              visibleRows.map((row) => {
                const chargedMinor = paymentTotalChargedMinor(row);
                const feeMinorBigInt = parseStrictBigInt(row.processor_fee_minor) ?? 0n;
                const hasProcessorFee = feeMinorBigInt > 0n;
                const methodLabel = methodProcessorLabel(row);

                return (
                  <tr
                    key={row.id}
                    className="spreadsheet-row"
                    data-testid={`tax-pay-sheet-row-${row.id}`}
                    onContextMenu={(e) => {
                      const entries: ContextMenuEntry[] = [];
                      if (onEditPayment) {
                        entries.push({
                          id: "edit",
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
                          label: t("ctx-delete"),
                          danger: true,
                          onSelect: () => onDeletePayment(row.id),
                        });
                      }
                      openContextMenu(e, entries);
                    }}
                  >
                    <td className="spreadsheet-col-sticky spreadsheet-cell-nowrap mono-num">
                      <button
                        type="button"
                        className="spreadsheet-link-btn mono-num"
                        title={t("sheet-edit-row")}
                        onClick={() => onEditPayment?.(row)}
                      >
                        {formatDate(row.paid_on)}
                      </button>
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      {row.installment_label || t("tax-pay-installment-unlinked")}
                    </td>
                    <td className="spreadsheet-td--num">
                      <MaskedMoneyValue
                        valueMinor={row.amount_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                      />
                    </td>
                    <td className="spreadsheet-td--num">
                      {hasProcessorFee ? (
                        <span
                          className="badge badge--aging tax-fee-pill tax-fee-pill--compact"
                          title={t("tax-fee-on-top-tooltip")}
                          data-testid={`sheet-tax-fee-pill-${row.id}`}
                        >
                          <span>+</span>
                          <MaskedMoneyValue
                            valueMinor={row.processor_fee_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </span>
                      ) : (
                        <MaskedMoneyValue
                          valueMinor={row.processor_fee_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      )}
                    </td>
                    <td className="spreadsheet-td--num">
                      <MaskedMoneyValue
                        valueMinor={chargedMinor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                      />
                    </td>
                    <td className="spreadsheet-cell-truncate" title={methodLabel || undefined}>
                      {methodLabel || <span className="spreadsheet-muted">{dash}</span>}
                    </td>
                    <td className="spreadsheet-cell-nowrap mono-num">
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
                    <td className="spreadsheet-cell-truncate" title={row.notes ?? undefined}>
                      {row.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleRows.length > 0 && (
            <tfoot className="spreadsheet-tfoot" data-testid="tax-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="tax-pay-sheet-totals">
                <td className="spreadsheet-col-sticky" colSpan={2}>
                  <strong>{t("sheet-total-payments", { count: visibleRows.length })}</strong>
                </td>
                <td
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
                <td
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
                <td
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
                <td colSpan={3} />
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
