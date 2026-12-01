// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { BudgetLineDto } from "@/ipc/types";
import { MaskedPercentValue, MaskedValue } from "./MaskedValue";

export type BudgetCategoryEntryInput = Pick<
  BudgetLineDto,
  "category" | "effective_monthly_minor"
> &
  Partial<Pick<BudgetLineDto, "included" | "prepaid_skips_this_month">>;

export interface BudgetCategorySegment {
  /** Stable internal key for React rendering. */
  key: string;
  /** Trimmed category name (empty string for uncategorized, `"Other"` for folded bucket). */
  category: string;
  /** Exact BigInt monthly spend in reporting minor units (`> 0n`). */
  amountMinor: bigint;
  /** Exact BigInt share in basis points (`0n..10000n`), half-away-from-zero rounded. */
  shareBps: bigint;
  /** Number of active budget lines contributing to this segment. */
  lineCount: number;
  /** True when this segment represents the folded remainder beyond `maxPrimary`. */
  isOther: boolean;
  /** True when this segment represents entries with an empty/blank category. */
  isUncategorized: boolean;
  /** Semantic palette slot index (`0..5`) for `.budget-cat-seg--{paletteIndex}`. */
  paletteIndex: number;
}

export interface BudgetCategoryBreakdownResult {
  /** Exact BigInt total positive monthly spend across all active categories. */
  totalMinor: bigint;
  /** Top `maxPrimary` categories plus optional folded `"Other"` bucket. */
  segments: BudgetCategorySegment[];
  /** Total distinct categories with positive monthly spend before folding. */
  totalCategoryCount: number;
  /** Number of categories folded into the `"Other"` bucket (`0` when not folded). */
  foldedCategoryCount: number;
}

const UNCATEGORIZED_KEY = "__uncategorized__";
const OTHER_BUCKET_KEY = "__other_folded__";
const MAX_PALETTE_SLOTS = 6;

/**
 * Computes exact BigInt share in basis points (`0n..10000n`) using
 * half-away-from-zero rounding: `(part * 10000n + total / 2n) / total`.
 */
export function computeExactShareBps(partMinor: bigint, totalMinor: bigint): bigint {
  if (totalMinor <= 0n || partMinor <= 0n) {
    return 0n;
  }
  return (partMinor * 10000n + totalMinor / 2n) / totalMinor;
}

/**
 * Formats an exact BigInt share in basis points (`0n..10000n`) into a 1-decimal
 * percentage string (e.g. `42.5%`, `100.0%`) using pure BigInt arithmetic.
 */
export function formatCategoryShareBps(bps: bigint): string {
  const clamped = bps < 0n ? 0n : bps;
  const tenths = (clamped + 5n) / 10n;
  const whole = tenths / 10n;
  const frac = tenths % 10n;
  return `${whole.toString()}.${frac.toString()}%`;
}

/**
 * Formats an exact BigInt share in basis points (`0n..10000n`) into a CSS width
 * percentage string (`0.00%`..`100.00%`) using pure BigInt arithmetic.
 */
