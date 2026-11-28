// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { daysUntilMonthlyDueDay, parseStrictBigInt } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { MinorUnitsString } from "@/ipc/types";

export type BudgetBillWindow = "week" | "two_weeks" | "later";

export const BUDGET_BILL_WINDOWS: readonly BudgetBillWindow[] = [
  "week",
  "two_weeks",
  "later",
] as const;

export const MAX_TIMELINE_CHIPS_PER_WINDOW = 3;

export interface BudgetBillTimelineInput {
  id: number;
  name: string;
  amount_minor: MinorUnitsString;
  due_day?: number | null;
  currency?: string | null;
  active?: boolean;
  archived?: boolean;
  included?: boolean;
  prepaid_skips_this_month?: boolean;
}

export interface BudgetTimelineBillItem {
  readonly id: number;
  readonly name: string;
  readonly dueDay: number;
  readonly daysUntilDue: number;
  readonly window: BudgetBillWindow;
  readonly amountMinor: bigint | null;
  readonly currency: string;
}

export interface BudgetTimelineWindowSummary {
  readonly window: BudgetBillWindow;
  readonly items: readonly BudgetTimelineBillItem[];
  readonly billIds: ReadonlySet<number>;
  readonly count: number;
  /** Exact BigInt subtotal in `subtotalCurrency` minor units (zero JS float math). */
  readonly subtotalMinor: bigint;
  /** Currency code of `subtotalMinor`, or `null` when unavailable. */
  readonly subtotalCurrency: string | null;
  /** Count of bills in this window omitted from `subtotalMinor` due to differing currency. */
  readonly foreignCurrencyCount: number;
}

export interface UpcomingBillsTimelineResult {
  readonly totalScheduledBills: number;
  readonly windows: readonly [
    BudgetTimelineWindowSummary,
    BudgetTimelineWindowSummary,
    BudgetTimelineWindowSummary,
  ];
  readonly byWindow: Readonly<Record<BudgetBillWindow, BudgetTimelineWindowSummary>>;
}

/**
 * Computes the exact number of UTC civil calendar days from `today` (`YYYY-MM-DD`)
 * until the next monthly bill due day `dueDay` (`1..=31`).
 * Uses strict `Date.UTC` math (never device local timezone), clamps month-end days
 * (Feb 28/29 leap years, 30-day months), rolls Dec -> Jan cleanly, and returns `0`
 * when due today or `null` for invalid inputs.
 */
export function daysUntilBillDueDay(
  dueDay: number | null | undefined,
  today: string | null | undefined,
): number | null {
  return daysUntilMonthlyDueDay(dueDay, today);
}

/**
 * Classifies `daysUntilDue` into the 3 upcoming bill timeline windows:
 * - `"week"`: `0..=7` days
 * - `"two_weeks"`: `8..=14` days
 * - `"later"`: `>= 15` days
 */
export function classifyBillWindow(daysUntilDue: number): BudgetBillWindow {
  if (daysUntilDue <= 7) {
    return "week";
  }
  if (daysUntilDue <= 14) {
    return "two_weeks";
  }
  return "later";
}

/**
 * Returns `true` when a bill should be included in the upcoming due-day timeline.
 * Excludes inactive, archived, excluded (`included === false`), and prepaid-skipped bills.
 */
export function isBillActiveForTimeline(bill: BudgetBillTimelineInput): boolean {
  if (bill.active === false || bill.archived === true) {
    return false;
  }
  if (bill.included === false || bill.prepaid_skips_this_month === true) {
    return false;
  }
  return true;
}

function compareTimelineItems(a: BudgetTimelineBillItem, b: BudgetTimelineBillItem): number {
  if (a.daysUntilDue !== b.daysUntilDue) {
    return a.daysUntilDue - b.daysUntilDue;
  }
  const aLower = a.name.toLowerCase();
  const bLower = b.name.toLowerCase();
  if (aLower !== bLower) {
    return aLower < bLower ? -1 : 1;
  }
  if (a.name !== b.name) {
    return a.name < b.name ? -1 : 1;
  }
  return a.id - b.id;
}

