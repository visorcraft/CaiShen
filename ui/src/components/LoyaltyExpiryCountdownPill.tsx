// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { CountdownPill } from "./CountdownPill";
import { civilDaysBetween } from "@/i18n/format";

export const LOYALTY_EXPIRY_SOON_DAYS = 60;
export const LOYALTY_EXPIRY_UPCOMING_DAYS = 90;

export type LoyaltyExpiryCountdownStatus =
  | "no-expiry"
  | "expired"
  | "today"
  | "soon"
  | "upcoming"
  | "distant";

export type LoyaltyExpiryCountdownTone = "urgent" | "warning" | "info" | "neutral";

export interface LoyaltyExpiryCountdownClassification {
  readonly status: LoyaltyExpiryCountdownStatus;
  readonly tone: LoyaltyExpiryCountdownTone;
  readonly daysUntilExpiry: number | null;
}

/**
 * Computes exact whole UTC civil calendar days from `today` (`YYYY-MM-DD`)
 * until `expiresOn` (`YYYY-MM-DD`) using strictly `Date.UTC` math so device
 * time zones and DST transitions never shift calendar dates.
 * Returns negative values when expired, `0` when expiring today, positive
 * values when upcoming, or `null` when either input is blank or invalid.
 */
export function daysUntilLoyaltyExpiry(
  expiresOn: string | null | undefined,
  today: string | null | undefined,
): number | null {
  const trimmedExpiry = expiresOn?.trim();
  const trimmedToday = today?.trim();
  if (!trimmedExpiry || !trimmedToday) {
    return null;
  }
  return civilDaysBetween(trimmedToday, trimmedExpiry);
}

/**
 * Classifies a loyalty points expiration date (`YYYY-MM-DD`) relative to book
 * `today` using strict UTC civil-day math:
 * - Missing/blank `expiresOn` -> `"no-expiry"` (`"neutral"` tone)
 * - Invalid non-blank `expiresOn` or invalid `today` -> `null`
 * - `days < 0` -> `"expired"` (`"urgent"` tone)
 * - `days === 0` -> `"today"` (`"urgent"` tone)
 * - `1 <= days <= LOYALTY_EXPIRY_SOON_DAYS` -> `"soon"` (`"warning"` tone)
 * - `LOYALTY_EXPIRY_SOON_DAYS < days <= LOYALTY_EXPIRY_UPCOMING_DAYS` -> `"upcoming"` (`"info"` tone)
 * - `days > LOYALTY_EXPIRY_UPCOMING_DAYS` -> `"distant"` (`"neutral"` tone)
 */
export function classifyLoyaltyExpiryCountdown(
  expiresOn: string | null | undefined,
  today: string | null | undefined,
): LoyaltyExpiryCountdownClassification | null {
  if (!expiresOn || !expiresOn.trim()) {
    return { status: "no-expiry", tone: "neutral", daysUntilExpiry: null };
  }
  const daysUntilExpiry = daysUntilLoyaltyExpiry(expiresOn, today);
  if (daysUntilExpiry === null) {
    return null;
  }
  if (daysUntilExpiry < 0) {
    return { status: "expired", tone: "urgent", daysUntilExpiry };
  }
  if (daysUntilExpiry === 0) {
    return { status: "today", tone: "urgent", daysUntilExpiry: 0 };
  }
  if (daysUntilExpiry <= LOYALTY_EXPIRY_SOON_DAYS) {
    return { status: "soon", tone: "warning", daysUntilExpiry };
  }
  if (daysUntilExpiry <= LOYALTY_EXPIRY_UPCOMING_DAYS) {
    return { status: "upcoming", tone: "info", daysUntilExpiry };
  }
  return { status: "distant", tone: "neutral", daysUntilExpiry };
}

export interface LoyaltyExpiryCountdownPillProps {
  expiresOn: string | null | undefined;
  today: string;
  compact?: boolean;
  testId?: string;
}

export const LoyaltyExpiryCountdownPill = memo(function LoyaltyExpiryCountdownPill({
  expiresOn,
  today,
  compact = false,
  testId,
}: LoyaltyExpiryCountdownPillProps) {
  const { t, formatDate } = useI18n();

  const classification = classifyLoyaltyExpiryCountdown(expiresOn, today);
  if (!classification) {
    return null;
  }

  const { status, tone, daysUntilExpiry } = classification;
  const label =
    status === "no-expiry"
      ? t("loy-expiry-none")
      : status === "expired"
        ? t("loy-expiry-expired", { days: Math.abs(daysUntilExpiry ?? 0) })
        : status === "today"
          ? t("loy-expiry-today")
          : t("loy-expiry-in-days", { days: daysUntilExpiry ?? 0 });

  const className = compact
    ? `loy-expiry-countdown-pill loy-expiry-countdown-pill--${tone} loy-expiry-countdown-pill--compact mono-num`
    : `loy-expiry-countdown-pill loy-expiry-countdown-pill--${tone} mono-num`;

  const tooltip = status !== "no-expiry" && expiresOn ? formatDate(expiresOn) : undefined;

  const countdownTone = tone === "urgent" ? "urgent" : tone === "warning" ? "soon" : "later";

  return (
    <CountdownPill
      label={label}
      tone={countdownTone}
      compact={compact}
      title={tooltip}
      className={className}
      testId={testId}
      dataAttributes={{
        "data-expiry-status": status,
        "data-expiry-tone": tone,
        "data-expiry-days": daysUntilExpiry === null ? "" : String(daysUntilExpiry),
      }}
    />
  );
});
