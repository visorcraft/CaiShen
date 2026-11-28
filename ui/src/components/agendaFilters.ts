// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import type { StaticMessageId } from "@/i18n/keys";
import type { AgendaItemDto } from "@/ipc/types";

export type AgendaCategoryGroup =
  | "cards"
  | "bonuses"
  | "insurance"
  | "identity"
  | "vehicles"
  | "tax"
  | "budget"
  | "contributions"
  | "other";

export type AgendaCategoryFilter = "all" | AgendaCategoryGroup;

export interface AgendaCategoryCounts {
  readonly all: number;
  readonly cards: number;
  readonly bonuses: number;
  readonly insurance: number;
  readonly identity: number;
  readonly vehicles: number;
  readonly tax: number;
  readonly budget: number;
  readonly contributions: number;
  readonly other: number;
}

export interface AgendaCategoryGroupMeta {
  readonly id: AgendaCategoryGroup;
  readonly labelKey: StaticMessageId;
}

export const AGENDA_CATEGORY_GROUPS: readonly AgendaCategoryGroupMeta[] = [
  { id: "cards", labelKey: "ag-cat-cards" },
  { id: "bonuses", labelKey: "ag-cat-bonuses" },
  { id: "insurance", labelKey: "ag-cat-insurance" },
  { id: "identity", labelKey: "ag-cat-identity" },
  { id: "vehicles", labelKey: "ag-cat-vehicles" },
  { id: "tax", labelKey: "ag-cat-tax" },
  { id: "budget", labelKey: "ag-cat-budget" },
  { id: "contributions", labelKey: "ag-cat-contributions" },
  { id: "other", labelKey: "ag-cat-other" },
];

/**
 * Deterministically maps every real `AgendaItemDto.kind` emitted by
 * `caishen-core::agenda` into a human-friendly Reminders category group.
 */
export function classifyAgendaCategory(
  item: Pick<AgendaItemDto, "kind">,
): AgendaCategoryGroup {
  const normalized = item.kind.trim().toLowerCase();
  switch (normalized) {
    case "annual_fee_due":
    case "promo_rate_end":
      return "cards";
    case "signup_bonus_deadline":
      return "bonuses";
    case "policy_renewal":
    case "manual_premium_due":
      return "insurance";
    case "document_expiration":
      return "identity";
    case "warranty_date":
    case "warranty_mileage":
      return "vehicles";
    case "tax_installment_due":
      return "tax";
    case "rate_lock_end":
      return "budget";
    case "contribution_room_90":
    case "contribution_room_100":
      return "contributions";
    default:
      return "other";
  }
}

/**
 * Computes live per-category counts across the active Reminders list
 * with zero extra IPC calls.
 */
export function computeAgendaCategoryCounts(
  items: readonly AgendaItemDto[],
): AgendaCategoryCounts {
  let cards = 0;
  let bonuses = 0;
  let insurance = 0;
  let identity = 0;
  let vehicles = 0;
  let tax = 0;
  let budget = 0;
  let contributions = 0;
  let other = 0;

  for (const item of items) {
    switch (classifyAgendaCategory(item)) {
      case "cards":
        cards += 1;
        break;
      case "bonuses":
        bonuses += 1;
        break;
      case "insurance":
        insurance += 1;
        break;
      case "identity":
        identity += 1;
        break;
      case "vehicles":
        vehicles += 1;
        break;
      case "tax":
        tax += 1;
        break;
      case "budget":
        budget += 1;
        break;
      case "contributions":
        contributions += 1;
        break;
      case "other":
        other += 1;
        break;
    }
  }

  return {
    all: items.length,
    cards,
    bonuses,
    insurance,
    identity,
    vehicles,
    tax,
    budget,
    contributions,
    other,
  };
}

/**
 * Filters reminder items by the active category group filter.
 * Composes cleanly with person, kind, horizon, and spreadsheet search filters.
 */
export function filterAgendaItemsByCategory(
  items: readonly AgendaItemDto[],
  categoryFilter: AgendaCategoryFilter,
): AgendaItemDto[] {
  if (categoryFilter === "all") {
    return [...items];
  }
  return items.filter((item) => classifyAgendaCategory(item) === categoryFilter);
}

/**
 * Returns the category chips to render: every populated category plus the
 * currently selected category even if its count has dropped to 0.
 */
export function getVisibleAgendaCategoryGroups(
  counts: AgendaCategoryCounts,
  activeFilter: AgendaCategoryFilter,
): readonly (AgendaCategoryGroupMeta & { readonly count: number })[] {
  const visible: (AgendaCategoryGroupMeta & { readonly count: number })[] = [];
  for (const group of AGENDA_CATEGORY_GROUPS) {
    const count = counts[group.id];
    if (count > 0 || activeFilter === group.id) {
      visible.push({ ...group, count });
    }
  }
  return visible;
}
