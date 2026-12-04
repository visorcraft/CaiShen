// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, parseStrictBigInt } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { LoanRowDto, MinorUnitsString } from "@/ipc/types";
import { STANDARD_CADENCES, formatBpsPercent } from "./formHelpers";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import { MaskedValue } from "./MaskedValue";

export type AprTone = "fresh" | "info" | "aging" | "stale";

export interface LoanPayoffProgress {
  originalPrincipalMinor: MinorUnitsString;
  paidMinor: MinorUnitsString;
  /** Exact BigInt basis points clamped to `0n..=10000n` (10000n = 100.00%). */
  paidPctBps: bigint;
  /** Rounded whole percentage `0..=100` for display and `aria-valuenow`. */
  paidPct: number;
  /** Clamped `0..=100` visual fill percentage with 0.1% precision. */
  fillPct: number;
}

export interface LoansSummaryMetrics {
  /** Exact BigInt sum of monthly-normalized payments in `reportingCurrency`, or `null` if none known. */
  totalMonthlyPaymentMinor: MinorUnitsString | null;
  monthlyPaymentCount: number;
  monthlyPaymentExcludedCount: number;
  /**
   * Exact BigInt balance-weighted average APR in basis points across loans with both
   * positive known balance in `reportingCurrency` and known `interest_rate_bps`.
   * Falls back to unweighted integer average if balances are unknown, or `null` if no loan has APR.
   */
  weightedAvgAprBps: number | null;
  weightedAvgAprTone: AprTone | null;
  aprIsWeighted: boolean;
  aprCount: number;
  totalLoansCount: number;
}

const APR_FRESH_MAX_BPS = 400;
const APR_INFO_MAX_BPS = 750;
const APR_AGING_MAX_BPS = 1000;

/**
 * Classifies an APR in basis points into semantic Grexa tones:
 * - `<= 400` bps (`<= 4.00%`) -> `"fresh"` (Low)
 * - `401..=750` bps (`4.01% - 7.50%`) -> `"info"` (Moderate)
 * - `751..=1000` bps (`7.51% - 10.00%`) -> `"aging"` (Elevated)
 * - `> 1000` bps (`> 10.00%`) -> `"stale"` (High)
 */
export function classifyAprTone(aprBps: number): AprTone {
  if (aprBps <= APR_FRESH_MAX_BPS) {
    return "fresh";
  }
  if (aprBps <= APR_INFO_MAX_BPS) {
    return "info";
  }
  if (aprBps <= APR_AGING_MAX_BPS) {
    return "aging";
  }
  return "stale";
}

function aprToneLabelKey(tone: AprTone): StaticMessageId {
  switch (tone) {
    case "fresh":
      return "loan-apr-tier-fresh";
    case "info":
      return "loan-apr-tier-info";
    case "aging":
      return "loan-apr-tier-aging";
    case "stale":
      return "loan-apr-tier-stale";
  }
}

/**
 * Exact BigInt half-away-from-zero division for non-negative numerator and positive denominator.
 */
