// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import type { StaticMessageId } from "@/i18n/keys";
import type { AccountRowDto } from "@/ipc/types";

export type RegisterKindGroup =
  | "all"
  | "cards"
  | "cash"
  | "investments"
  | "retirement"
  | "loans"
  | "education"
  | "other";

export type RegisterKindBucket = Exclude<RegisterKindGroup, "all">;

export interface RegisterKindCounts {
  readonly all: number;
  readonly cards: number;
  readonly cash: number;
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
  { id: "all", labelKey: "register-all-accounts" },
  { id: "cards", labelKey: "register-cards" },
  { id: "cash", labelKey: "register-kind-group-banks" },
  { id: "investments", labelKey: "register-investments" },
  { id: "retirement", labelKey: "register-kind-group-retirement" },
  { id: "loans", labelKey: "register-loans" },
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
      return "cash";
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
  const counts: Record<RegisterKindBucket, number> = {
    cards: 0,
    cash: 0,
    investments: 0,
    retirement: 0,
    loans: 0,
    education: 0,
    other: 0,
  };

  for (const row of rows) {
    counts[classifyRegisterKindGroup(row.kind)] += 1;
  }

  return { all: rows.length, ...counts };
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
