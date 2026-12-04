// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { CountdownPill } from "./CountdownPill";
import { civilDaysBetween, daysUntilMonthlyDueDay } from "@/i18n/format";

/** Rough month length used only when phrasing a maturity date in months. */
const APPROX_DAYS_PER_MONTH = 30;
/** Non-leap year length for the maturity year bucket and year labels. */
const DAYS_PER_YEAR = 365;

export const LOAN_DUE_WARNING_DAYS = 3;
export const LOAN_DUE_INFO_DAYS = 7;

export const LOAN_MATURITY_WARNING_DAYS = 30;
export const LOAN_MATURITY_DAYS_THRESHOLD = 90;
export const LOAN_MATURITY_INFO_MONTHS_THRESHOLD_DAYS = 180;
export const LOAN_MATURITY_YEAR_THRESHOLD_DAYS = DAYS_PER_YEAR;

export type LoanDueCountdownStatus = "due-today" | "due-soon" | "due-later";
export type LoanDueCountdownTone = "warning" | "info" | "neutral";

export interface LoanDueCountdownClassification {
  readonly status: LoanDueCountdownStatus;
  readonly tone: LoanDueCountdownTone;
  readonly daysUntilDue: number;
}

export type LoanMaturityStatus =
  | "matured"
  | "matures-today"
  | "matures-days"
  | "matures-months"
  | "matures-years";

export type LoanMaturityTone = "warning" | "info" | "neutral";

export interface LoanMaturityClassification {
  readonly status: LoanMaturityStatus;
  readonly tone: LoanMaturityTone;
  readonly daysUntilMaturity: number;
  readonly months?: number;
  readonly years?: number;
  readonly remainingMonths?: number;
}

/**
 * Computes the exact number of UTC civil calendar days between `fromIso` and `toIso`
 * (`YYYY-MM-DD`) using strictly `Date.UTC` math (never device local timezone).
 * Returns negative when `toIso` is before `fromIso`, `0` when equal, positive when after,
 * or `null` for missing/invalid civil dates.
 */
export function diffCivilDaysUtc(
  fromIso: string | null | undefined,
  toIso: string | null | undefined,
): number | null {
  if (!fromIso || !toIso) {
    return null;
  }
  return civilDaysBetween(fromIso, toIso);
}

/**
 * Computes the exact number of UTC civil calendar days from `today` (`YYYY-MM-DD`)
 * until the next monthly loan payment due day `dueDay` (`1..=31`).
 * Uses strict `Date.UTC` math, clamps month-end days (e.g. day 31 in Feb -> 28/29,
 * Apr -> 30), and rolls Dec -> Jan cleanly. Returns `0` when due today, or `null`
 * for invalid inputs.
 */
export function daysUntilLoanDueDay(
  dueDay: number | null | undefined,
  today: string | null | undefined,
): number | null {
  return daysUntilMonthlyDueDay(dueDay, today);
}

/**
 * Classifies a loan's monthly due day relative to book `today`:
 * - Closed loans or invalid `dueDay` / `today` -> `null`
 * - `0..=3` days -> `tone: "warning"` (`"due-today"` when `0`, `"due-soon"` when `1..=3`)
 * - `4..=7` days -> `tone: "info"` (`"due-soon"`)
 * - `> 7` days -> `tone: "neutral"` (`"due-later"`)
 */
export function classifyLoanDueCountdown(
  dueDay: number | null | undefined,
  today: string | null | undefined,
  isClosed = false,
): LoanDueCountdownClassification | null {
  if (isClosed) {
    return null;
  }
  const daysUntilDue = daysUntilLoanDueDay(dueDay, today);
  if (daysUntilDue === null) {
    return null;
  }
  if (daysUntilDue === 0) {
    return { status: "due-today", tone: "warning", daysUntilDue };
  }
  if (daysUntilDue <= LOAN_DUE_WARNING_DAYS) {
    return { status: "due-soon", tone: "warning", daysUntilDue };
  }
  if (daysUntilDue <= LOAN_DUE_INFO_DAYS) {
    return { status: "due-soon", tone: "info", daysUntilDue };
  }
  return { status: "due-later", tone: "neutral", daysUntilDue };
}

/**
 * Classifies a loan's maturity / payoff target date (`YYYY-MM-DD`) relative to book `today`
 * using strict UTC civil-day math:
 * - Closed loans or missing/invalid dates -> `null`
 * - `days < 0` -> `"matured"` (`"warning"`)
 * - `days === 0` -> `"matures-today"` (`"warning"`)
 * - `1 <= days <= 90` -> `"matures-days"` (`"warning"` when `<= 30`, `"info"` otherwise)
 * - `91 <= days <= 365` -> `"matures-months"` (`"info"` when `<= 180`, `"neutral"` otherwise)
 * - `days > 365` -> `"matures-years"` (`"neutral"`)
 */
