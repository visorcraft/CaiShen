// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, parseStrictBigInt } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { EducationFundingDto } from "@/ipc/types";
import { formatBpsAsCssPercent, formatShareBps } from "./NetWorthBucketBar";

export type EducationFundingSourceKey =
  | "scholarship"
  | "grant"
  | "withdrawal_529"
  | "out_of_pocket"
  | "other";

export type EducationFundingSourceFilter = "all" | EducationFundingSourceKey;

export interface EducationFundingBreakdownSegment {
  readonly kind: EducationFundingSourceKey;
  readonly colorVar: string;
  readonly amountMinor: bigint;
  /** Exact integer basis-point share (0n..=10000n), half-away-from-zero BigInt. */
  readonly shareBps: bigint;
  readonly itemCount: number;
}

export interface EducationFundingBreakdown {
  readonly currency: string;
  readonly segments: readonly EducationFundingBreakdownSegment[];
  readonly totalMinor: bigint;
  readonly totalItemCount: number;
  readonly otherCurrencyCount: number;
  readonly hasData: boolean;
}

const CANONICAL_SOURCE_ORDER: readonly EducationFundingSourceKey[] = [
  "scholarship",
  "grant",
  "withdrawal_529",
  "out_of_pocket",
  "other",
];

const SOURCE_ORDER_INDEX: Readonly<Record<EducationFundingSourceKey, number>> = {
  scholarship: 0,
  grant: 1,
  withdrawal_529: 2,
  out_of_pocket: 3,
  other: 4,
};

const SOURCE_COLOR_VARS: Readonly<Record<EducationFundingSourceKey, string>> = {
  scholarship: "var(--chart-invested)",
  grant: "var(--chart-cash)",
  withdrawal_529: "var(--chart-retirement)",
  out_of_pocket: "var(--chart-real-estate)",
  other: "var(--chart-other-asset)",
};

const SOURCE_LABEL_KEYS: Readonly<Record<EducationFundingSourceKey, StaticMessageId>> = {
  scholarship: "edu-funding-kind-scholarship",
  grant: "edu-funding-kind-grant",
  withdrawal_529: "edu-funding-kind-withdrawal-529",
  out_of_pocket: "edu-funding-kind-out-of-pocket",
  other: "edu-funding-kind-other",
};

/**
 * Maps a raw `EducationFundingDto.kind` string into a canonical funding source bucket.
 * Returns `null` for `"tuition"` (a tuition charge rather than a funding source).
 */
export function classifyEducationFundingSource(
  kind: string | null | undefined,
): EducationFundingSourceKey | null {
  const normalized = (kind ?? "").trim().toLowerCase();
  if (!normalized || normalized === "tuition") {
    return null;
  }
  switch (normalized) {
    case "scholarship":
      return "scholarship";
    case "grant":
      return "grant";
    case "withdrawal_529":
      return "withdrawal_529";
    case "out_of_pocket":
      return "out_of_pocket";
    default:
      return "other";
  }
}

export function getEducationFundingSourceLabelKey(
  kind: EducationFundingSourceKey,
): StaticMessageId {
  return SOURCE_LABEL_KEYS[kind];
}

/**
 * Filters funding entries by the active source filter (zero extra IPCs).
 */
export function filterEducationFundingBySource(
  items: readonly EducationFundingDto[],
  filter: EducationFundingSourceFilter,
): EducationFundingDto[] {
  if (filter === "all") {
    return [...items];
  }
  return items.filter((item) => classifyEducationFundingSource(item.kind) === filter);
}

interface ParsedFundingItem {
  readonly kind: EducationFundingSourceKey;
  readonly currency: string;
  readonly amountMinor: bigint;
}

/**
 * Computes exact BigInt totals and half-away-from-zero integer `shareBps`
 * (`(amount * 10000n + total / 2n) / total`) per education funding source type.
 *
 * - Excludes `"tuition"` charges and items with non-positive or unparseable amounts.
 * - Uses `baseCurrency` when any valid funding item matches it; otherwise if all valid
 *   funding items share a single currency, uses that currency cleanly; otherwise uses
 *   the most frequent currency and tracks remaining items in `otherCurrencyCount`.
 * - Segments are sorted by `amountMinor` descending (ties broken by canonical kind order).
 */
