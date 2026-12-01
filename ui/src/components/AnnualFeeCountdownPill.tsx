// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { CountdownPill } from "./CountdownPill";
import { civilDaysBetween } from "@/i18n/format";

export const ANNUAL_FEE_WARNING_DAYS = 30;
export const ANNUAL_FEE_UPCOMING_WINDOW_DAYS = 60;

export type AnnualFeeCountdownStatus = "overdue" | "today" | "soon" | "upcoming" | "later";
export type AnnualFeeCountdownTone = "urgent" | "soon" | "info" | "normal";

export interface AnnualFeeCountdownClassification {
  status: AnnualFeeCountdownStatus;
  tone: AnnualFeeCountdownTone;
  daysUntilDue: number;
}

/**
 * Computes exact whole UTC civil calendar days from `todayIso` (`YYYY-MM-DD`)
 * until `annualFeeDueOn` (`YYYY-MM-DD`) using strictly `Date.UTC` math so
 * device time zones and DST transitions never shift calendar dates.
 * Returns negative values when overdue, `0` when due today, positive values
 * when upcoming, or `null` when either input is missing or not a valid date.
 */
export function daysUntilAnnualFeeDue(
  annualFeeDueOn: string | null | undefined,
  todayIso: string | null | undefined,
): number | null {
  if (!annualFeeDueOn || !todayIso) {
    return null;
  }
  return civilDaysBetween(todayIso, annualFeeDueOn);
}

/**
 * Classifies an annual-fee renewal date (`YYYY-MM-DD`) relative to `todayIso`:
 * - `< 0` days -> `"overdue"` (`"urgent"`)
 * - `0` days -> `"today"` (`"urgent"`)
 * - `1..=30` days -> `"soon"` (`"soon"` / warning)
 * - `31..=60` days -> `"upcoming"` (`"info"`)
 * - `> 60` days -> `"later"` (`"normal"`)
 */
export function classifyAnnualFeeCountdown(
  annualFeeDueOn: string | null | undefined,
  todayIso: string | null | undefined,
): AnnualFeeCountdownClassification | null {
  const daysUntilDue = daysUntilAnnualFeeDue(annualFeeDueOn, todayIso);
  if (daysUntilDue === null) {
    return null;
  }
  if (daysUntilDue < 0) {
    return { status: "overdue", tone: "urgent", daysUntilDue };
  }
  if (daysUntilDue === 0) {
    return { status: "today", tone: "urgent", daysUntilDue };
  }
  if (daysUntilDue <= ANNUAL_FEE_WARNING_DAYS) {
    return { status: "soon", tone: "soon", daysUntilDue };
  }
  if (daysUntilDue <= ANNUAL_FEE_UPCOMING_WINDOW_DAYS) {
    return { status: "upcoming", tone: "info", daysUntilDue };
  }
  return { status: "later", tone: "normal", daysUntilDue };
}

export interface AnnualFeeCountdownPillProps {
  annualFeeDueOn: string | null | undefined;
  today: string;
  closed?: boolean;
  compact?: boolean;
  windowDays?: number;
  testId?: string;
}

export const AnnualFeeCountdownPill = memo(function AnnualFeeCountdownPill({
  annualFeeDueOn,
  today,
  closed = false,
  compact = false,
  windowDays = ANNUAL_FEE_UPCOMING_WINDOW_DAYS,
  testId,
}: AnnualFeeCountdownPillProps) {
  const { t, formatDate } = useI18n();

  if (closed) {
    return null;
  }

  const classification = classifyAnnualFeeCountdown(annualFeeDueOn, today);
  if (!classification || classification.daysUntilDue > windowDays) {
    return null;
  }

  const { status, tone, daysUntilDue } = classification;
  const label =
    status === "overdue"
      ? t("card-af-overdue")
      : status === "today"
        ? t("card-af-due-today")
        : status === "soon"
          ? t("card-af-due-in-days", { days: daysUntilDue })
          : t("card-af-next-in-days", { days: daysUntilDue });

  const className = compact
    ? `annual-fee-countdown-pill annual-fee-countdown-pill--${tone} annual-fee-countdown-pill--compact`
    : `annual-fee-countdown-pill annual-fee-countdown-pill--${tone}`;

  const tooltip = annualFeeDueOn ? formatDate(annualFeeDueOn) : undefined;

  const countdownTone = tone === "urgent" ? "urgent" : tone === "soon" ? "soon" : "later";

  return (
    <CountdownPill
      label={label}
      tone={countdownTone}
      compact={compact}
      title={tooltip}
      className={className}
      testId={testId}
      dataAttributes={{
        "data-af-status": status,
        "data-af-tone": tone,
        "data-af-days": String(daysUntilDue),
      }}
    />
  );
});
