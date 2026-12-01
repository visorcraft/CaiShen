// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";

export type CountdownTone = "urgent" | "soon" | "later";

export interface CountdownPillProps {
  label: string;
  tone: CountdownTone;
  compact?: boolean;
  title?: string;
  className?: string;
  testId?: string;
  dataAttributes?: Readonly<Record<string, string | undefined>>;
}

/**
 * Shared countdown pill enforcing consistent urgency semantics across CaiShen:
 * - `urgent`: overdue (< 0d) or due today (0d) -> red status token
 * - `soon`: imminent within soonDays -> amber status token
 * - `later`: scheduled / distant future -> neutral secondary token
 */
export function classifyCountdownTone(daysRemaining: number, soonDays: number): CountdownTone {
  if (daysRemaining <= 0) {
    return "urgent";
  }
  if (daysRemaining <= soonDays) {
    return "soon";
  }
  return "later";
}

export const CountdownPill = memo(function CountdownPill({
  label,
  tone,
  compact = false,
  title,
  className,
  testId,
  dataAttributes,
}: CountdownPillProps) {
  const combinedClass = [
    "countdown-pill",
    `countdown-pill--${tone}`,
    compact ? "countdown-pill--compact" : "",
    "mono-num",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      className={combinedClass}
      title={title}
      data-testid={testId}
      data-countdown-tone={tone}
      {...dataAttributes}
    >
      {label}
    </span>
  );
});
