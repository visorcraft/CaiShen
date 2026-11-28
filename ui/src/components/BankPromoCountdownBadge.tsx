// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween } from "@/i18n/format";
import { formatBpsPercent } from "./formHelpers";

export type PromoCountdownStatus = "expired" | "urgent" | "soon" | "active";

export interface PromoCountdownClassification {
  status: PromoCountdownStatus;
  daysRemaining: number;
}

const PROMO_SOON_THRESHOLD_DAYS = 30;

/**
 * Classifies a bank account promotional end date (`YYYY-MM-DD`) relative to
 * `todayIso` (`YYYY-MM-DD`) using strict UTC civil-date math:
 * - `< 0` days -> `"expired"`
 * - `0` days -> `"urgent"` (ends today)
 * - `1..=30` days -> `"soon"`
 * - `> 30` days -> `"active"`
 *
 * Returns `null` when either date is absent or not a valid civil date.
 */
export function classifyPromoCountdown(
  promoEndsOn: string | null | undefined,
  todayIso: string,
): PromoCountdownClassification | null {
  if (!promoEndsOn || !todayIso) {
    return null;
  }
  const daysRemaining = civilDaysBetween(todayIso, promoEndsOn);
  if (daysRemaining === null) {
    return null;
  }
  if (daysRemaining < 0) {
    return { status: "expired", daysRemaining };
  }
  if (daysRemaining === 0) {
    return { status: "urgent", daysRemaining };
  }
  if (daysRemaining <= PROMO_SOON_THRESHOLD_DAYS) {
    return { status: "soon", daysRemaining };
  }
  return { status: "active", daysRemaining };
}

export interface BankPromoCountdownBadgeProps {
  promoApyBps?: number | null;
  promoEndsOn: string | null | undefined;
  promoText?: string | null;
  today: string;
  compact?: boolean;
  closed?: boolean;
  testId?: string;
}

function statusToBadgeClass(status: PromoCountdownStatus): string {
  switch (status) {
    case "expired":
    case "urgent":
      return "badge--stale";
    case "soon":
      return "badge--aging";
    case "active":
      return "badge--fresh";
  }
}

export const BankPromoCountdownBadge = memo(function BankPromoCountdownBadge({
  promoApyBps,
  promoEndsOn,
  promoText,
  today,
  compact = false,
  closed = false,
  testId,
}: BankPromoCountdownBadgeProps) {
  const { t, formatDate } = useI18n();

  if (closed) {
    return null;
  }

  const classification = classifyPromoCountdown(promoEndsOn, today);
  if (!classification) {
    return null;
  }

  const { status, daysRemaining } = classification;
  const formattedRate =
    !compact && promoApyBps != null && Number.isFinite(promoApyBps) && promoApyBps > 0
      ? formatBpsPercent(promoApyBps)
      : "";

  const compactCountdown =
    status === "expired"
      ? t("bank-promo-compact-expired")
      : status === "urgent"
        ? t("bank-promo-compact-today")
        : daysRemaining === 1
          ? t("bank-promo-compact-tomorrow")
          : t("bank-promo-compact-in-days", { days: daysRemaining });

  const fullCountdown =
    status === "expired"
      ? t("bank-promo-expired")
      : status === "urgent"
        ? t("bank-promo-ends-today")
        : daysRemaining === 1
          ? t("bank-promo-ends-tomorrow")
          : t("bank-promo-ends-in-days", { days: daysRemaining });

  const label = compact
    ? compactCountdown
    : formattedRate
      ? `${t("bank-promo-rate-label", { rate: formattedRate })} · ${compactCountdown}`
      : fullCountdown;

  const trimmedPromoText = promoText?.trim() ?? "";
  const formattedEndDate = promoEndsOn ? formatDate(promoEndsOn) : "";
  const tooltip = trimmedPromoText
    ? formattedEndDate
      ? `${trimmedPromoText} (${formattedEndDate})`
      : trimmedPromoText
    : formattedEndDate || undefined;

  const badgeTone = statusToBadgeClass(status);
  const className = compact
    ? `promo-countdown-pill ${badgeTone} promo-countdown-pill--${status} promo-countdown-pill--compact`
    : `promo-countdown-pill ${badgeTone} promo-countdown-pill--${status}`;

  return (
    <span
      className={className}
      title={tooltip}
      data-testid={testId}
      data-promo-status={status}
      data-promo-days={String(daysRemaining)}
    >
      {label}
    </span>
  );
});
