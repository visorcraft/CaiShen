// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween } from "@/i18n/format";

export const CONTRIB_FILING_WARNING_DAYS = 30;
export const CONTRIB_YEAR_END_SOON_DAYS = 60;
export const CONTRIB_YEAR_END_WARNING_DAYS = 14;

export type ContributionDeadlineState =
  | "closed"
  | "filing-today"
  | "filing-window"
  | "year-end-soon"
  | "open"
  | "future";

export type ContributionDeadlineTone =
  | "urgent"
  | "warning"
  | "info"
  | "fresh"
  | "neutral";

export interface ContributionDeadlineStatus {
  readonly status: ContributionDeadlineState;
  readonly tone: ContributionDeadlineTone;
  readonly taxYear: number;
  readonly filingYear: number;
  readonly calendarDeadline: string;
  readonly filingDeadline: string;
  readonly daysToCalendarEnd: number;
  readonly daysToFilingDeadline: number;
}

function parseStrictUtcYear(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return year;
}

/**
 * Classifies the selected `taxYear` contribution windows relative to book civil date
 * `today` (`YYYY-MM-DD`) using strictly `Date.UTC` calendar math (never local timezone):
 * - Calendar-year workplace plans (401(k)/403(b)): `{taxYear}-12-31`
 * - IRA/HSA prior-year filing deadline: `{taxYear + 1}-04-15`
 *
 * States:
 * - `"future"` (`taxYear > todayYear`): neutral subtle pill
 * - `"closed"` (`daysToFilingDeadline < 0`): neutral subtle pill
 * - `"filing-today"` (`daysToFilingDeadline === 0`): urgent pill
 * - `"filing-window"` (`daysToCalendarEnd < 0 && daysToFilingDeadline > 0`):
 *   warning when `<= 30` days left, info when `> 30` days left
 * - `"year-end-soon"` (`0 <= daysToCalendarEnd <= 60`):
 *   warning when `<= 14` days left, info when `15..=60` days left
 * - `"open"` (`daysToCalendarEnd > 60` and `taxYear <= todayYear`): fresh subtle pill
 */
export function computeContributionDeadlineStatus(
  taxYear: number,
  today: string | null | undefined,
): ContributionDeadlineStatus | null {
  if (!Number.isInteger(taxYear) || taxYear < 1970 || taxYear > 2200 || !today) {
    return null;
  }
  const todayYear = parseStrictUtcYear(today);
  if (todayYear === null) {
    return null;
  }

  const filingYear = taxYear + 1;
  const calendarDeadline = `${taxYear}-12-31`;
  const filingDeadline = `${filingYear}-04-15`;

  const daysToCalendarEnd = civilDaysBetween(today, calendarDeadline);
  const daysToFilingDeadline = civilDaysBetween(today, filingDeadline);
  if (daysToCalendarEnd === null || daysToFilingDeadline === null) {
    return null;
  }

  if (taxYear > todayYear) {
    return {
      status: "future",
      tone: "neutral",
      taxYear,
      filingYear,
      calendarDeadline,
      filingDeadline,
      daysToCalendarEnd,
      daysToFilingDeadline,
    };
  }

  if (daysToFilingDeadline < 0) {
    return {
      status: "closed",
      tone: "neutral",
      taxYear,
      filingYear,
      calendarDeadline,
      filingDeadline,
      daysToCalendarEnd,
      daysToFilingDeadline,
    };
  }

  if (daysToFilingDeadline === 0) {
    return {
      status: "filing-today",
      tone: "urgent",
      taxYear,
      filingYear,
      calendarDeadline,
      filingDeadline,
      daysToCalendarEnd,
      daysToFilingDeadline,
    };
  }

  if (daysToCalendarEnd < 0) {
    return {
      status: "filing-window",
      tone: daysToFilingDeadline <= CONTRIB_FILING_WARNING_DAYS ? "warning" : "info",
      taxYear,
      filingYear,
      calendarDeadline,
      filingDeadline,
      daysToCalendarEnd,
      daysToFilingDeadline,
    };
  }

  if (daysToCalendarEnd <= CONTRIB_YEAR_END_SOON_DAYS) {
    return {
      status: "year-end-soon",
      tone: daysToCalendarEnd <= CONTRIB_YEAR_END_WARNING_DAYS ? "warning" : "info",
      taxYear,
      filingYear,
      calendarDeadline,
      filingDeadline,
      daysToCalendarEnd,
      daysToFilingDeadline,
    };
  }

  return {
    status: "open",
    tone: "fresh",
    taxYear,
    filingYear,
    calendarDeadline,
    filingDeadline,
    daysToCalendarEnd,
    daysToFilingDeadline,
  };
}

export interface ContributionDeadlinePillProps {
  taxYear: number;
  today: string;
  testId?: string;
}

export const ContributionDeadlinePill = memo(function ContributionDeadlinePill({
  taxYear,
  today,
  testId = "contrib-deadline-pill",
}: ContributionDeadlinePillProps) {
  const { t, formatDate } = useI18n();
  const info = computeContributionDeadlineStatus(taxYear, today);
  if (!info) {
    return null;
  }

  const filingDateFormatted = formatDate(info.filingDeadline);
  const yearStartFormatted = formatDate(`${info.taxYear}-01-01`);
  const yearStr = String(info.taxYear);
  let label: string;
  switch (info.status) {
    case "closed":
      label = t("contrib-deadline-closed", { date: filingDateFormatted });
      break;
    case "filing-today":
      label = t("contrib-deadline-filing-today");
      break;
    case "filing-window":
      label = t("contrib-deadline-filing-window", {
        days: info.daysToFilingDeadline,
        date: filingDateFormatted,
      });
      break;
    case "year-end-soon":
      label =
        info.daysToCalendarEnd === 0
          ? t("contrib-deadline-year-end-today", { date: filingDateFormatted })
          : t("contrib-deadline-year-end-in-days", {
              days: info.daysToCalendarEnd,
              date: filingDateFormatted,
            });
      break;
    case "open":
      label = t("contrib-deadline-year-end-in-days", {
        days: info.daysToCalendarEnd,
        date: filingDateFormatted,
      });
      break;
    case "future":
      label = t("contrib-deadline-future", { year: yearStr, date: yearStartFormatted });
      break;
  }

  const tooltip = t("contrib-deadline-tooltip", {
    calendarDate: formatDate(info.calendarDeadline),
    filingDate: formatDate(info.filingDeadline),
  });

  return (
    <span
      className={`contrib-deadline-pill contrib-deadline-pill--${info.tone} mono-num`}
      title={tooltip}
      data-testid={testId}
      data-deadline-status={info.status}
      data-deadline-tone={info.tone}
      data-days-to-calendar-end={String(info.daysToCalendarEnd)}
      data-days-to-filing-deadline={String(info.daysToFilingDeadline)}
    >
      {label}
    </span>
  );
});
