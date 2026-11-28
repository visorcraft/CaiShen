// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AgendaScreen,
  classifyAgendaCategory,
  computeAgendaCategoryCounts,
  filterAgendaItemsByCategory,
  getVisibleAgendaCategoryGroups,
  type AgendaCategoryGroup,
} from "@/components/AgendaScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AgendaItemDto, AgendaKind, AgendaViewDto, PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeItem(
  overrides: Partial<AgendaItemDto> & { item_key: string; title: string },
): AgendaItemDto {
  return {
    kind: "policy_renewal",
    subtitle: null,
    source_table: "policy",
    source_id: 1,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    owner_ids: [1],
    due_on: "2026-12-01",
    days_remaining: 5,
    remaining_miles: null,
    mileage_cap: null,
    current_odometer_miles: null,
    percent_used_bps: null,
    amount_minor: null,
    currency: null,
    overdue: false,
    ...overrides,
  };
}

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-adult-1",
    kind: "adult",
    color: "#3b82f6",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-adult-2",
    kind: "adult",
    color: "#10b981",
    archived: false,
  },
];

function makeAgendaView(items: AgendaItemDto[]): AgendaViewDto {
  return {
    as_of: "2026-11-26",
    settings: {
      document_expiry_days: 180,
      policy_renewal_days: 45,
      warranty_days: 60,
      warranty_miles: 1000,
      promo_rate_days: 45,
      signup_bonus_days: 45,
      annual_fee_days: 45,
      tax_installment_days: 21,
      rate_lock_days: 60,
      manual_premium_days: 21,
      notifications_enabled: true,
      version: 1,
    },
    items,
  };
}

