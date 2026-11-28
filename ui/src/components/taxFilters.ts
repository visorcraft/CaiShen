// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import type { AccountRowDto, TaxPaymentDto } from "@/ipc/types";

export const MIN_TAX_YEAR = 1900;
export const MAX_TAX_YEAR = 2100;

export type TaxPaymentFilterable = Pick<
  TaxPaymentDto,
  "tax_year_id" | "method_account_id"
> & {
  person_id?: number | null;
  owner_person_id?: number | null;
  owner_ids?: readonly number[] | null;
};

export interface TaxPaymentPersonResolveContext {
  /** Optional account list or map to resolve owners via `payment.method_account_id`. */
  accounts?:
    | readonly Pick<AccountRowDto, "id" | "owner_ids">[]
    | ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">>;
  /** Optional fallback owner when the parent `TaxYearDto` belongs to a single person. */
  taxYearPersonId?: number | null;
  /** Optional map of `tax_year_id -> person_id` when resolving across multiple tax years. */
  taxYearPersonIdByYearId?: ReadonlyMap<number, number | null | undefined>;
}

/**
 * Clamps a numeric tax year into the safe `[1900, 2100]` stepper range.
 */
export function clampTaxYear(year: number): number {
  if (!Number.isFinite(year)) {
    return MIN_TAX_YEAR;
  }
  const rounded = Math.trunc(year);
  if (rounded < MIN_TAX_YEAR) return MIN_TAX_YEAR;
  if (rounded > MAX_TAX_YEAR) return MAX_TAX_YEAR;
  return rounded;
}

function buildAccountsMap(
  accounts: TaxPaymentPersonResolveContext["accounts"],
): ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">> | null {
  if (!accounts) {
    return null;
  }
  if (accounts instanceof Map) {
    return accounts;
  }
  if (
    typeof (accounts as ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">>).get === "function"
  ) {
    return accounts as ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">>;
  }
  const map = new Map<number, Pick<AccountRowDto, "owner_ids">>();
  for (const acc of accounts as readonly Pick<AccountRowDto, "id" | "owner_ids">[]) {
    map.set(acc.id, acc);
  }
  return map;
}

function resolvePaymentPersonIdsWithMap(
  payment: TaxPaymentFilterable,
  accountsMap: ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">> | null,
  context?: TaxPaymentPersonResolveContext,
): number[] {
  if (typeof payment.person_id === "number" && Number.isFinite(payment.person_id)) {
    return [payment.person_id];
  }
  if (typeof payment.owner_person_id === "number" && Number.isFinite(payment.owner_person_id)) {
    return [payment.owner_person_id];
  }
  if (Array.isArray(payment.owner_ids) && payment.owner_ids.length > 0) {
    const unique: number[] = [];
    for (const id of payment.owner_ids) {
      if (typeof id === "number" && Number.isFinite(id) && !unique.includes(id)) {
        unique.push(id);
      }
    }
    if (unique.length > 0) {
      return unique;
    }
  }
  if (payment.method_account_id != null && accountsMap) {
    const account = accountsMap.get(payment.method_account_id);
    if (account && account.owner_ids.length > 0) {
      const unique: number[] = [];
      for (const id of account.owner_ids) {
        if (typeof id === "number" && Number.isFinite(id) && !unique.includes(id)) {
          unique.push(id);
        }
      }
      if (unique.length > 0) {
        return unique;
      }
    }
  }
  if (context?.taxYearPersonIdByYearId) {
    const mappedOwner = context.taxYearPersonIdByYearId.get(payment.tax_year_id);
    if (typeof mappedOwner === "number" && Number.isFinite(mappedOwner)) {
      return [mappedOwner];
    }
  }
  if (typeof context?.taxYearPersonId === "number" && Number.isFinite(context.taxYearPersonId)) {
    return [context.taxYearPersonId];
  }
  return [];
}

/**
 * Computes live per-person payment counts across `payments` with zero extra IPC.
 * Resolves direct `person_id` / `owner_person_id` / `owner_ids`, falling back to
 * `method_account_id` account owners and optional parent `TaxYearDto.person_id`.
 */
export function computeTaxPaymentPersonCounts(
  payments: readonly TaxPaymentFilterable[],
  context?: TaxPaymentPersonResolveContext,
): Map<number, number> {
  const counts = new Map<number, number>();
  const accountsMap = buildAccountsMap(context?.accounts);
  for (const payment of payments) {
    const ownerIds = resolvePaymentPersonIdsWithMap(payment, accountsMap, context);
    for (const personId of ownerIds) {
      counts.set(personId, (counts.get(personId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Pure zero-IPC filter for tax payments by `personId`.
 * Returns all payments when `personId === null`.
 */
export function filterTaxPaymentsByPerson<T extends TaxPaymentFilterable>(
  payments: readonly T[],
  personId: number | null,
  context?: TaxPaymentPersonResolveContext,
): T[] {
  if (personId === null) {
    return [...payments];
  }
  const accountsMap = buildAccountsMap(context?.accounts);
  return payments.filter((payment) =>
    resolvePaymentPersonIdsWithMap(payment, accountsMap, context).includes(personId),
  );
}
