// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { daysUntilMonthlyDueDay, parseStrictBigInt } from "@/i18n/format";
import type { AccountRowDto, CardRowDto } from "@/ipc/types";
import { isClosedOnDate } from "./StatusFilterBar";
import { localizeSheetAutopay } from "./spreadsheet/sheetActions";

export const STATEMENT_CLOSE_UPCOMING_WINDOW_DAYS = 7;

export type StatementCloseStatus = "today" | "soon" | "later";
export type StatementCloseTone = "soon" | "info" | "normal";

export interface StatementCloseClassification {
  readonly status: StatementCloseStatus;
  readonly tone: StatementCloseTone;
  readonly daysUntilClose: number;
}

/**
 * Computes the exact number of UTC civil calendar days from `today` (`YYYY-MM-DD`)
 * until the next monthly statement closing day `closeDay` (`1..=31`).
 * Uses strict `Date.UTC` math (never device local timezone), clamps month-end days
 * cleanly (e.g. day 31 in Feb -> 28/29, day 31 in Apr -> 30), and rolls Dec -> Jan.
 * Returns `0` when closing today, or `null` for invalid inputs.
 */
export function daysUntilStatementClose(
  closeDay: number | null | undefined,
  today: string | null | undefined,
): number | null {
  return daysUntilMonthlyDueDay(closeDay, today);
}

/**
 * Classifies a statement closing day relative to book `today`:
 * - `0` days -> `"today"` (`"soon"` amber highlight)
 * - `1..=7` days -> `"soon"` (`"info"` accent highlight)
 * - `> 7` days -> `"later"` (`"normal"` subtle pill showing `Closes day X`)
 */
export function classifyStatementCloseCountdown(
  closeDay: number | null | undefined,
  today: string | null | undefined,
  upcomingWindowDays: number = STATEMENT_CLOSE_UPCOMING_WINDOW_DAYS,
): StatementCloseClassification | null {
  const daysUntilClose = daysUntilStatementClose(closeDay, today);
  if (daysUntilClose === null) {
    return null;
  }
  if (daysUntilClose === 0) {
    return { status: "today", tone: "soon", daysUntilClose };
  }
  if (daysUntilClose <= upcomingWindowDays) {
    return { status: "soon", tone: "info", daysUntilClose };
  }
  return { status: "later", tone: "normal", daysUntilClose };
}

export type AutopayBadgeStatus = "autopay" | "manual";
export type AutopayBadgeTone = "positive" | "warning";

export interface AutopayBadgeClassification {
  readonly status: AutopayBadgeStatus;
  readonly tone: AutopayBadgeTone;
  readonly autopayKind: "statement" | "minimum" | "fixed" | "none";
  readonly autopayDay: number | null;
  readonly hasNonZeroBalance: boolean;
  readonly elevatedRisk: boolean;
}

export type AutopayClassifiableCard = Pick<CardRowDto, "autopay_kind" | "autopay_day"> & {
  readonly account: Pick<AccountRowDto, "closed_on" | "balance_minor" | "due_day">;
};

const ENABLED_AUTOPAY_KINDS = new Set(["statement", "minimum", "fixed"]);
const MANUAL_PAY_DUE_RISK_DAYS = 7;

/**
 * Classifies a credit card's autopay status into a semantic badge:
 * - Closed cards -> `null` (omitted)
 * - Unknown / unset `autopay_kind` -> `null` (omitted)
 * - `"statement"` | `"minimum"` | `"fixed"` -> `{ status: "autopay", tone: "positive", ... }`
 * - `"none"` on an open card -> `{ status: "manual", tone: "warning", ... }`
 *   with `elevatedRisk: true` when the card carries a non-zero balance or has an upcoming due day.
 */
