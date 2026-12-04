// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CashAccountRowDto } from "@/ipc/types";
import { HIGH_YIELD_MIN_BPS } from "./BankAccountsKpiStrip";

export { HIGH_YIELD_MIN_BPS };
export const PROMO_EXPIRING_WINDOW_DAYS = 30;

export type BankAccountKind = "checking" | "savings" | "gift_card" | "cash";
export type BankKindFilter = "all" | BankAccountKind;
export type BankYieldFilter = "all" | "high-yield" | "promo-active" | "promo-expiring";

export const BANK_ACCOUNT_KINDS: readonly {
  readonly kind: BankAccountKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { kind: "checking", labelKey: "kind-checking" },
  { kind: "savings", labelKey: "kind-savings" },
  { kind: "gift_card", labelKey: "kind-gift-card" },
  { kind: "cash", labelKey: "kind-cash" },
];

export interface BankKindFilterCounts {
  readonly all: number;
  readonly checking: number;
  readonly savings: number;
  readonly gift_card: number;
  readonly cash: number;
}

export interface BankYieldFilterCounts {
  readonly all: number;
  readonly highYield: number;
  readonly promoActive: number;
  readonly promoExpiring: number;
}

/**
 * Normalizes an account kind string to one of the supported Bank Accounts
 * `AccountKind` variants (`checking`, `savings`, `gift_card`, `cash`), or `null`.
 */
export function normalizeBankAccountKind(
  kind: string | null | undefined,
): BankAccountKind | null {
  if (!kind) {
    return null;
  }
  const normalized = kind.trim().toLowerCase();
  if (
    normalized === "checking" ||
    normalized === "savings" ||
    normalized === "gift_card" ||
    normalized === "cash"
  ) {
    return normalized;
  }
  return null;
}

/**
 * Computes live pill counts for the Bank Accounts kind-filter bar against
 * the status/person-filtered bank accounts list (zero extra IPC calls).
 */
export function computeBankKindFilterCounts(
  rows: readonly CashAccountRowDto[],
): BankKindFilterCounts {
  let checking = 0;
  let savings = 0;
  let gift_card = 0;
  let cash = 0;

  for (const row of rows) {
    switch (normalizeBankAccountKind(row.account.kind)) {
      case "checking":
        checking += 1;
        break;
      case "savings":
        savings += 1;
        break;
      case "gift_card":
        gift_card += 1;
        break;
      case "cash":
        cash += 1;
        break;
      default:
        break;
    }
  }

  return {
    all: rows.length,
    checking,
    savings,
    gift_card,
    cash,
  };
}

/**
 * Pure integer basis-points check for high-yield bank accounts (`apy_bps >= 300`, i.e. 3.00% APY).
 * Never uses floating-point math.
 */
export function isBankHighYield(row: CashAccountRowDto): boolean {
  return (
    row.apy_bps != null && Number.isInteger(row.apy_bps) && row.apy_bps >= HIGH_YIELD_MIN_BPS
  );
}

/**
 * Strict UTC civil-date check for whether a bank account has an active promo as of `today`.
 * - When `promo_ends_on` is set: active iff it is a valid civil date and `promo_ends_on >= today`.
 * - When `promo_ends_on` is absent: active iff `promo_text` is non-empty after trimming.
 */
export function isBankPromoActive(row: CashAccountRowDto, today: string): boolean {
  const endsOn = row.promo_ends_on?.trim() ?? "";
  if (endsOn.length > 0) {
    const daysRemaining = civilDaysBetween(today, endsOn);
    return daysRemaining !== null && daysRemaining >= 0;
  }
  return (row.promo_text?.trim().length ?? 0) > 0;
}

/**
 * Strict `Date.UTC` civil-date check for whether a bank account promo expires within
 * `0..=windowDays` days (inclusive) of `today` (default 30 days). Never uses local device timezone.
 */
export function isBankPromoExpiringSoon(
  row: CashAccountRowDto,
  today: string,
  windowDays = PROMO_EXPIRING_WINDOW_DAYS,
): boolean {
  const endsOn = row.promo_ends_on?.trim() ?? "";
  if (endsOn.length === 0 || !today || !Number.isInteger(windowDays) || windowDays < 0) {
    return false;
  }
  const daysRemaining = civilDaysBetween(today, endsOn);
  return daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= windowDays;
}

/**
 * Computes live pill counts for the Bank Accounts yield & promo quick-filter bar
 * against the status/person-filtered bank accounts list (zero extra IPC calls).
 */
export function computeBankYieldFilterCounts(
  rows: readonly CashAccountRowDto[],
  today: string,
): BankYieldFilterCounts {
  let highYield = 0;
  let promoActive = 0;
  let promoExpiring = 0;

  for (const row of rows) {
    if (isBankHighYield(row)) {
      highYield += 1;
    }
    if (isBankPromoActive(row, today)) {
      promoActive += 1;
    }
    if (isBankPromoExpiringSoon(row, today)) {
      promoExpiring += 1;
    }
  }

  return {
    all: rows.length,
    highYield,
    promoActive,
    promoExpiring,
  };
}

/**
 * Pure filter helper applying the selected Bank Accounts kind pill
 * with zero extra IPC calls.
 */
