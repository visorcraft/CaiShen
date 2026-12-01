// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatInteger,
  formatUtilizationFromMinorUnits,
  parseStrictBigInt,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CardRowDto, MinorUnitsString, SignupBonusViewDto } from "@/ipc/types";
import { classifyAnnualFeeCountdown } from "./AnnualFeeCountdownPill";
import { isClosedOnDate } from "./StatusFilterBar";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import { MaskedPercentValue, MaskedValue } from "./MaskedValue";

export type UtilizationTone = "fresh" | "info" | "aging" | "stale" | "unknown";

export interface AnnualFeeSummaryMetrics {
  /** Exact BigInt sum of annual fees across visible open cards in `currency` (null when no open cards). */
  totalMinor: MinorUnitsString | null;
  /** Currency code used for `totalMinor` (book base currency, or the sole fee currency if single-currency). */
  currency: string;
  /** Currency scale corresponding to `currency`. */
  scale: number;
  /** Number of visible open cards with a positive annual fee included in `totalMinor`. */
  feeCardCount: number;
  /** Number of visible open cards with a positive annual fee in a different currency excluded from `totalMinor`. */
  excludedCurrencyCount: number;
  /** Number of visible open cards whose annual fee renewal is due within 30 days (including overdue). */
  dueWithin30Count: number;
  /** Number of visible open cards whose annual fee renewal date is already overdue (< 0 days). */
  overdueCount: number;
}

export interface CreditCardsKpiMetrics {
  /** Exact BigInt sum of known card balances in reportingCurrency (null when none known). */
  totalDebtMinor: MinorUnitsString | null;
  debtCount: number;
  debtExcludedCount: number;
  /** Exact BigInt sum of known credit limits in reportingCurrency (null when none known). */
  totalLimitMinor: MinorUnitsString | null;
  limitCount: number;
  limitExcludedCount: number;
  /** Exact BigInt numerator & denominator for cards with BOTH known balance and positive limit. */
  utilDebtMinor: MinorUnitsString | null;
  utilLimitMinor: MinorUnitsString | null;
  /** Exact utilization in basis points (10000n = 100.00%), or null when utilLimit <= 0. */
  utilBps: bigint | null;
  utilTone: UtilizationTone;
  utilCount: number;
  utilExcludedCount: number;
  /** Count of active / in-progress sign-up bonuses across visible cards. */
  activeSubCount: number;
  /** Exact BigInt annual-fee summary across visible open cards. */
  annualFees: AnnualFeeSummaryMetrics;
}

/**
 * Sums annual fees across visible open credit cards using exact BigInt arithmetic.
 * - Closed cards are excluded (closed cards do not incur upcoming annual fees).
 * - Missing or zero fees are treated as no-fee cards (not excluded errors).
 * - If all fee-bearing open cards share a single currency, sums in that currency;
 *   otherwise sums cards matching `reportingCurrency` and counts other-currency
 *   fee-bearing cards in `excludedCurrencyCount`.
 */