export function computeEducationFundingBreakdown(
  items: readonly EducationFundingDto[],
  baseCurrency: string,
): EducationFundingBreakdown {
  const normalizedBase = (baseCurrency || "USD").trim().toUpperCase();
  const parsedItems: ParsedFundingItem[] = [];
  const currencyCounts = new Map<string, number>();

  for (const item of items) {
    const sourceKind = classifyEducationFundingSource(item.kind);
    if (sourceKind === null) {
      continue;
    }
    const amount = parseStrictBigInt(item.amount_minor);
    if (amount === null || amount <= 0n) {
      continue;
    }
    const currency = (item.currency_code || normalizedBase).trim().toUpperCase();
    parsedItems.push({
      kind: sourceKind,
      currency,
      amountMinor: amount,
    });
    currencyCounts.set(currency, (currencyCounts.get(currency) ?? 0) + 1);
  }

  if (parsedItems.length === 0) {
    return {
      currency: normalizedBase,
      segments: [],
      totalMinor: 0n,
      totalItemCount: 0,
      otherCurrencyCount: 0,
      hasData: false,
    };
  }

  let displayCurrency = normalizedBase;
  if (!currencyCounts.has(normalizedBase)) {
    if (currencyCounts.size === 1) {
      displayCurrency = parsedItems[0]!.currency;
    } else {
      let bestCurrency = "";
      let bestCount = -1;
      for (const [code, count] of currencyCounts.entries()) {
        if (count > bestCount || (count === bestCount && code < bestCurrency)) {
          bestCurrency = code;
          bestCount = count;
        }
      }
      displayCurrency = bestCurrency || normalizedBase;
    }
  }

  const totalsByKind = new Map<EducationFundingSourceKey, { amountMinor: bigint; itemCount: number }>();
  let totalMinor = 0n;
  let totalItemCount = 0;
  let otherCurrencyCount = 0;

  for (const entry of parsedItems) {
    if (entry.currency !== displayCurrency) {
      otherCurrencyCount += 1;
      continue;
    }
    const existing = totalsByKind.get(entry.kind);
    if (existing) {
      existing.amountMinor += entry.amountMinor;
      existing.itemCount += 1;
    } else {
      totalsByKind.set(entry.kind, {
        amountMinor: entry.amountMinor,
        itemCount: 1,
      });
    }
    totalMinor += entry.amountMinor;
    totalItemCount += 1;
  }

  if (totalMinor <= 0n || totalItemCount === 0) {
    return {
      currency: displayCurrency,
      segments: [],
      totalMinor: 0n,
      totalItemCount: 0,
      otherCurrencyCount,
      hasData: false,
    };
  }

  const rawSegments: EducationFundingBreakdownSegment[] = [];
  for (const kind of CANONICAL_SOURCE_ORDER) {
    const bucket = totalsByKind.get(kind);
    if (!bucket || bucket.amountMinor <= 0n) {
      continue;
    }
    const shareBps = (bucket.amountMinor * 10000n + totalMinor / 2n) / totalMinor;
    rawSegments.push({
      kind,
      colorVar: SOURCE_COLOR_VARS[kind],
      amountMinor: bucket.amountMinor,
      shareBps,
      itemCount: bucket.itemCount,
    });
  }

  rawSegments.sort((a, b) => {
    if (a.amountMinor !== b.amountMinor) {
      return b.amountMinor > a.amountMinor ? 1 : -1;
    }
    return SOURCE_ORDER_INDEX[a.kind] - SOURCE_ORDER_INDEX[b.kind];
  });

  return {
    currency: displayCurrency,
    segments: rawSegments,
    totalMinor,
    totalItemCount,
    otherCurrencyCount,
    hasData: rawSegments.length > 0,
  };
}

export interface EducationFundingBreakdownBarProps {
  items: readonly EducationFundingDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  lockEpoch?: number;
  activeKind?: EducationFundingSourceFilter;
  onSelectKind?: (next: EducationFundingSourceFilter) => void;
}

