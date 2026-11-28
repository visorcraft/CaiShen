// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AgendaScreen,
  classifyAgendaUrgency,
  computeAgendaPersonCounts,
  groupAgendaItemsByUrgency,
  type AgendaUrgencyGroup,
} from "@/components/AgendaScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AgendaItemDto, AgendaViewDto, PersonDto } from "@/ipc/types";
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
  {
    id: 3,
    legal_name: "qa-verify-adult-3",
    preferred_name: "qa-verify-adult-3",
    kind: "adult",
    color: "#f59e0b",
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

describe("Reminders urgency groups & zero-IPC PersonFilterBar counts (Iteration 168)", () => {
  it("classifies every urgency boundary cleanly including overdue flag, negative days, 0d, 7d, 8d, 30d, 31d, and mileage-only", () => {
    const cases: Array<[Pick<AgendaItemDto, "overdue" | "days_remaining">, AgendaUrgencyGroup]> = [
      [{ overdue: true, days_remaining: null }, "overdue"],
      [{ overdue: true, days_remaining: 0 }, "overdue"],
      [{ overdue: false, days_remaining: -1 }, "overdue"],
      [{ overdue: false, days_remaining: 0 }, "this-week"],
      [{ overdue: false, days_remaining: 7 }, "this-week"],
      [{ overdue: false, days_remaining: 8 }, "this-month"],
      [{ overdue: false, days_remaining: 30 }, "this-month"],
      [{ overdue: false, days_remaining: 31 }, "later"],
      [{ overdue: false, days_remaining: null }, "later"],
      [{ overdue: false, days_remaining: undefined }, "later"],
    ];

    for (const [item, expected] of cases) {
      expect(classifyAgendaUrgency(item)).toBe(expected);
    }
  });

  it("groups items in strict urgency order, preserves relative order within groups, and omits empty groups", () => {
    const items: AgendaItemDto[] = [
      makeItem({ item_key: "later-1", title: "Later A", days_remaining: 45 }),
      makeItem({ item_key: "month-1", title: "Month A", days_remaining: 15 }),
      makeItem({ item_key: "overdue-1", title: "Overdue A", overdue: true, days_remaining: -3 }),
      makeItem({ item_key: "later-2", title: "Mileage only", days_remaining: null, due_on: null }),
      makeItem({ item_key: "overdue-2", title: "Overdue B", overdue: false, days_remaining: -1 }),
      makeItem({ item_key: "month-2", title: "Month B", days_remaining: 30 }),
    ];

    const groups = groupAgendaItemsByUrgency(items);
    expect(groups.map((g) => g.key)).toEqual(["overdue", "this-month", "later"]);
    expect(groups[0]!.items.map((i) => i.item_key)).toEqual(["overdue-1", "overdue-2"]);
    expect(groups[1]!.items.map((i) => i.item_key)).toEqual(["month-1", "month-2"]);
    expect(groups[2]!.items.map((i) => i.item_key)).toEqual(["later-1", "later-2"]);
    expect(groupAgendaItemsByUrgency([])).toEqual([]);
  });

  it("computes zero-IPC per-person counts without double-counting person_id in owner_ids and supports joint items", () => {
    const items: AgendaItemDto[] = [
      makeItem({ item_key: "p1-only", title: "P1", person_id: 1, owner_ids: [1] }),
      makeItem({ item_key: "p2-owner", title: "P2", person_id: null, owner_ids: [2] }),
      makeItem({ item_key: "joint-1-2", title: "Joint", person_id: 1, owner_ids: [1, 2] }),
      makeItem({ item_key: "household", title: "Household", person_id: null, owner_ids: [] }),
    ];

    const counts = computeAgendaPersonCounts(items);
    expect(counts.get(1)).toBe(2);
    expect(counts.get(2)).toBe(2);
    expect(counts.get(3)).toBeUndefined();
  });

  it("renders ordered urgency group headers with count pills in Boxes view, live PersonFilterBar counts across Boxes & Spreadsheet views, and resets synchronously on lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const items: AgendaItemDto[] = [
      makeItem({
        item_key: "qa-overdue-tax",
        title: "qa-verify-overdue-tax",
        kind: "tax_installment_due",
        source_table: "tax_installment",
        person_id: 1,
        person_name: "qa-verify-adult-1",
        owner_ids: [1],
        due_on: "2026-11-24",
        days_remaining: -2,
        overdue: true,
      }),
      makeItem({
        item_key: "qa-week-card",
        title: "qa-verify-card-fee",
        kind: "annual_fee_due",
        source_table: "account",
        person_id: 1,
        person_name: "qa-verify-adult-1",
        owner_ids: [1],
        due_on: "2026-12-01",
        days_remaining: 5,
        overdue: false,
      }),
      makeItem({
        item_key: "qa-month-policy",
        title: "qa-verify-joint-policy",
        kind: "policy_renewal",
        source_table: "policy",
        person_id: null,
        person_name: null,
        owner_ids: [1, 2],
        due_on: "2026-12-16",
        days_remaining: 20,
        overdue: false,
      }),
      makeItem({
        item_key: "qa-later-miles",
        title: "qa-verify-sedan-miles",
        kind: "warranty_mileage",
        source_table: "vehicle_warranty",
        person_id: 2,
        person_name: "qa-verify-adult-2",
        owner_ids: [2],
        due_on: null,
        days_remaining: null,
        remaining_miles: 500,
        overdue: false,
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

    // Zero-IPC PersonFilterBar counts: All = 4, adult-1 = 3, adult-2 = 2, child-1 = 0
    const personBar = screen.getByTestId("ag-person-chips");
    expect(within(personBar).getByTestId("person-chip-count-all")).toHaveTextContent("4");
    expect(within(personBar).getByTestId("person-chip-count-1")).toHaveTextContent("3");
    expect(within(personBar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(within(personBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");

    // Boxes view renders all 4 urgency groups in strict order with count pills
    const groupsContainer = screen.getByTestId("ag-urgency-groups");
    const groupTestIds = Array.from(
      groupsContainer.querySelectorAll<HTMLElement>("[data-testid^='ag-urgency-group-']"),
    ).map((el) => el.getAttribute("data-testid"));
    expect(groupTestIds).toEqual([
      "ag-urgency-group-overdue",
      "ag-urgency-group-this-week",
      "ag-urgency-group-this-month",
      "ag-urgency-group-later",
    ]);

    expect(screen.getByTestId("ag-urgency-count-overdue")).toHaveTextContent("1");
    expect(screen.getByTestId("ag-urgency-count-this-week")).toHaveTextContent("1");
    expect(screen.getByTestId("ag-urgency-count-this-month")).toHaveTextContent("1");
    expect(screen.getByTestId("ag-urgency-count-later")).toHaveTextContent("1");

    expect(
      within(screen.getByTestId("ag-urgency-group-overdue")).getByTestId("ag-item-qa-overdue-tax"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("ag-urgency-group-this-week")).getByTestId("ag-item-qa-week-card"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("ag-urgency-group-this-month")).getByTestId(
        "ag-item-qa-month-policy",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("ag-urgency-group-later")).getByTestId("ag-item-qa-later-miles"),
    ).toBeInTheDocument();

    // Filter to adult-2 -> omits empty overdue & this-week groups, keeps this-month & later
    await user.click(within(personBar).getByRole("button", { name: "qa-verify-adult-2" }));
    expect(screen.queryByTestId("ag-urgency-group-overdue")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ag-urgency-group-this-week")).not.toBeInTheDocument();
    expect(screen.getByTestId("ag-urgency-group-this-month")).toBeInTheDocument();
    expect(screen.getByTestId("ag-urgency-group-later")).toBeInTheDocument();

    // PersonFilterBar counts stay stable (zero IPC) so user can switch back easily
    expect(within(personBar).getByTestId("person-chip-count-all")).toHaveTextContent("4");
    expect(within(personBar).getByTestId("person-chip-count-1")).toHaveTextContent("3");
    expect(within(personBar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(backend.calls).toHaveLength(0);

    // Switch to Spreadsheet view: PersonFilterBar counts remain visible & adult-2 filter stays active
    rerender(renderScreen("spreadsheet", 0));
    expect(screen.getByTestId("agenda-spreadsheet")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-urgency-groups")).not.toBeInTheDocument();
    const sheetPersonBar = screen.getByTestId("ag-person-chips");
    expect(within(sheetPersonBar).getByTestId("person-chip-count-all")).toHaveTextContent("4");
    expect(within(sheetPersonBar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(screen.getByTestId("ag-item-qa-month-policy")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-later-miles")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-overdue-tax")).not.toBeInTheDocument();

    // Bump lockEpoch -> synchronously resets person filter back to All (and restores all groups in Boxes view)
    rerender(renderScreen("boxes", 1));
    expect(within(screen.getByTestId("ag-person-chips")).getByRole("button", { name: "All people" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("ag-urgency-group-overdue")).toBeInTheDocument();
    expect(screen.getByTestId("ag-urgency-group-this-week")).toBeInTheDocument();
    expect(screen.getByTestId("ag-urgency-group-this-month")).toBeInTheDocument();
    expect(screen.getByTestId("ag-urgency-group-later")).toBeInTheDocument();
  });
});
