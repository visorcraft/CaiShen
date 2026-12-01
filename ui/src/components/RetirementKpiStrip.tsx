// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type {
  AccountRowDto,
  MinorUnitsString,
  RetirementEducationRowDto,
} from "@/ipc/types";
import { formatSharePercent } from "./spreadsheet/SpreadsheetPrimitives";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import {
  classifyRetirementSubtype,
  classifyRetirementTaxTreatment,
  type RetirementTaxTreatment,
} from "./retirementTaxonomy";
import { MaskedPercentValue, MaskedValue } from "./MaskedValue";

export type RetirementTaxBucket = RetirementTaxTreatment;
export { classifyRetirementSubtype };

export interface RetirementKpiMetrics {
  /** Exact BigInt sum of known retirement balances in reportingCurrency (null when none known). */
  totalRetirementMinor: MinorUnitsString | null;
  /** Exact BigInt sum of positive known balances used as denominator for bucket shares. */
  positiveTotalMinor: MinorUnitsString;
  totalCount: number;
  totalExcludedCount: number;
  unknownCount: number;
  missingQuoteCount: number;

  taxDeferredMinor: MinorUnitsString | null;
  taxDeferredCount: number;
  taxDeferredExcludedCount: number;
  taxDeferredShareBps: number | null;

  taxFreeMinor: MinorUnitsString | null;
  taxFreeCount: number;
  taxFreeExcludedCount: number;
  taxFreeShareBps: number | null;

  hsaOtherMinor: MinorUnitsString | null;
  hsaOtherCount: number;
  hsaOtherExcludedCount: number;
  hsaOtherShareBps: number | null;
}

function exactShareBps(partPositive: bigint, positiveTotal: bigint): number {
  if (positiveTotal <= 0n || partPositive <= 0n) {
    return 0;
  }
  return Number((partPositive * 10000n + positiveTotal / 2n) / positiveTotal);
}

function extractAccount(item: RetirementEducationRowDto | AccountRowDto): AccountRowDto {
  return "account" in item ? item.account : item;
}

/**
 * Computes exact BigInt KPI summary metrics across visible retirement accounts.
 * - Unknown balances (`balance_minor === null`) and missing-FX foreign-currency
 *   accounts are strictly excluded (NEVER treated as 0).
 * - Share basis points only use positive known balances so negative balances
 *   never corrupt subtype percentages.
 */
export function computeRetirementKpiMetrics(
  accounts: readonly (RetirementEducationRowDto | AccountRowDto)[],
  reportingCurrency: string,
  _reportingScale?: number,
): RetirementKpiMetrics {
  let totalSum = 0n;
  let positiveTotal = 0n;
  let totalCount = 0;
  let totalExcludedCount = 0;
  let unknownCount = 0;
  let missingQuoteCount = 0;

  let taxDeferredSum = 0n;
  let taxDeferredPositive = 0n;
  let taxDeferredCount = 0;
  let taxDeferredExcludedCount = 0;

  let taxFreeSum = 0n;
  let taxFreePositive = 0n;
  let taxFreeCount = 0;
  let taxFreeExcludedCount = 0;

  let hsaOtherSum = 0n;
  let hsaOtherPositive = 0n;
  let hsaOtherCount = 0;
  let hsaOtherExcludedCount = 0;

  for (const item of accounts) {
    const acc = extractAccount(item);
    const bucket = classifyRetirementTaxTreatment(item);
    const reportingBalStr = reportingAmountForAccount(acc, reportingCurrency);
    const reportingBal = reportingBalStr !== null ? parseStrictBigInt(reportingBalStr) : null;

    if (reportingBal !== null) {
      totalSum += reportingBal;
      totalCount += 1;
      const positivePart = reportingBal > 0n ? reportingBal : 0n;
      positiveTotal += positivePart;

      if (bucket === "tax_deferred") {
        taxDeferredSum += reportingBal;
        taxDeferredPositive += positivePart;
        taxDeferredCount += 1;
      } else if (bucket === "tax_free") {
        taxFreeSum += reportingBal;
        taxFreePositive += positivePart;
        taxFreeCount += 1;
      } else {
        hsaOtherSum += reportingBal;
        hsaOtherPositive += positivePart;
        hsaOtherCount += 1;
      }
    } else {
      totalExcludedCount += 1;
      if (acc.balance_minor == null) {
        unknownCount += 1;
      } else {
        missingQuoteCount += 1;
      }

      if (bucket === "tax_deferred") {
        taxDeferredExcludedCount += 1;
      } else if (bucket === "tax_free") {
        taxFreeExcludedCount += 1;
      } else {
        hsaOtherExcludedCount += 1;
      }
    }
  }

  const taxDeferredShareBps =
    positiveTotal > 0n && taxDeferredCount > 0
      ? exactShareBps(taxDeferredPositive, positiveTotal)
      : null;
  const taxFreeShareBps =
    positiveTotal > 0n && taxFreeCount > 0
      ? exactShareBps(taxFreePositive, positiveTotal)
      : null;
  const hsaOtherShareBps =
    positiveTotal > 0n && hsaOtherCount > 0
      ? exactShareBps(hsaOtherPositive, positiveTotal)
      : null;

  return {
    totalRetirementMinor: totalCount > 0 ? totalSum.toString() : null,
    positiveTotalMinor: positiveTotal.toString(),
    totalCount,
    totalExcludedCount,
    unknownCount,
    missingQuoteCount,
    taxDeferredMinor: taxDeferredCount > 0 ? taxDeferredSum.toString() : null,
    taxDeferredCount,
    taxDeferredExcludedCount,
    taxDeferredShareBps,
    taxFreeMinor: taxFreeCount > 0 ? taxFreeSum.toString() : null,
    taxFreeCount,
    taxFreeExcludedCount,
    taxFreeShareBps,
    hsaOtherMinor: hsaOtherCount > 0 ? hsaOtherSum.toString() : null,
    hsaOtherCount,
    hsaOtherExcludedCount,
    hsaOtherShareBps,
  };
}