export function computeAnnualFeeSummary(
  rows: readonly CardRowDto[],
  reportingCurrency: string,
  reportingScale?: number,
  today?: string | null,
): AnnualFeeSummaryMetrics {
  const repUpper = reportingCurrency.trim().toUpperCase();
  const repScale = reportingScale ?? defaultCurrencyScale(repUpper);

  const openRows = rows.filter((row) =>
    today ? !isClosedOnDate(row.account.closed_on, today) : !row.account.closed_on,
  );

  let dueWithin30Count = 0;
  let overdueCount = 0;
  const feeEntries: { fee: bigint; currency: string; scale: number }[] = [];
  const feeCurrencies = new Set<string>();

  for (const row of openRows) {
    const acc = row.account;
    const rawFee = acc.annual_fee_minor != null ? parseStrictBigInt(acc.annual_fee_minor) : null;
    if (rawFee !== null && rawFee > 0n) {
      const code = acc.currency.trim().toUpperCase();
      const scale = acc.currency_scale ?? defaultCurrencyScale(code);
      feeEntries.push({ fee: rawFee, currency: code, scale });
      feeCurrencies.add(code);
    }

    if (today && row.annual_fee_due_on && (rawFee === null || rawFee > 0n)) {
      const cls = classifyAnnualFeeCountdown(row.annual_fee_due_on, today);
      if (cls) {
        if (cls.status === "overdue") {
          overdueCount += 1;
          dueWithin30Count += 1;
        } else if (cls.status === "today" || cls.status === "soon") {
          dueWithin30Count += 1;
        }
      }
    }
  }

  if (openRows.length === 0) {
    return {
      totalMinor: null,
      currency: repUpper,
      scale: repScale,
      feeCardCount: 0,
      excludedCurrencyCount: 0,
      dueWithin30Count: 0,
      overdueCount: 0,
    };
  }

  const singleFeeCurrency = feeCurrencies.size === 1 ? [...feeCurrencies][0] : null;
  const targetCurrency = singleFeeCurrency ?? repUpper;
  let targetScale = repScale;
  if (singleFeeCurrency) {
    const firstMatch = feeEntries.find((e) => e.currency === singleFeeCurrency);
    if (firstMatch) {
      targetScale = firstMatch.scale;
    }
  }

  let total = 0n;
  let feeCardCount = 0;
  let excludedCurrencyCount = 0;

  for (const entry of feeEntries) {
    if (entry.currency === targetCurrency) {
      total += entry.fee;
      feeCardCount += 1;
    } else {
      excludedCurrencyCount += 1;
    }
  }

  return {
    totalMinor: total.toString(),
    currency: targetCurrency,
    scale: targetScale,
    feeCardCount,
    excludedCurrencyCount,
    dueWithin30Count,
    overdueCount,
  };
}

export function classifyUtilizationTone(utilBps: bigint | null): UtilizationTone {
  if (utilBps === null) {
    return "unknown";
  }
  if (utilBps < 1000n) {
    return "fresh";
  }
  if (utilBps <= 3000n) {
    return "info";
  }
  if (utilBps <= 7000n) {
    return "aging";
  }
  return "stale";
}

/**
 * Computes exact BigInt KPI summary metrics across visible credit cards.
 * - Unknown balances are strictly excluded (NEVER treated as 0).
 * - Utilization is computed only across cards in `reportingCurrency` that have
 *   BOTH a known balance and a positive credit limit.
 */
export function computeCreditCardsKpiMetrics(
  rows: readonly CardRowDto[],
  signupBonuses: readonly SignupBonusViewDto[],
  reportingCurrency: string,
  today?: string | null,
  reportingScale?: number,
): CreditCardsKpiMetrics {
  const repUpper = reportingCurrency.trim().toUpperCase();
  const visibleAccountIds = new Set<number>();

  let debtSum = 0n;
  let debtCount = 0;
  let debtExcludedCount = 0;

  let limitSum = 0n;
  let limitCount = 0;
  let limitExcludedCount = 0;

  let utilDebtSum = 0n;
  let utilLimitSum = 0n;
  let utilCount = 0;
  let utilExcludedCount = 0;

  for (const row of rows) {
    const acc = row.account;
    visibleAccountIds.add(acc.id);
    const sameCurrency = acc.currency.trim().toUpperCase() === repUpper;

    // Total Debt in reporting currency (uses converted_balance_minor or same-currency balance_minor).
    const reportingBalStr = reportingAmountForAccount(acc, reportingCurrency);
    const reportingBal = reportingBalStr !== null ? parseStrictBigInt(reportingBalStr) : null;
    if (reportingBal !== null) {
      debtSum += reportingBal;
      debtCount += 1;
    } else {
      debtExcludedCount += 1;
    }

    // Total Credit Limit in reporting currency (credit_limit_minor is in account currency).
    const rawLimit =
      sameCurrency && acc.credit_limit_minor != null
        ? parseStrictBigInt(acc.credit_limit_minor)
        : null;
    if (rawLimit !== null) {
      limitSum += rawLimit;
      limitCount += 1;
    } else {
      limitExcludedCount += 1;
    }

    // Aggregate Utilization across cards in reporting currency with BOTH known balance & positive limit.
    const rawBal =
      sameCurrency && acc.balance_minor != null ? parseStrictBigInt(acc.balance_minor) : null;
    if (rawBal !== null && rawLimit !== null && rawLimit > 0n) {
      utilDebtSum += rawBal;
      utilLimitSum += rawLimit;
      utilCount += 1;
    } else {
      utilExcludedCount += 1;
    }
  }

  let utilBps: bigint | null = null;
  if (utilLimitSum > 0n) {
    const negative = utilDebtSum < 0n;
    const absDebt = negative ? -utilDebtSum : utilDebtSum;
    const absBps = (absDebt * 10000n * 2n + utilLimitSum) / (utilLimitSum * 2n);
    utilBps = negative && absBps > 0n ? -absBps : absBps;
  }

  // Count active SUBs across visible cards (new SignupBonusViewDto records + legacy fallback).
  const accountsWithModernSubs = new Set<number>();
  let activeSubCount = 0;
  for (const bonus of signupBonuses) {
    if (!visibleAccountIds.has(bonus.account_id)) {
      continue;
    }
    accountsWithModernSubs.add(bonus.account_id);
    if (bonus.status === "active") {
      activeSubCount += 1;
    }
  }
  for (const row of rows) {
    if (accountsWithModernSubs.has(row.account.id)) {
      continue;
    }
    if ((row.signup_bonus_status || "").toLowerCase() === "in_progress") {
      activeSubCount += 1;
    }
  }

  const annualFees = computeAnnualFeeSummary(rows, reportingCurrency, reportingScale, today);

  return {
    totalDebtMinor: debtCount > 0 ? debtSum.toString() : null,
    debtCount,
    debtExcludedCount,
    totalLimitMinor: limitCount > 0 ? limitSum.toString() : null,
    limitCount,
    limitExcludedCount,
    utilDebtMinor: utilLimitSum > 0n ? utilDebtSum.toString() : null,
    utilLimitMinor: utilLimitSum > 0n ? utilLimitSum.toString() : null,
    utilBps,
    utilTone: classifyUtilizationTone(utilBps),
    utilCount,
    utilExcludedCount,
    activeSubCount,
    annualFees,
  };
}