function divRoundHalfAwayNonNeg(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/**
 * Normalizes a non-negative payment minor amount to a monthly equivalent using exact BigInt math.
 */
function normalizePaymentToMonthlyBigInt(
  amount: bigint,
  cadence: string | null | undefined,
): bigint {
  switch (cadence) {
    case "weekly":
      return divRoundHalfAwayNonNeg(amount * 52n, 12n);
    case "biweekly":
      return divRoundHalfAwayNonNeg(amount * 26n, 12n);
    case "semimonthly":
      return amount * 2n;
    case "quarterly":
      return divRoundHalfAwayNonNeg(amount, 3n);
    case "annual":
      return divRoundHalfAwayNonNeg(amount, 12n);
    case "monthly":
    default:
      return amount;
  }
}

/**
 * Computes exact BigInt loan payoff progress when both `originalPrincipalMinor > 0n`
 * and `currentBalanceMinor !== null`.
 */
export function computeLoanPayoffProgress(
  originalPrincipalMinor: MinorUnitsString | null | undefined,
  currentBalanceMinor: MinorUnitsString | null | undefined,
): LoanPayoffProgress | null {
  if (originalPrincipalMinor == null || currentBalanceMinor == null) {
    return null;
  }
  const original = parseStrictBigInt(originalPrincipalMinor);
  const current = parseStrictBigInt(currentBalanceMinor);
  if (original === null || original <= 0n || current === null) {
    return null;
  }

  const clampedBalance = current > 0n ? current : 0n;
  const paidMinorBig = original > clampedBalance ? original - clampedBalance : 0n;
  const rawBps = divRoundHalfAwayNonNeg(paidMinorBig * 10000n, original);
  const paidPctBps = rawBps > 10000n ? 10000n : rawBps < 0n ? 0n : rawBps;
  const paidPct = Number((paidPctBps + 50n) / 100n);
  const fillPct = Number((paidPctBps * 10n + 50n) / 100n) / 10;

  return {
    originalPrincipalMinor: original.toString(),
    paidMinor: paidMinorBig.toString(),
    paidPctBps,
    paidPct,
    fillPct,
  };
}

/**
 * Computes aggregate summary metrics for visible loans using exact BigInt arithmetic:
 * - Total monthly payment sum across loans in `reportingCurrency` with known payment amounts.
 * - Balance-weighted average APR in basis points (falling back to unweighted integer average
 *   when balances are unknown, or `null` when no loan has an APR).
 */
export function computeLoansSummaryMetrics(
  loans: readonly LoanRowDto[],
  reportingCurrency: string,
  _reportingScale?: number,
): LoansSummaryMetrics {
  const targetCurrency = reportingCurrency.toUpperCase();

  let monthlySum = 0n;
  let monthlyPaymentCount = 0;
  let monthlyPaymentExcludedCount = 0;

  let weightedAprNumerator = 0n;
  let weightedAprDenominator = 0n;
  let weightedAprCount = 0;

  let unweightedAprSum = 0n;
  let unweightedAprCount = 0;

  for (const loan of loans) {
    const loanCurrency = loan.account.currency.toUpperCase();
    const paymentRaw = loan.payment_amount_minor;
    const parsedPayment = paymentRaw != null ? parseStrictBigInt(paymentRaw) : null;

    if (loanCurrency === targetCurrency && parsedPayment !== null && parsedPayment > 0n) {
      monthlySum += normalizePaymentToMonthlyBigInt(parsedPayment, loan.payment_cadence);
      monthlyPaymentCount += 1;
    } else if (paymentRaw != null || loanCurrency !== targetCurrency) {
      monthlyPaymentExcludedCount += 1;
    }

    const aprRaw = loan.interest_rate_bps;
    if (typeof aprRaw === "number" && Number.isFinite(aprRaw) && aprRaw >= 0) {
      const aprInt = BigInt(Math.round(aprRaw));
      unweightedAprSum += aprInt;
      unweightedAprCount += 1;

      const reportingBalStr = reportingAmountForAccount(loan.account, reportingCurrency);
      const reportingBal = reportingBalStr !== null ? parseStrictBigInt(reportingBalStr) : null;
      if (reportingBal !== null && reportingBal > 0n) {
        weightedAprNumerator += reportingBal * aprInt;
        weightedAprDenominator += reportingBal;
        weightedAprCount += 1;
      }
    }
  }

  let weightedAvgAprBps: number | null = null;
  let aprIsWeighted = false;
  let aprCount = 0;

  if (weightedAprDenominator > 0n && weightedAprCount > 0) {
    weightedAvgAprBps = Number(divRoundHalfAwayNonNeg(weightedAprNumerator, weightedAprDenominator));
    aprIsWeighted = true;
    aprCount = weightedAprCount;
  } else if (unweightedAprCount > 0) {
    weightedAvgAprBps = Number(divRoundHalfAwayNonNeg(unweightedAprSum, BigInt(unweightedAprCount)));
    aprIsWeighted = false;
    aprCount = unweightedAprCount;
  }

  return {
    totalMonthlyPaymentMinor: monthlyPaymentCount > 0 ? monthlySum.toString() : null,
    monthlyPaymentCount,
    monthlyPaymentExcludedCount,
    weightedAvgAprBps,
    weightedAvgAprTone: weightedAvgAprBps !== null ? classifyAprTone(weightedAvgAprBps) : null,
    aprIsWeighted,
    aprCount,
    totalLoansCount: loans.length,
  };
}

export interface LoanAprPillProps {
  aprBps: number | null | undefined;
  compact?: boolean;
  testId?: string;
}

export const LoanAprPill = memo(function LoanAprPill({
  aprBps,
  compact = false,
  testId,
}: LoanAprPillProps) {
  const { t } = useI18n();
  if (aprBps === null || aprBps === undefined || !Number.isFinite(aprBps) || aprBps < 0) {
    return null;
  }
  const rounded = Math.round(aprBps);
  const tone = classifyAprTone(rounded);
  const formattedRate = formatBpsPercent(rounded);
  const tierLabel = t(aprToneLabelKey(tone));
  const fullLabel = `${t("loan-apr-pill", { rate: formattedRate })} · ${tierLabel}`;

  return (
    <span
      className={
        compact
          ? `loan-apr-pill loan-apr-pill--${tone} loan-apr-pill--compact mono-num`
          : `loan-apr-pill loan-apr-pill--${tone} mono-num`
      }
      data-testid={testId}
      data-apr-tone={tone}
      title={fullLabel}
    >
      {compact ? `${formattedRate} · ${tierLabel}` : fullLabel}
    </span>
  );
});

export interface LoanPayoffBadgeProps {
  originalPrincipalMinor: MinorUnitsString | null | undefined;
  currentBalanceMinor: MinorUnitsString | null | undefined;
  maskAmounts?: boolean;
  testId?: string;
}

export const LoanPayoffBadge = memo(function LoanPayoffBadge({
  originalPrincipalMinor,
  currentBalanceMinor,
  maskAmounts = false,
  testId,
}: LoanPayoffBadgeProps) {
  const { t } = useI18n();
  const payoff = computeLoanPayoffProgress(originalPrincipalMinor, currentBalanceMinor);
  if (!payoff) {
    return null;
  }

  return (
    <span
      data-testid={testId}
      data-payoff-masked={maskAmounts ? "true" : "false"}
      title={maskAmounts ? t("loan-payoff-masked") : t("loan-payoff-pct", { pct: payoff.paidPct })}
    >
      <MaskedValue
        value={t("loan-payoff-compact", { pct: payoff.paidPct })}
        dotsText={t("loan-payoff-compact", { pct: "••••" })}
        masked={maskAmounts}
        className="loan-payoff-badge mono-num"
      />
    </span>
  );
});

export interface LoansSummaryBarProps {
  loans: readonly LoanRowDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const LoansSummaryBar = memo(function LoansSummaryBar({
  loans,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: LoansSummaryBarProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(
    () => computeLoansSummaryMetrics(loans, reportingCurrency, reportingScale),
    [loans, reportingCurrency, reportingScale],
  );

  if (loans.length === 0) {
    return null;
  }

  const formattedMonthly =
    metrics.totalMonthlyPaymentMinor !== null
      ? formatMoney(metrics.totalMonthlyPaymentMinor, reportingCurrency, reportingScale)
      : dash;

  return (
    <section
      className="loans-summary-bar"
      aria-label={t("loans-summary-aria")}
      data-testid="loans-summary-bar"
    >
      <div className="loans-summary-chip" data-testid="loans-summary-monthly">
        <span className="loans-summary-chip-label">{t("loans-summary-monthly-label")}</span>
        <MaskedValue
          value={formattedMonthly}
          masked={maskAmounts && metrics.totalMonthlyPaymentMinor !== null}
          className="loans-summary-chip-value mono-num text-strong"
          testId="loans-summary-monthly-value"
        />
      </div>

      <div className="loans-summary-chip" data-testid="loans-summary-apr">
        <span className="loans-summary-chip-label">
          {metrics.aprIsWeighted
            ? t("loans-summary-weighted-apr-label")
            : t("loans-summary-avg-apr-label")}
        </span>
        {metrics.weightedAvgAprBps !== null ? (
          maskAmounts && metrics.aprIsWeighted ? (
            <MaskedValue
              value={formatBpsPercent(metrics.weightedAvgAprBps)}
              masked
              className="loans-summary-chip-value mono-num"
              testId="loans-summary-apr-pill"
            />
          ) : (
            <LoanAprPill
              aprBps={metrics.weightedAvgAprBps}
              compact
              testId="loans-summary-apr-pill"
            />
          )
        ) : (
          <span className="loans-summary-chip-value mono-num">{dash}</span>
        )}
      </div>

      <div className="loans-summary-chip" data-testid="loans-summary-count">
        <span className="loans-summary-chip-label">{t("loans-summary-count-label")}</span>
        <span className="loans-summary-chip-value mono-num text-strong">
          {t("loans-summary-count-value", { count: metrics.totalLoansCount })}
        </span>
      </div>
    </section>
  );
});

export interface LoanRowChipsProps {
  loan: LoanRowDto;
  maskAmounts?: boolean;
  testIdPrefix?: string;
}

export const LoanRowChips = memo(function LoanRowChips({
  loan,
  maskAmounts = false,
  testIdPrefix,
}: LoanRowChipsProps) {
  const { t, formatMoney } = useI18n();
  const { account } = loan;
  const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);

  const hasApr =
    typeof loan.interest_rate_bps === "number" &&
    Number.isFinite(loan.interest_rate_bps) &&
    loan.interest_rate_bps >= 0;

  const parsedPayment =
    loan.payment_amount_minor != null ? parseStrictBigInt(loan.payment_amount_minor) : null;
  const hasPayment = parsedPayment !== null && parsedPayment > 0n;

  const payoff = computeLoanPayoffProgress(loan.original_amount_minor, account.balance_minor);

  if (!hasApr && !hasPayment && !payoff) {
    return null;
  }

  let paymentLabel = "";
  let paymentMaskedLabel = "";
  if (hasPayment && loan.payment_amount_minor) {
    const formattedAmt = formatMoney(loan.payment_amount_minor, account.currency, scale);
    if (!loan.payment_cadence || loan.payment_cadence === "monthly") {
      paymentLabel = t("loan-payment-monthly", { amount: formattedAmt });
      paymentMaskedLabel = t("loan-payment-monthly", { amount: "••••" });
    } else {
      const found = STANDARD_CADENCES.find((c) => c.code === loan.payment_cadence);
      const cadenceText = found ? t(found.labelKey) : loan.payment_cadence;
      paymentLabel = t("loan-payment-cadence", { amount: formattedAmt, cadence: cadenceText });
      paymentMaskedLabel = t("loan-payment-cadence", { amount: "••••", cadence: cadenceText });
    }
  }

  const payoffAriaLabel = account.name
    ? t("loan-payoff-aria-named", { name: account.name })
    : t("loan-payoff-aria");

  return (
    <div className="loan-row-chips" data-testid={testIdPrefix}>
      {hasApr && (
        <LoanAprPill
          aprBps={loan.interest_rate_bps}
          testId={testIdPrefix ? `${testIdPrefix}-apr` : undefined}
        />
      )}

      {hasPayment && (
        <MaskedValue
          value={paymentLabel}
          dotsText={paymentMaskedLabel || undefined}
          masked={maskAmounts}
          className="loan-payment-chip mono-num"
          testId={testIdPrefix ? `${testIdPrefix}-payment` : undefined}
        />
      )}

      {payoff && (
        <div
          className={
            maskAmounts ? "loan-payoff-meter loan-payoff-meter--masked" : "loan-payoff-meter"
          }
          data-testid={testIdPrefix ? `${testIdPrefix}-payoff` : undefined}
          data-payoff-masked={maskAmounts ? "true" : "false"}
        >
          <div className="loan-payoff-header">
            <MaskedValue
              value={t("loan-payoff-pct", { pct: payoff.paidPct })}
              dotsText={t("loan-payoff-pct", { pct: "••••" })}
              masked={maskAmounts}
              className="loan-payoff-label mono-num"
            />
          </div>
          <div
            className={
              maskAmounts ? "loan-payoff-track loan-payoff-track--masked" : "loan-payoff-track"
            }
            role="progressbar"
            aria-valuenow={maskAmounts ? undefined : payoff.paidPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={
              maskAmounts ? t("loan-payoff-masked") : t("loan-payoff-pct", { pct: payoff.paidPct })
            }
            aria-label={payoffAriaLabel}
            data-testid={testIdPrefix ? `${testIdPrefix}-payoff-bar` : undefined}
          >
            <div
              className={
                maskAmounts ? "loan-payoff-fill loan-payoff-fill--masked" : "loan-payoff-fill"
              }
              style={{ width: maskAmounts ? "0%" : `${payoff.fillPct}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
});