export function filterBankAccountsByKind(
  rows: readonly CashAccountRowDto[],
  kindFilter: BankKindFilter,
): CashAccountRowDto[] {
  if (kindFilter === "all") {
    return [...rows];
  }
  return rows.filter((row) => normalizeBankAccountKind(row.account.kind) === kindFilter);
}

/**
 * Pure combined filter helper applying BOTH kind filter and yield/promo filter
 * with zero extra IPC calls.
 */
export function filterBankAccounts(
  rows: readonly CashAccountRowDto[],
  kindFilter: BankKindFilter,
  yieldFilter: BankYieldFilter,
  today: string,
): CashAccountRowDto[] {
  if (kindFilter === "all" && yieldFilter === "all") {
    return [...rows];
  }
  return rows.filter((row) => {
    if (kindFilter !== "all" && normalizeBankAccountKind(row.account.kind) !== kindFilter) {
      return false;
    }
    switch (yieldFilter) {
      case "high-yield":
        return isBankHighYield(row);
      case "promo-active":
        return isBankPromoActive(row, today);
      case "promo-expiring":
        return isBankPromoExpiringSoon(row, today);
      case "all":
      default:
        return true;
    }
  });
}

export interface BankAccountsFilterBarProps {
  /** Status- and person-filtered bank/cash account rows (source of live pill counts). */
  rows: readonly CashAccountRowDto[];
  filteredCount: number;
  today: string;
  kindFilter: BankKindFilter;
  onKindFilterChange: (next: BankKindFilter) => void;
  yieldFilter: BankYieldFilter;
  onYieldFilterChange: (next: BankYieldFilter) => void;
  onClearFilters: () => void;
}

export const BankAccountsFilterBar = memo(function BankAccountsFilterBar({
  rows,
  filteredCount,
  today,
  kindFilter,
  onKindFilterChange,
  yieldFilter,
  onYieldFilterChange,
  onClearFilters,
}: BankAccountsFilterBarProps) {
  const { t, formatInt } = useI18n();

  const counts = useMemo(() => computeBankKindFilterCounts(rows), [rows]);
  const yieldCounts = useMemo(
    () => computeBankYieldFilterCounts(rows, today),
    [rows, today],
  );
  const hasActiveFilters = kindFilter !== "all" || yieldFilter !== "all";

  if (rows.length === 0 && !hasActiveFilters) {
    return null;
  }

  const chips: readonly {
    readonly id: BankKindFilter;
    readonly labelKey: StaticMessageId;
    readonly count: number;
  }[] = [
    { id: "all", labelKey: "bank-filter-all", count: counts.all },
    ...BANK_ACCOUNT_KINDS.map((entry) => ({
      id: entry.kind,
      labelKey: entry.labelKey,
      count: counts[entry.kind],
    })),
  ];

  const yieldChips: readonly {
    readonly id: BankYieldFilter;
    readonly labelKey: StaticMessageId;
    readonly count: number;
  }[] = [
    { id: "all", labelKey: "bank-filter-yield-all", count: yieldCounts.all },
    { id: "high-yield", labelKey: "bank-filter-high-yield", count: yieldCounts.highYield },
    { id: "promo-active", labelKey: "bank-filter-promo-active", count: yieldCounts.promoActive },
    {
      id: "promo-expiring",
      labelKey: "bank-filter-promo-expiring",
      count: yieldCounts.promoExpiring,
    },
  ];

  return (
    <div className="budget-bills-filter-bar" data-testid="bank-kind-filter-bar">
      <div className="budget-bills-filter-controls">
        <div
          className="budget-filter-group"
          role="group"
          aria-label={t("bank-filter-kind-aria")}
          data-testid="bank-kind-filter"
        >
          {chips.map((chip) => {
            const active = kindFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                className={active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"}
                aria-pressed={active}
                data-testid={`bank-kind-filter-${chip.id}`}
                onClick={() => onKindFilterChange(chip.id)}
              >
                <span>{t(chip.labelKey)}</span>
                <span
                  className="sub-filter-count mono-num"
                  data-testid={`bank-kind-filter-${chip.id}-count`}
                >
                  {formatInt(chip.count)}
                </span>
              </button>
            );
          })}
        </div>

        <div
          className="budget-filter-group"
          role="group"
          aria-label={t("bank-filter-yield-aria")}
          data-testid="bank-yield-filter"
        >
          {yieldChips.map((chip) => {
            const active = yieldFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                className={active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"}
                aria-pressed={active}
                data-testid={`bank-yield-filter-${chip.id}`}
                onClick={() => onYieldFilterChange(chip.id)}
              >
                <span>{t(chip.labelKey)}</span>
                <span
                  className="sub-filter-count mono-num"
                  data-testid={`bank-yield-filter-${chip.id}-count`}
                >
                  {formatInt(chip.count)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {hasActiveFilters && (
        <div className="budget-bills-filter-meta" data-testid="bank-filter-meta">
          <span className="budget-bills-count mono-num" data-testid="bank-filter-showing-count">
            {t("bank-filter-showing-count", {
              shown: filteredCount,
              total: rows.length,
            })}
          </span>
          <button
            type="button"
            className="btn-sm"
            data-testid="bank-clear-filters"
            onClick={onClearFilters}
          >
            {t("bank-filter-clear")}
          </button>
        </div>
      )}
    </div>
  );
});