describe("Reminders category filter chips (Iteration 167)", () => {
  it("classifies every real AgendaKind deterministically into its category group and falls back to other", () => {
    const cases: Array<[AgendaKind | string, AgendaCategoryGroup]> = [
      ["annual_fee_due", "cards"],
      ["promo_rate_end", "cards"],
      ["signup_bonus_deadline", "bonuses"],
      ["policy_renewal", "insurance"],
      ["manual_premium_due", "insurance"],
      ["document_expiration", "identity"],
      ["warranty_date", "vehicles"],
      ["warranty_mileage", "vehicles"],
      ["tax_installment_due", "tax"],
      ["rate_lock_end", "budget"],
      ["contribution_room_90", "contributions"],
      ["contribution_room_100", "contributions"],
      ["future_custom_kind", "other"],
      ["", "other"],
    ];

    for (const [kind, expected] of cases) {
      expect(classifyAgendaCategory({ kind })).toBe(expected);
    }
  });

  it("computes live counts, filters by category, and keeps a selected zero-count chip visible", () => {
    const items: AgendaItemDto[] = [
      makeItem({ item_key: "c1", title: "qa-verify-card-fee", kind: "annual_fee_due" }),
      makeItem({ item_key: "c2", title: "qa-verify-promo", kind: "promo_rate_end" }),
      makeItem({ item_key: "b1", title: "qa-verify-sub", kind: "signup_bonus_deadline" }),
      makeItem({ item_key: "i1", title: "qa-verify-policy", kind: "policy_renewal" }),
      makeItem({ item_key: "i2", title: "qa-verify-manual-prem", kind: "manual_premium_due" }),
      makeItem({ item_key: "id1", title: "qa-verify-passport", kind: "document_expiration" }),
      makeItem({ item_key: "v1", title: "qa-verify-warranty-date", kind: "warranty_date" }),
      makeItem({ item_key: "v2", title: "qa-verify-warranty-mi", kind: "warranty_mileage" }),
      makeItem({ item_key: "t1", title: "qa-verify-tax", kind: "tax_installment_due" }),
      makeItem({ item_key: "u1", title: "qa-verify-utility", kind: "rate_lock_end" }),
      makeItem({ item_key: "r1", title: "qa-verify-contrib-90", kind: "contribution_room_90" }),
      makeItem({ item_key: "r2", title: "qa-verify-contrib-100", kind: "contribution_room_100" }),
    ];

    const counts = computeAgendaCategoryCounts(items);
    expect(counts).toEqual({
      all: 12,
      cards: 2,
      bonuses: 1,
      insurance: 2,
      identity: 1,
      vehicles: 2,
      tax: 1,
      budget: 1,
      contributions: 2,
      other: 0,
    });

    expect(filterAgendaItemsByCategory(items, "all")).toHaveLength(12);
    expect(filterAgendaItemsByCategory(items, "cards").map((i) => i.item_key)).toEqual([
      "c1",
      "c2",
    ]);
    expect(filterAgendaItemsByCategory(items, "insurance").map((i) => i.item_key)).toEqual([
      "i1",
      "i2",
    ]);
    expect(filterAgendaItemsByCategory(items, "other")).toEqual([]);

    // Unpopulated "other" is omitted when "all" is active, but kept visible when selected
    const visibleAll = getVisibleAgendaCategoryGroups(counts, "all");
    expect(visibleAll.map((g) => g.id)).not.toContain("other");

    const visibleSelectedZero = getVisibleAgendaCategoryGroups(counts, "other");
    expect(visibleSelectedZero.find((g) => g.id === "other")).toMatchObject({
      id: "other",
      count: 0,
    });
  });

  it("filters Boxes and Spreadsheet views, updates TSV export, supports Clear filters recovery, and resets synchronously on lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const clipboardSpy = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: clipboardSpy },
      configurable: true,
    });

    const items: AgendaItemDto[] = [
      makeItem({
        item_key: "qa-card-fee",
        title: "qa-verify-annual-fee",
        kind: "annual_fee_due",
        source_table: "account",
        person_id: 1,
        person_name: "qa-verify-adult-1",
        owner_ids: [1],
        due_on: "2026-12-01",
        days_remaining: 5,
      }),
      makeItem({
        item_key: "qa-ins-renew",
        title: "qa-verify-auto-policy",
        kind: "policy_renewal",
        source_table: "policy",
        person_id: 1,
        person_name: "qa-verify-adult-1",
        owner_ids: [1],
        due_on: "2026-12-10",
        days_remaining: 14,
      }),
      makeItem({
        item_key: "qa-veh-miles",
        title: "qa-verify-sedan-warranty",
        kind: "warranty_mileage",
        source_table: "vehicle_warranty",
        person_id: 2,
        person_name: "qa-verify-adult-2",
        owner_ids: [2],
        due_on: null,
        days_remaining: null,
        remaining_miles: 400,
      }),
      makeItem({
        item_key: "qa-tax-q4",
        title: "qa-verify-q4-tax",
        kind: "tax_installment_due",
        source_table: "tax_installment",
        person_id: 1,
        person_name: "qa-verify-adult-1",
        owner_ids: [1],
        due_on: "2026-11-24",
        days_remaining: -2,
        overdue: true,
      }),
    ];
    const view = makeAgendaView(items);

    const renderScreen = (viewMode: "boxes" | "spreadsheet", lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <AgendaScreen
            client={backend.client}
            view={view}
            people={QA_PEOPLE}
            lastNotificationSync={null}
            onNotificationSynced={vi.fn()}
            viewMode={viewMode}
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderScreen("boxes", 0));

    // Only populated category chips + All are shown
    const catBar = screen.getByTestId("ag-category-filter-bar");
    expect(within(catBar).getByTestId("ag-cat-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(within(catBar).getByTestId("ag-cat-filter-all-count")).toHaveTextContent("4");
    expect(within(catBar).getByTestId("ag-cat-filter-cards-count")).toHaveTextContent("1");
    expect(within(catBar).getByTestId("ag-cat-filter-insurance-count")).toHaveTextContent("1");
    expect(within(catBar).getByTestId("ag-cat-filter-vehicles-count")).toHaveTextContent("1");
    expect(within(catBar).getByTestId("ag-cat-filter-tax-count")).toHaveTextContent("1");
    expect(within(catBar).queryByTestId("ag-cat-filter-identity")).not.toBeInTheDocument();
    expect(within(catBar).queryByTestId("ag-cat-filter-budget")).not.toBeInTheDocument();

    // Click Tax chip -> filters Boxes view to only Tax item
    await user.click(screen.getByTestId("ag-cat-filter-tax"));
    expect(screen.getByTestId("ag-cat-filter-tax")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ag-item-qa-tax-q4")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-card-fee")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-ins-renew")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-veh-miles")).not.toBeInTheDocument();

    // Switch to Spreadsheet view while Tax filter is active
    rerender(renderScreen("spreadsheet", 0));
    expect(screen.getByTestId("agenda-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("ag-category-filter-bar")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-tax-q4")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-card-fee")).not.toBeInTheDocument();

    // Copy TSV reflects ONLY the currently filtered Tax row
    const toolbar = screen.getByTestId("agenda-sheet-toolbar");
    await user.click(within(toolbar).getByRole("button", { name: /Copy TSV/i }));
    expect(clipboardSpy).toHaveBeenCalledTimes(1);
    const copiedTsv = String((clipboardSpy.mock.calls[0] as unknown[] | undefined)?.[0] ?? "");
    expect(copiedTsv).toContain("qa-verify-q4-tax");
    expect(copiedTsv).not.toContain("qa-verify-annual-fee");
    expect(copiedTsv).not.toContain("qa-verify-auto-policy");

    // Combine with person filter for adult-2 (who has no Tax items) -> shows filtered-empty state
    // while keeping the selected Tax chip visible with count 0
    const personChips = screen.getByTestId("ag-person-chips");
    await user.click(within(personChips).getByRole("button", { name: "qa-verify-adult-2" }));
    expect(screen.getByTestId("ag-cat-filter-tax")).toBeInTheDocument();
    expect(screen.getByTestId("ag-cat-filter-tax-count")).toHaveTextContent("0");
    expect(screen.getByTestId("ag-filter-empty")).toBeInTheDocument();

    // Click "Clear filters" recovery button -> restores all 4 items
    await user.click(screen.getByTestId("ag-clear-filters-empty-btn"));
    expect(screen.getByTestId("ag-cat-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ag-item-qa-card-fee")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-ins-renew")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-veh-miles")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-tax-q4")).toBeInTheDocument();

    // Select Insurance chip, then bump lockEpoch -> synchronously resets back to All
    await user.click(screen.getByTestId("ag-cat-filter-insurance"));
    expect(screen.getByTestId("ag-cat-filter-insurance")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("ag-item-qa-card-fee")).not.toBeInTheDocument();

    rerender(renderScreen("spreadsheet", 1));
    expect(screen.getByTestId("ag-cat-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ag-item-qa-card-fee")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-ins-renew")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-veh-miles")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-tax-q4")).toBeInTheDocument();
  });
});
