// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { TaxPaymentDto } from "@/ipc/types";
import { MaskedMoneyValue, MaskedPercentValue, MaskedValue } from "./MaskedValue";

export type TaxQuarter = 1 | 2 | 3 | 4;

export type EffectiveFeeTone = "fresh" | "info" | "aging" | "unknown";

export type TaxPaymentKpiInput = Pick<
  TaxPaymentDto,
  "amount_minor" | "processor_fee_minor"
> &
  Partial<Pick<TaxPaymentDto, "installment_label" | "paid_on">>;

export interface TaxQuarterBreakdown {
  quarter: TaxQuarter;
  count: number;
  /** Exact BigInt sum of `amount_minor` credited to tax authorities for this quarter. */
  quarterMinor: bigint;
}

export interface TaxPaymentsKpis {
  /** Exact BigInt sum of `amount_minor` credited to tax authorities (never reduced by fees). */
  totalCreditedMinor: bigint;
  /** Exact BigInt sum of `processor_fee_minor` charged on top (`>= 0n`). */
  totalFeesMinor: bigint;
  /** Exact BigInt total outlay (`totalCreditedMinor + totalFeesMinor`). */
  totalOutlayMinor: bigint;
  /**
   * Exact BigInt effective fee rate in basis points (`100n = 1.00%`), computed as
   * `((totalFeesMinor * 10000n) + totalCreditedMinor / 2n) / totalCreditedMinor`
   * when `totalCreditedMinor > 0n`, or `null` when `totalCreditedMinor === 0n`.
   */
  effectiveFeeRateBps: bigint | null;
  /** Semantic tone for effective fee rate (`0` -> fresh, `<= 200` -> info, `> 200` -> aging). */
  effectiveFeeTone: EffectiveFeeTone;
  q1: TaxQuarterBreakdown;
  q2: TaxQuarterBreakdown;
  q3: TaxQuarterBreakdown;
  q4: TaxQuarterBreakdown;
  quarters: [
    TaxQuarterBreakdown,
    TaxQuarterBreakdown,
    TaxQuarterBreakdown,
    TaxQuarterBreakdown,
  ];
  reportingCurrency: string;
  reportingScale: number;
}

const QUARTER_LABEL_RE = /\bQ([1-4])\b/i;
const ISO_MONTH_RE = /^\d{4}-(\d{2})-\d{2}$/;
/** Fee rates at or below this (2.00%) use the info tone. Above it, aging. */
const EFFECTIVE_FEE_INFO_MAX_BPS = 200n;

/**
 * Infers the estimated tax quarter (`1..=4`) for a payment:
 * 1. Explicit `Q1`-`Q4` token in `installment_label` (authoritative, including Jan Q4 due dates).
 * 2. Fallback to civil month in `paid_on` (`01-03` -> Q1, `04-06` -> Q2, `07-09` -> Q3, `10-12` -> Q4).
 */
export function inferTaxPaymentQuarter(
  payment: Partial<Pick<TaxPaymentDto, "installment_label" | "paid_on">>,
): TaxQuarter | null {
  const label = payment.installment_label?.trim();
  if (label) {
    const match = QUARTER_LABEL_RE.exec(label);
    if (match?.[1]) {
      return Number(match[1]) as TaxQuarter;
    }
  }
  const paidOn = payment.paid_on?.trim();
  if (paidOn) {
    const match = ISO_MONTH_RE.exec(paidOn);
    if (match?.[1]) {
      const month = Number(match[1]);
      if (month >= 1 && month <= 3) return 1;
      if (month >= 4 && month <= 6) return 2;
      if (month >= 7 && month <= 9) return 3;
      if (month >= 10 && month <= 12) return 4;
    }
  }
  return null;
}

/**
 * Classifies effective processor fee basis points into semantic tones:
 * - `null` (no credited tax): `unknown`
 * - `0n` (`0.00%`): `fresh` ("No fees")
 * - `1n..200n` (`0.01%..2.00%`): `info`
 * - `> 200n` (`> 2.00%`): `aging`
 */
export function classifyEffectiveFeeTone(bps: bigint | null): EffectiveFeeTone {
  if (bps === null) {
    return "unknown";
  }
  if (bps === 0n) {
    return "fresh";
  }
  if (bps <= EFFECTIVE_FEE_INFO_MAX_BPS) {
    return "info";
  }
  return "aging";
}

