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

export type AgendaUrgencyGroup = "overdue" | "this-week" | "this-month" | "later";

export interface AgendaUrgencyGroupMeta {
  readonly key: AgendaUrgencyGroup;
  readonly labelKey: StaticMessageId;
  readonly badgeClass: string;
}

export interface AgendaUrgencyBucket {
  readonly key: AgendaUrgencyGroup;
  readonly items: readonly AgendaItemDto[];
}

export const AGENDA_URGENCY_GROUPS: readonly AgendaUrgencyGroupMeta[] = [
  { key: "overdue", labelKey: "ag-urgency-overdue", badgeClass: "badge--stale" },
  { key: "this-week", labelKey: "ag-urgency-this-week", badgeClass: "badge--aging" },
  { key: "this-month", labelKey: "ag-urgency-this-month", badgeClass: "badge--info" },
  { key: "later", labelKey: "ag-urgency-later", badgeClass: "badge--unknown" },
];

/**
 * Classifies a reminder into its urgency bucket with zero IPC calls:
 * - overdue: `overdue === true` or `days_remaining < 0`
 * - this-week: `days_remaining` in `0..=7`
 * - this-month: `days_remaining` in `8..=30`
 * - later: `days_remaining > 30` or no due date / mileage-cap only
 */
export function classifyAgendaUrgency(
  item: Pick<AgendaItemDto, "overdue" | "days_remaining">,
): AgendaUrgencyGroup {
  if (item.overdue === true || (item.days_remaining != null && item.days_remaining < 0)) {
    return "overdue";
  }
  if (item.days_remaining != null && item.days_remaining <= 7) {
    return "this-week";
  }
  if (item.days_remaining != null && item.days_remaining <= 30) {
    return "this-month";
  }
  return "later";
}

/**
 * Groups reminder items into ordered non-empty urgency buckets
 * (`overdue`, `this-week`, `this-month`, `later`) while preserving
 * each item's relative order within its bucket.
 */
export function groupAgendaItemsByUrgency(
  items: readonly AgendaItemDto[],
): AgendaUrgencyBucket[] {
  const buckets: Record<AgendaUrgencyGroup, AgendaItemDto[]> = {
    overdue: [],
    "this-week": [],
    "this-month": [],
    later: [],
  };

  for (const item of items) {
    buckets[classifyAgendaUrgency(item)].push(item);
  }

  const ordered: AgendaUrgencyBucket[] = [];
  for (const meta of AGENDA_URGENCY_GROUPS) {
    const groupItems = buckets[meta.key];
    if (groupItems.length > 0) {
      ordered.push({ key: meta.key, items: groupItems });
    }
  }
  return ordered;
}

/**
 * Computes per-person reminder counts with zero extra IPC calls.
 * Deduplicates `person_id` and `owner_ids` on each item so a single
 * reminder never double-counts the same person, while joint items
 * increment each co-owner's count.
 */
export function computeAgendaPersonCounts(
  items: readonly Pick<AgendaItemDto, "person_id" | "owner_ids">[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const item of items) {
    const matchedIds = new Set<number>();
    if (item.person_id != null) {
      matchedIds.add(item.person_id);
    }
    if (Array.isArray(item.owner_ids)) {
      for (const ownerId of item.owner_ids) {
        matchedIds.add(ownerId);
      }
    }
    for (const pid of matchedIds) {
      counts.set(pid, (counts.get(pid) ?? 0) + 1);
    }
  }
  return counts;
}
