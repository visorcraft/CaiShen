// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, parseStrictBigInt } from "@/i18n/format";
import type { InvestmentRowDto, MinorUnitsString } from "@/ipc/types";
import { formatSharePercent } from "./spreadsheet/SpreadsheetPrimitives";
import { isClosedOnDate } from "./StatusFilterBar";

export interface CurrencyExposureItem {
  readonly currency: string;
  readonly scale: number;
  readonly isBaseCurrency: boolean;
  readonly colorVar: string;
  readonly accountCount: number;
  readonly knownBalanceCount: number;
  readonly unknownBalanceCount: number;
  readonly missingFxCount: number;
  /** Exact BigInt sum of known native balances in this currency (null when all balances are unknown). */
  readonly nativeTotalMinor: MinorUnitsString | null;
  /** Exact BigInt sum of base-currency equivalents (null when no account in this currency is convertible). */
  readonly convertedTotalMinor: MinorUnitsString | null;
  /** Exact integer basis-point share (0..=10000) of total positive converted exposure, or null. */
  readonly shareBps: number | null;
}

export interface CurrencyExposureSummary {
  readonly baseCurrency: string;
  readonly currencies: readonly CurrencyExposureItem[];
  readonly totalPositiveConvertedMinor: MinorUnitsString;
  readonly totalOpenAccounts: number;
  readonly totalMissingFxCount: number;
  readonly hasForeignCurrency: boolean;
  /**
   * True when >= 2 distinct currencies exist in the visible open investment accounts,
   * OR when any visible open investment account is denominated in a non-base currency.
   * Keeps single-base-currency books uncluttered while immediately surfacing exposure
   * for multi-currency or foreign-currency portfolios.
   */
  readonly shouldDisplay: boolean;
}

const CURRENCY_COLOR_VARS = [
  "var(--chart-invested)",
  "var(--chart-cash)",
  "var(--chart-retirement)",
  "var(--chart-real-estate)",
  "var(--chart-other-asset)",
  "var(--chart-unallocated)",
] as const;

interface MutableCurrencyBucket {
  currency: string;
  scale: number;
  isBaseCurrency: boolean;
  accountCount: number;
  knownBalanceCount: number;
  unknownBalanceCount: number;
  missingFxCount: number;
  nativeSum: bigint;
  convertedSum: bigint;
  convertedCount: number;
}

function exactShareBps(partPositive: bigint, positiveTotal: bigint): number {
  if (positiveTotal <= 0n || partPositive <= 0n) {
    return 0;
  }
  return Number((partPositive * 10000n + positiveTotal / 2n) / positiveTotal);
}

function formatBpsWidthPercent(bps: number): string {
  const clamped = Math.max(0, Math.min(10000, Math.trunc(bps)));
  const whole = Math.floor(clamped / 100);
  const frac = clamped % 100;
  return `${whole}.${String(frac).padStart(2, "0")}%`;
}

/**
 * Computes exact BigInt multi-currency exposure across open investment accounts.
 * - Closed accounts (`isClosedOnDate(account.closed_on, today)`) are excluded.
 * - Unknown balances (`balance_minor == null`) are tracked via `unknownBalanceCount`
 *   and never treated as 0.
 * - Foreign-currency accounts with known native balance but missing FX conversion
 *   (`missing_quote` or `converted_balance_minor == null`) are tracked via
 *   `missingFxCount` and included in native totals while staying out of base totals.
 * - Share basis points use pure BigInt half-away-from-zero rounding against
 *   `totalPositiveConvertedMinor` (zero JS floats).
 */
