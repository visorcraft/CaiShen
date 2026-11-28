// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { BudgetViewDto } from "@/ipc/types";

export type BudgetCashflowSummaryInput = Pick<
  BudgetViewDto,
  "income_monthly_minor" | "bills_monthly_minor"
> &
  Partial<Pick<BudgetViewDto, "after_bills_monthly_minor">>;

export type SavingsRateTone = "fresh" | "info" | "stale" | "unknown";

export interface BudgetCashflowKpis {
  /** Exact BigInt monthly income in reporting minor units. */
  incomeMinor: bigint;
  /** Exact BigInt monthly bills & recurring outflow in reporting minor units. */
  outflowMinor: bigint;
  /** Exact BigInt monthly net cashflow (`incomeMinor - outflowMinor`). */
  surplusMinor: bigint;
  /** True when `surplusMinor < 0n`. */
  isDeficit: boolean;
  /**
   * Exact BigInt savings rate in basis points (`100n = 1.00%`), computed with
   * half-away-from-zero rounding when `incomeMinor > 0n`, or `null` when
   * `incomeMinor <= 0n`.
   */
  savingsRateBps: bigint | null;
  /** Semantic tone for the savings rate (`>= 20%` fresh, `0..20%` info, `< 0%` stale, no income unknown). */
  savingsRateTone: SavingsRateTone;
  reportingCurrency: string;
  reportingScale: number;
}

/**
 * Classifies savings rate basis points into semantic tones:
 * - `>= 2000n` (`>= 20.0%`): `fresh`
 * - `0n..1999n` (`0.0%..19.9%`): `info`
 * - `< 0n` (`< 0.0%`): `stale`
 * - `null` (no positive income): `unknown`
 */
export function classifySavingsRateTone(savingsRateBps: bigint | null): SavingsRateTone {
  if (savingsRateBps === null) {
    return "unknown";
  }
  if (savingsRateBps >= 2000n) {
    return "fresh";
  }
  if (savingsRateBps >= 0n) {
    return "info";
  }
  return "stale";
}

/**
 * Formats an exact BigInt basis-point savings rate into a 1-decimal percentage
 * string (e.g. `32.4%`, `-12.5%`, `0.0%`) with half-away-from-zero rounding.
 * Returns `dash` when `savingsRateBps` is `null`.
 */
export function formatSavingsRateBps(savingsRateBps: bigint | null, dash = "-"): string {
  if (savingsRateBps === null) {
    return dash;
  }
  const isNeg = savingsRateBps < 0n;
  const absBps = isNeg ? -savingsRateBps : savingsRateBps;
  const absTenths = (absBps + 5n) / 10n;
  const whole = absTenths / 10n;
  const frac = absTenths % 10n;
  const sign = isNeg && absTenths > 0n ? "-" : "";
  return `${sign}${whole.toString()}.${frac.toString()}%`;
}

/**
 * Computes exact BigInt monthly cashflow KPIs from a `BudgetViewDto` summary:
 * - `incomeMinor`: exact BigInt `income_monthly_minor`
 * - `outflowMinor`: exact BigInt `bills_monthly_minor`
 * - `surplusMinor`: exact BigInt `incomeMinor - outflowMinor`
 * - `savingsRateBps`: exact BigInt half-away-from-zero `((surplusMinor * 10000n) +/- half) / incomeMinor`
 *   when `incomeMinor > 0n`, else `null` (never divides by zero).
 */
export function computeBudgetCashflowKpis(
  summary: BudgetCashflowSummaryInput,
  reportingCurrency: string,
  reportingScale: number,
): BudgetCashflowKpis {
  const incomeMinor = parseStrictBigInt(summary.income_monthly_minor) ?? 0n;
  const outflowMinor = parseStrictBigInt(summary.bills_monthly_minor) ?? 0n;
  const surplusMinor = incomeMinor - outflowMinor;

  let savingsRateBps: bigint | null = null;
  if (incomeMinor > 0n) {
    const half = incomeMinor / 2n;
    const absSurplus = surplusMinor < 0n ? -surplusMinor : surplusMinor;
    const absBps = (absSurplus * 10000n + half) / incomeMinor;
    savingsRateBps = surplusMinor < 0n ? -absBps : absBps;
  }

  return {
    incomeMinor,
    outflowMinor,
    surplusMinor,
    isDeficit: surplusMinor < 0n,
    savingsRateBps,
    savingsRateTone: classifySavingsRateTone(savingsRateBps),
    reportingCurrency,
    reportingScale,
  };
}

