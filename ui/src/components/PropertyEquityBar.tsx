// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { MinorUnitsString } from "@/ipc/types";
import { formatBpsAsCssPercent, formatShareBps } from "./NetWorthBucketBar";

export interface PropertyEquityBreakdown {
  readonly estimatedValueMinor: bigint;
  readonly debtMinor: bigint;
  readonly equityMinor: bigint;
  /** Exact Loan-to-Value ratio in integer basis points (10000n = 100.00%, > 10000n when underwater). */
  readonly ltvBps: bigint;
  /** Exact Net Equity share in integer basis points (10000n - ltvBps, negative when underwater). */
  readonly equityBps: bigint;
  /** Clamped visual equity bar segment width in basis points (0n..=10000n). */
  readonly equityBarBps: bigint;
  /** Clamped visual debt bar segment width in basis points (0n..=10000n). */
  readonly debtBarBps: bigint;
  /** True when debt exceeds property value (negative equity). */
  readonly isUnderwater: boolean;
  /** True when debt is zero (100% equity). */
  readonly isPaidOff: boolean;
  /** True when LTV exceeds 80.0% (> 8000n bps). */
  readonly isHighLtv: boolean;
}

function parseOptionalMinorBigInt(
  raw: MinorUnitsString | bigint | null | undefined,
): bigint | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "bigint") {
    return raw;
  }
  return parseStrictBigInt(raw);
}

/**
 * Pure, exact-BigInt calculation of a property's Net Equity vs. Mortgage Debt
 * breakdown in integer basis points (100n = 1.00%, 10000n = 100.00%) using
 * half-away-from-zero rounding and zero floating-point math.
 *
 * Returns `null` when `estimatedValueMinor` is missing, invalid, or <= 0n.
 */
export function computePropertyEquityBreakdown(
  estimatedValueMinor: MinorUnitsString | bigint | null | undefined,
  debtMinor: MinorUnitsString | bigint | null | undefined,
): PropertyEquityBreakdown | null {
  const value = parseOptionalMinorBigInt(estimatedValueMinor);
  if (value === null || value <= 0n) {
    return null;
  }

  const parsedDebt = parseOptionalMinorBigInt(debtMinor);
  const debt = parsedDebt !== null && parsedDebt > 0n ? parsedDebt : 0n;
  const equityMinor = value - debt;

  const ltvBps = (debt * 10000n + value / 2n) / value;
  const equityBps = 10000n - ltvBps;
  const isUnderwater = debt > value;
  const isPaidOff = debt === 0n;
  const isHighLtv = ltvBps > 8000n;

  const debtBarBps = isUnderwater
    ? 10000n
    : ltvBps > 10000n
      ? 10000n
      : ltvBps < 0n
        ? 0n
        : ltvBps;
  const equityBarBps = 10000n - debtBarBps;

  return {
    estimatedValueMinor: value,
    debtMinor: debt,
    equityMinor,
    ltvBps,
    equityBps,
    equityBarBps,
    debtBarBps,
    isUnderwater,
    isPaidOff,
    isHighLtv,
  };
}

export interface PropertyEquityBarProps {
  estimatedValueMinor: MinorUnitsString | bigint | null | undefined;
  debtMinor: MinorUnitsString | bigint | null | undefined;
  currency: string;
  scale: number;
  maskAmounts?: boolean;
  compact?: boolean;
  propertyName?: string;
  testId?: string;
}

