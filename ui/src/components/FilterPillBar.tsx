// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useI18n } from "@/i18n/I18nProvider";

export interface FilterPillOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly count?: number;
  readonly testId?: string;
  readonly countTestId?: string;
  readonly title?: string;
  readonly dimWhenZero?: boolean;
  readonly dataAttributes?: Readonly<Record<string, string | undefined>>;
}

export interface FilterPillBarProps<T extends string = string> {
  options: readonly FilterPillOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  testId?: string;
  className?: string;
  /** When set, clicking an already-selected option toggles back to this value (e.g. "all"). */
  toggleOffValue?: T;
  /** Optional root `data-*` attributes preserved for existing hooks/tests. */
  dataAttributes?: Readonly<Record<string, string | undefined>>;
  /** Optional live "Showing X of Y" summary rendered alongside the pills when provided. */
  showingCount?: number;
  totalCount?: number;
  /** Optional inline "Clear filters" action shown when filters are active. */
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
  clearTestId?: string;
  clearLabel?: string;
}

export function FilterPillBar<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  testId,
  className,
  toggleOffValue,
  dataAttributes,
  showingCount,
  totalCount,
  hasActiveFilters = false,
  onClearFilters,
  clearTestId,
  clearLabel,
}: FilterPillBarProps<T>) {
  const { t, formatInt } = useI18n();

  const bar = (
    <div
      className={className ? `sub-filter-bar ${className}` : "sub-filter-bar"}
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
      {...dataAttributes}
    >
      {options.map((opt) => {
        const isSelected = value === opt.id;
        const hasCount = typeof opt.count === "number";
        const isZero = Boolean(opt.dimWhenZero && hasCount && opt.count === 0 && !isSelected);
        const pillClass = [
          "sub-filter-pill",
          isSelected ? "sub-filter-pill--active" : "",
          isZero ? "sub-filter-pill--zero" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={opt.id}
            type="button"
            className={pillClass}
            aria-pressed={isSelected}
            title={
              opt.title ??
              (hasCount ? `${opt.label} (${formatInt(opt.count!)})` : undefined)
            }
            data-testid={opt.testId}
            {...opt.dataAttributes}
            onClick={() => {
              if (toggleOffValue !== undefined && isSelected && opt.id !== toggleOffValue) {
                onChange(toggleOffValue);
              } else {
                onChange(opt.id);
              }
            }}
          >
            <span>{opt.label}</span>
            {hasCount && (
              <>
                {" "}
                <span
                  className="sub-filter-count mono-num"
                  data-testid={opt.countTestId}
                >
                  {formatInt(opt.count!)}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );

  const hasSummary = typeof showingCount === "number" && typeof totalCount === "number";

  return (
    <div className="filter-pill-bar-wrap">
      {bar}
      <span
        className="filter-pill-summary mono-num"
        aria-live="polite"
        hidden={!hasSummary}
      >
        {hasSummary
          ? t("sheet-rows-filtered-count", {
              shown: formatInt(showingCount),
              total: formatInt(totalCount),
            })
          : ""}
      </span>
      {hasActiveFilters && onClearFilters && (
        <button
          type="button"
          className="btn-sm btn-subtle"
          data-testid={clearTestId}
          onClick={onClearFilters}
        >
          {clearLabel ?? t("register-filter-clear")}
        </button>
      )}
    </div>
  );
}