export const EducationFundingBreakdownBar = memo(function EducationFundingBreakdownBar({
  items,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  lockEpoch = 0,
  activeKind: controlledActiveKind,
  onSelectKind,
}: EducationFundingBreakdownBarProps) {
  const { t, formatMoney, formatInt } = useI18n();

  const [hoveredKind, setHoveredKind] = useState<EducationFundingSourceKey | null>(null);
  const [localActiveKind, setLocalActiveKind] = useState<EducationFundingSourceFilter>("all");
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);

  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    if (hoveredKind !== null) {
      setHoveredKind(null);
    }
    if (localActiveKind !== "all") {
      setLocalActiveKind("all");
    }
  }

  const effectiveActiveKind: EducationFundingSourceFilter =
    controlledActiveKind !== undefined ? controlledActiveKind : localActiveKind;

  const breakdown = useMemo(
    () => computeEducationFundingBreakdown(items, reportingCurrency),
    [items, reportingCurrency],
  );

  if (!breakdown.hasData) {
    return null;
  }

  const displayScale =
    breakdown.currency === reportingCurrency.trim().toUpperCase()
      ? reportingScale
      : defaultCurrencyScale(breakdown.currency);

  const highlightedKind: EducationFundingSourceKey | null =
    effectiveActiveKind !== "all" ? effectiveActiveKind : hoveredKind;

  const handleToggleKind = (kind: EducationFundingSourceKey) => {
    const next: EducationFundingSourceFilter = effectiveActiveKind === kind ? "all" : kind;
    if (onSelectKind) {
      onSelectKind(next);
    } else {
      setLocalActiveKind(next);
    }
  };

  const handleClearFilter = () => {
    if (onSelectKind) {
      onSelectKind("all");
    } else {
      setLocalActiveKind("all");
    }
  };

  const trackAriaLabel = maskAmounts
    ? t("edu-funding-breakdown-masked-note")
    : `${t("edu-funding-breakdown-title")}: ${breakdown.segments
        .map((seg) => `${t(SOURCE_LABEL_KEYS[seg.kind])} ${formatShareBps(seg.shareBps)}`)
        .join(", ")}`;

  return (
    <section
      className="edu-funding-mix-bar"
      aria-label={t("edu-funding-breakdown-aria")}
      data-testid="edu-funding-breakdown-bar"
      data-masked={maskAmounts ? "true" : "false"}
      data-active-kind={effectiveActiveKind}
      data-currency={breakdown.currency}
    >
      <div className="edu-funding-mix-header">
        <div className="edu-funding-mix-title-group">
          <strong className="edu-funding-mix-title">{t("edu-funding-breakdown-title")}</strong>
          <span className="tag-badge mono-num" data-testid="edu-funding-breakdown-count">
            {t("edu-funding-breakdown-entries", { count: breakdown.totalItemCount })}
          </span>
          {!maskAmounts && (
            <span
              className="edu-funding-mix-total mono-num"
              data-testid="edu-funding-breakdown-total"
            >
              {formatMoney(breakdown.totalMinor.toString(), breakdown.currency, displayScale)}
            </span>
          )}
        </div>
        <div className="edu-funding-mix-header-meta">
          {maskAmounts && (
            <span
              className="edu-funding-mix-masked-note"
              data-testid="edu-funding-breakdown-masked-note"
            >
              {t("edu-funding-breakdown-masked-note")}
            </span>
          )}
          {breakdown.otherCurrencyCount > 0 && (
            <span
              className="status-badge status-badge--aging mono-num"
              data-testid="edu-funding-breakdown-other-currency"
            >
              {t("edu-funding-breakdown-other-currency", {
                count: breakdown.otherCurrencyCount,
              })}
            </span>
          )}
          {effectiveActiveKind !== "all" && (
            <button
              type="button"
              className="btn-sm btn-subtle"
              data-testid="edu-funding-breakdown-clear"
              onClick={handleClearFilter}
            >
              {t("edu-funding-breakdown-clear-filter")}
            </button>
          )}
        </div>
      </div>

      <div
        className="edu-funding-mix-track"
        role="img"
        aria-label={trackAriaLabel}
        data-testid="edu-funding-breakdown-track"
      >
        {maskAmounts ? (
          <div
            className="edu-funding-mix-seg edu-funding-mix-seg--masked"
            style={{ width: "100%" }}
            data-testid="edu-funding-breakdown-seg-masked"
          />
        ) : (
          breakdown.segments.map((seg) => {
            const label = t(SOURCE_LABEL_KEYS[seg.kind]);
            const pctText = formatShareBps(seg.shareBps);
            const isActive = highlightedKind === seg.kind;
            const isDim = highlightedKind !== null && !isActive;
            const amountText = formatMoney(
              seg.amountMinor.toString(),
              breakdown.currency,
              displayScale,
            );
            return (
              <div
                key={seg.kind}
                className={[
                  "edu-funding-mix-seg",
                  "edu-funding-mix-seg--interactive",
                  isActive ? "edu-funding-mix-seg--active" : "",
                  isDim ? "edu-funding-mix-seg--dim" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{
                  width: formatBpsAsCssPercent(seg.shareBps),
                  backgroundColor: seg.colorVar,
                }}
                title={`${label}: ${amountText} (${pctText})`}
                data-testid={`edu-funding-breakdown-seg-${seg.kind}`}
                data-source-kind={seg.kind}
                data-share-bps={seg.shareBps.toString()}
                data-active={isActive ? "true" : "false"}
                onMouseEnter={() => setHoveredKind(seg.kind)}
                onMouseLeave={() => setHoveredKind((prev) => (prev === seg.kind ? null : prev))}
                onClick={() => handleToggleKind(seg.kind)}
              />
            );
          })
        )}
      </div>

      <div className="edu-funding-mix-legend" data-testid="edu-funding-breakdown-legend">
        {breakdown.segments.map((seg) => {
          const label = t(SOURCE_LABEL_KEYS[seg.kind]);
          const isSelected = effectiveActiveKind === seg.kind;
          const isActive = highlightedKind === seg.kind;
          const amountFormatted = formatMoney(
            seg.amountMinor.toString(),
            breakdown.currency,
            displayScale,
          );
          const shareFormatted = formatShareBps(seg.shareBps);

          return (
            <button
              key={seg.kind}
              type="button"
              className={[
                "edu-funding-mix-pill",
                "edu-funding-mix-pill--interactive",
                isActive ? "edu-funding-mix-pill--active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-testid={`edu-funding-breakdown-pill-${seg.kind}`}
              data-source-kind={seg.kind}
              data-active={isActive ? "true" : "false"}
              aria-pressed={isSelected}
              aria-label={t("edu-funding-breakdown-filter-hint", { source: label })}
              onMouseEnter={() => setHoveredKind(seg.kind)}
              onMouseLeave={() => setHoveredKind((prev) => (prev === seg.kind ? null : prev))}
              onFocus={() => setHoveredKind(seg.kind)}
              onBlur={() => setHoveredKind((prev) => (prev === seg.kind ? null : prev))}
              onClick={() => handleToggleKind(seg.kind)}
            >
              <span
                className={
                  maskAmounts
                    ? "edu-funding-mix-dot edu-funding-mix-dot--masked"
                    : "edu-funding-mix-dot"
                }
                style={maskAmounts ? undefined : { backgroundColor: seg.colorVar }}
                aria-hidden="true"
              />
              <span className="edu-funding-mix-pill-label">{label}</span>
              <span
                className="mono-num edu-funding-mix-pill-count"
                data-testid={`edu-funding-breakdown-count-${seg.kind}`}
              >
                ({formatInt(seg.itemCount)})
              </span>
              {maskAmounts ? (
                <span
                  className="mono-num edu-funding-mix-pill-amount amount-masked"
                  data-masked="true"
                  data-mask-dots="true"
                  data-testid={`edu-funding-breakdown-amount-${seg.kind}`}
                >
                  ••••
                </span>
              ) : (
                <span
                  className="mono-num edu-funding-mix-pill-amount"
                  data-testid={`edu-funding-breakdown-amount-${seg.kind}`}
                >
                  {amountFormatted}
                </span>
              )}
              {maskAmounts ? (
                <span
                  className="mono-num edu-funding-mix-pill-pct amount-masked"
                  data-masked="true"
                  data-mask-dots="true"
                  data-testid={`edu-funding-breakdown-pct-${seg.kind}`}
                >
                  ••••
                </span>
              ) : (
                <span
                  className="mono-num edu-funding-mix-pill-pct"
                  data-testid={`edu-funding-breakdown-pct-${seg.kind}`}
                >
                  {shareFormatted}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
});