export interface BudgetCashflowKpiStripProps {
  summary: BudgetCashflowSummaryInput;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const BudgetCashflowKpiStrip = memo(function BudgetCashflowKpiStrip({
  summary,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: BudgetCashflowKpiStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const kpis = useMemo(
    () => computeBudgetCashflowKpis(summary, reportingCurrency, reportingScale),
    [reportingCurrency, reportingScale, summary],
  );

  const formattedIncome = formatMoney(
    kpis.incomeMinor.toString(),
    kpis.reportingCurrency,
    kpis.reportingScale,
  );
  const formattedOutflow = formatMoney(
    kpis.outflowMinor.toString(),
    kpis.reportingCurrency,
    kpis.reportingScale,
  );
  const rawSurplusFormatted = formatMoney(
    kpis.surplusMinor.toString(),
    kpis.reportingCurrency,
    kpis.reportingScale,
  );
  const formattedSurplus =
    kpis.surplusMinor > 0n ? `+${rawSurplusFormatted}` : rawSurplusFormatted;
  const formattedSavingsRate = formatSavingsRateBps(kpis.savingsRateBps, dash);

  const baseMoneyValueClass = maskAmounts
    ? "kpi-card-value mono-num amount-masked"
    : "kpi-card-value mono-num";

  // Suppress all semantic surplus/deficit & savings-rate tone classes when maskAmounts is active.
  const surplusCardClass = maskAmounts
    ? "kpi-card"
    : kpis.isDeficit
      ? "kpi-card kpi-card--stale"
      : "kpi-card kpi-card--fresh";

  const surplusValueClass = maskAmounts
    ? "kpi-card-value mono-num amount-masked"
    : kpis.isDeficit
      ? "kpi-card-value mono-num nw-delta--down"
      : "kpi-card-value mono-num nw-delta--up";

  const surplusBadgeClass = kpis.isDeficit
    ? "kpi-tone-badge kpi-tone-badge--stale"
    : "kpi-tone-badge kpi-tone-badge--fresh";

  const rateCardClass =
    maskAmounts || kpis.savingsRateTone === "unknown"
      ? "kpi-card"
      : `kpi-card kpi-card--${kpis.savingsRateTone}`;

  const rateValueClass = maskAmounts
    ? "kpi-card-value mono-num amount-masked"
    : kpis.savingsRateTone === "fresh"
      ? "kpi-card-value mono-num nw-delta--up"
      : kpis.savingsRateTone === "stale"
        ? "kpi-card-value mono-num nw-delta--down"
        : "kpi-card-value mono-num";

  const rateBadgeClass =
    kpis.savingsRateTone === "unknown"
      ? "kpi-tone-badge"
      : `kpi-tone-badge kpi-tone-badge--${kpis.savingsRateTone}`;

  const rateBadgeLabel =
    kpis.savingsRateTone === "fresh"
      ? t("budget-kpi-rate-strong")
      : kpis.savingsRateTone === "info"
        ? t("budget-kpi-rate-modest")
        : kpis.savingsRateTone === "stale"
          ? t("budget-kpi-rate-deficit")
          : t("budget-kpi-no-income");

  return (
    <section
      data-testid="budget-kpi-strip"
      className="kpi-strip budget-kpi-strip"
      aria-label={t("budget-kpi-aria")}
    >
      <div className="kpi-card" data-testid="budget-kpi-income">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("budget-kpi-income")}</span>
        </div>
        <div className={baseMoneyValueClass} data-testid="budget-kpi-income-value">
          {formattedIncome}
        </div>
      </div>

      <div className="kpi-card" data-testid="budget-kpi-outflow">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("budget-kpi-outflow")}</span>
        </div>
        <div className={baseMoneyValueClass} data-testid="budget-kpi-outflow-value">
          {formattedOutflow}
        </div>
      </div>

      <div className={surplusCardClass} data-testid="budget-kpi-surplus">
        <div className="kpi-card-header">
          <span className="kpi-card-label">
            {maskAmounts
              ? t("budget-kpi-net-cashflow")
              : kpis.isDeficit
                ? t("budget-kpi-deficit")
                : t("budget-kpi-surplus")}
          </span>
          {!maskAmounts && (
            <span className={surplusBadgeClass} data-testid="budget-kpi-surplus-badge">
              {kpis.isDeficit ? t("budget-kpi-deficit") : t("budget-kpi-surplus")}
            </span>
          )}
        </div>
        <div className={surplusValueClass} data-testid="budget-kpi-surplus-value">
          {formattedSurplus}
        </div>
      </div>

      <div className={rateCardClass} data-testid="budget-kpi-savings-rate">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("budget-kpi-savings-rate")}</span>
          {!maskAmounts && (
            <span className={rateBadgeClass} data-testid="budget-kpi-savings-rate-badge">
              {rateBadgeLabel}
            </span>
          )}
        </div>
        <div className={rateValueClass} data-testid="budget-kpi-savings-rate-value">
          {formattedSavingsRate}
        </div>
      </div>
    </section>
  );
});
