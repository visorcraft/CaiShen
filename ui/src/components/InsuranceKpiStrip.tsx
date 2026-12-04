// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween, parseStrictBigInt } from "@/i18n/format";
import type { PolicyRowDto } from "@/ipc/types";
import { INSURANCE_RENEWAL_SOON_DAYS } from "./InsuranceRenewalCountdownPill";
import { MaskedValue } from "./MaskedValue";
import { isPolicyInactive } from "./StatusFilterBar";

export type InsurancePolicyKpiInput = PolicyRowDto & {
  /** Optional currency override if present on a policy record. */
  currency?: string | null;
  /** Optional explicit active flag override (defaults to active unless term_end < todayIso). */
  active?: boolean;
  /** Optional flat coverage limit fallback when coverages[] has no limit amounts. */
  coverage_minor?: string | null;
  /** Optional flat coverage limit fallback when coverages[] has no limit amounts. */
  coverage_limit_minor?: string | null;
  /** Optional flat deductible fallback when coverages[] has no deductible amounts. */
  deductible_minor?: string | null;
};

export interface PolicyCoverageTotals {
  coverageLimitMinor: bigint | null;
  totalDeductibleMinor: bigint | null;
  maxDeductibleMinor: bigint | null;
}

export interface InsuranceCoverageSummary {
  /** Exact BigInt sum of positive coverage limits across active policies in `currency` (null when none). */
  totalCoverageMinor: bigint | null;
  /** Number of active policies with a known positive coverage limit. */
  coveragePolicyCount: number;
  /** Alias for `coveragePolicyCount`. */
  policiesWithCoverage: number;
  /** Exact BigInt sum of known deductibles across active policies in `currency` (null when none). */
  totalDeductibleMinor: bigint | null;
  /** Exact BigInt maximum single deductible across active policies in `currency` (null when none). */
  maxDeductibleMinor: bigint | null;
  /** Number of active policies with at least one known deductible. */
  deductiblePolicyCount: number;
  /** Alias for `deductiblePolicyCount`. */
  policiesWithDeductible: number;
  /** Effective currency code of the summarized amounts. */
  currency: string;
  /** Active policies excluded because their currency differed from `currency`. */
  excludedOtherCurrencyCount: number;
}

/**
 * Extracts exact BigInt coverage limit and deductible totals for a single policy
 * from its `coverages[]`, `death_benefit_minor`, and optional flat fields.
 */
export function computePolicyCoverageTotals(
  policy: InsurancePolicyKpiInput,
): PolicyCoverageTotals {
  let coverageSum = 0n;
  let hasCoverage = false;
  let deductibleSum = 0n;
  let maxDeductible: bigint | null = null;
  let hasDeductible = false;

  for (const cov of policy.coverages ?? []) {
    if (cov.limit_amount_minor != null) {
      const limit = parseStrictBigInt(cov.limit_amount_minor);
      if (limit !== null && limit > 0n) {
        coverageSum += limit;
        hasCoverage = true;
      }
    }
    if (cov.deductible_amount_minor != null) {
      const ded = parseStrictBigInt(cov.deductible_amount_minor);
      if (ded !== null && ded >= 0n) {
        deductibleSum += ded;
        if (maxDeductible === null || ded > maxDeductible) {
          maxDeductible = ded;
        }
        hasDeductible = true;
      }
    }
  }

  if (policy.death_benefit_minor != null) {
    const deathBenefit = parseStrictBigInt(policy.death_benefit_minor);
    if (deathBenefit !== null && deathBenefit > 0n) {
      coverageSum += deathBenefit;
      hasCoverage = true;
    }
  }

  if (!hasCoverage) {
    const rawFallbackCoverage = policy.coverage_limit_minor ?? policy.coverage_minor;
    if (rawFallbackCoverage != null) {
      const fallbackLimit = parseStrictBigInt(rawFallbackCoverage);
      if (fallbackLimit !== null && fallbackLimit > 0n) {
        coverageSum = fallbackLimit;
        hasCoverage = true;
      }
    }
  }

  if (!hasDeductible && policy.deductible_minor != null) {
    const fallbackDed = parseStrictBigInt(policy.deductible_minor);
    if (fallbackDed !== null && fallbackDed >= 0n) {
      deductibleSum = fallbackDed;
      maxDeductible = fallbackDed;
      hasDeductible = true;
    }
  }

  return {
    coverageLimitMinor: hasCoverage ? coverageSum : null,
    totalDeductibleMinor: hasDeductible ? deductibleSum : null,
    maxDeductibleMinor: hasDeductible ? maxDeductible : null,
  };
}