export function computeCurrencyExposure(
  rows: readonly InvestmentRowDto[],
  baseCurrency: string,
  today?: string | null,
): CurrencyExposureSummary {
  const normalizedBase = (baseCurrency || "USD").trim().toUpperCase();
  const byCurrency = new Map<string, MutableCurrencyBucket>();
  let totalOpenAccounts = 0;

  for (const row of rows) {
    const acc = row.account;
    if (isClosedOnDate(acc.closed_on, today)) {
      continue;
    }
    totalOpenAccounts += 1;

    const code = (acc.currency || normalizedBase).trim().toUpperCase();
    const isBaseCurrency = code === normalizedBase;
    let bucket = byCurrency.get(code);
    if (!bucket) {
      const scale =
        typeof acc.currency_scale === "number" &&
        Number.isInteger(acc.currency_scale) &&
        acc.currency_scale >= 0
          ? acc.currency_scale
          : defaultCurrencyScale(code);
      bucket = {
        currency: code,
        scale,
        isBaseCurrency,
        accountCount: 0,
        knownBalanceCount: 0,
        unknownBalanceCount: 0,
        missingFxCount: 0,
        nativeSum: 0n,
        convertedSum: 0n,
        convertedCount: 0,
      };
      byCurrency.set(code, bucket);
    }

    bucket.accountCount += 1;

    const nativeBal =
      acc.balance_minor !== null && acc.balance_minor !== undefined
        ? parseStrictBigInt(acc.balance_minor)
        : null;

    if (nativeBal === null) {
      bucket.unknownBalanceCount += 1;
      continue;
    }

    bucket.knownBalanceCount += 1;
    bucket.nativeSum += nativeBal;

    let convertedBal: bigint | null = null;
    if (isBaseCurrency) {
      convertedBal =
        acc.converted_balance_minor !== null && acc.converted_balance_minor !== undefined
          ? parseStrictBigInt(acc.converted_balance_minor)
          : nativeBal;
    } else if (!row.missing_quote) {
      convertedBal =
        acc.converted_balance_minor !== null && acc.converted_balance_minor !== undefined
          ? parseStrictBigInt(acc.converted_balance_minor)
          : null;
    }

    if (convertedBal !== null) {
      bucket.convertedCount += 1;
      bucket.convertedSum += convertedBal;
    } else {
      bucket.missingFxCount += 1;
    }
  }

  let totalPositiveConverted = 0n;
  let totalMissingFxCount = 0;
  const buckets = Array.from(byCurrency.values());
  for (const bucket of buckets) {
    totalMissingFxCount += bucket.missingFxCount;
    if (bucket.convertedCount > 0 && bucket.convertedSum > 0n) {
      totalPositiveConverted += bucket.convertedSum;
    }
  }

  buckets.sort((a, b) => {
    const aHasConv = a.convertedCount > 0;
    const bHasConv = b.convertedCount > 0;
    if (aHasConv !== bHasConv) {
      return aHasConv ? -1 : 1;
    }
    if (a.convertedSum !== b.convertedSum) {
      return a.convertedSum > b.convertedSum ? -1 : 1;
    }
    const aHasNative = a.knownBalanceCount > 0;
    const bHasNative = b.knownBalanceCount > 0;
    if (aHasNative !== bHasNative) {
      return aHasNative ? -1 : 1;
    }
    if (a.nativeSum !== b.nativeSum) {
      return a.nativeSum > b.nativeSum ? -1 : 1;
    }
    return a.currency.localeCompare(b.currency);
  });

  const currencies: CurrencyExposureItem[] = buckets.map((bucket, idx) => {
    const shareBps =
      totalPositiveConverted > 0n && bucket.convertedCount > 0 && bucket.convertedSum > 0n
        ? exactShareBps(bucket.convertedSum, totalPositiveConverted)
        : null;
    return {
      currency: bucket.currency,
      scale: bucket.scale,
      isBaseCurrency: bucket.isBaseCurrency,
      colorVar: CURRENCY_COLOR_VARS[idx % CURRENCY_COLOR_VARS.length]!,
      accountCount: bucket.accountCount,
      knownBalanceCount: bucket.knownBalanceCount,
      unknownBalanceCount: bucket.unknownBalanceCount,
      missingFxCount: bucket.missingFxCount,
      nativeTotalMinor: bucket.knownBalanceCount > 0 ? bucket.nativeSum.toString() : null,
      convertedTotalMinor: bucket.convertedCount > 0 ? bucket.convertedSum.toString() : null,
      shareBps,
    };
  });

  const hasForeignCurrency = currencies.some((c) => !c.isBaseCurrency);
  const shouldDisplay = currencies.length >= 2 || hasForeignCurrency;

  return {
    baseCurrency: normalizedBase,
    currencies,
    totalPositiveConvertedMinor: totalPositiveConverted.toString(),
    totalOpenAccounts,
    totalMissingFxCount,
    hasForeignCurrency,
    shouldDisplay,
  };
}

