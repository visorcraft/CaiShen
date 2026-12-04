// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { InvestmentRowDto, MinorUnitsString } from "@/ipc/types";
import { formatSharePercent } from "./spreadsheet/SpreadsheetPrimitives";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import { MaskedPercentValue, MaskedValue } from "./MaskedValue";

export type InvestmentMixSegmentKey =
  | "brokerage"
  | "crypto"
  | "receivable"
  | "inflow"
  | "other";

export interface InvestmentMixSegment {
  key: InvestmentMixSegmentKey;
  amountMinor: MinorUnitsString;
  /** Exact BigInt share in basis points (0..10000 for 0.0%..100.0%). */
  shareBps: number;
  count: number;
}

export interface InvestmentsKpiMetrics {
  /** Exact BigInt sum of known investment balances in reportingCurrency (null when none known). */
  totalInvestedMinor: MinorUnitsString | null;
  /** Exact BigInt sum of positive known balances used as denominator for asset-mix shares. */
  positiveTotalMinor: MinorUnitsString;
  totalCount: number;
  totalExcludedCount: number;
  unknownCount: number;
  missingQuoteCount: number;

  brokerageMinor: MinorUnitsString | null;
  brokerageCount: number;
  brokerageExcludedCount: number;
  brokerageShareBps: number | null;

  cryptoMinor: MinorUnitsString | null;
  cryptoCount: number;
  cryptoExcludedCount: number;
  cryptoShareBps: number | null;

  receivablesMinor: MinorUnitsString | null;
  receivablesCount: number;
  receivablesExcludedCount: number;
  receivablesShareBps: number | null;

  /** Separate breakdown for stacked asset-mix bar segments (positive balances only). */
  receivableOnlyMinor: MinorUnitsString | null;
  receivableOnlyCount: number;
  inflowOnlyMinor: MinorUnitsString | null;
  inflowOnlyCount: number;
  otherMinor: MinorUnitsString | null;
  otherCount: number;

  segments: InvestmentMixSegment[];
}

export function exactShareBps(partPositive: bigint, positiveTotal: bigint): number {
  if (positiveTotal <= 0n || partPositive <= 0n) {
    return 0;
  }
  return Number((partPositive * 10000n + positiveTotal / 2n) / positiveTotal);
}

export function formatBpsWidthPercent(bps: number): string {
  const clamped = Math.max(0, Math.min(10000, Math.trunc(bps)));
  const whole = Math.floor(clamped / 100);
  const frac = clamped % 100;
  return `${whole}.${String(frac).padStart(2, "0")}%`;
}

/**
 * Computes exact BigInt KPI summary metrics and proportional asset-mix segments
 * across visible investment accounts.
 * - Unknown balances (balance_minor === null) and missing-quote / unconvertible
 *   foreign-currency accounts are strictly excluded (NEVER treated as 0).
 * - Share basis points only use positive known balances so negative balances
 *   never corrupt asset-mix percentages.
 */