/**
 * Groups active bills with a valid `due_day` (`1..=31`) into 3 upcoming time windows
 * (`week`: 0..=7d, `two_weeks`: 8..=14d, `later`: >= 15d) using strict UTC civil-date
 * math against `today` (`YYYY-MM-DD`) and exact BigInt subtotals per window.
 *
 * Multi-currency safety:
 * - If all bills in a window share a single currency, sums them in that currency.
 * - If a window mixes multiple currencies, sums only bills matching `baseCurrency`
 *   and reports the remaining count in `foreignCurrencyCount` without currency mixing.
 */
export function computeUpcomingBillsTimeline(
  bills: readonly BudgetBillTimelineInput[],
  today: string,
  baseCurrency: string,
): UpcomingBillsTimelineResult {
  const normalizedBase = baseCurrency.trim().toUpperCase();
  const buckets: Record<BudgetBillWindow, BudgetTimelineBillItem[]> = {
    week: [],
    two_weeks: [],
    later: [],
  };

  for (const bill of bills) {
    if (!isBillActiveForTimeline(bill)) {
      continue;
    }
    const daysUntilDue = daysUntilBillDueDay(bill.due_day, today);
    if (daysUntilDue === null || typeof bill.due_day !== "number") {
      continue;
    }
    const window = classifyBillWindow(daysUntilDue);
    const amountMinor = parseStrictBigInt(bill.amount_minor);
    const currency = (bill.currency ?? "").trim().toUpperCase() || normalizedBase;

    buckets[window].push({
      id: bill.id,
      name: bill.name,
      dueDay: bill.due_day,
      daysUntilDue,
      window,
      amountMinor,
      currency,
    });
  }

  const buildWindowSummary = (win: BudgetBillWindow): BudgetTimelineWindowSummary => {
    const items = buckets[win].sort(compareTimelineItems);
    const billIds = new Set<number>();
    const currencies = new Set<string>();

    for (const item of items) {
      billIds.add(item.id);
      if (item.currency) {
        currencies.add(item.currency);
      }
    }

    let subtotalMinor = 0n;
    let subtotalCurrency: string | null = normalizedBase || null;
    let foreignCurrencyCount = 0;

    if (items.length > 0) {
      if (currencies.size === 1) {
        const onlyCurrency = currencies.values().next().value as string;
        subtotalCurrency = onlyCurrency;
        for (const item of items) {
          if (item.amountMinor !== null) {
            subtotalMinor += item.amountMinor;
          }
        }
      } else if (currencies.size > 1) {
        subtotalCurrency = normalizedBase || null;
        for (const item of items) {
          if (subtotalCurrency && item.currency === subtotalCurrency) {
            if (item.amountMinor !== null) {
              subtotalMinor += item.amountMinor;
            }
          } else {
            foreignCurrencyCount += 1;
          }
        }
      } else {
        for (const item of items) {
          if (item.amountMinor !== null) {
            subtotalMinor += item.amountMinor;
          }
        }
      }
    }

    return {
      window: win,
      items,
      billIds,
      count: items.length,
      subtotalMinor,
      subtotalCurrency,
      foreignCurrencyCount,
    };
  };

  const week = buildWindowSummary("week");
  const two_weeks = buildWindowSummary("two_weeks");
  const later = buildWindowSummary("later");

  return {
    totalScheduledBills: week.count + two_weeks.count + later.count,
    windows: [week, two_weeks, later],
    byWindow: { week, two_weeks, later },
  };
}

const WINDOW_TITLE_KEYS: Readonly<Record<BudgetBillWindow, StaticMessageId>> = {
  week: "budget-bills-timeline-week",
  two_weeks: "budget-bills-timeline-two-weeks",
  later: "budget-bills-timeline-later",
};