export interface InvestmentsCurrencyStripProps {
  rows: readonly InvestmentRowDto[];
  reportingCurrency: string;
  reportingScale: number;
  today?: string | null;
  maskAmounts?: boolean;
  lockEpoch?: number;
}

export const InvestmentsCurrencyStrip = memo(function InvestmentsCurrencyStrip({
  rows,
  reportingCurrency,
  reportingScale,
  today,
  maskAmounts = false,
  lockEpoch = 0,
}: InvestmentsCurrencyStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const [pinnedCurrency, setPinnedCurrency] = useState<string | null>(null);
  const [hoveredCurrency, setHoveredCurrency] = useState<string | null>(null);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);

  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    if (pinnedCurrency !== null) {
      setPinnedCurrency(null);
    }
    if (hoveredCurrency !== null) {
      setHoveredCurrency(null);
    }
  }

  const activeCurrency = pinnedCurrency ?? hoveredCurrency;

  const summary = useMemo(
    () => computeCurrencyExposure(rows, reportingCurrency, today),
    [reportingCurrency, rows, today],
  );

  if (!summary.shouldDisplay) {
    return null;
  }

  const barSegments = summary.currencies.filter(
    (item) => item.shareBps !== null && item.shareBps > 0,
  );

  const trackAriaLabel = maskAmounts
    ? t("inv-currency-masked-note")
    : `${t("inv-currency-title")}: ${barSegments
        .map((item) => `${item.currency} ${formatSharePercent(item.shareBps, dash)}`)
        .join(", ")}`;

  const handleTogglePinned = (code: string) => {
    setPinnedCurrency((prev) => (prev === code ? null : code));
  };

  return (
    <section
      className="inv-currency-strip"
      aria-label={t("inv-currency-aria")}
      data-testid="inv-currency-strip"
      data-masked={maskAmounts ? "true" : "false"}
    >
      <div className="inv-currency-header">
        <div className="inv-currency-title-group">
          <span className="inv-currency-title">{t("inv-currency-title")}</span>
          <span className="tag-badge mono-num" data-testid="inv-currency-count">
            {t("inv-currency-count", { count: summary.currencies.length })}
          </span>
        </div>
        <div className="inv-currency-header-meta">
          {maskAmounts && (
            <span className="inv-currency-masked-note" data-testid="inv-currency-masked-note">
              {t("inv-currency-masked-note")}
            </span>
          )}
          {summary.totalMissingFxCount > 0 && (
            <span
              className="status-badge status-badge--aging mono-num"
              data-testid="inv-currency-missing-fx-total"
            >
              {t("inv-currency-missing-fx", { count: summary.totalMissingFxCount })}
            </span>
          )}
        </div>
      </div>

      {barSegments.length > 0 && (
        <div
          className="inv-currency-track"
          role="img"
          aria-label={trackAriaLabel}
          data-testid="inv-currency-track"
        >
          {maskAmounts ? (
            <div
              className="inv-currency-seg inv-currency-seg--masked"
              style={{ width: "100%" }}
              data-testid="inv-currency-seg-masked"
            />
          ) : (
            barSegments.map((item) => {
              const isActive = activeCurrency === item.currency;
              const isDim = activeCurrency !== null && !isActive;
              const pctText = formatSharePercent(item.shareBps, dash);
              const convText =
                item.convertedTotalMinor !== null
                  ? formatMoney(item.convertedTotalMinor, reportingCurrency, reportingScale)
                  : dash;
              return (
                <div
                  key={item.currency}
                  className={[
                    "inv-currency-seg",
                    isActive ? "inv-currency-seg--active" : "",
                    isDim ? "inv-currency-seg--dim" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    width: formatBpsWidthPercent(item.shareBps!),
                    backgroundColor: item.colorVar,
                  }}
                  title={`${item.currency}: ${convText} (${pctText})`}
                  data-testid={`inv-currency-seg-${item.currency}`}
                  data-currency={item.currency}
                  data-share-bps={String(item.shareBps)}
                  data-active={isActive ? "true" : "false"}
                  onMouseEnter={() => setHoveredCurrency(item.currency)}
                  onMouseLeave={() =>
                    setHoveredCurrency((prev) => (prev === item.currency ? null : prev))
                  }
                />
              );
            })
          )}
        </div>
      )}

      <div className="inv-currency-pills" data-testid="inv-currency-pills">
        {summary.currencies.map((item) => {
          const isActive = activeCurrency === item.currency;
          const nativeFormatted =
            item.nativeTotalMinor !== null
              ? formatMoney(item.nativeTotalMinor, item.currency, item.scale)
              : dash;
          const convertedFormatted =
            item.convertedTotalMinor !== null
              ? formatMoney(item.convertedTotalMinor, reportingCurrency, reportingScale)
              : dash;
          const shareText = formatSharePercent(item.shareBps, dash);

          return (
            <button
              key={item.currency}
              type="button"
              className={[
                "inv-currency-pill",
                isActive ? "inv-currency-pill--active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-testid={`inv-currency-pill-${item.currency}`}
              data-currency={item.currency}
              data-active={isActive ? "true" : "false"}
              aria-pressed={pinnedCurrency === item.currency}
              onMouseEnter={() => setHoveredCurrency(item.currency)}
              onMouseLeave={() =>
                setHoveredCurrency((prev) => (prev === item.currency ? null : prev))
              }
              onFocus={() => setHoveredCurrency(item.currency)}
              onBlur={() =>
                setHoveredCurrency((prev) => (prev === item.currency ? null : prev))
              }
              onClick={() => handleTogglePinned(item.currency)}
            >
              <span
                className={
                  maskAmounts
                    ? "inv-currency-dot inv-currency-dot--masked"
                    : "inv-currency-dot"
                }
                style={maskAmounts ? undefined : { backgroundColor: item.colorVar }}
                aria-hidden="true"
              />
              <span className="inv-currency-code">{item.currency}</span>
              {item.isBaseCurrency && (
                <span className="inv-currency-base-tag">{t("inv-currency-base-badge")}</span>
              )}
              <span
                className="inv-currency-acct-count mono-num"
                data-testid={`inv-currency-accts-${item.currency}`}
              >
                {t("inv-currency-accounts", { count: item.accountCount })}
              </span>
              {maskAmounts ? (
                <span
                  className="mono-num inv-currency-native amount-masked"
                  data-masked="true"
                  data-mask-dots="true"
                  data-testid={`inv-currency-native-${item.currency}`}
                >
                  ••••
                </span>
              ) : (
                <span
                  className="mono-num inv-currency-native"
                  data-testid={`inv-currency-native-${item.currency}`}
                >
                  {nativeFormatted}
                </span>
              )}
              {!item.isBaseCurrency && item.convertedTotalMinor !== null && (
                maskAmounts ? (
                  <span
                    className="mono-num inv-currency-converted amount-masked"
                    data-masked="true"
                    data-mask-dots="true"
                    data-testid={`inv-currency-converted-${item.currency}`}
                  >
                    ••••
                  </span>
                ) : (
                  <span
                    className="mono-num inv-currency-converted"
                    data-testid={`inv-currency-converted-${item.currency}`}
                  >
                    ({convertedFormatted})
                  </span>
                )
              )}
              {item.shareBps !== null && (
                maskAmounts ? (
                  <span
                    className="mono-num inv-currency-share amount-masked"
                    data-masked="true"
                    data-mask-dots="true"
                    data-testid={`inv-currency-share-${item.currency}`}
                  >
                    ••••
                  </span>
                ) : (
                  <span
                    className="mono-num inv-currency-share"
                    data-testid={`inv-currency-share-${item.currency}`}
                  >
                    {shareText}
                  </span>
                )
              )}
              {item.missingFxCount > 0 && (
                <span
                  className="inv-currency-warn-pill mono-num"
                  data-testid={`inv-currency-missing-fx-${item.currency}`}
                >
                  {t("inv-currency-missing-fx", { count: item.missingFxCount })}
                </span>
              )}
              {item.unknownBalanceCount > 0 && (
                <span
                  className="inv-currency-unknown-pill mono-num"
                  data-testid={`inv-currency-unknown-${item.currency}`}
                >
                  {t("inv-currency-unknown-balance", { count: item.unknownBalanceCount })}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
});