/**
 * Computes exact BigInt coverage and deductible totals across active policies
 * matching `baseCurrency` (or the single shared currency if all active policies share one).
 */
export function computeInsuranceCoverageSummary(
  policies: readonly InsurancePolicyKpiInput[],
  baseCurrency: string,
  todayIso?: string,
): InsuranceCoverageSummary {
  const normalizedBase = baseCurrency.trim().toUpperCase();
  const activePolicies: InsurancePolicyKpiInput[] = [];
  const distinctCurrencies = new Set<string>();

  for (const policy of policies) {
    if (policy.active === false) {
      continue;
    }
    if (todayIso && isPolicyInactive(policy.term_end, todayIso)) {
      continue;
    }
    activePolicies.push(policy);
    const policyCurrency = policy.currency?.trim().toUpperCase() || normalizedBase;
    distinctCurrencies.add(policyCurrency);
  }

  const effectiveCurrency =
    distinctCurrencies.size === 1
      ? (distinctCurrencies.values().next().value ?? normalizedBase)
      : normalizedBase;

  let totalCoverage = 0n;
  let coveragePolicyCount = 0;
  let totalDeductible = 0n;
  let maxDeductible: bigint | null = null;
  let deductiblePolicyCount = 0;
  let excludedOtherCurrencyCount = 0;

  for (const policy of activePolicies) {
    const policyCurrency = policy.currency?.trim().toUpperCase() || normalizedBase;
    if (policyCurrency !== effectiveCurrency) {
      excludedOtherCurrencyCount += 1;
      continue;
    }

    const totals = computePolicyCoverageTotals(policy);
    if (totals.coverageLimitMinor !== null && totals.coverageLimitMinor > 0n) {
      totalCoverage += totals.coverageLimitMinor;
      coveragePolicyCount += 1;
    }
    if (totals.totalDeductibleMinor !== null && totals.maxDeductibleMinor !== null) {
      totalDeductible += totals.totalDeductibleMinor;
      if (maxDeductible === null || totals.maxDeductibleMinor > maxDeductible) {
        maxDeductible = totals.maxDeductibleMinor;
      }
      deductiblePolicyCount += 1;
    }
  }

  return {
    totalCoverageMinor: coveragePolicyCount > 0 ? totalCoverage : null,
    coveragePolicyCount,
    policiesWithCoverage: coveragePolicyCount,
    totalDeductibleMinor: deductiblePolicyCount > 0 ? totalDeductible : null,
    maxDeductibleMinor: deductiblePolicyCount > 0 ? maxDeductible : null,
    deductiblePolicyCount,
    policiesWithDeductible: deductiblePolicyCount,
    currency: effectiveCurrency,
    excludedOtherCurrencyCount,
  };
}

export interface InsuranceKpiMetrics {
  /** Exact BigInt sum of annualized premiums for active policies in reportingCurrency (null when none priced). */
  annualizedMinor: bigint | null;
  /** Exact BigInt half-away-from-zero monthly equivalent `(annualizedMinor + 6n) / 12n` (null when none priced). */
  monthlyEquivalentMinor: bigint | null;
  /** Count of active policies included in the annualized premium sum. */
  pricedActiveCount: number;
  /** Total active policies excluded from the annualized premium sum (missing premium/cadence or other currency). */
  excludedCount: number;
  /** Active policies excluded due to missing premium, missing cadence, or non-recurring/unknown cadence. */
  excludedMissingPremiumCount: number;
  /** Active policies excluded due to currency differing from reportingCurrency. */
  excludedOtherCurrencyCount: number;
  /** Total active (non-expired) policies. */
  activeCount: number;
  /** Active policies with `autopay === false`. */
  manualPayCount: number;
  /** Active policies with `autopay === true`. */
  autopayCount: number;
  /** Active policies with UTC `civilDaysBetween(todayIso, renewal_date)` in `0..=INSURANCE_RENEWAL_SOON_DAYS`. */
  renewingSoonCount: number;
  /** Active policies with UTC `civilDaysBetween(todayIso, renewal_date) < 0`. */
  overdueRenewalCount: number;
  reportingCurrency: string;
  reportingScale: number;
}