/**
 * Formats an exact BigInt basis-point effective fee rate into a 2-decimal
 * percentage string (e.g. `1.82%`, `0.00%`), or `dash` when `bps` is `null`.
 */
export function formatEffectiveFeeRateBps(bps: bigint | null, dash = "-"): string {
  if (bps === null) {
    return dash;
  }
  const absBps = bps < 0n ? -bps : bps;
  const whole = absBps / 100n;
  const frac = (absBps % 100n).toString().padStart(2, "0");
  return `${whole.toString()}.${frac}%`;
}

/**
 * Computes exact BigInt tax payment KPIs and Q1-Q4 breakdown strictly following
 * CaiShen's processor-fee-on-top rule:
 * - `totalCreditedMinor` = sum of `amount_minor` (NEVER reduced by processor fees)
 * - `totalFeesMinor` = sum of `processor_fee_minor` (`>= 0n`)
 * - `totalOutlayMinor` = `totalCreditedMinor + totalFeesMinor`
 * - `effectiveFeeRateBps` = `((totalFeesMinor * 10000n) + totalCreditedMinor / 2n) / totalCreditedMinor`
 *   when `totalCreditedMinor > 0n`, else `null`.
 */
export function computeTaxPaymentsKpis(
  payments: readonly TaxPaymentKpiInput[],
  reportingCurrency: string,
  reportingScale: number,
): TaxPaymentsKpis {
  let totalCreditedMinor = 0n;
  let totalFeesMinor = 0n;

  const q1: TaxQuarterBreakdown = { quarter: 1, count: 0, quarterMinor: 0n };
  const q2: TaxQuarterBreakdown = { quarter: 2, count: 0, quarterMinor: 0n };
  const q3: TaxQuarterBreakdown = { quarter: 3, count: 0, quarterMinor: 0n };
  const q4: TaxQuarterBreakdown = { quarter: 4, count: 0, quarterMinor: 0n };
  const quarters: [
    TaxQuarterBreakdown,
    TaxQuarterBreakdown,
    TaxQuarterBreakdown,
    TaxQuarterBreakdown,
  ] = [q1, q2, q3, q4];

  for (const payment of payments) {
    const rawCredited = parseStrictBigInt(payment.amount_minor) ?? 0n;
    const rawFee = parseStrictBigInt(payment.processor_fee_minor) ?? 0n;
    const fee = rawFee > 0n ? rawFee : 0n;

    totalCreditedMinor += rawCredited;
    totalFeesMinor += fee;

    const quarter = inferTaxPaymentQuarter(payment);
    if (quarter !== null) {
      const bucket = quarters[quarter - 1]!;
      bucket.count += 1;
      bucket.quarterMinor += rawCredited;
    }
  }

  const totalOutlayMinor = totalCreditedMinor + totalFeesMinor;
  const effectiveFeeRateBps =
    totalCreditedMinor > 0n
      ? (totalFeesMinor * 10000n + totalCreditedMinor / 2n) / totalCreditedMinor
      : null;

  return {
    totalCreditedMinor,
    totalFeesMinor,
    totalOutlayMinor,
    effectiveFeeRateBps,
    effectiveFeeTone: classifyEffectiveFeeTone(effectiveFeeRateBps),
    q1,
    q2,
    q3,
    q4,
    quarters,
    reportingCurrency,
    reportingScale,
  };
}

export interface TaxPaymentsKpiStripProps {
  payments: readonly TaxPaymentDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  selectedQuarter?: TaxQuarter | null;
  onSelectQuarter?: (quarter: TaxQuarter | null) => void;
}