const UTIL_TONE_LABEL_KEY: Record<Exclude<UtilizationTone, "unknown">, StaticMessageId> = {
  fresh: "cards-kpi-util-low",
  info: "cards-kpi-util-moderate",
  aging: "cards-kpi-util-elevated",
  stale: "cards-kpi-util-high",
};

export interface CreditCardsKpiStripProps {
  rows: readonly CardRowDto[];
  signupBonuses: readonly SignupBonusViewDto[];
  reportingCurrency: string;
  reportingScale: number;
  today?: string;
  maskAmounts?: boolean;
}

export const CreditCardsKpiStrip = memo(function CreditCardsKpiStrip({
  rows,
  signupBonuses,
  reportingCurrency,
  reportingScale,
  today,
  maskAmounts = false,
}: CreditCardsKpiStripProps) {
  const { locale, t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(
    () =>
      computeCreditCardsKpiMetrics(
        rows,
        signupBonuses,
        reportingCurrency,
        today,
        reportingScale,
      ),
    [reportingCurrency, reportingScale, rows, signupBonuses, today],
  );

  const formattedDebt =
    metrics.totalDebtMinor !== null
      ? formatMoney(metrics.totalDebtMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedLimit =
    metrics.totalLimitMinor !== null
      ? formatMoney(metrics.totalLimitMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedUtil =
    metrics.utilDebtMinor !== null && metrics.utilLimitMinor !== null
      ? formatUtilizationFromMinorUnits(metrics.utilDebtMinor, metrics.utilLimitMinor, locale, dash)
      : dash;
  const formattedAnnualFees =
    metrics.annualFees.totalMinor !== null
      ? formatMoney(
          metrics.annualFees.totalMinor,
          metrics.annualFees.currency,
          metrics.annualFees.scale,
        )
      : dash;

  const utilToneClass =
    !maskAmounts && metrics.utilTone !== "unknown"
      ? `kpi-card kpi-card--${metrics.utilTone}`
      : "kpi-card";
  const utilToneLabel =
    !maskAmounts && metrics.utilTone !== "unknown" ? t(UTIL_TONE_LABEL_KEY[metrics.utilTone]) : null;
  const afTone = maskAmounts
    ? null
    : metrics.annualFees.overdueCount > 0
      ? "stale"
      : metrics.annualFees.dueWithin30Count > 0
        ? "aging"
        : null;
  const afCardClass = afTone ? `kpi-card kpi-card--${afTone}` : "kpi-card";

  return (
    <section
      className="kpi-strip cards-kpi-strip"
      aria-label={t("cards-kpi-aria")}
      data-testid="cards-kpi-strip"
    >
      <div className="kpi-card" data-testid="cards-kpi-debt">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("cards-kpi-debt")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedDebt}
          masked={maskAmounts && metrics.totalDebtMinor !== null}
          className="kpi-card-value mono-num"
          testId="cards-kpi-debt-value"
        />
        <div className="kpi-card-sub">
          <span>{t("cards-kpi-cards-counted", { count: metrics.debtCount })}</span>
          {metrics.debtExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="cards-kpi-debt-excluded">
              {t("cards-kpi-unknown-excluded", { count: metrics.debtExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="cards-kpi-limit">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("cards-kpi-limit")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedLimit}
          masked={maskAmounts && metrics.totalLimitMinor !== null}
          className="kpi-card-value mono-num"
          testId="cards-kpi-limit-value"
        />
        <div className="kpi-card-sub">
          <span>{t("cards-kpi-cards-counted", { count: metrics.limitCount })}</span>
          {metrics.limitExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="cards-kpi-limit-excluded">
              {t("cards-kpi-unknown-excluded", { count: metrics.limitExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div
        className={utilToneClass}
        data-testid="cards-kpi-utilization"
        data-util-tone={maskAmounts ? "masked" : metrics.utilTone}
      >
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("cards-kpi-utilization")}</span>
          {utilToneLabel && (
            <span
              className={`kpi-tone-badge kpi-tone-badge--${metrics.utilTone}`}
              data-testid="cards-kpi-utilization-tone"
            >
              {utilToneLabel}
            </span>
          )}
        </div>
        <MaskedPercentValue
          as="div"
          value={formattedUtil}
          maskAmounts={maskAmounts && metrics.utilDebtMinor !== null && metrics.utilLimitMinor !== null}
          className="kpi-card-value"
          testId="cards-kpi-utilization-value"
        />
        <div className="kpi-card-sub">
          <span>{t("cards-kpi-cards-counted", { count: metrics.utilCount })}</span>
          {metrics.utilExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="cards-kpi-utilization-excluded">
              {t("cards-kpi-unknown-excluded", { count: metrics.utilExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div
        className={metrics.activeSubCount > 0 ? "kpi-card kpi-card--info" : "kpi-card"}
        data-testid="cards-kpi-active-subs"
      >
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("cards-kpi-active-subs")}</span>
        </div>
        <div className="kpi-card-value mono-num" data-testid="cards-kpi-active-subs-value">
          {formatInteger(locale, metrics.activeSubCount)}
        </div>
        <div className="kpi-card-sub">
          <span>
            {metrics.activeSubCount > 0
              ? t("cards-kpi-subs-in-flight")
              : t("cards-kpi-none")}
          </span>
        </div>
      </div>

      <div
        className={afCardClass}
        data-testid="cards-kpi-annual-fees"
        data-af-tone={afTone ?? "normal"}
      >
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("cards-kpi-annual-fees")}</span>
          {metrics.annualFees.dueWithin30Count > 0 && afTone && (
            <span
              className={`kpi-tone-badge kpi-tone-badge--${afTone}`}
              data-testid="cards-kpi-annual-fees-due"
            >
              {t("cards-kpi-af-due-soon", { count: metrics.annualFees.dueWithin30Count })}
            </span>
          )}
        </div>
        <MaskedValue
          as="div"
          value={formattedAnnualFees}
          masked={maskAmounts && metrics.annualFees.totalMinor !== null}
          className="kpi-card-value mono-num"
          testId="cards-kpi-annual-fees-value"
        />
        <div className="kpi-card-sub">
          <span data-testid="cards-kpi-annual-fees-count">
            {metrics.annualFees.feeCardCount > 0
              ? t("cards-kpi-af-cards-with-fee", { count: metrics.annualFees.feeCardCount })
              : t("cards-kpi-none")}
          </span>
          {metrics.annualFees.excludedCurrencyCount > 0 && (
            <span className="kpi-card-excluded" data-testid="cards-kpi-annual-fees-excluded">
              {t("cards-kpi-unknown-excluded", { count: metrics.annualFees.excludedCurrencyCount })}
            </span>
          )}
        </div>
      </div>
    </section>
  );
});