/**
 * Converts a single policy premium in exact BigInt minor units to its annualized
 * exact BigInt minor units according to `cadence`.
 * Returns `null` for `"one_time"`, empty, or unknown cadences.
 */
export function annualizePremiumMinor(premiumMinor: bigint, cadence: string): bigint | null {
  switch (cadence.trim().toLowerCase()) {
    case "weekly":
      return premiumMinor * 52n;
    case "biweekly":
      return premiumMinor * 26n;
    case "semimonthly":
    case "semi_monthly":
      return premiumMinor * 24n;
    case "monthly":
      return premiumMinor * 12n;
    case "quarterly":
      return premiumMinor * 4n;
    case "semiannual":
    case "semi_annual":
      return premiumMinor * 2n;
    case "annual":
    case "yearly":
      return premiumMinor;
    default:
      return null;
  }
}

/**
 * Computes exact BigInt half-away-from-zero division by 12 (`(n + 6n) / 12n` for `n >= 0n`).
 */
function divideBy12HalfAway(value: bigint): bigint {
  if (value >= 0n) {
    return (value + 6n) / 12n;
  }
  return -((-value + 6n) / 12n);
}

/**
 * Computes exact BigInt KPI metrics across active insurance policies:
 * - Skips inactive/expired policies (`isPolicyInactive(policy.term_end, todayIso)`).
 * - Sums annualized premiums in exact BigInt minor units (no JS floats).
 * - Computes monthly equivalent with exact BigInt half-away-from-zero rounding.
 * - Counts active policies, manual-pay (`autopay === false`) policies, and
 *   strict UTC renewals within `0..=INSURANCE_RENEWAL_SOON_DAYS` days (plus overdue renewals `< 0` days).
 */
export function computeInsuranceKpis(
  policies: readonly InsurancePolicyKpiInput[],
  todayIso: string,
  reportingCurrency: string,
  reportingScale: number,
): InsuranceKpiMetrics {
  const normalizedReporting = reportingCurrency.trim().toUpperCase();

  let annualSum = 0n;
  let pricedActiveCount = 0;
  let excludedMissingPremiumCount = 0;
  let excludedOtherCurrencyCount = 0;
  let activeCount = 0;
  let manualPayCount = 0;
  let autopayCount = 0;
  let renewingSoonCount = 0;
  let overdueRenewalCount = 0;

  for (const policy of policies) {
    if (isPolicyInactive(policy.term_end, todayIso)) {
      continue;
    }

    activeCount += 1;
    if (policy.autopay) {
      autopayCount += 1;
    } else {
      manualPayCount += 1;
    }

    if (policy.renewal_date) {
      const daysUntilRenewal = civilDaysBetween(todayIso, policy.renewal_date);
      if (daysUntilRenewal !== null) {
        if (daysUntilRenewal < 0) {
          overdueRenewalCount += 1;
        } else if (daysUntilRenewal <= INSURANCE_RENEWAL_SOON_DAYS) {
          renewingSoonCount += 1;
        }
      }
    }

    const policyCurrency = policy.currency?.trim().toUpperCase();
    if (policyCurrency && policyCurrency !== normalizedReporting) {
      excludedOtherCurrencyCount += 1;
      continue;
    }

    const premiumMinor =
      policy.premium_amount_minor != null ? parseStrictBigInt(policy.premium_amount_minor) : null;
    if (premiumMinor === null || !policy.premium_cadence) {
      excludedMissingPremiumCount += 1;
      continue;
    }

    const annualized = annualizePremiumMinor(premiumMinor, policy.premium_cadence);
    if (annualized === null) {
      excludedMissingPremiumCount += 1;
      continue;
    }

    annualSum += annualized;
    pricedActiveCount += 1;
  }

  const annualizedMinor = pricedActiveCount > 0 ? annualSum : null;
  const monthlyEquivalentMinor =
    annualizedMinor !== null ? divideBy12HalfAway(annualizedMinor) : null;

  return {
    annualizedMinor,
    monthlyEquivalentMinor,
    pricedActiveCount,
    excludedCount: excludedMissingPremiumCount + excludedOtherCurrencyCount,
    excludedMissingPremiumCount,
    excludedOtherCurrencyCount,
    activeCount,
    manualPayCount,
    autopayCount,
    renewingSoonCount,
    overdueRenewalCount,
    reportingCurrency,
    reportingScale,
  };
}