export function computeInvestmentsKpiMetrics(
  rows: readonly InvestmentRowDto[],
  reportingCurrency: string,
  _reportingScale?: number,
): InvestmentsKpiMetrics {
  let totalSum = 0n;
  let positiveTotal = 0n;
  let totalCount = 0;
  let totalExcludedCount = 0;
  let unknownCount = 0;
  let missingQuoteCount = 0;

  let brokerageSum = 0n;
  let brokeragePositive = 0n;
  let brokerageCount = 0;
  let brokerageExcludedCount = 0;

  let cryptoSum = 0n;
  let cryptoPositive = 0n;
  let cryptoCount = 0;
  let cryptoExcludedCount = 0;

  let receivableSum = 0n;
  let receivablePositive = 0n;
  let receivableCount = 0;
  let receivableExcludedCount = 0;

  let inflowSum = 0n;
  let inflowPositive = 0n;
  let inflowCount = 0;
  let inflowExcludedCount = 0;

  let otherSum = 0n;
  let otherPositive = 0n;
  let otherCount = 0;

  for (const row of rows) {
    const acc = row.account;
    const kind = acc.kind.trim().toLowerCase();
    const reportingBalStr = row.missing_quote
      ? null
      : reportingAmountForAccount(acc, reportingCurrency);
    const reportingBal = reportingBalStr !== null ? parseStrictBigInt(reportingBalStr) : null;

    const isBrokerage = kind === "brokerage";
    const isCrypto =
      kind === "crypto_exchange" || kind === "crypto_wallet" || kind === "crypto";
    const isReceivable = kind === "receivable";
    const isInflow = kind === "expected_inflow";

    if (reportingBal !== null) {
      totalSum += reportingBal;
      totalCount += 1;
      const positivePart = reportingBal > 0n ? reportingBal : 0n;
      positiveTotal += positivePart;

      if (isBrokerage) {
        brokerageSum += reportingBal;
        brokeragePositive += positivePart;
        brokerageCount += 1;
      } else if (isCrypto) {
        cryptoSum += reportingBal;
        cryptoPositive += positivePart;
        cryptoCount += 1;
      } else if (isReceivable) {
        receivableSum += reportingBal;
        receivablePositive += positivePart;
        receivableCount += 1;
      } else if (isInflow) {
        inflowSum += reportingBal;
        inflowPositive += positivePart;
        inflowCount += 1;
      } else {
        otherSum += reportingBal;
        otherPositive += positivePart;
        otherCount += 1;
      }
    } else {
      totalExcludedCount += 1;
      if (acc.balance_minor == null) {
        unknownCount += 1;
      } else {
        missingQuoteCount += 1;
      }

      if (isBrokerage) {
        brokerageExcludedCount += 1;
      } else if (isCrypto) {
        cryptoExcludedCount += 1;
      } else if (isReceivable) {
        receivableExcludedCount += 1;
      } else if (isInflow) {
        inflowExcludedCount += 1;
      }
    }
  }

  const receivablesCombinedSum = receivableSum + inflowSum;
  const receivablesCombinedPositive = receivablePositive + inflowPositive;
  const receivablesCombinedCount = receivableCount + inflowCount;
  const receivablesCombinedExcluded = receivableExcludedCount + inflowExcludedCount;

  const brokerageShareBps =
    positiveTotal > 0n && brokerageCount > 0
      ? exactShareBps(brokeragePositive, positiveTotal)
      : null;
  const cryptoShareBps =
    positiveTotal > 0n && cryptoCount > 0
      ? exactShareBps(cryptoPositive, positiveTotal)
      : null;
  const receivablesShareBps =
    positiveTotal > 0n && receivablesCombinedCount > 0
      ? exactShareBps(receivablesCombinedPositive, positiveTotal)
      : null;

  const segments: InvestmentMixSegment[] = [];
  if (positiveTotal > 0n) {
    if (brokeragePositive > 0n) {
      segments.push({
        key: "brokerage",
        amountMinor: brokeragePositive.toString(),
        shareBps: exactShareBps(brokeragePositive, positiveTotal),
        count: brokerageCount,
      });
    }
    if (cryptoPositive > 0n) {
      segments.push({
        key: "crypto",
        amountMinor: cryptoPositive.toString(),
        shareBps: exactShareBps(cryptoPositive, positiveTotal),
        count: cryptoCount,
      });
    }
    if (receivablePositive > 0n) {
      segments.push({
        key: "receivable",
        amountMinor: receivablePositive.toString(),
        shareBps: exactShareBps(receivablePositive, positiveTotal),
        count: receivableCount,
      });
    }
    if (inflowPositive > 0n) {
      segments.push({
        key: "inflow",
        amountMinor: inflowPositive.toString(),
        shareBps: exactShareBps(inflowPositive, positiveTotal),
        count: inflowCount,
      });
    }
    if (otherPositive > 0n) {
      segments.push({
        key: "other",
        amountMinor: otherPositive.toString(),
        shareBps: exactShareBps(otherPositive, positiveTotal),
        count: otherCount,
      });
    }
  }

  return {
    totalInvestedMinor: totalCount > 0 ? totalSum.toString() : null,
    positiveTotalMinor: positiveTotal.toString(),
    totalCount,
    totalExcludedCount,
    unknownCount,
    missingQuoteCount,
    brokerageMinor: brokerageCount > 0 ? brokerageSum.toString() : null,
    brokerageCount,
    brokerageExcludedCount,
    brokerageShareBps,
    cryptoMinor: cryptoCount > 0 ? cryptoSum.toString() : null,
    cryptoCount,
    cryptoExcludedCount,
    cryptoShareBps,
    receivablesMinor:
      receivablesCombinedCount > 0 ? receivablesCombinedSum.toString() : null,
    receivablesCount: receivablesCombinedCount,
    receivablesExcludedCount: receivablesCombinedExcluded,
    receivablesShareBps,
    receivableOnlyMinor: receivableCount > 0 ? receivableSum.toString() : null,
    receivableOnlyCount: receivableCount,
    inflowOnlyMinor: inflowCount > 0 ? inflowSum.toString() : null,
    inflowOnlyCount: inflowCount,
    otherMinor: otherCount > 0 ? otherSum.toString() : null,
    otherCount,
    segments,
  };
}

