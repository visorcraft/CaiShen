// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { InvestmentRowDto } from "@/ipc/types";

export type InvestmentAccountKind =
  | "brokerage"
  | "crypto_exchange"
  | "crypto_wallet"
  | "receivable"
  | "expected_inflow"
  | "other_asset";

export type InvestmentKindFilter = "all" | InvestmentAccountKind;

export const INVESTMENT_ACCOUNT_KINDS: readonly {
  readonly kind: InvestmentAccountKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { kind: "brokerage", labelKey: "kind-brokerage" },
  { kind: "crypto_exchange", labelKey: "kind-crypto-exchange" },
  { kind: "crypto_wallet", labelKey: "kind-crypto-wallet" },
  { kind: "receivable", labelKey: "kind-receivable" },
  { kind: "expected_inflow", labelKey: "kind-expected-inflow" },
  { kind: "other_asset", labelKey: "kind-other-asset" },
];

export interface InvestmentKindFilterCounts {
  readonly all: number;
  readonly brokerage: number;
  readonly crypto_exchange: number;
  readonly crypto_wallet: number;
  readonly receivable: number;
  readonly expected_inflow: number;
  readonly other_asset: number;
}

/**
 * Normalizes an account kind string to one of the supported Investments screen
 * `AccountKind` variants (`INVESTMENT_ACCOUNT_KINDS`), or `null` if not an investment kind.
 */
export function normalizeInvestmentAccountKind(
  kind: string | null | undefined,
): InvestmentAccountKind | null {
  if (!kind) {
    return null;
  }
  const normalized = kind.trim().toLowerCase();
  switch (normalized) {
    case "brokerage":
    case "crypto_exchange":
    case "crypto_wallet":
    case "receivable":
    case "expected_inflow":
    case "other_asset":
      return normalized;
    default:
      return null;
  }
}

/**
 * Computes live per-person counts across investment rows using `account.owner_ids`
 * (including joint/additional owners, deduplicated per account; zero extra IPC calls).
 */
export function computeInvestmentPersonCounts(
  rows: readonly InvestmentRowDto[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const row of rows) {
    for (const ownerId of new Set(row.account.owner_ids)) {
      counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Computes live pill counts for the Investments kind-filter bar against
 * the status/person-filtered investments list (zero extra IPC calls).
 */
export function computeInvestmentKindCounts(
  rows: readonly InvestmentRowDto[],
): InvestmentKindFilterCounts {
  let brokerage = 0;
  let crypto_exchange = 0;
  let crypto_wallet = 0;
  let receivable = 0;
  let expected_inflow = 0;
  let other_asset = 0;

  for (const row of rows) {
    switch (normalizeInvestmentAccountKind(row.account.kind)) {
      case "brokerage":
        brokerage += 1;
        break;
      case "crypto_exchange":
        crypto_exchange += 1;
        break;
      case "crypto_wallet":
        crypto_wallet += 1;
        break;
      case "receivable":
        receivable += 1;
        break;
      case "expected_inflow":
        expected_inflow += 1;
        break;
      case "other_asset":
        other_asset += 1;
        break;
      default:
        break;
    }
  }

  return {
    all: rows.length,
    brokerage,
    crypto_exchange,
    crypto_wallet,
    receivable,
    expected_inflow,
    other_asset,
  };
}

/**
 * Pure filter helper applying BOTH person ownership (`account.owner_ids`,
 * including joint/additional owners) and account kind filter with zero extra IPC calls.
 */
export function filterInvestmentAccounts(
  rows: readonly InvestmentRowDto[],
  personId: number | null,
  kindFilter: InvestmentKindFilter,
): InvestmentRowDto[] {
  if (personId === null && kindFilter === "all") {
    return [...rows];
  }
  return rows.filter((row) => {
    if (personId !== null && !row.account.owner_ids.includes(personId)) {
      return false;
    }
    if (kindFilter !== "all" && normalizeInvestmentAccountKind(row.account.kind) !== kindFilter) {
      return false;
    }
    return true;
  });
}

export interface InvestmentsFilterBarProps {
  /** Status- and person-filtered investment rows (source of live kind pill counts). */
  rows: readonly InvestmentRowDto[];
  filteredCount: number;
  kindFilter: InvestmentKindFilter;
  onKindFilterChange: (next: InvestmentKindFilter) => void;
  onClearFilters: () => void;
}

export const InvestmentsFilterBar = memo(function InvestmentsFilterBar({
  rows,
  filteredCount,
  kindFilter,
  onKindFilterChange,
  onClearFilters,
}: InvestmentsFilterBarProps) {
  const { t, formatInt } = useI18n();

  const counts = useMemo(() => computeInvestmentKindCounts(rows), [rows]);
  const hasActiveFilters = kindFilter !== "all";

  if (rows.length === 0 && !hasActiveFilters) {
    return null;
  }

  const chips: readonly {
    readonly id: InvestmentKindFilter;
    readonly labelKey: StaticMessageId;
    readonly count: number;
  }[] = [
    { id: "all", labelKey: "inv-filter-all", count: counts.all },
    ...INVESTMENT_ACCOUNT_KINDS.map((entry) => ({
      id: entry.kind,
      labelKey: entry.labelKey,
      count: counts[entry.kind],
    })),
  ];

  return (
    <div className="budget-bills-filter-bar" data-testid="inv-kind-filter-bar">
      <div className="budget-bills-filter-controls">
        <div
          className="budget-filter-group"
          role="group"
          aria-label={t("inv-filter-kind-aria")}
          data-testid="inv-kind-filter"
        >
          {chips.map((chip) => {
            const active = kindFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                className={active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"}
                aria-pressed={active}
                data-testid={`inv-kind-filter-${chip.id}`}
                onClick={() => onKindFilterChange(chip.id)}
              >
                <span>{t(chip.labelKey)}</span>
                <span
                  className="sub-filter-count mono-num"
                  data-testid={`inv-kind-filter-${chip.id}-count`}
                >
                  {formatInt(chip.count)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {hasActiveFilters && (
        <div className="budget-bills-filter-meta" data-testid="inv-filter-meta">
          <span className="budget-bills-count mono-num" data-testid="inv-filter-showing-count">
            {t("inv-filter-showing-count", {
              shown: filteredCount,
              total: rows.length,
            })}
          </span>
          <button
            type="button"
            className="btn-sm"
            data-testid="inv-clear-filters"
            onClick={onClearFilters}
          >
            {t("inv-filter-clear")}
          </button>
        </div>
      )}
    </div>
  );
});
