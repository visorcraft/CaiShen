// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export interface DateInputWithTodayProps {
  id?: string;
  value: string;
  onChange: (nextIso: string) => void;
  /** Book's configured civil today date (`YYYY-MM-DD`), never derived from local device TZ. */
  today: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  inputTestId?: string;
  todayTestId?: string;
  ariaLabel?: string;
  className?: string;
  inputClassName?: string;
}

/**
 * Validates that a string is an exact `YYYY-MM-DD` civil calendar date using UTC date math.
 */
export function isValidIsoCivilDate(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match || raw.length !== 10) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0);
  const maxDay = date.getUTCDate();
  return day <= maxDay;
}

/**
 * Reusable civil date (`YYYY-MM-DD`) text input paired with a 1-click "Today" chip
 * that fills the book's configured civil `today` date without touching local device TZ.
 */
export const DateInputWithToday = memo(function DateInputWithToday({
  id,
  value,
  onChange,
  today,
  placeholder,
  disabled = false,
  required = false,
  inputTestId,
  todayTestId,
  ariaLabel,
  className,
  inputClassName,
}: DateInputWithTodayProps) {
  const { t, formatDate } = useI18n();
  const normalizedToday = today.trim();
  const hasValidToday = isValidIsoCivilDate(normalizedToday);
  const formattedToday = hasValidToday ? formatDate(normalizedToday) : "";
  const isAlreadyToday = hasValidToday && value.trim() === normalizedToday;
  const todayDisabled = disabled || !hasValidToday || isAlreadyToday;
  const wrapperClass = className
    ? `date-input-with-today ${className}`
    : "date-input-with-today";
  const resolvedInputClass = inputClassName
    ? `date-input-with-today-input ${inputClassName}`
    : "date-input-with-today-input mono-num";

  return (
    <div className={wrapperClass}>
      <input
        id={id}
        type="text"
        className={resolvedInputClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? "YYYY-MM-DD"}
        disabled={disabled}
        required={required}
        aria-label={ariaLabel}
        data-testid={inputTestId}
      />
      <button
        type="button"
        className="date-today-btn"
        disabled={todayDisabled}
        title={
          hasValidToday ? t("date-fill-today-tooltip", { date: formattedToday }) : undefined
        }
        data-testid={todayTestId}
        onClick={() => {
          if (!todayDisabled) {
            onChange(normalizedToday);
          }
        }}
      >
        {t("date-fill-today")}
      </button>
    </div>
  );
});
