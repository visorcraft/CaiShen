// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { AccountRowDto } from "@/ipc/types";

export type RegisterKindGroup =
  | "all"
  | "cards"
  | "banks"
  | "investments"
  | "retirement"
  | "loans"
  | "education"
  | "other";

export type RegisterKindBucket = Exclude<RegisterKindGroup, "all">;

export interface RegisterKindCounts {
  readonly all: number;
  readonly cards: number;
  readonly banks: number;
  readonly investments: number;
  readonly retirement: number;
  readonly loans: number;
  readonly education: number;
  readonly other: number;
}

export const REGISTER_KIND_GROUPS: readonly {
  readonly id: RegisterKindGroup;
  readonly labelKey: StaticMessageId;
}[] = [
  { id: "all", labelKey: "register-kind-group-all" },
  { id: "cards", labelKey: "register-kind-group-cards" },
  { id: "banks", labelKey: "register-kind-group-banks" },
  { id: "investments", labelKey: "register-kind-group-investments" },
  { id: "retirement", labelKey: "register-kind-group-retirement" },
  { id: "loans", labelKey: "register-kind-group-loans" },
  { id: "education", labelKey: "register-kind-group-education" },
  { id: "other", labelKey: "register-kind-group-other" },
] as const;

/**
 * Classifies every `AccountKind` variant cleanly into its Register quick-filter group.
 */
export function classifyRegisterKindGroup(kind: string): RegisterKindBucket {
  switch (kind.trim().toLowerCase()) {
    case "credit_card":
    case "debit_card":
      return "cards";
    case "checking":
    case "savings":
    case "gift_card":
    case "cash":
      return "banks";
    case "brokerage":
    case "crypto_exchange":
    case "crypto_wallet":
    case "crypto":
    case "receivable":
    case "expected_inflow":
    case "inflow":
      return "investments";
    case "retirement":
      return "retirement";
    case "loan":
      return "loans";
    case "education":
      return "education";
    case "other_asset":
    default:
      return "other";
  }
}

/**
 * Computes exact live counts per Account Kind group from the current base-filtered rows
 * with zero extra IPC calls.
 */
export function computeRegisterKindCounts(
  rows: readonly Pick<AccountRowDto, "kind">[],
): RegisterKindCounts {
  let cards = 0;
  let banks = 0;
  let investments = 0;
  let retirement = 0;
  let loans = 0;
  let education = 0;
  let other = 0;

  for (const row of rows) {
    switch (classifyRegisterKindGroup(row.kind)) {
      case "cards":
        cards += 1;
        break;
      case "banks":
        banks += 1;
        break;
      case "investments":
        investments += 1;
        break;
      case "retirement":
        retirement += 1;
        break;
      case "loans":
        loans += 1;
        break;
      case "education":
        education += 1;
        break;
      case "other":
        other += 1;
        break;
    }
  }

  return {
    all: rows.length,
    cards,
    banks,
    investments,
    retirement,
    loans,
    education,
    other,
  };
}

/**
 * Pure filter helper narrowing register rows to the selected Account Kind group.
 * Always returns a fresh array so downstream sorting never mutates the input slice.
 */
export function filterRegisterRowsByKindGroup<T extends Pick<AccountRowDto, "kind">>(
  rows: readonly T[],
  group: RegisterKindGroup,
): T[] {
  if (group === "all") {
    return [...rows];
  }
  return rows.filter((row) => classifyRegisterKindGroup(row.kind) === group);
}

export interface RegisterKindFilterBarProps {
  /** Current base-filtered register rows (status, person, hide-$0, quick-search, column filter). */
  rows: readonly AccountRowDto[];
  /** Number of rows visible after applying the selected kind group. */
  filteredCount: number;
  selectedGroup: RegisterKindGroup;
  onSelectGroup: (next: RegisterKindGroup) => void;
  onClearFilters: () => void;
}

export const RegisterKindFilterBar = memo(function RegisterKindFilterBar({
  rows,
  filteredCount,
  selectedGroup,
  onSelectGroup,
  onClearFilters,
}: RegisterKindFilterBarProps) {
  const { t, formatInt } = useI18n();
  const counts = useMemo(() => computeRegisterKindCounts(rows), [rows]);
  const hasActiveKind = selectedGroup !== "all";

  if (rows.length === 0 && !hasActiveKind) {
    return null;
  }

  const visibleChips = REGISTER_KIND_GROUPS.filter(
    (entry) => entry.id === "all" || counts[entry.id] > 0 || selectedGroup === entry.id,
  );

  return (
    <div className="budget-bills-filter-bar" data-testid="register-kind-filter-bar">
      <div className="budget-bills-filter-controls">
        <div
          className="budget-filter-group"
          role="group"
          aria-label={t("register-kind-filter-aria")}
          data-testid="register-kind-filter"
        >
          {visibleChips.map((chip) => {
            const active = selectedGroup === chip.id;
            const count = counts[chip.id];
            const label = t(chip.labelKey);
            return (
              <button
                key={chip.id}
                type="button"
                className={active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"}
                aria-pressed={active}
                aria-label={t("register-kind-chip-aria", { kind: label, count })}
                data-testid={`register-kind-filter-${chip.id}`}
                onClick={() => onSelectGroup(chip.id)}
              >
                <span>{label}</span>
                <span
                  className="sub-filter-count mono-num"
                  data-testid={`register-kind-filter-${chip.id}-count`}
                >
                  {formatInt(count)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {hasActiveKind && (
        <div className="budget-bills-filter-meta" data-testid="register-kind-filter-meta">
          <span
            className="budget-bills-count mono-num"
            data-testid="register-kind-filter-showing-count"
          >
            {t("sheet-rows-filtered-count", {
              shown: filteredCount,
              total: rows.length,
            })}
          </span>
          <button
            type="button"
            className="btn-sm btn-subtle"
            data-testid="register-kind-filter-clear"
            onClick={onClearFilters}
          >
            {t("register-filter-clear")}
          </button>
        </div>
      )}
    </div>
  );
});