function formatBpsWidthPercent(bps: bigint): string {
  const clamped = bps < 0n ? 0n : bps > 10000n ? 10000n : bps;
  const whole = clamped / 100n;
  const frac = clamped % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, "0")}%`;
}

/**
 * Aggregates active monthly budget line outflows by category using exact BigInt
 * arithmetic:
 * - Skips excluded lines (`included === false`), prepaid-skipped lines
 *   (`prepaid_skips_this_month === true`), and non-positive amounts (`<= 0n`).
 * - Groups categories case-insensitively by trimmed name; blank categories map
 *   to an uncategorized bucket.
 * - Sorts descending by exact BigInt amount with deterministic alphabetical
 *   tie-breaking by category name (named categories before uncategorized).
 * - Keeps the top `maxPrimary` (default `5`) categories and folds any remaining
 *   categories into a single `"Other"` bucket.
 */
export function computeBudgetCategoryBreakdown(
  entries: readonly BudgetCategoryEntryInput[],
  maxPrimary = 5,
): BudgetCategoryBreakdownResult {
  const limit = Math.max(0, Math.trunc(maxPrimary));

  interface Acc {
    key: string;
    category: string;
    amountMinor: bigint;
    lineCount: number;
    isUncategorized: boolean;
  }

  const byCategory = new Map<string, Acc>();
  let totalMinor = 0n;

  for (const entry of entries) {
    if (entry.included === false || entry.prepaid_skips_this_month === true) {
      continue;
    }
    const amount = parseStrictBigInt(entry.effective_monthly_minor);
    if (amount === null || amount <= 0n) {
      continue;
    }

    const trimmed = (entry.category ?? "").trim();
    const isUncategorized = trimmed.length === 0;
    const mapKey = isUncategorized ? UNCATEGORIZED_KEY : trimmed.toLowerCase();

    totalMinor += amount;
    const existing = byCategory.get(mapKey);
    if (existing) {
      existing.amountMinor += amount;
      existing.lineCount += 1;
    } else {
      byCategory.set(mapKey, {
        key: mapKey,
        category: trimmed,
        amountMinor: amount,
        lineCount: 1,
        isUncategorized,
      });
    }
  }

  if (totalMinor <= 0n || byCategory.size === 0) {
    return {
      totalMinor: 0n,
      segments: [],
      totalCategoryCount: 0,
      foldedCategoryCount: 0,
    };
  }

  const sorted = Array.from(byCategory.values()).sort((a, b) => {
    if (a.amountMinor !== b.amountMinor) {
      return a.amountMinor > b.amountMinor ? -1 : 1;
    }
    // Named categories sort ahead of uncategorized on exact amount ties.
    if (a.isUncategorized !== b.isUncategorized) {
      return a.isUncategorized ? 1 : -1;
    }
    const lowerCmp = a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    if (lowerCmp !== 0) {
      return lowerCmp;
    }
    return a.category < b.category ? -1 : a.category > b.category ? 1 : 0;
  });

  const primary = sorted.slice(0, limit);
  const remainder = sorted.slice(limit);

  const segments: BudgetCategorySegment[] = primary.map((item, idx) => ({
    key: item.key,
    category: item.category,
    amountMinor: item.amountMinor,
    shareBps: computeExactShareBps(item.amountMinor, totalMinor),
    lineCount: item.lineCount,
    isOther: false,
    isUncategorized: item.isUncategorized,
    paletteIndex: idx % MAX_PALETTE_SLOTS,
  }));

  if (remainder.length > 0) {
    let otherAmount = 0n;
    let otherLines = 0;
    for (const item of remainder) {
      otherAmount += item.amountMinor;
      otherLines += item.lineCount;
    }
    segments.push({
      key: OTHER_BUCKET_KEY,
      category: "Other",
      amountMinor: otherAmount,
      shareBps: computeExactShareBps(otherAmount, totalMinor),
      lineCount: otherLines,
      isOther: true,
      isUncategorized: false,
      paletteIndex: Math.min(segments.length, MAX_PALETTE_SLOTS - 1),
    });
  }

  return {
    totalMinor,
    segments,
    totalCategoryCount: sorted.length,
    foldedCategoryCount: remainder.length,
  };
}

export interface BudgetCategoryBreakdownProps {
  lines: readonly BudgetCategoryEntryInput[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  maxPrimary?: number;
}

export const BudgetCategoryBreakdown = memo(function BudgetCategoryBreakdown({
  lines,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  maxPrimary = 5,
}: BudgetCategoryBreakdownProps) {
  const { t, formatMoney } = useI18n();

  const breakdown = useMemo(
    () => computeBudgetCategoryBreakdown(lines, maxPrimary),
    [lines, maxPrimary],
  );

  if (breakdown.totalMinor <= 0n || breakdown.segments.length === 0) {
    return null;
  }

  const labelForSegment = (seg: BudgetCategorySegment): string => {
    if (seg.isOther) {
      return t("budget-cat-other");
    }
    if (seg.isUncategorized) {
      return t("budget-cat-uncategorized");
    }
    return seg.category;
  };

  const trackAriaLabel = maskAmounts
    ? t("budget-cat-breakdown-masked")
    : `${t("budget-cat-breakdown-title")}: ${breakdown.segments
        .map((seg) => `${labelForSegment(seg)} ${formatCategoryShareBps(seg.shareBps)}`)
        .join(", ")}`;

  return (
    <section
      data-testid="budget-category-breakdown"
      data-masked={maskAmounts ? "true" : "false"}
      className="asset-mix-bar-card budget-cat-breakdown"
      aria-label={t("budget-cat-breakdown-aria")}
    >
      <div className="asset-mix-header">
        <span className="asset-mix-label">{t("budget-cat-breakdown-title")}</span>
        {maskAmounts && (
          <span className="asset-mix-masked-note" data-testid="budget-cat-masked-note">
            {t("budget-cat-breakdown-masked")}
          </span>
        )}
      </div>

      <div
        className="asset-mix-track"
        role="img"
        aria-label={trackAriaLabel}
        data-testid="budget-cat-track"
      >
        {maskAmounts ? (
          <div
            className="asset-mix-seg asset-mix-seg--masked"
            style={{ width: "100%" }}
            data-testid="budget-cat-seg-masked"
          />
        ) : (
          breakdown.segments.map((seg, idx) => {
            const label = labelForSegment(seg);
            const formattedAmount = formatMoney(
              seg.amountMinor.toString(),
              reportingCurrency,
              reportingScale,
            );
            const formattedPct = formatCategoryShareBps(seg.shareBps);
            return (
              <div
                key={seg.key}
                className={`asset-mix-seg budget-cat-seg--${seg.paletteIndex}`}
                style={{ width: formatBpsWidthPercent(seg.shareBps) }}
                title={`${label} ${formattedAmount} (${formattedPct})`}
                data-testid={`budget-cat-seg-${idx}`}
                data-share-bps={seg.shareBps.toString()}
              />
            );
          })
        )}
      </div>

      <div className="budget-cat-legend" data-testid="budget-cat-legend">
        {(maskAmounts
          ? [...breakdown.segments].sort((a, b) => {
              if (a.isOther !== b.isOther) return a.isOther ? 1 : -1;
              if (a.isUncategorized !== b.isUncategorized) return a.isUncategorized ? 1 : -1;
              return a.key.localeCompare(b.key);
            })
          : breakdown.segments
        ).map((seg, idx) => {
          const label = labelForSegment(seg);
          const formattedAmount = formatMoney(
            seg.amountMinor.toString(),
            reportingCurrency,
            reportingScale,
          );
          const formattedPct = formatCategoryShareBps(seg.shareBps);
          return (
            <div
              key={seg.key}
              className="budget-cat-item"
              data-testid={`budget-cat-item-${idx}`}
            >
              <span
                className={
                  maskAmounts
                    ? "asset-mix-dot asset-mix-dot--masked"
                    : `asset-mix-dot budget-cat-seg--${seg.paletteIndex}`
                }
                aria-hidden="true"
              />
              <span
                className="asset-mix-legend-name budget-cat-item-name"
                data-testid={`budget-cat-item-name-${idx}`}
              >
                {label}
              </span>
              <MaskedValue
                value={formattedAmount}
                masked={maskAmounts}
                className="mono-num budget-cat-item-amount"
                testId={`budget-cat-item-amount-${idx}`}
              />
              <MaskedPercentValue
                value={formattedPct}
                maskAmounts={maskAmounts}
                className="asset-mix-legend-pct budget-cat-item-pct"
                testId={`budget-cat-item-pct-${idx}`}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
});
