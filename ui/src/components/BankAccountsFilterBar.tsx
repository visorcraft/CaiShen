// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { CashAccountRowDto } from "@/ipc/types";

export type BankAccountKind = "checking" | "savings" | "gift_card" | "cash";
export type BankKindFilter = "all" | BankAccountKind;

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

export interface BankAccountsFilterBarProps {
  /** Status- and person-filtered bank/cash account rows (source of live pill counts). */
  rows: readonly CashAccountRowDto[];
  filteredCount: number;
  kindFilter: BankKindFilter;
  onKindFilterChange: (next: BankKindFilter) => void;
  onClearFilters: () => void;
}

export const BankAccountsFilterBar = memo(function BankAccountsFilterBar({
  rows,
  filteredCount,
  kindFilter,
  onKindFilterChange,
  onClearFilters,
}: BankAccountsFilterBarProps) {
  const { t, formatInt } = useI18n();

  const counts = useMemo(() => computeBankKindFilterCounts(rows), [rows]);
  const hasActiveFilters = kindFilter !== "all";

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
