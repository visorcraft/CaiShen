// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator, parseStrictBigInt } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CardRowDto, MinorUnitsString, SignupBonusViewDto } from "@/ipc/types";

export type CardQuickFilter = "all" | "high-util" | "active-sub" | "has-fee";

export interface CardQuickFilterCounts {
  readonly all: number;
  readonly highUtil: number;
  readonly activeSub: number;
  readonly hasFee: number;
}

export interface CardNetworkOption {
  readonly key: string;
  readonly label: string;
  readonly count: number;
}

export interface CardFilterCriteria {
  readonly quickFilter: CardQuickFilter;
  readonly networkKey: string | null;
}

/**
 * Exact BigInt check for credit card utilization strictly greater than 30%.
 * - Unknown balance or unknown/non-positive limit returns `false`.
 * - Zero or negative (credit) balance returns `false`.
 * - Exact 30.00% (`balance * 100n === limit * 30n`) returns `false`.
 * - Uses strict BigInt arithmetic (zero JS floating-point math).
 */
export function isHighUtilization(
  balanceMinor: MinorUnitsString | null | undefined,
  creditLimitMinor: MinorUnitsString | null | undefined,
): boolean {
  if (balanceMinor == null || creditLimitMinor == null) {
    return false;
  }
  const balance = parseStrictBigInt(balanceMinor);
  const limit = parseStrictBigInt(creditLimitMinor);
  if (balance === null || limit === null || limit <= 0n || balance <= 0n) {
    return false;
  }
  return balance * 100n > limit * 30n;
}

/**
 * Exact BigInt check for whether a card has a positive annual fee.
 */
export function hasAnnualFee(annualFeeMinor: MinorUnitsString | null | undefined): boolean {
  if (annualFeeMinor == null) {
    return false;
  }
  const fee = parseStrictBigInt(annualFeeMinor);
  return fee !== null && fee > 0n;
}

/**
 * Builds the set of account IDs that currently have an active sign-up bonus.
 * Mirrors `CreditCardsKpiStrip`: modern `SignupBonusViewDto` records take
 * precedence for any account that has them, falling back to legacy
 * `row.signup_bonus_status === "in_progress"` otherwise.
 */
function buildActiveSubAccountSet(
  rows: readonly CardRowDto[],
  signupBonuses: readonly SignupBonusViewDto[],
): Set<number> {
  const accountsWithModernSubs = new Set<number>();
  const activeIds = new Set<number>();

  for (const bonus of signupBonuses) {
    accountsWithModernSubs.add(bonus.account_id);
    if (bonus.status === "active") {
      activeIds.add(bonus.account_id);
    }
  }

  for (const row of rows) {
    const id = row.account.id;
    if (accountsWithModernSubs.has(id)) {
      continue;
    }
    if ((row.signup_bonus_status || "").trim().toLowerCase() === "in_progress") {
      activeIds.add(id);
    }
  }

  return activeIds;
}

/**
 * Returns `true` when the card has an active sign-up bonus (modern record or legacy status).
 */
export function hasActiveSignupBonus(
  row: CardRowDto,
  signupBonuses: readonly SignupBonusViewDto[],
): boolean {
  let hasModernForAccount = false;
  for (const bonus of signupBonuses) {
    if (bonus.account_id === row.account.id) {
      hasModernForAccount = true;
      if (bonus.status === "active") {
        return true;
      }
    }
  }
  if (hasModernForAccount) {
    return false;
  }
  return (row.signup_bonus_status || "").trim().toLowerCase() === "in_progress";
}

/**
 * Normalizes a card network label to a trimmed lowercase comparison key, or `null` when empty.
 */
export function normalizeCardNetworkKey(network: string | null | undefined): string | null {
  if (!network) {
    return null;
  }
  const trimmed = network.trim();
  return trimmed.length > 0 ? trimmed.toLowerCase() : null;
}

/**
 * Computes live chip counts for the Credit Cards quick-filter bar against
 * the status/person-filtered card list.
 */
export function computeCardQuickFilterCounts(
  rows: readonly CardRowDto[],
  signupBonuses: readonly SignupBonusViewDto[],
): CardQuickFilterCounts {
  const activeSubIds = buildActiveSubAccountSet(rows, signupBonuses);
  let highUtil = 0;
  let activeSub = 0;
  let hasFee = 0;

  for (const row of rows) {
    if (isHighUtilization(row.account.balance_minor, row.account.credit_limit_minor)) {
      highUtil += 1;
    }
    if (activeSubIds.has(row.account.id)) {
      activeSub += 1;
    }
    if (hasAnnualFee(row.account.annual_fee_minor)) {
      hasFee += 1;
    }
  }

  return {
    all: rows.length,
    highUtil,
    activeSub,
    hasFee,
  };
}

/**
 * Derives distinct non-empty network/issuer options (case-insensitive) with live counts,
 * sorted alphabetically.
 */
export function computeCardNetworkOptions(
  rows: readonly CardRowDto[],
  locale = "en",
): CardNetworkOption[] {
  const byKey = new Map<string, { label: string; count: number }>();

  for (const row of rows) {
    const raw = row.network?.trim() ?? "";
    if (!raw) {
      continue;
    }
    const key = raw.toLowerCase();
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      byKey.set(key, { label: raw, count: 1 });
    }
  }

  const collator = getCachedCollator(locale);
  return Array.from(byKey.entries())
    .map(([key, entry]) => ({
      key,
      label: entry.label,
      count: entry.count,
    }))
    .sort((a, b) => collator.compare(a.label, b.label));
}

/**
 * Pure filter pipeline applying quick-filter attribute pill AND network/issuer pill
 * to credit card rows with zero extra IPC calls.
 */