export interface RetirementKpiStripProps {
  rows: readonly (RetirementEducationRowDto | AccountRowDto)[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const RetirementKpiStrip = memo(function RetirementKpiStrip({
  rows,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: RetirementKpiStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(
    () => computeRetirementKpiMetrics(rows, reportingCurrency, reportingScale),
    [reportingCurrency, reportingScale, rows],
  );

  const formattedTotal =
    metrics.totalRetirementMinor !== null
      ? formatMoney(metrics.totalRetirementMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedTaxDeferred =
    metrics.taxDeferredMinor !== null
      ? formatMoney(metrics.taxDeferredMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedTaxFree =
    metrics.taxFreeMinor !== null
      ? formatMoney(metrics.taxFreeMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedHsaOther =
    metrics.hsaOtherMinor !== null
      ? formatMoney(metrics.hsaOtherMinor, reportingCurrency, reportingScale)
      : dash;

  const shareBadgeClass = maskAmounts
    ? "kpi-tone-badge mono-num"
    : "kpi-tone-badge kpi-tone-badge--info mono-num";

  return (
    <section
      className="kpi-strip ret-kpi-strip"
      aria-label={t("ret-kpi-aria")}
      data-testid="ret-kpi-strip"
    >
      <div className="kpi-card" data-testid="ret-kpi-total">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ret-kpi-total")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedTotal}
          masked={maskAmounts && metrics.totalRetirementMinor !== null}
          className="kpi-card-value mono-num"
          testId="ret-kpi-total-value"
        />
        <div className="kpi-card-sub">
          <span>{t("ret-kpi-accounts-counted", { count: metrics.totalCount })}</span>
          {metrics.totalExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="ret-kpi-total-excluded">
              {t("ret-kpi-excluded", { count: metrics.totalExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="ret-kpi-tax-deferred">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ret-kpi-tax-deferred")}</span>
          {metrics.taxDeferredShareBps !== null && (
            <MaskedPercentValue
              value={formatSharePercent(metrics.taxDeferredShareBps, dash)}
              maskAmounts={maskAmounts}
              className={shareBadgeClass}
              testId="ret-kpi-tax-deferred-share"
            />
          )}
        </div>
        <MaskedValue
          as="div"
          value={formattedTaxDeferred}
          masked={maskAmounts && metrics.taxDeferredMinor !== null}
          className="kpi-card-value mono-num"
          testId="ret-kpi-tax-deferred-value"
        />
        <div className="kpi-card-sub">
          <span>{t("ret-kpi-accounts-counted", { count: metrics.taxDeferredCount })}</span>
          {metrics.taxDeferredExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="ret-kpi-tax-deferred-excluded">
              {t("ret-kpi-excluded", { count: metrics.taxDeferredExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="ret-kpi-tax-free">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ret-kpi-tax-free")}</span>
          {metrics.taxFreeShareBps !== null && (
            <MaskedPercentValue
              value={formatSharePercent(metrics.taxFreeShareBps, dash)}
              maskAmounts={maskAmounts}
              className={shareBadgeClass}
              testId="ret-kpi-tax-free-share"
            />
          )}
        </div>
        <MaskedValue
          as="div"
          value={formattedTaxFree}
          masked={maskAmounts && metrics.taxFreeMinor !== null}
          className="kpi-card-value mono-num"
          testId="ret-kpi-tax-free-value"
        />
        <div className="kpi-card-sub">
          <span>{t("ret-kpi-accounts-counted", { count: metrics.taxFreeCount })}</span>
          {metrics.taxFreeExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="ret-kpi-tax-free-excluded">
              {t("ret-kpi-excluded", { count: metrics.taxFreeExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="ret-kpi-hsa-other">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ret-kpi-hsa-other")}</span>
          {metrics.hsaOtherShareBps !== null && (
            <MaskedPercentValue
              value={formatSharePercent(metrics.hsaOtherShareBps, dash)}
              maskAmounts={maskAmounts}
              className={shareBadgeClass}
              testId="ret-kpi-hsa-other-share"
            />
          )}
        </div>
        <MaskedValue
          as="div"
          value={formattedHsaOther}
          masked={maskAmounts && metrics.hsaOtherMinor !== null}
          className="kpi-card-value mono-num"
          testId="ret-kpi-hsa-other-value"
        />
        <div className="kpi-card-sub">
          <span>{t("ret-kpi-accounts-counted", { count: metrics.hsaOtherCount })}</span>
          {metrics.hsaOtherExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="ret-kpi-hsa-other-excluded">
              {t("ret-kpi-excluded", { count: metrics.hsaOtherExcludedCount })}
            </span>
          )}
        </div>
      </div>
    </section>
  );
});
