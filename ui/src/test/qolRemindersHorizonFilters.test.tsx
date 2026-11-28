// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AgendaScreen,
  matchesReminderHorizon,
  type ReminderHorizonFilter,
} from "@/components/AgendaScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AgendaItemDto, AgendaViewDto, PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeItem(overrides: Partial<AgendaItemDto> & { item_key: string; title: string }): AgendaItemDto {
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

describe("Reminders horizon filters & urgent summary (Iteration 067)", () => {
  it("classifies overdue, today (0d), 7d, 30d, >30d, and null days_remaining items accurately", () => {
    const overdueFlag = makeItem({
      item_key: "overdue-flag",
      title: "Overdue by flag",
      overdue: true,
      days_remaining: 0,
    });
    const overdueNeg = makeItem({
      item_key: "overdue-neg",
      title: "Overdue by negative days",
      overdue: false,
      days_remaining: -3,
    });
    const dueToday = makeItem({
      item_key: "due-today",
      title: "Due today",
      overdue: false,
      days_remaining: 0,
    });
    const due7 = makeItem({
      item_key: "due-7",
      title: "Due in 7d",
      overdue: false,
      days_remaining: 7,
    });
    const due8 = makeItem({
      item_key: "due-8",
      title: "Due in 8d",
      overdue: false,
      days_remaining: 8,
    });
    const due30 = makeItem({
      item_key: "due-30",
      title: "Due in 30d",
      overdue: false,
      days_remaining: 30,
    });
    const due45 = makeItem({
      item_key: "due-45",
      title: "Due in 45d",
      overdue: false,
      days_remaining: 45,
    });
    const mileageOnly = makeItem({
      item_key: "mileage-only",
      title: "Warranty mileage only",
      kind: "warranty_mileage",
      overdue: false,
      due_on: null,
      days_remaining: null,
      remaining_miles: 500,
    });

    const cases: Array<[AgendaItemDto, Record<ReminderHorizonFilter, boolean>]> = [
      [overdueFlag, { all: true, overdue: true, "7d": false, "30d": false }],
      [overdueNeg, { all: true, overdue: true, "7d": false, "30d": false }],
      [dueToday, { all: true, overdue: false, "7d": true, "30d": true }],
      [due7, { all: true, overdue: false, "7d": true, "30d": true }],
      [due8, { all: true, overdue: false, "7d": false, "30d": true }],
      [due30, { all: true, overdue: false, "7d": false, "30d": true }],
      [due45, { all: true, overdue: false, "7d": false, "30d": false }],
      [mileageOnly, { all: true, overdue: false, "7d": false, "30d": false }],
    ];

    for (const [item, expected] of cases) {
      for (const horizon of ["all", "overdue", "7d", "30d"] as const) {
        expect(matchesReminderHorizon(item, horizon)).toBe(expected[horizon]);
      }
    }
  });

  it("shows live counts, filters Boxes and Spreadsheet views, displays urgent summary, handles empty horizon reset, and resets on lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const items: AgendaItemDto[] = [
      makeItem({
        item_key: "qa-overdue",
        title: "qa-verify-overdue-bill",
        due_on: "2026-11-24",
        days_remaining: -2,
        overdue: true,
      }),
      makeItem({
        item_key: "qa-7d",
        title: "qa-verify-due-in-3d",
        due_on: "2026-11-29",
        days_remaining: 3,
        overdue: false,
      }),
      makeItem({
        item_key: "qa-30d",
        title: "qa-verify-due-in-20d",
        due_on: "2026-12-16",
        days_remaining: 20,
        overdue: false,
      }),
      makeItem({
        item_key: "qa-far",
        title: "qa-verify-due-in-60d",
        due_on: "2027-01-25",
        days_remaining: 60,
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

    // Urgent summary reflects 1 overdue + 1 due in 7d
    const urgentSummary = screen.getByTestId("ag-urgent-summary");
    expect(within(urgentSummary).getByTestId("ag-urgent-overdue")).toHaveTextContent("1 overdue");
    expect(within(urgentSummary).getByTestId("ag-urgent-7d")).toHaveTextContent("1 due in 7d");
    expect(within(urgentSummary).queryByTestId("ag-urgent-none")).not.toBeInTheDocument();

    // Horizon pills show accurate live counts and default to All
    expect(screen.getByTestId("ag-horizon-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ag-horizon-all")).toHaveTextContent("4");
    expect(screen.getByTestId("ag-horizon-overdue")).toHaveTextContent("1");
    expect(screen.getByTestId("ag-horizon-7d")).toHaveTextContent("1");
    expect(screen.getByTestId("ag-horizon-30d")).toHaveTextContent("2");

    // Boxes view: all 4 items visible initially
    expect(screen.getByTestId("ag-item-qa-overdue")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-7d")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-30d")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-far")).toBeInTheDocument();

    // Filter to Overdue in Boxes view
    await user.click(screen.getByTestId("ag-horizon-overdue"));
    expect(screen.getByTestId("ag-horizon-overdue")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ag-item-qa-overdue")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-7d")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-30d")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-far")).not.toBeInTheDocument();

    // Filter to Next 30d (includes 3d and 20d, excludes overdue and 60d)
    await user.click(screen.getByTestId("ag-horizon-30d"));
    expect(screen.queryByTestId("ag-item-qa-overdue")).not.toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-7d")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-30d")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-far")).not.toBeInTheDocument();

    // Switch to Spreadsheet view while Next 30d is active
    rerender(renderScreen("spreadsheet", 0));
    expect(screen.getByTestId("agenda-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("ag-horizon-bar")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-overdue")).not.toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-7d")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-30d")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-far")).not.toBeInTheDocument();

    // Bump lockEpoch -> horizon resets back to "all"
    rerender(renderScreen("spreadsheet", 1));
    expect(screen.getByTestId("ag-horizon-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ag-item-qa-overdue")).toBeInTheDocument();
    expect(screen.getByTestId("ag-item-qa-far")).toBeInTheDocument();
  });

  it("shows calm 'No urgent deadlines' badge and 1-click reset button on empty horizon", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const view = makeAgendaView([
      makeItem({
        item_key: "qa-far-only",
        title: "qa-verify-far-deadline",
        due_on: "2027-02-01",
        days_remaining: 67,
        overdue: false,
      }),
    ]);

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <AgendaScreen
            client={backend.client}
            view={view}
            people={QA_PEOPLE}
            lastNotificationSync={null}
            onNotificationSynced={vi.fn()}
            viewMode="boxes"
            lockEpoch={0}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("ag-urgent-none")).toHaveTextContent("No urgent deadlines");
    expect(screen.queryByTestId("ag-urgent-overdue")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ag-urgent-7d")).not.toBeInTheDocument();

    // Click Overdue (0 items) -> shows filtered-empty state with 1-click reset button
    await user.click(screen.getByTestId("ag-horizon-overdue"));
    expect(screen.getByTestId("ag-horizon-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-item-qa-far-only")).not.toBeInTheDocument();

    // Click "Show all reminders" -> restores full list
    await user.click(screen.getByTestId("ag-horizon-reset-btn"));
    expect(screen.getByTestId("ag-horizon-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ag-item-qa-far-only")).toBeInTheDocument();
  });
});
