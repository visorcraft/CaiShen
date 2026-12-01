// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { CountdownPill } from "./CountdownPill";
import { civilDaysBetween } from "@/i18n/format";

export const INSURANCE_RENEWAL_SOON_DAYS = 30;
export const INSURANCE_RENEWAL_UPCOMING_DAYS = 60;

export type InsuranceRenewalCountdownStatus =
  | "overdue"
  | "today"
  | "soon"
  | "upcoming"
  | "scheduled";

export type InsuranceRenewalCountdownTone = "urgent" | "warning" | "info" | "neutral";

export interface InsuranceRenewalCountdownClassification {
  readonly status: InsuranceRenewalCountdownStatus;
  readonly tone: InsuranceRenewalCountdownTone;
  readonly daysUntilRenewal: number;
}

/**
 * Computes exact whole UTC civil calendar days from `today` (`YYYY-MM-DD`)
 * until `renewalDate` (`YYYY-MM-DD`) using strictly `Date.UTC` math so
 * device time zones and DST transitions never shift calendar dates.
 * Returns negative values when overdue, `0` when renewing today, positive
 * values when upcoming, or `null` when either input is blank or invalid.
 */
export function daysUntilPolicyRenewal(
  renewalDate: string | null | undefined,
  today: string | null | undefined,
): number | null {
  if (!renewalDate || !today) {
    return null;
  }
  return civilDaysBetween(today, renewalDate);
}

/**
 * Classifies an insurance policy renewal date (`YYYY-MM-DD`) relative to book `today`
 * using strict UTC civil-day math:
 * - Inactive/closed policies or blank/invalid dates -> `null`
 * - `days < 0` -> `"overdue"` (`"urgent"` / danger-stale tone)
 * - `days === 0` -> `"today"` (`"warning"` / urgent-warning tone)
 * - `1 <= days <= 30` -> `"soon"` (`"warning"` / aging tone)
 * - `31 <= days <= 60` -> `"upcoming"` (`"info"` tone)
 * - `days > 60` -> `"scheduled"` (`"neutral"` tone)
 */
export function classifyInsuranceRenewalCountdown(
  renewalDate: string | null | undefined,
  today: string | null | undefined,
  isInactive = false,
): InsuranceRenewalCountdownClassification | null {
  if (isInactive) {
    return null;
  }
  const daysUntilRenewal = daysUntilPolicyRenewal(renewalDate, today);
  if (daysUntilRenewal === null) {
    return null;
  }
  if (daysUntilRenewal < 0) {
    return { status: "overdue", tone: "urgent", daysUntilRenewal };
  }
  if (daysUntilRenewal === 0) {
    return { status: "today", tone: "warning", daysUntilRenewal: 0 };
  }
  if (daysUntilRenewal <= INSURANCE_RENEWAL_SOON_DAYS) {
    return { status: "soon", tone: "warning", daysUntilRenewal };
  }
  if (daysUntilRenewal <= INSURANCE_RENEWAL_UPCOMING_DAYS) {
    return { status: "upcoming", tone: "info", daysUntilRenewal };
  }
  return { status: "scheduled", tone: "neutral", daysUntilRenewal };
}

export interface InsuranceRenewalCountdownPillProps {
  renewalDate: string | null | undefined;
  today: string;
  inactive?: boolean;
  compact?: boolean;
  windowDays?: number;
  testId?: string;
}

export const InsuranceRenewalCountdownPill = memo(function InsuranceRenewalCountdownPill({
  renewalDate,
  today,
  inactive = false,
  compact = false,
  windowDays = INSURANCE_RENEWAL_UPCOMING_DAYS,
  testId,
}: InsuranceRenewalCountdownPillProps) {
  const { t, formatDate } = useI18n();

  const classification = classifyInsuranceRenewalCountdown(renewalDate, today, inactive);
  if (!classification || classification.daysUntilRenewal > windowDays) {
    return null;
  }

  const { status, tone, daysUntilRenewal } = classification;
  const label =
    status === "overdue"
      ? t("ins-renewal-overdue", { days: Math.abs(daysUntilRenewal) })
      : status === "today"
        ? t("ins-renewal-today")
        : t("ins-renewal-in-days", { days: daysUntilRenewal });

  const countdownTone =
    tone === "urgent" || status === "today"
      ? "urgent"
      : tone === "warning"
        ? "soon"
        : "later";
  const toneClass =
    countdownTone === "urgent" && tone === "warning"
      ? ""
      : ` ins-renewal-countdown-pill--${tone}`;
  const className = compact
    ? `ins-renewal-countdown-pill${toneClass} ins-renewal-countdown-pill--compact mono-num`
    : `ins-renewal-countdown-pill${toneClass} mono-num`;

  const tooltip = renewalDate ? formatDate(renewalDate) : undefined;

  return (
    <CountdownPill
      label={label}
      tone={countdownTone}
      compact={compact}
      title={tooltip}
      className={className}
      testId={testId}
      dataAttributes={{
        "data-renewal-status": status,
        "data-renewal-tone": tone,
        "data-renewal-days": String(daysUntilRenewal),
      }}
    />
  );
});