export function classifyAutopayBadge(
  card: AutopayClassifiableCard,
  today?: string | null,
): AutopayBadgeClassification | null {
  const isClosed = today
    ? isClosedOnDate(card.account.closed_on, today)
    : Boolean(card.account.closed_on && card.account.closed_on.trim().length > 0);
  if (isClosed) {
    return null;
  }

  const rawKind = (card.autopay_kind ?? "").trim().toLowerCase();
  if (!rawKind) {
    return null;
  }

  const balance =
    card.account.balance_minor != null ? parseStrictBigInt(card.account.balance_minor) : null;
  const hasNonZeroBalance = balance !== null && balance !== 0n;

  if (rawKind === "none") {
    let hasUpcomingDueDay = false;
    if (card.account.due_day != null) {
      if (today) {
        const dueDays = daysUntilMonthlyDueDay(card.account.due_day, today);
        hasUpcomingDueDay = dueDays !== null && dueDays <= MANUAL_PAY_DUE_RISK_DAYS;
      } else {
        hasUpcomingDueDay = true;
      }
    }
    return {
      status: "manual",
      tone: "warning",
      autopayKind: "none",
      autopayDay: null,
      hasNonZeroBalance,
      elevatedRisk: hasNonZeroBalance || hasUpcomingDueDay,
    };
  }

  if (ENABLED_AUTOPAY_KINDS.has(rawKind)) {
    const autopayDay =
      typeof card.autopay_day === "number" &&
      Number.isInteger(card.autopay_day) &&
      card.autopay_day >= 1 &&
      card.autopay_day <= 31
        ? card.autopay_day
        : null;
    return {
      status: "autopay",
      tone: "positive",
      autopayKind: rawKind as "statement" | "minimum" | "fixed",
      autopayDay,
      hasNonZeroBalance,
      elevatedRisk: false,
    };
  }

  return null;
}

export interface CardAutopayBadgeProps {
  card: AutopayClassifiableCard;
  today?: string;
  compact?: boolean;
  testId?: string;
}

export const CardAutopayBadge = memo(function CardAutopayBadge({
  card,
  today,
  compact = false,
  testId,
}: CardAutopayBadgeProps) {
  const { t } = useI18n();
  const classification = classifyAutopayBadge(card, today);
  if (!classification) {
    return null;
  }

  const { status, tone, autopayKind, autopayDay, hasNonZeroBalance, elevatedRisk } = classification;
  const label =
    status === "autopay" ? t("card-autopay-badge-on") : t("card-autopay-badge-manual");

  const tooltip =
    status === "autopay"
      ? t("card-autopay-tooltip-on", {
          mode: localizeSheetAutopay(autopayKind, autopayDay, t),
        })
      : hasNonZeroBalance
        ? t("card-autopay-tooltip-manual-balance")
        : t("card-autopay-tooltip-manual");

  const className = compact
    ? `card-autopay-badge card-autopay-badge--${tone} card-autopay-badge--compact`
    : `card-autopay-badge card-autopay-badge--${tone}`;

  return (
    <span
      className={className}
      title={tooltip}
      data-testid={testId}
      data-autopay-status={status}
      data-autopay-tone={tone}
      data-autopay-elevated={elevatedRisk ? "true" : "false"}
    >
      {status === "autopay" ? (
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d="M2 5.2L4.2 7.4L8.2 2.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <polygon points="5,1 9,8.5 1,8.5" fill="currentColor" />
        </svg>
      )}
      <span>{label}</span>
    </span>
  );
});

export interface CardStatementClosePillProps {
  closeDay: number | null | undefined;
  today: string;
  closed?: boolean;
  compact?: boolean;
  upcomingWindowDays?: number;
  testId?: string;
}

export const CardStatementClosePill = memo(function CardStatementClosePill({
  closeDay,
  today,
  closed = false,
  compact = false,
  upcomingWindowDays = STATEMENT_CLOSE_UPCOMING_WINDOW_DAYS,
  testId,
}: CardStatementClosePillProps) {
  const { t } = useI18n();

  if (closed || closeDay == null) {
    return null;
  }

  const classification = classifyStatementCloseCountdown(closeDay, today, upcomingWindowDays);
  if (!classification) {
    return null;
  }

  const { status, tone, daysUntilClose } = classification;
  const label =
    status === "today"
      ? t("card-close-today")
      : status === "soon"
        ? t("card-close-in-days", { days: daysUntilClose })
        : t("card-close-day", { day: closeDay });

  const tooltip = t("card-close-tooltip-day", { day: closeDay });

  const className = compact
    ? `card-close-countdown-pill card-close-countdown-pill--${tone} card-close-countdown-pill--compact`
    : `card-close-countdown-pill card-close-countdown-pill--${tone}`;

  return (
    <span
      className={className}
      title={tooltip}
      data-testid={testId}
      data-close-status={status}
      data-close-tone={tone}
      data-days-until-close={String(daysUntilClose)}
    >
      {label}
    </span>
  );
});