export const TaxPaymentsKpiStrip = memo(function TaxPaymentsKpiStrip({
  payments,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  selectedQuarter = null,
  onSelectQuarter,
}: TaxPaymentsKpiStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const kpis = useMemo(
    () => computeTaxPaymentsKpis(payments, reportingCurrency, reportingScale),
    [payments, reportingCurrency, reportingScale],
  );

  const formattedCredited = formatMoney(
    kpis.totalCreditedMinor.toString(),
    kpis.reportingCurrency,
    kpis.reportingScale,
  );
  const formattedFees = formatMoney(
    kpis.totalFeesMinor.toString(),
    kpis.reportingCurrency,
    kpis.reportingScale,
  );
  const formattedOutlay = formatMoney(
    kpis.totalOutlayMinor.toString(),
    kpis.reportingCurrency,
    kpis.reportingScale,
  );
  const formattedFeeRate = formatEffectiveFeeRateBps(kpis.effectiveFeeRateBps, dash);

  const feeRateCardClass =
    maskAmounts || kpis.effectiveFeeTone === "unknown"
      ? "kpi-card"
      : `kpi-card kpi-card--${kpis.effectiveFeeTone}`;

  const feeRateBadgeClass =
    kpis.effectiveFeeTone === "unknown"
      ? "kpi-tone-badge"
      : `kpi-tone-badge kpi-tone-badge--${kpis.effectiveFeeTone}`;

  const feeRateBadgeLabel =
    kpis.effectiveFeeTone === "fresh"
      ? t("tax-kpi-fee-none")
      : kpis.effectiveFeeTone === "info"
        ? t("tax-kpi-fee-low")
        : kpis.effectiveFeeTone === "aging"
          ? t("tax-kpi-fee-high")
          : null;

  return (
    <div className="tax-kpi-wrap">
      <section
        data-testid="tax-kpi-strip"
        className="kpi-strip tax-kpi-strip"
        aria-label={t("tax-kpi-aria")}
      >
        <div className="kpi-card" data-testid="tax-kpi-credited">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("tax-kpi-credited")}</span>
          </div>
          <MaskedValue
            as="div"
            value={formattedCredited}
            masked={maskAmounts}
            className="kpi-card-value mono-num"
            testId="tax-kpi-credited-value"
          />
        </div>

        <div className="kpi-card" data-testid="tax-kpi-fees">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("tax-kpi-fees")}</span>
          </div>
          <MaskedValue
            as="div"
            value={formattedFees}
            masked={maskAmounts}
            className="kpi-card-value mono-num"
            testId="tax-kpi-fees-value"
          />
        </div>

        <div className="kpi-card" data-testid="tax-kpi-outlay">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("tax-kpi-outlay")}</span>
          </div>
          <MaskedValue
            as="div"
            value={formattedOutlay}
            masked={maskAmounts}
            className="kpi-card-value mono-num"
            testId="tax-kpi-outlay-value"
          />
        </div>

        <div className={feeRateCardClass} data-testid="tax-kpi-fee-rate">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("tax-kpi-fee-rate")}</span>
            {!maskAmounts && feeRateBadgeLabel && (
              <span className={feeRateBadgeClass} data-testid="tax-kpi-fee-rate-badge">
                {feeRateBadgeLabel}
              </span>
            )}
          </div>
          <MaskedPercentValue
            as="div"
            value={formattedFeeRate}
            maskAmounts={maskAmounts && kpis.effectiveFeeRateBps !== null}
            className="kpi-card-value"
            testId="tax-kpi-fee-rate-value"
          />
        </div>
      </section>

      <div
        className="tax-quarter-pills"
        data-testid="tax-quarter-pills"
        role="group"
        aria-label={t("tax-quarter-pills-aria")}
      >
        {kpis.quarters.map((q) => {
          const isPaid = q.count > 0;
          const isSelected = selectedQuarter === q.quarter;
          const pillClasses = [
            "tax-quarter-pill",
            isPaid && !maskAmounts ? "tax-quarter-pill--paid" : "",
            isSelected ? "tax-quarter-pill--selected" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              key={q.quarter}
              type="button"
              className={pillClasses}
              aria-pressed={isSelected}
              data-testid={`tax-quarter-pill-${q.quarter}`}
              onClick={() => onSelectQuarter?.(isSelected ? null : q.quarter)}
            >
              {isPaid && !maskAmounts && (
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                  className="tax-quarter-pill-check"
                >
                  <path
                    d="M2.25 6.25L4.75 8.75L9.75 3.25"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              <span className="tax-quarter-pill-label">
                {t("tax-quarter-label", { quarter: q.quarter })}
              </span>
              {isPaid ? (
                <>
                  {!maskAmounts && (
                    <span className="tax-quarter-pill-status">{t("tax-quarter-paid")}</span>
                  )}
                  <MaskedMoneyValue
                    valueMinor={q.quarterMinor.toString()}
                    currency={kpis.reportingCurrency}
                    scale={kpis.reportingScale}
                    maskAmounts={maskAmounts}
                    focusable={false}
                    className="tax-quarter-pill-amount"
                    testId={`tax-quarter-amount-${q.quarter}`}
                  />
                </>
              ) : (
                <span className="tax-quarter-pill-status">{t("tax-quarter-unpaid")}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
});
