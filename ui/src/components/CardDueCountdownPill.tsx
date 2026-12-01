// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  classifyDueCountdownTone,
  daysUntilMonthlyDueDay,
} from "@/i18n/format";
import { CountdownPill } from "./CountdownPill";

export interface CardDueCountdownPillProps {
  dueDay: number | null | undefined;
  today: string;
  closed?: boolean;
  compact?: boolean;
  testId?: string;
}

export const CardDueCountdownPill = memo(function CardDueCountdownPill({
  dueDay,
  today,
  closed = false,
  compact = false,
  testId,
}: CardDueCountdownPillProps) {
  const { t } = useI18n();

  if (closed) {
    return null;
  }

  const days = daysUntilMonthlyDueDay(dueDay, today);
  if (days === null) {
    return null;
  }

  const tone = classifyDueCountdownTone(days);
  const label =
    days === 0
      ? t("card-due-today")
      : days === 1
        ? t("card-due-tomorrow")
        : t("card-due-in-days", { days });

  const className = compact
    ? `due-countdown-pill due-countdown-pill--${tone} due-countdown-pill--compact`
    : `due-countdown-pill due-countdown-pill--${tone}`;

  const countdownTone = tone === "urgent" ? "urgent" : tone === "soon" ? "soon" : "later";

  return (
    <CountdownPill
      label={label}
      tone={countdownTone}
      compact={compact}
      className={className}
      testId={testId}
      dataAttributes={{
        "data-due-tone": tone,
        "data-days-until-due": String(days),
      }}
    />
  );
});
