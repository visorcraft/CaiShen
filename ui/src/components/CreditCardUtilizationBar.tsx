// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { formatUtilizationFromMinorUnits, parseStrictBigInt } from "@/i18n/format";
import type { MinorUnitsString } from "@/ipc/types";
import { classifyUtilizationTone } from "./CreditCardsKpiStrip";
import { MaskedPercentValue } from "./MaskedValue";

/**
 * Computes exact utilization in basis points (10000n = 100.00%) using BigInt
 * half-away-from-zero rounding. Returns null when balance is unknown or credit
 * limit is missing / <= 0 (never treats unknown balance as 0%).
 */
export function computeCardUtilizationBps(
  balanceMinor: MinorUnitsString | null | undefined,
  creditLimitMinor: MinorUnitsString | null | undefined,
): bigint | null {
  if (balanceMinor == null || creditLimitMinor == null) {
    return null;
  }
  const balance = parseStrictBigInt(balanceMinor);
  const limit = parseStrictBigInt(creditLimitMinor);
  if (balance === null || limit === null || limit <= 0n) {
    return null;
  }
  const negative = balance < 0n;
  const absBalance = negative ? -balance : balance;
  const absBps = (absBalance * 10000n * 2n + limit) / (limit * 2n);
  return negative && absBps > 0n ? -absBps : absBps;
}

/**
 * Converts exact utilization basis points to a clamped [0, 100] visual fill
 * percentage with 0.1% precision (e.g. 1840n -> 18.4, 10500n -> 100, -500n -> 0).
 */
export function clampUtilizationFillPercent(utilBps: bigint): number {
  if (utilBps <= 0n) {
    return 0;
  }
  if (utilBps >= 10000n) {
    return 100;
  }
  const tenths = (utilBps * 10n + 50n) / 100n;
  return Number(tenths) / 10;
}

export interface CreditCardUtilizationBarProps {
  balanceMinor: MinorUnitsString | null | undefined;
  creditLimitMinor: MinorUnitsString | null | undefined;
  cardName?: string;
  compact?: boolean;
  maskAmounts?: boolean;
  showDashWhenUnavailable?: boolean;
  testId?: string;
}

export const CreditCardUtilizationBar = memo(function CreditCardUtilizationBar({
  balanceMinor,
  creditLimitMinor,
  cardName,
  compact = false,
  maskAmounts = false,
  showDashWhenUnavailable = true,
  testId,
}: CreditCardUtilizationBarProps) {
  const { locale, t } = useI18n();
  const dash = t("balance-unknown-dash");

  const utilBps = computeCardUtilizationBps(balanceMinor, creditLimitMinor);
  if (utilBps === null) {
    if (!showDashWhenUnavailable) {
      return null;
    }
    return (
      <span className="mono-num util-meter-empty" data-testid={testId}>
        {dash}
      </span>
    );
  }

  const formattedPercent = formatUtilizationFromMinorUnits(
    balanceMinor,
    creditLimitMinor,
    locale,
    dash,
  );

  if (maskAmounts) {
    return (
      <div
        className={
          compact
            ? "util-meter util-meter--compact util-meter--masked"
            : "util-meter util-meter--masked"
        }
        data-testid={testId}
        data-util-masked="true"
      >
        <div className="util-meter-header">
          <MaskedPercentValue
            value={formattedPercent}
            maskAmounts
            className="util-meter-value"
          />
        </div>
        <div className="util-meter-track util-meter-track--masked" aria-hidden="true">
          <div className="util-meter-fill util-meter-fill--masked" />
        </div>
      </div>
    );
  }

  const tone = classifyUtilizationTone(utilBps);
  const fillPercent = clampUtilizationFillPercent(utilBps);
  const isOverLimit = utilBps > 10000n;
  const overLimitLabel = t("card-utilization-over-limit");
  const ariaLabel = cardName
    ? t("card-utilization-aria-named", { name: cardName })
    : t("card-utilization-aria");
  const ariaValueText = isOverLimit ? `${formattedPercent} (${overLimitLabel})` : formattedPercent;

  return (
    <div
      className={compact ? "util-meter util-meter--compact" : "util-meter"}
      data-testid={testId}
      data-util-tone={tone}
      data-over-limit={isOverLimit ? "true" : "false"}
      title={isOverLimit ? ariaValueText : undefined}
    >
      <div className="util-meter-header">
        <span
          className={
            isOverLimit ? "util-meter-value mono-num util-meter-value--over" : "util-meter-value mono-num"
          }
        >
          {formattedPercent}
        </span>
        {!compact && isOverLimit && (
          <span className="util-meter-over-badge">{overLimitLabel}</span>
        )}
      </div>
      <div
        className="util-meter-track"
        role="progressbar"
        aria-valuenow={fillPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={ariaValueText}
        aria-label={ariaLabel}
      >
        <div
          className={`util-meter-fill util-meter-fill--${tone}`}
          style={{ width: `${fillPercent}%` }}
        />
      </div>
    </div>
  );
});