export interface InsuranceKpiStripProps {
  policies: readonly InsurancePolicyKpiInput[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const InsuranceKpiStrip = memo(function InsuranceKpiStrip({
  policies,
  today,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: InsuranceKpiStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const kpis = useMemo(
    () => computeInsuranceKpis(policies, today, reportingCurrency, reportingScale),
    [policies, reportingCurrency, reportingScale, today],
  );

  const coverageSummary = useMemo(
    () => computeInsuranceCoverageSummary(policies, reportingCurrency, today),
    [policies, reportingCurrency, today],
  );

  const rawAnnual =
    kpis.annualizedMinor !== null
      ? formatMoney(kpis.annualizedMinor.toString(), kpis.reportingCurrency, kpis.reportingScale)
      : null;
  const rawMonthly =
    kpis.monthlyEquivalentMinor !== null
      ? formatMoney(
          kpis.monthlyEquivalentMinor.toString(),
          kpis.reportingCurrency,
          kpis.reportingScale,
        )
      : null;
  const rawTotalCoverage =
    coverageSummary.totalCoverageMinor !== null
      ? formatMoney(
          coverageSummary.totalCoverageMinor.toString(),
          coverageSummary.currency,
          kpis.reportingScale,
        )
      : null;
  const rawMaxDeductible =
    coverageSummary.maxDeductibleMinor !== null
      ? formatMoney(
          coverageSummary.maxDeductibleMinor.toString(),
          coverageSummary.currency,
          kpis.reportingScale,
        )
      : null;
  const rawTotalDeductible =
    coverageSummary.totalDeductibleMinor !== null
      ? formatMoney(
          coverageSummary.totalDeductibleMinor.toString(),
          coverageSummary.currency,
          kpis.reportingScale,
        )
      : null;

  const activeCardClass =
    kpis.manualPayCount > 0
      ? "kpi-card kpi-card--aging"
      : kpis.activeCount > 0
        ? "kpi-card kpi-card--fresh"
        : "kpi-card";

  const renewalsCardClass =
    kpis.overdueRenewalCount > 0
      ? "kpi-card kpi-card--stale"
      : kpis.renewingSoonCount > 0
        ? "kpi-card kpi-card--aging"
        : "kpi-card";

  return (
    <section
      data-testid="ins-kpi-strip"
      className="kpi-strip ins-kpi-strip"
      aria-label={t("ins-kpi-aria")}
    >
      <div className="kpi-card" data-testid="ins-kpi-annual">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ins-kpi-annual")}</span>
        </div>
        {rawAnnual !== null ? (
          <MaskedValue
            as="div"
            value={rawAnnual}
            masked={maskAmounts}
            className="kpi-card-value mono-num"
            testId="ins-kpi-annual-value"
          />
        ) : (
          <div className="kpi-card-value mono-num" data-testid="ins-kpi-annual-value">
            {dash}
          </div>
        )}
        <div className="kpi-card-sub">
          <span>{t("ins-kpi-priced-count", { count: kpis.pricedActiveCount })}</span>
          {kpis.excludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="ins-kpi-excluded">
              {t("ins-kpi-excluded", { count: kpis.excludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="ins-kpi-monthly">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ins-kpi-monthly")}</span>
        </div>
        {rawMonthly !== null ? (
          <MaskedValue
            as="div"
            value={rawMonthly}
            masked={maskAmounts}
            className="kpi-card-value mono-num"
            testId="ins-kpi-monthly-value"
          />
        ) : (
          <div className="kpi-card-value mono-num" data-testid="ins-kpi-monthly-value">
            {dash}
          </div>
        )}
        <div className="kpi-card-sub">
          <span>{t("ins-kpi-monthly-sub")}</span>
        </div>
      </div>

      <div className={activeCardClass} data-testid="ins-kpi-active">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ins-kpi-active")}</span>
          {kpis.activeCount > 0 &&
            (kpis.manualPayCount > 0 ? (
              <span
                className="kpi-tone-badge kpi-tone-badge--aging"
                data-testid="ins-kpi-manual-pay-badge"
              >
                {t("ins-kpi-manual-pay-count", { count: kpis.manualPayCount })}
              </span>
            ) : (
              <span
                className="kpi-tone-badge kpi-tone-badge--fresh"
                data-testid="ins-kpi-all-autopay-badge"
              >
                {t("ins-kpi-all-autopay")}
              </span>
            ))}
        </div>
        <div className="kpi-card-value mono-num" data-testid="ins-kpi-active-value">
          {kpis.activeCount}
        </div>
        <div className="kpi-card-sub">
          {kpis.activeCount === 0 && <span>{t("ins-kpi-no-active")}</span>}
        </div>
      </div>

      <div className={renewalsCardClass} data-testid="ins-kpi-renewals">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ins-kpi-renewals")}</span>
          {kpis.overdueRenewalCount > 0 ? (
            <span
              className="kpi-tone-badge kpi-tone-badge--stale"
              data-testid="ins-kpi-overdue-badge"
            >
              {t("ins-kpi-overdue-count", { count: kpis.overdueRenewalCount })}
            </span>
          ) : kpis.renewingSoonCount > 0 ? (
            <span className="kpi-tone-badge kpi-tone-badge--aging">{t("ins-kpi-renewals-due")}</span>
          ) : null}
        </div>
        <div className="kpi-card-value mono-num" data-testid="ins-kpi-renewals-value">
          {kpis.renewingSoonCount}
        </div>
        <div className="kpi-card-sub">
          {kpis.overdueRenewalCount > 0 && kpis.renewingSoonCount > 0 ? (
            <span className="kpi-tone-badge kpi-tone-badge--aging">{t("ins-kpi-renewals-due")}</span>
          ) : kpis.overdueRenewalCount === 0 && kpis.renewingSoonCount === 0 ? (
            <span>{t("ins-kpi-renewals-none")}</span>
          ) : null}
        </div>
      </div>

      <div className="kpi-card" data-testid="ins-kpi-coverage">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ins-kpi-coverage")}</span>
        </div>
        {rawTotalCoverage !== null ? (
          <MaskedValue
            as="div"
            value={rawTotalCoverage}
            masked={maskAmounts}
            className="kpi-card-value mono-num"
            testId="ins-kpi-coverage-value"
          />
        ) : (
          <div className="kpi-card-value mono-num" data-testid="ins-kpi-coverage-value">
            {dash}
          </div>
        )}
        <div className="kpi-card-sub">
          {coverageSummary.coveragePolicyCount > 0 ? (
            <span data-testid="ins-kpi-coverage-count">
              {t("ins-kpi-coverage-count", { count: coverageSummary.coveragePolicyCount })}
            </span>
          ) : (
            <span>{t("ins-kpi-coverage-none")}</span>
          )}
          {coverageSummary.excludedOtherCurrencyCount > 0 && (
            <span className="kpi-card-excluded" data-testid="ins-kpi-coverage-excluded">
              {t("ins-kpi-excluded", { count: coverageSummary.excludedOtherCurrencyCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="ins-kpi-deductible">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("ins-kpi-deductible")}</span>
        </div>
        {rawMaxDeductible !== null ? (
          <MaskedValue
            as="div"
            value={rawMaxDeductible}
            masked={maskAmounts}
            className="kpi-card-value mono-num"
            testId="ins-kpi-deductible-value"
          />
        ) : (
          <div className="kpi-card-value mono-num" data-testid="ins-kpi-deductible-value">
            {dash}
          </div>
        )}
        <div className="kpi-card-sub">
          {rawTotalDeductible !== null && coverageSummary.deductiblePolicyCount > 0 ? (
            <>
              <MaskedValue
                value={t("ins-kpi-deductible-total", { amount: rawTotalDeductible })}
                dotsText={t("ins-kpi-deductible-total", { amount: "••••" })}
                masked={maskAmounts}
                className="mono-num"
                testId="ins-kpi-deductible-total"
              />
              <span data-testid="ins-kpi-deductible-count">
                {t("ins-kpi-deductible-count", { count: coverageSummary.deductiblePolicyCount })}
              </span>
            </>
          ) : (
            <span>{t("ins-kpi-deductible-none")}</span>
          )}
        </div>
      </div>
    </section>
  );
});