export function classifyLoanMaturityCountdown(
  maturityDate: string | null | undefined,
  today: string | null | undefined,
  isClosed = false,
): LoanMaturityClassification | null {
  if (isClosed) {
    return null;
  }
  const days = diffCivilDaysUtc(today, maturityDate);
  if (days === null) {
    return null;
  }
  if (days < 0) {
    return { status: "matured", tone: "warning", daysUntilMaturity: days };
  }
  if (days === 0) {
    return { status: "matures-today", tone: "warning", daysUntilMaturity: 0 };
  }
  if (days <= LOAN_MATURITY_DAYS_THRESHOLD) {
    return {
      status: "matures-days",
      tone: days <= LOAN_MATURITY_WARNING_DAYS ? "warning" : "info",
      daysUntilMaturity: days,
    };
  }
  if (days <= LOAN_MATURITY_YEAR_THRESHOLD_DAYS) {
    const months = Math.max(1, Math.round(days / APPROX_DAYS_PER_MONTH));
    return {
      status: "matures-months",
      tone: days <= LOAN_MATURITY_INFO_MONTHS_THRESHOLD_DAYS ? "info" : "neutral",
      daysUntilMaturity: days,
      months,
    };
  }
  let years = Math.floor(days / DAYS_PER_YEAR);
  let remainingMonths = Math.floor((days % DAYS_PER_YEAR) / APPROX_DAYS_PER_MONTH);
  if (remainingMonths >= 12) {
    years += 1;
    remainingMonths = 0;
  }
  return {
    status: "matures-years",
    tone: "neutral",
    daysUntilMaturity: days,
    years,
    remainingMonths,
  };
}

export interface LoanDueCountdownPillProps {
  dueDay: number | null | undefined;
  today: string;
  closed?: boolean;
  compact?: boolean;
  testId?: string;
}

export const LoanDueCountdownPill = memo(function LoanDueCountdownPill({
  dueDay,
  today,
  closed = false,
  compact = false,
  testId,
}: LoanDueCountdownPillProps) {
  const { t } = useI18n();
  const classification = classifyLoanDueCountdown(dueDay, today, closed);
  if (!classification || dueDay == null) {
    return null;
  }

  const { status, tone, daysUntilDue } = classification;
  const label =
    status === "due-today"
      ? t("loan-due-today")
      : t("loan-due-in-days", { days: daysUntilDue });

  const tooltip = t("loan-due-day-tooltip", { day: dueDay });
  const countdownTone = status === "due-today" ? "urgent" : tone === "warning" ? "soon" : "later";
  const toneModifier = countdownTone === "urgent" ? "" : ` loan-due-countdown-pill--${tone}`;
  const className = compact
    ? `loan-due-countdown-pill${toneModifier} loan-due-countdown-pill--compact mono-num`
    : `loan-due-countdown-pill${toneModifier} mono-num`;

  return (
    <CountdownPill
      label={label}
      tone={countdownTone}
      compact={compact}
      title={tooltip}
      className={className}
      testId={testId}
      dataAttributes={{
        "data-loan-due-status": status,
        "data-loan-due-tone": tone,
        "data-days-until-due": String(daysUntilDue),
      }}
    />
  );
});

export interface LoanMaturityCountdownPillProps {
  maturityDate: string | null | undefined;
  today: string;
  closed?: boolean;
  compact?: boolean;
  testId?: string;
}

export const LoanMaturityCountdownPill = memo(function LoanMaturityCountdownPill({
  maturityDate,
  today,
  closed = false,
  compact = false,
  testId,
}: LoanMaturityCountdownPillProps) {
  const { t, formatDate } = useI18n();
  const classification = classifyLoanMaturityCountdown(maturityDate, today, closed);
  if (!classification) {
    return null;
  }

  const { status, tone, daysUntilMaturity, months, years, remainingMonths } = classification;
  let label: string;
  switch (status) {
    case "matured":
      label = t("loan-maturity-matured");
      break;
    case "matures-today":
      label = t("loan-maturity-today");
      break;
    case "matures-days":
      label = t("loan-maturity-in-days", { days: daysUntilMaturity });
      break;
    case "matures-months":
      label = t("loan-maturity-in-months", { months: months ?? 1 });
      break;
    case "matures-years":
      label =
        remainingMonths && remainingMonths > 0
          ? t("loan-maturity-in-years-months", {
              years: years ?? 1,
              months: remainingMonths,
            })
          : t("loan-maturity-in-years", { years: years ?? 1 });
      break;
  }

  const tooltip = maturityDate ? formatDate(maturityDate) : undefined;
  const className = compact
    ? `loan-maturity-countdown-pill loan-maturity-countdown-pill--${tone} loan-maturity-countdown-pill--compact mono-num`
    : `loan-maturity-countdown-pill loan-maturity-countdown-pill--${tone} mono-num`;

  return (
    <span
      className={className}
      title={tooltip}
      data-testid={testId}
      data-loan-maturity-status={status}
      data-loan-maturity-tone={tone}
      data-days-until-maturity={String(daysUntilMaturity)}
    >
      {label}
    </span>
  );
});