export function filterCreditCards(
  rows: readonly CardRowDto[],
  signupBonuses: readonly SignupBonusViewDto[],
  criteria: CardFilterCriteria,
): CardRowDto[] {
  const { quickFilter, networkKey } = criteria;
  if (quickFilter === "all" && networkKey === null) {
    return [...rows];
  }

  const activeSubIds =
    quickFilter === "active-sub" ? buildActiveSubAccountSet(rows, signupBonuses) : null;
  const normalizedTargetNetwork = networkKey !== null ? normalizeCardNetworkKey(networkKey) : null;

  return rows.filter((row) => {
    if (normalizedTargetNetwork !== null) {
      if (normalizeCardNetworkKey(row.network) !== normalizedTargetNetwork) {
        return false;
      }
    }

    switch (quickFilter) {
      case "high-util":
        return isHighUtilization(row.account.balance_minor, row.account.credit_limit_minor);
      case "active-sub":
        return activeSubIds !== null && activeSubIds.has(row.account.id);
      case "has-fee":
        return hasAnnualFee(row.account.annual_fee_minor);
      case "all":
      default:
        return true;
    }
  });
}

function networkSlug(key: string): string {
  return key.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "other";
}

export interface CreditCardsFilterBarProps {
  /** Status- and person-filtered credit card rows (source of live chip counts). */
  rows: readonly CardRowDto[];
  signupBonuses: readonly SignupBonusViewDto[];
  filteredCount: number;
  quickFilter: CardQuickFilter;
  onQuickFilterChange: (next: CardQuickFilter) => void;
  networkKey: string | null;
  onNetworkKeyChange: (next: string | null) => void;
  onClearFilters: () => void;
}

export const CreditCardsFilterBar = memo(function CreditCardsFilterBar({
  rows,
  signupBonuses,
  filteredCount,
  quickFilter,
  onQuickFilterChange,
  networkKey,
  onNetworkKeyChange,
  onClearFilters,
}: CreditCardsFilterBarProps) {
  const { locale, t, formatInt } = useI18n();

  const quickCounts = useMemo(
    () => computeCardQuickFilterCounts(rows, signupBonuses),
    [rows, signupBonuses],
  );
  const networkOptions = useMemo(
    () => computeCardNetworkOptions(rows, locale),
    [locale, rows],
  );

  const hasActiveFilters = quickFilter !== "all" || networkKey !== null;

  if (rows.length === 0 && !hasActiveFilters) {
    return null;
  }

  const quickChips: readonly {
    readonly id: CardQuickFilter;
    readonly labelKey: StaticMessageId;
    readonly count: number;
  }[] = [
    { id: "all", labelKey: "cards-filter-all", count: quickCounts.all },
    { id: "high-util", labelKey: "cards-filter-high-util", count: quickCounts.highUtil },
    { id: "active-sub", labelKey: "cards-filter-active-sub", count: quickCounts.activeSub },
    { id: "has-fee", labelKey: "cards-filter-has-fee", count: quickCounts.hasFee },
  ];

  const showNetworkGroup = networkOptions.length > 0 || networkKey !== null;

  return (
    <div className="budget-bills-filter-bar" data-testid="cards-attribute-filter-bar">
      <div className="budget-bills-filter-controls">
        <div
          className="budget-filter-group"
          role="group"
          aria-label={t("cards-filter-quick-aria")}
          data-testid="cards-quick-filter"
        >
          {quickChips.map((chip) => {
            const active = quickFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                className={active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"}
                aria-pressed={active}
                data-testid={`cards-quick-filter-${chip.id}`}
                onClick={() => onQuickFilterChange(chip.id)}
              >
                <span>{t(chip.labelKey)}</span>
                <span
                  className="sub-filter-count mono-num"
                  data-testid={`cards-quick-filter-${chip.id}-count`}
                >
                  {formatInt(chip.count)}
                </span>
              </button>
            );
          })}
        </div>

        {showNetworkGroup && (
          <div
            className="budget-filter-group"
            role="group"
            aria-label={t("cards-filter-network-aria")}
            data-testid="cards-network-filter"
          >
            <button
              type="button"
              className={
                networkKey === null ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"
              }
              aria-pressed={networkKey === null}
              data-testid="cards-network-filter-all"
              onClick={() => onNetworkKeyChange(null)}
            >
              <span>{t("cards-filter-network-all")}</span>
              <span
                className="sub-filter-count mono-num"
                data-testid="cards-network-filter-all-count"
              >
                {formatInt(rows.length)}
              </span>
            </button>
            {networkOptions.map((opt) => {
              const active = networkKey === opt.key;
              const slug = networkSlug(opt.key);
              return (
                <button
                  key={opt.key}
                  type="button"
                  className={
                    active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"
                  }
                  aria-pressed={active}
                  data-network-key={opt.key}
                  data-testid={`cards-network-filter-${slug}`}
                  onClick={() => onNetworkKeyChange(active ? null : opt.key)}
                >
                  <span>{opt.label}</span>
                  <span
                    className="sub-filter-count mono-num"
                    data-testid={`cards-network-filter-${slug}-count`}
                  >
                    {formatInt(opt.count)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {hasActiveFilters && (
        <div className="budget-bills-filter-meta" data-testid="cards-filter-meta">
          <span className="budget-bills-count mono-num" data-testid="cards-filter-showing-count">
            {t("cards-filter-showing-count", {
              shown: filteredCount,
              total: rows.length,
            })}
          </span>
          <button
            type="button"
            className="btn-sm"
            data-testid="cards-clear-filters"
            onClick={onClearFilters}
          >
            {t("cards-filter-clear")}
          </button>
        </div>
      )}
    </div>
  );
});
