import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export type AccountStatusFilter = "open" | "closed" | "all";

/**
 * Matches backend `closed_on <= as_of` semantics: an account or property is
 * considered closed when it has a non-empty `closed_on` date on or before `today`
 * (or any non-empty `closed_on` when `today` is unavailable).
 */
export function isClosedOnDate(
  closedOn: string | null | undefined,
  today?: string | null,
): boolean {
  if (!closedOn) {
    return false;
  }
  const trimmed = closedOn.trim();
  if (!trimmed) {
    return false;
  }
  return !today || trimmed <= today;
}

/**
 * A policy is considered inactive/expired once its `term_end` date is strictly
 * before `today`. Policies without `term_end` remain active.
 */
export function isPolicyInactive(
  termEnd: string | null | undefined,
  today?: string | null,
): boolean {
  if (!termEnd) {
    return false;
  }
  const trimmed = termEnd.trim();
  if (!trimmed) {
    return false;
  }
  return Boolean(today && trimmed < today);
}

export function matchesStatusFilter(
  isClosed: boolean,
  filter: AccountStatusFilter,
): boolean {
  if (filter === "open") {
    return !isClosed;
  }
  if (filter === "closed") {
    return isClosed;
  }
  return true;
}

export function filterNeedsClosedRows(filter: AccountStatusFilter): boolean {
  return filter !== "open";
}

/**
 * Computes accurate per-segment counts for `StatusFilterBar` from already-loaded
 * rows without issuing extra IPCs. When only open rows were fetched from the
 * backend (`hasClosedRowsLoaded` is false and no closed rows are present), only
 * the `open` count is returned so the UI never displays a misleading `0` for
 * unfetched closed rows.
 */
export function computeStatusCounts<T>(
  items: readonly T[],
  isClosed: (item: T) => boolean,
  activeFilter: AccountStatusFilter,
  hasClosedRowsLoaded: boolean,
): Partial<Record<AccountStatusFilter, number>> {
  let open = 0;
  let closed = 0;
  for (const item of items) {
    if (isClosed(item)) {
      closed += 1;
    } else {
      open += 1;
    }
  }
  if (hasClosedRowsLoaded || closed > 0 || activeFilter !== "open") {
    return { open, closed, all: open + closed };
  }
  return { open };
}

export interface StatusFilterBarProps {
  value: AccountStatusFilter;
  onChange: (next: AccountStatusFilter) => void;
  /** Optional label overrides (e.g. Active / Inactive / All for Policies). */
  openLabel?: string;
  closedLabel?: string;
  allLabel?: string;
  /** Optional group aria-label override. */
  ariaLabel?: string;
  /** Optional per-segment counts. */
  counts?: Partial<Record<AccountStatusFilter, number>>;
  testId?: string;
  disabled?: boolean;
}

export const StatusFilterBar = memo(function StatusFilterBar({
  value,
  onChange,
  openLabel,
  closedLabel,
  allLabel,
  ariaLabel,
  counts,
  testId,
  disabled = false,
}: StatusFilterBarProps) {
  const { t, formatInt } = useI18n();

  const resolvedAriaLabel = ariaLabel ?? t("status-filter-aria");
  const options: readonly { readonly id: AccountStatusFilter; readonly label: string }[] = [
    { id: "open", label: openLabel ?? t("status-filter-open") },
    { id: "closed", label: closedLabel ?? t("status-filter-closed") },
    { id: "all", label: allLabel ?? t("status-filter-all") },
  ];

  const baseTestId = testId ?? "status-filter-bar";

  return (
    <div
      className="status-filter-bar"
      role="group"
      aria-label={resolvedAriaLabel}
      data-testid={baseTestId}
      data-status-filter={value}
    >
      {options.map((opt) => {
        const isSelected = value === opt.id;
        const count = counts?.[opt.id];
        const hasCount = typeof count === "number";
        return (
          <button
            key={opt.id}
            type="button"
            className={
              isSelected
                ? "status-filter-btn status-filter-btn--active"
                : "status-filter-btn"
            }
            aria-pressed={isSelected}
            disabled={disabled}
            title={hasCount ? `${opt.label} (${formatInt(count)})` : undefined}
            data-status-option={opt.id}
            data-testid={`${baseTestId}-${opt.id}`}
            onClick={() => {
              if (value !== opt.id) {
                onChange(opt.id);
              }
            }}
          >
            <span>{opt.label}</span>
            {hasCount && (
              <span
                className="status-filter-count mono-num"
                aria-hidden="true"
                data-testid={`${baseTestId}-count-${opt.id}`}
              >
                {formatInt(count)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
});

export interface ClosedBadgeProps {
  closedOn?: string | null;
  testId?: string;
  compact?: boolean;
  label?: string;
}

export const ClosedBadge = memo(function ClosedBadge({
  closedOn,
  testId,
  compact = false,
  label,
}: ClosedBadgeProps) {
  const { t, formatDate } = useI18n();
  const formattedDate = closedOn ? formatDate(closedOn) : "";
  const text =
    label ??
    (!compact && closedOn
      ? t("badge-closed-on", { date: formattedDate })
      : t("badge-closed"));

  return (
    <span
      className="tag-badge tag-badge--closed"
      data-testid={testId}
      title={closedOn ? t("badge-closed-on", { date: formattedDate }) : undefined}
    >
      {text}
    </span>
  );
});