export interface BudgetBillsTimelineStripProps {
  bills: readonly BudgetBillTimelineInput[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  selectedWindow: BudgetBillWindow | null;
  onToggleWindow: (window: BudgetBillWindow) => void;
  maskAmounts?: boolean;
  timeline?: UpcomingBillsTimelineResult;
}

export const BudgetBillsTimelineStrip = memo(function BudgetBillsTimelineStrip({
  bills,
  today,
  reportingCurrency,
  reportingScale,
  selectedWindow,
  onToggleWindow,
  maskAmounts = false,
  timeline: providedTimeline,
}: BudgetBillsTimelineStripProps) {
  const { t, formatMoney } = useI18n();

  const computedTimeline = useMemo(
    () =>
      providedTimeline ??
      computeUpcomingBillsTimeline(bills, today, reportingCurrency),
    [bills, providedTimeline, reportingCurrency, today],
  );

  if (computedTimeline.totalScheduledBills === 0) {
    return null;
  }

  const maskedDots = "••••";
  const maskAttrs = maskAmounts
    ? { "data-masked": "true", "data-mask-dots": "true" }
    : {};

  return (
    <section
      className="budget-bills-timeline-strip"
      aria-label={t("budget-bills-timeline-aria")}
      data-testid="budget-bills-timeline-strip"
    >
      {computedTimeline.windows.map((summary) => {
        const isSelected = selectedWindow === summary.window;
        const currency = summary.subtotalCurrency ?? reportingCurrency;
        const scale =
          currency.toUpperCase() === reportingCurrency.trim().toUpperCase()
            ? reportingScale
            : 2;
        const formattedSubtotal = formatMoney(
          summary.subtotalMinor.toString(),
          currency,
          scale,
        );
        const visibleItems = summary.items.slice(0, MAX_TIMELINE_CHIPS_PER_WINDOW);
        const overflowCount = Math.max(
          0,
          summary.items.length - MAX_TIMELINE_CHIPS_PER_WINDOW,
        );
        const cardClasses = [
          "budget-timeline-card",
          summary.window === "week" && summary.count > 0
            ? "budget-timeline-card--soon"
            : "",
          isSelected ? "budget-timeline-card--active" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={summary.window}
            type="button"
            className={cardClasses}
            aria-pressed={isSelected}
            data-testid={`budget-bills-timeline-card-${summary.window}`}
            data-window={summary.window}
            onClick={() => onToggleWindow(summary.window)}
          >
            <div className="budget-timeline-card-header">
              <span className="budget-timeline-card-title">
                {t(WINDOW_TITLE_KEYS[summary.window])}
              </span>
              <span
                className="budget-timeline-count-pill mono-num"
                data-testid={`budget-bills-timeline-count-${summary.window}`}
              >
                {t("budget-bills-timeline-count", { count: summary.count })}
              </span>
            </div>

            <div className="budget-timeline-subtotal-row">
              <span
                className={
                  maskAmounts
                    ? "budget-timeline-subtotal mono-num amount-masked"
                    : "budget-timeline-subtotal mono-num"
                }
                data-testid={`budget-bills-timeline-subtotal-${summary.window}`}
                {...maskAttrs}
              >
                {maskAmounts ? maskedDots : formattedSubtotal}
              </span>
              {!maskAmounts && summary.foreignCurrencyCount > 0 && (
                <span
                  className="budget-timeline-foreign-note"
                  data-testid={`budget-bills-timeline-foreign-${summary.window}`}
                >
                  {t("budget-bills-timeline-foreign-note", {
                    count: summary.foreignCurrencyCount,
                  })}
                </span>
              )}
            </div>

            <div
              className="budget-timeline-chips"
              data-testid={`budget-bills-timeline-chips-${summary.window}`}
            >
              {visibleItems.length === 0 ? (
                <span className="budget-timeline-empty">
                  {t("budget-bills-timeline-none")}
                </span>
              ) : (
                <>
                  {visibleItems.map((item) => {
                    const dueLabel =
                      item.daysUntilDue === 0
                        ? t("budget-bills-timeline-today")
                        : t("budget-bills-timeline-in-days", {
                            days: item.daysUntilDue,
                          });
                    return (
                      <span
                        key={item.id}
                        className="budget-timeline-chip"
                        data-testid={`budget-bills-timeline-chip-${item.id}`}
                      >
                        <span className="budget-timeline-chip-name">{item.name}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="budget-timeline-chip-due mono-num">
                          {dueLabel}
                        </span>
                      </span>
                    );
                  })}
                  {overflowCount > 0 && (
                    <span
                      className="budget-timeline-chip budget-timeline-chip--more mono-num"
                      data-testid={`budget-bills-timeline-more-${summary.window}`}
                    >
                      {t("budget-bills-timeline-more", { count: overflowCount })}
                    </span>
                  )}
                </>
              )}
            </div>
          </button>
        );
      })}
    </section>
  );
});