export interface InvestmentsKpiStripProps {
  rows: readonly InvestmentRowDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const InvestmentsKpiStrip = memo(function InvestmentsKpiStrip({
  rows,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: InvestmentsKpiStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(
    () => computeInvestmentsKpiMetrics(rows, reportingCurrency, reportingScale),
    [reportingCurrency, reportingScale, rows],
  );

  const formattedTotal =
    metrics.totalInvestedMinor !== null
      ? formatMoney(metrics.totalInvestedMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedBrokerage =
    metrics.brokerageMinor !== null
      ? formatMoney(metrics.brokerageMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedCrypto =
    metrics.cryptoMinor !== null
      ? formatMoney(metrics.cryptoMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedReceivables =
    metrics.receivablesMinor !== null
      ? formatMoney(metrics.receivablesMinor, reportingCurrency, reportingScale)
      : dash;

  const shareBadgeClass = maskAmounts
    ? "kpi-tone-badge mono-num"
    : "kpi-tone-badge kpi-tone-badge--info mono-num";

  const segmentLabel = (key: InvestmentMixSegmentKey): string => {
    switch (key) {
      case "brokerage":
        return t("inv-kpi-brokerage");
      case "crypto":
        return t("inv-kpi-crypto");
      case "receivable":
        return t("inv-kpi-mix-receivables");
      case "inflow":
        return t("inv-kpi-mix-inflows");
      case "other":
        return t("inv-kpi-mix-other");
    }
  };

  const trackAriaLabel = maskAmounts
    ? t("inv-kpi-mix-masked")
    : `${t("inv-kpi-mix-label")}: ${metrics.segments
        .map((seg) => `${segmentLabel(seg.key)} ${formatSharePercent(seg.shareBps, dash)}`)
        .join(", ")}`;

  return (
    <div className="inv-kpi-wrap">
      <section
        className="kpi-strip inv-kpi-strip"
        aria-label={t("inv-kpi-aria")}
        data-testid="inv-kpi-strip"
      >
        <div className="kpi-card" data-testid="inv-kpi-total">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("inv-kpi-total")}</span>
          </div>
          <MaskedValue
            as="div"
            value={formattedTotal}
            masked={maskAmounts && metrics.totalInvestedMinor !== null}
            className="kpi-card-value mono-num"
            testId="inv-kpi-total-value"
          />
          <div className="kpi-card-sub">
            <span>{t("inv-kpi-accounts-counted", { count: metrics.totalCount })}</span>
            {metrics.totalExcludedCount > 0 && (
              <span className="kpi-card-excluded" data-testid="inv-kpi-total-excluded">
                {t("inv-kpi-excluded", { count: metrics.totalExcludedCount })}
              </span>
            )}
          </div>
        </div>

        <div className="kpi-card" data-testid="inv-kpi-brokerage">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("inv-kpi-brokerage")}</span>
            {metrics.brokerageShareBps !== null && (
              <MaskedPercentValue
                value={formatSharePercent(metrics.brokerageShareBps, dash)}
                maskAmounts={maskAmounts}
                className={shareBadgeClass}
                testId="inv-kpi-brokerage-share"
              />
            )}
          </div>
          <MaskedValue
            as="div"
            value={formattedBrokerage}
            masked={maskAmounts && metrics.brokerageMinor !== null}
            className="kpi-card-value mono-num"
            testId="inv-kpi-brokerage-value"
          />
          <div className="kpi-card-sub">
            <span>{t("inv-kpi-accounts-counted", { count: metrics.brokerageCount })}</span>
            {metrics.brokerageExcludedCount > 0 && (
              <span className="kpi-card-excluded" data-testid="inv-kpi-brokerage-excluded">
                {t("inv-kpi-excluded", { count: metrics.brokerageExcludedCount })}
              </span>
            )}
          </div>
        </div>

        <div className="kpi-card" data-testid="inv-kpi-crypto">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("inv-kpi-crypto")}</span>
            {metrics.cryptoShareBps !== null && (
              <MaskedPercentValue
                value={formatSharePercent(metrics.cryptoShareBps, dash)}
                maskAmounts={maskAmounts}
                className={shareBadgeClass}
                testId="inv-kpi-crypto-share"
              />
            )}
          </div>
          <MaskedValue
            as="div"
            value={formattedCrypto}
            masked={maskAmounts && metrics.cryptoMinor !== null}
            className="kpi-card-value mono-num"
            testId="inv-kpi-crypto-value"
          />
          <div className="kpi-card-sub">
            <span>{t("inv-kpi-accounts-counted", { count: metrics.cryptoCount })}</span>
            {metrics.cryptoExcludedCount > 0 && (
              <span className="kpi-card-excluded" data-testid="inv-kpi-crypto-excluded">
                {t("inv-kpi-excluded", { count: metrics.cryptoExcludedCount })}
              </span>
            )}
          </div>
        </div>

        <div className="kpi-card" data-testid="inv-kpi-receivables">
          <div className="kpi-card-header">
            <span className="kpi-card-label">{t("inv-kpi-receivables")}</span>
            {metrics.receivablesShareBps !== null && (
              <MaskedPercentValue
                value={formatSharePercent(metrics.receivablesShareBps, dash)}
                maskAmounts={maskAmounts}
                className={shareBadgeClass}
                testId="inv-kpi-receivables-share"
              />
            )}
          </div>
          <MaskedValue
            as="div"
            value={formattedReceivables}
            masked={maskAmounts && metrics.receivablesMinor !== null}
            className="kpi-card-value mono-num"
            testId="inv-kpi-receivables-value"
          />
          <div className="kpi-card-sub">
            <span>{t("inv-kpi-accounts-counted", { count: metrics.receivablesCount })}</span>
            {metrics.receivablesExcludedCount > 0 && (
              <span className="kpi-card-excluded" data-testid="inv-kpi-receivables-excluded">
                {t("inv-kpi-excluded", { count: metrics.receivablesExcludedCount })}
              </span>
            )}
          </div>
        </div>
      </section>

      {metrics.segments.length > 0 && (
        <div
          className="asset-mix-bar-card"
          data-testid="inv-mix-bar"
          data-masked={maskAmounts ? "true" : "false"}
        >
          <div className="asset-mix-header">
            <span className="asset-mix-label">{t("inv-kpi-mix-label")}</span>
            {maskAmounts && (
              <span className="asset-mix-masked-note" data-testid="inv-mix-masked-note">
                {t("inv-kpi-mix-masked")}
              </span>
            )}
          </div>
          <div
            className="asset-mix-track"
            role="img"
            aria-label={trackAriaLabel}
            data-testid="inv-mix-track"
          >
            {maskAmounts ? (
              <div
                className="asset-mix-seg asset-mix-seg--masked"
                style={{ width: "100%" }}
                data-testid="inv-mix-seg-masked"
              />
            ) : (
              metrics.segments.map((seg) => (
                <div
                  key={seg.key}
                  className={`asset-mix-seg asset-mix-seg--${seg.key}`}
                  style={{ width: formatBpsWidthPercent(seg.shareBps) }}
                  title={`${segmentLabel(seg.key)} ${formatSharePercent(seg.shareBps, dash)}`}
                  data-testid={`inv-mix-seg-${seg.key}`}
                  data-share-bps={String(seg.shareBps)}
                />
              ))
            )}
          </div>
          <div className="asset-mix-legend" data-testid="inv-mix-legend">
            {metrics.segments.map((seg) => (
              <span
                key={seg.key}
                className="asset-mix-legend-item"
                data-testid={`inv-mix-legend-${seg.key}`}
              >
                <span
                  className={
                    maskAmounts
                      ? "asset-mix-dot asset-mix-dot--masked"
                      : `asset-mix-dot asset-mix-dot--${seg.key}`
                  }
                  aria-hidden="true"
                />
                <span className="asset-mix-legend-name">{segmentLabel(seg.key)}</span>
                <MaskedPercentValue
                  value={formatSharePercent(seg.shareBps, dash)}
                  maskAmounts={maskAmounts}
                  className="asset-mix-legend-pct"
                  testId={`inv-mix-legend-pct-${seg.key}`}
                />
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});