export const PropertyEquityBar = memo(function PropertyEquityBar({
  estimatedValueMinor,
  debtMinor,
  currency,
  scale,
  maskAmounts = false,
  compact = false,
  propertyName,
  testId,
}: PropertyEquityBarProps) {
  const { t, formatMoney } = useI18n();

  const breakdown = useMemo(
    () => computePropertyEquityBreakdown(estimatedValueMinor, debtMinor),
    [debtMinor, estimatedValueMinor],
  );

  if (!breakdown) {
    return null;
  }

  const equityPct = formatShareBps(breakdown.equityBps);
  const ltvPct = formatShareBps(breakdown.ltvBps);
  const statusKind = breakdown.isPaidOff
    ? "paid-off"
    : breakdown.isUnderwater
      ? "underwater"
      : breakdown.isHighLtv
        ? "high-ltv"
        : "normal";

  const equityLabel = t("prop-equity-pct-label", { pct: equityPct });
  const ltvLabel = t("prop-equity-ltv-label", { pct: ltvPct });
  const trackAriaLabel = breakdown.isPaidOff
    ? t("prop-equity-paid-off")
    : breakdown.isUnderwater
      ? `${t("prop-equity-underwater")} - ${equityLabel}, ${ltvLabel}`
      : `${equityLabel}, ${ltvLabel}`;

  const debtSegClass = breakdown.isUnderwater
    ? "prop-equity-seg prop-equity-seg--underwater"
    : breakdown.isHighLtv
      ? "prop-equity-seg prop-equity-seg--high-ltv"
      : "prop-equity-seg prop-equity-seg--debt";

  if (compact) {
    return (
      <div
        className={[
          "prop-equity-compact",
          breakdown.isUnderwater ? "prop-equity-compact--underwater" : "",
          breakdown.isPaidOff ? "prop-equity-compact--paid-off" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-testid={testId}
        data-ltv-bps={breakdown.ltvBps.toString()}
        data-equity-bps={breakdown.equityBps.toString()}
        data-status={statusKind}
        title={trackAriaLabel}
      >
        <span
          className="prop-equity-mini-track"
          role="img"
          aria-label={trackAriaLabel}
          data-testid={testId ? `${testId}-track` : undefined}
        >
          {breakdown.equityBarBps > 0n && (
            <span
              className="prop-equity-seg prop-equity-seg--equity"
              style={{ width: formatBpsAsCssPercent(breakdown.equityBarBps) }}
              data-testid={testId ? `${testId}-seg-equity` : undefined}
            />
          )}
          {breakdown.debtBarBps > 0n && (
            <span
              className={debtSegClass}
              style={{ width: formatBpsAsCssPercent(breakdown.debtBarBps) }}
              data-testid={testId ? `${testId}-seg-debt` : undefined}
            />
          )}
        </span>
        <span
          className="prop-equity-compact-ltv mono-num"
          data-testid={testId ? `${testId}-ltv` : undefined}
        >
          {ltvPct}
        </span>
        {breakdown.isPaidOff ? (
          <span
            className="prop-equity-pill prop-equity-pill--paid-off"
            data-testid={testId ? `${testId}-badge` : undefined}
          >
            {t("prop-equity-paid-off-short")}
          </span>
        ) : breakdown.isUnderwater ? (
          <span
            className="prop-equity-pill prop-equity-pill--underwater"
            data-testid={testId ? `${testId}-badge` : undefined}
          >
            {t("prop-equity-underwater")}
          </span>
        ) : breakdown.isHighLtv ? (
          <span
            className="prop-equity-pill prop-equity-pill--high-ltv"
            data-testid={testId ? `${testId}-badge` : undefined}
          >
            {t("prop-equity-high-ltv")}
          </span>
        ) : null}
      </div>
    );
  }

  const barAriaLabel = propertyName
    ? `${propertyName} - ${t("prop-equity-bar-aria")}`
    : t("prop-equity-bar-aria");

  const equitySegTitle = maskAmounts
    ? equityLabel
    : `${t("prop-equity-net-label")}: ${formatMoney(breakdown.equityMinor.toString(), currency, scale)} (${equityPct})`;
  const debtSegTitle = maskAmounts
    ? ltvLabel
    : `${t("prop-equity-debt-label")}: ${formatMoney(breakdown.debtMinor.toString(), currency, scale)} (${ltvPct})`;

  const renderAmount = (
    amountMinor: bigint,
    amountTestId: string | undefined,
    extraClass?: string,
  ) => {
    if (maskAmounts) {
      return (
        <span
          className={["mono-num amount-masked prop-equity-figure-value", extraClass]
            .filter(Boolean)
            .join(" ")}
          data-masked="true"
          data-mask-dots="true"
          data-testid={amountTestId}
        >
          ••••
        </span>
      );
    }
    return (
      <span
        className={["mono-num prop-equity-figure-value", extraClass]
          .filter(Boolean)
          .join(" ")}
        data-testid={amountTestId}
      >
        {formatMoney(amountMinor.toString(), currency, scale)}
      </span>
    );
  };

  return (
    <div
      className={[
        "prop-equity-bar",
        breakdown.isUnderwater ? "prop-equity-bar--underwater" : "",
        breakdown.isPaidOff ? "prop-equity-bar--paid-off" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-testid={testId}
      data-ltv-bps={breakdown.ltvBps.toString()}
      data-equity-bps={breakdown.equityBps.toString()}
      data-status={statusKind}
      data-masked={maskAmounts ? "true" : "false"}
      aria-label={barAriaLabel}
    >
      <div className="prop-equity-bar-header">
        <div className="prop-equity-bar-ratios">
          <span
            className="prop-equity-ratio prop-equity-ratio--equity mono-num"
            data-testid={testId ? `${testId}-equity-pct` : undefined}
          >
            <span className="prop-equity-dot prop-equity-dot--equity" aria-hidden="true" />
            {equityLabel}
          </span>
          <span
            className="prop-equity-ratio prop-equity-ratio--debt mono-num"
            data-testid={testId ? `${testId}-ltv-pct` : undefined}
          >
            <span
              className={
                breakdown.isUnderwater
                  ? "prop-equity-dot prop-equity-dot--underwater"
                  : breakdown.isHighLtv
                    ? "prop-equity-dot prop-equity-dot--high-ltv"
                    : "prop-equity-dot prop-equity-dot--debt"
              }
              aria-hidden="true"
            />
            {ltvLabel}
          </span>
        </div>
        {breakdown.isPaidOff ? (
          <span
            className="prop-equity-pill prop-equity-pill--paid-off"
            data-testid={testId ? `${testId}-badge` : undefined}
          >
            {t("prop-equity-paid-off")}
          </span>
        ) : breakdown.isUnderwater ? (
          <span
            className="prop-equity-pill prop-equity-pill--underwater"
            data-testid={testId ? `${testId}-badge` : undefined}
          >
            {t("prop-equity-underwater")}
          </span>
        ) : breakdown.isHighLtv ? (
          <span
            className="prop-equity-pill prop-equity-pill--high-ltv"
            data-testid={testId ? `${testId}-badge` : undefined}
          >
            {t("prop-equity-high-ltv")}
          </span>
        ) : null}
      </div>

      <div
        className="prop-equity-bar-track"
        role="img"
        aria-label={trackAriaLabel}
        data-testid={testId ? `${testId}-track` : undefined}
      >
        {breakdown.equityBarBps > 0n && (
          <div
            className="prop-equity-seg prop-equity-seg--equity"
            style={{ width: formatBpsAsCssPercent(breakdown.equityBarBps) }}
            title={equitySegTitle}
            data-testid={testId ? `${testId}-seg-equity` : undefined}
            data-share-bps={breakdown.equityBarBps.toString()}
          />
        )}
        {breakdown.debtBarBps > 0n && (
          <div
            className={debtSegClass}
            style={{ width: formatBpsAsCssPercent(breakdown.debtBarBps) }}
            title={debtSegTitle}
            data-testid={testId ? `${testId}-seg-debt` : undefined}
            data-share-bps={breakdown.debtBarBps.toString()}
          />
        )}
      </div>

      <div className="prop-equity-bar-figures">
        <span className="prop-equity-figure">
          <span className="prop-equity-figure-label">{t("prop-equity-net-label")}</span>
          {renderAmount(
            breakdown.equityMinor,
            testId ? `${testId}-equity-amount` : undefined,
            breakdown.isUnderwater ? "prop-equity-figure-value--underwater" : undefined,
          )}
        </span>
        <span className="prop-equity-figure">
          <span className="prop-equity-figure-label">{t("prop-equity-debt-label")}</span>
          {renderAmount(
            breakdown.debtMinor,
            testId ? `${testId}-debt-amount` : undefined,
          )}
        </span>
      </div>
    </div>
  );
});
