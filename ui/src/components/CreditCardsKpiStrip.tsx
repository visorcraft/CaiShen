// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  formatInteger,
  formatUtilizationFromMinorUnits,
  parseStrictBigInt,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CardRowDto, MinorUnitsString, SignupBonusViewDto } from "@/ipc/types";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";

export type UtilizationTone = "fresh" | "info" | "aging" | "stale" | "unknown";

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
  maskAmounts?: boolean;
}

export const CreditCardsKpiStrip = memo(function CreditCardsKpiStrip({
  rows,
  signupBonuses,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: CreditCardsKpiStripProps) {
  const { locale, t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(
    () => computeCreditCardsKpiMetrics(rows, signupBonuses, reportingCurrency),
    [reportingCurrency, rows, signupBonuses],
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

  const valueMoneyClass = maskAmounts
    ? "kpi-card-value mono-num amount-masked"
    : "kpi-card-value mono-num";
  const utilToneClass =
    metrics.utilTone !== "unknown" ? `kpi-card kpi-card--${metrics.utilTone}` : "kpi-card";
  const utilToneLabel =
    metrics.utilTone !== "unknown" ? t(UTIL_TONE_LABEL_KEY[metrics.utilTone]) : null;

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
        <div className={valueMoneyClass} data-testid="cards-kpi-debt-value">
          {formattedDebt}
        </div>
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
        <div className={valueMoneyClass} data-testid="cards-kpi-limit-value">
          {formattedLimit}
        </div>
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
        data-util-tone={metrics.utilTone}
      >
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("cards-kpi-utilization")}</span>
          {utilToneLabel && (
            <span
              className={
                maskAmounts
                  ? `kpi-tone-badge kpi-tone-badge--${metrics.utilTone} amount-masked`
                  : `kpi-tone-badge kpi-tone-badge--${metrics.utilTone}`
              }
              data-testid="cards-kpi-utilization-tone"
            >
              {utilToneLabel}
            </span>
          )}
        </div>
        <div className={valueMoneyClass} data-testid="cards-kpi-utilization-value">
          {formattedUtil}
        </div>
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
    </section>
  );
});
