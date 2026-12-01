// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export interface HideZeroToggleChipProps {
  /** Current `show_zero_balances` setting (`true` = show $0 rows, `false` = hide known $0 rows). */
  showZeroBalances: boolean;
  /** Called with the next `show_zero_balances` boolean value when toggled. */
  onToggle: (nextShowZero: boolean) => void;
  /** Optional count of currently hidden known-$0 rows to display when Hide $0 is active. */
  hiddenZeroCount?: number;
  /** Optional test id (defaults to `"hide-zero-toggle-chip"`). */
  testId?: string;
}

/**
 * Compact, accessible toggle chip synced with the device `show_zero_balances` setting.
 * Strictly obeys Blank vs. Zero: only hides accounts with a known `0` balance,
 * never hiding `null` (Unknown) balances.
 */
export const HideZeroToggleChip = memo(function HideZeroToggleChip({
  showZeroBalances,
  onToggle,
  hiddenZeroCount,
  testId,
}: HideZeroToggleChipProps) {
  const { t, formatInt } = useI18n();
  const hideZeroActive = !showZeroBalances;
  const showCount =
    hideZeroActive && typeof hiddenZeroCount === "number" && hiddenZeroCount > 0;
  const resolvedTestId = testId ?? "hide-zero-toggle-chip";
  const tooltip = hideZeroActive
    ? t("hide-zero-balances-tooltip-on")
    : t("hide-zero-balances-tooltip-off");

  return (
    <button
      type="button"
      className={hideZeroActive ? "hide-zero-chip hide-zero-chip--active" : "hide-zero-chip"}
      aria-pressed={hideZeroActive}
      title={tooltip}
      data-testid={resolvedTestId}
      onClick={() => onToggle(!showZeroBalances)}
    >
      <span>{t("hide-zero-balances-chip")}</span>
      {showCount && (
        <span
          className="hide-zero-chip-count mono-num"
          data-testid={`${resolvedTestId}-count`}
        >
          {` (${formatInt(hiddenZeroCount)})`}
        </span>
      )}
    </button>
  );
});
