// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useRef, useState, type KeyboardEvent } from "react";

const STRICT_YEAR = /^\d{4}$/;

export function parseStrictYearDraft(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!STRICT_YEAR.test(trimmed)) return null;
  const year = Number(trimmed);
  if (!Number.isInteger(year) || year < min || year > max) return null;
  return year;
}

export interface YearStepperInputProps {
  value: number;
  min: number;
  max: number;
  ariaLabel: string;
  onCommit: (year: number) => void;
  testId?: string;
  className?: string;
  disabled?: boolean;
}

export function YearStepperInput({
  value,
  min,
  max,
  ariaLabel,
  onCommit,
  testId,
  className,
  disabled,
}: YearStepperInputProps) {
  const [draft, setDraft] = useState(() => String(value));
  const [syncedValue, setSyncedValue] = useState(value);
  const committedRef = useRef(value);
  if (value !== syncedValue) {
    setSyncedValue(value);
    setDraft(String(value));
    committedRef.current = value;
  }

  const commitYear = (parsed: number) => {
    if (parsed === value || parsed === committedRef.current) return;
    committedRef.current = parsed;
    onCommit(parsed);
  };

  const settle = (raw: string) => {
    const parsed = parseStrictYearDraft(raw, min, max);
    if (parsed === null) {
      committedRef.current = value;
      setDraft(String(value));
      return;
    }
    if (parsed !== value) {
      commitYear(parsed);
      return;
    }
    setDraft(String(value));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      committedRef.current = value;
      setDraft(String(value));
      return;
    }
    if (e.key === "Enter") settle(draft);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      className={
        className ? `month-stepper-year mono-num ${className}` : "month-stepper-year mono-num"
      }
      aria-label={ariaLabel}
      value={draft}
      data-testid={testId}
      disabled={disabled}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const parsed = parseStrictYearDraft(nextRaw, min, max);
        if (parsed !== null) commitYear(parsed);
      }}
      onBlur={() => settle(draft)}
      onKeyDown={onKeyDown}
    />
  );
}
