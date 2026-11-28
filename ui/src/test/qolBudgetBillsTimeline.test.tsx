// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  classifyBillWindow,
  computeUpcomingBillsTimeline,
  daysUntilBillDueDay,
  type BudgetBillTimelineInput,
} from "@/components/BudgetBillsTimelineStrip";
import { BudgetScreen } from "@/components/BudgetScreen";
import type { BudgetLineDto, BudgetViewDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeBillLine(overrides: Partial<BudgetLineDto> & { id: number; name: string }): BudgetLineDto {
  return {
    amount_minor: "10000",
    amount_kind: "fixed",
    cadence: "monthly",
    times_per_year: null,
    monthly_share_minor: overrides.amount_minor ?? "10000",
    effective_monthly_minor: overrides.amount_minor ?? "10000",
    due_rule_kind: overrides.due_day != null ? "day_of_month" : null,
    due_day: null,
    due_date: null,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay: false,
    url: null,
    category: "housing",
    tag: null,
    included: true,
    prepaid_through: null,
    effective_prepaid_through: null,
    prepaid_skips_this_month: false,
    link_kind: null,
    linked_account_id: null,
    linked_property_id: null,
    linked_service_id: null,
    linked_policy_ids: [],
    linked_tax_year: null,
    source_label: null,
    source_amount_minor: null,
    source_cadence: null,
    source_monthly_minor: null,
    source_differs: false,
    payoff_target_date: null,
    linked_service_started_on: null,
    linked_service_rate_text: null,
    linked_service_rate_lock_ends_on: null,
    tax_remaining_due_minor: null,
    tax_months_left: null,
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeBudgetView(lines: BudgetLineDto[]): BudgetViewDto {
  return {
    year: 2026,
    month: 11,
    month_start: "2026-11-01",
    month_end: "2026-11-30",
    income_monthly_minor: "600000",
    bills_monthly_minor: "250000",
    after_bills_monthly_minor: "350000",
    spending_monthly_minor: "250000",
    after_spending_monthly_minor: "350000",
    annualized_income_minor: "7200000",
    annualized_bills_minor: "3000000",
    annualized_after_bills_minor: "4200000",
    annualized_spending_minor: "3000000",
    stated_annual_after_tax_income_minor: null,
    budget_settings_version: 1,
    lines,
    employments: [],
    income_lines: [],
    housing_facts: [],
    services: [],
    contribution_facts: [],
    links: [],
  };
}

const QA_PERSON: PersonDto = {
  id: 1,
  legal_name: "qa-verify-person",
  preferred_name: "qa-verify-person",
  kind: "adult",
  archived: false,
  color: "#2a7fff",
};

describe("daysUntilBillDueDay (strict UTC civil-date math)", () => {
  it("returns 0 when due today", () => {
    expect(daysUntilBillDueDay(15, "2026-11-15")).toBe(0);
    expect(daysUntilBillDueDay(1, "2026-01-01")).toBe(0);
  });

  it("clamps day 31 across Feb 28 (non-leap), Feb 29 (leap), and 30-day months", () => {
    // Non-leap year Feb 2026 (28 days): day 31 clamps to Feb 28
    expect(daysUntilBillDueDay(31, "2026-02-28")).toBe(0);
    expect(daysUntilBillDueDay(31, "2026-02-20")).toBe(8);

    // Leap year Feb 2024 (29 days): day 31 clamps to Feb 29
    expect(daysUntilBillDueDay(31, "2024-02-28")).toBe(1);
    expect(daysUntilBillDueDay(31, "2024-02-29")).toBe(0);

    // 30-day month April 2026: day 31 clamps to Apr 30
    expect(daysUntilBillDueDay(31, "2026-04-25")).toBe(5);
    expect(daysUntilBillDueDay(31, "2026-04-30")).toBe(0);
  });

  it("rolls Dec -> Jan cleanly and rejects invalid inputs", () => {
    expect(daysUntilBillDueDay(5, "2026-12-28")).toBe(8);
    expect(daysUntilBillDueDay(0, "2026-11-10")).toBeNull();
    expect(daysUntilBillDueDay(32, "2026-11-10")).toBeNull();
    expect(daysUntilBillDueDay(15, "2026-02-30")).toBeNull();
    expect(daysUntilBillDueDay(null, "2026-11-10")).toBeNull();
  });

  it("classifies windows accurately at boundaries (0..=7, 8..=14, >= 15)", () => {
    expect(classifyBillWindow(0)).toBe("week");
    expect(classifyBillWindow(7)).toBe("week");
    expect(classifyBillWindow(8)).toBe("two_weeks");
    expect(classifyBillWindow(14)).toBe("two_weeks");
    expect(classifyBillWindow(15)).toBe("later");
    expect(classifyBillWindow(31)).toBe("later");
  });
});

describe("computeUpcomingBillsTimeline (exact BigInt subtotals & sorting)", () => {
  it("groups active bills, preserves > MAX_SAFE_INTEGER BigInt precision, and sorts by daysUntilDue then name", () => {
    const bills: BudgetBillTimelineInput[] = [
      // Week (today = 2026-11-10 -> days 10..17)
      { id: 1, name: "Zeta Electric", amount_minor: "900719925474099300", due_day: 12 }, // +2d
      { id: 2, name: "Alpha Fiber", amount_minor: "100", due_day: 12 }, // +2d (sorts before Zeta)
      { id: 3, name: "Today Rent", amount_minor: "250", due_day: 10 }, // 0d (sorts first)
      // Two weeks (days 18..24 -> +8..+14d)
      { id: 4, name: "Water", amount_minor: "5500", due_day: 20 }, // +10d
      // Later (>= 15d -> day 25..30 or next month)
      { id: 5, name: "Gym", amount_minor: "4999", due_day: 28 }, // +18d
      // Inactive / excluded / no due_day -> must be omitted
      { id: 6, name: "Excluded Bill", amount_minor: "99999", due_day: 11, included: false },
      { id: 7, name: "Archived Bill", amount_minor: "99999", due_day: 11, archived: true },
      { id: 8, name: "Inactive Bill", amount_minor: "99999", due_day: 11, active: false },
      { id: 9, name: "No Due Day", amount_minor: "99999", due_day: null },
    ];

    const timeline = computeUpcomingBillsTimeline(bills, "2026-11-10", "USD");

    expect(timeline.totalScheduledBills).toBe(5);
    expect(timeline.byWindow.week.items.map((i) => i.name)).toEqual([
      "Today Rent",
      "Alpha Fiber",
      "Zeta Electric",
    ]);
    expect(timeline.byWindow.week.subtotalMinor).toBe(900719925474099650n);
    expect(timeline.byWindow.week.subtotalCurrency).toBe("USD");
    expect(timeline.byWindow.week.foreignCurrencyCount).toBe(0);

    expect(timeline.byWindow.two_weeks.count).toBe(1);
    expect(timeline.byWindow.two_weeks.subtotalMinor).toBe(5500n);

    expect(timeline.byWindow.later.count).toBe(1);
    expect(timeline.byWindow.later.subtotalMinor).toBe(4999n);
  });

  it("handles multi-currency windows without mixing currencies and supports single-foreign-currency windows", () => {
    const bills: BudgetBillTimelineInput[] = [
      { id: 1, name: "USD Rent", amount_minor: "200000", due_day: 12, currency: "USD" },
      { id: 2, name: "THB Condo", amount_minor: "1500000", due_day: 13, currency: "THB" },
      { id: 3, name: "EUR Cloud", amount_minor: "2500", due_day: 20, currency: "EUR" },
    ];

    const timeline = computeUpcomingBillsTimeline(bills, "2026-11-10", "USD");

    // Week mixes USD + THB -> sums USD only and notes 1 foreign currency
    expect(timeline.byWindow.week.subtotalMinor).toBe(200000n);
    expect(timeline.byWindow.week.subtotalCurrency).toBe("USD");
    expect(timeline.byWindow.week.foreignCurrencyCount).toBe(1);

    // Two weeks has only EUR -> uses single currency EUR cleanly
    expect(timeline.byWindow.two_weeks.subtotalMinor).toBe(2500n);
    expect(timeline.byWindow.two_weeks.subtotalCurrency).toBe("EUR");
    expect(timeline.byWindow.two_weeks.foreignCurrencyCount).toBe(0);
  });
});

describe("BudgetBillsTimelineStrip on BudgetScreen", () => {
  const sampleLines: BudgetLineDto[] = [
    makeBillLine({ id: 101, name: "Mortgage", amount_minor: "150000", due_day: 10 }), // Today (0d) -> week
    makeBillLine({ id: 102, name: "Electric", amount_minor: "12000", due_day: 14 }), // +4d -> week
    makeBillLine({ id: 103, name: "Water", amount_minor: "4500", due_day: 15 }), // +5d -> week
    makeBillLine({ id: 104, name: "Trash", amount_minor: "3000", due_day: 16 }), // +6d -> week (4th -> +1 more)
    makeBillLine({ id: 105, name: "Internet", amount_minor: "7500", due_day: 20 }), // +10d -> two_weeks
    makeBillLine({ id: 106, name: "Insurance", amount_minor: "22000", due_day: 28 }), // +18d -> later
    makeBillLine({ id: 107, name: "Unscheduled", amount_minor: "5000", due_day: null }),
  ];

  function renderBudgetScreen(initialProps: {
    lines?: BudgetLineDto[];
    maskAmounts?: boolean;
    lockEpoch?: number;
    initialViewMode?: ViewMode;
  } = {}) {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-10" });
    const view = makeBudgetView(initialProps.lines ?? sampleLines);

    function Harness({
      maskAmounts = initialProps.maskAmounts ?? false,
      lockEpoch = initialProps.lockEpoch ?? 0,
    }: {
      maskAmounts?: boolean;
      lockEpoch?: number;
    }) {
      const [viewMode, setViewMode] = useState<ViewMode>(
        initialProps.initialViewMode ?? "boxes",
      );
      return (
        <I18nProvider>
          <ContextMenuProvider>
            <BudgetScreen
              client={backend.client}
              view={view}
              year={2026}
              month={11}
              onChangeMonth={vi.fn()}
              people={[QA_PERSON]}
              accounts={[]}
              properties={[]}
              policies={[]}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              maskAmounts={maskAmounts}
              today="2026-11-10"
              lockEpoch={lockEpoch}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>
      );
    }

    return render(<Harness />);
  }

  it("filters BOTH Boxes and Spreadsheet views on window click, toggles off on second click, and shows +N more", async () => {
    const user = userEvent.setup();
    renderBudgetScreen();

    const strip = screen.getByTestId("budget-bills-timeline-strip");
    expect(strip).toBeInTheDocument();

    // Verify subtotals and +1 more overflow chip in week window ($1,500 + $120 + $45 + $30 = $1,695.00)
    expect(screen.getByTestId("budget-bills-timeline-subtotal-week")).toHaveTextContent("$1,695.00");
    expect(screen.getByTestId("budget-bills-timeline-more-week")).toHaveTextContent("+1 more");
    expect(screen.getByTestId("budget-bills-timeline-chip-101")).toHaveTextContent("Mortgage · Today");
    expect(screen.getByTestId("budget-bills-timeline-chip-102")).toHaveTextContent("Electric · in 4d");

    // Click "Next 8-14 days" card -> filters Boxes view to only Internet (id 105)
    const twoWeeksCard = screen.getByTestId("budget-bills-timeline-card-two_weeks");
    expect(twoWeeksCard).toHaveAttribute("aria-pressed", "false");
    await user.click(twoWeeksCard);
    expect(twoWeeksCard).toHaveAttribute("aria-pressed", "true");

    expect(screen.getByTestId("budget-line-row-105")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-line-row-101")).not.toBeInTheDocument();
    expect(screen.queryByTestId("budget-line-row-106")).not.toBeInTheDocument();
    expect(screen.queryByTestId("budget-line-row-107")).not.toBeInTheDocument();

    // Switch to Spreadsheet view -> timeline strip stays visible and Spreadsheet is ALSO filtered to Internet only
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    expect(screen.getByTestId("budget-bills-timeline-strip")).toBeInTheDocument();
    const sheetWrap = screen.getByTestId("budget-spreadsheet-wrap");
    expect(within(sheetWrap).getByText("Internet")).toBeInTheDocument();
    expect(within(sheetWrap).queryByText("Mortgage")).not.toBeInTheDocument();
    expect(within(sheetWrap).queryByText("Insurance")).not.toBeInTheDocument();

    // Click the active card again -> clears filter and shows all bills in Spreadsheet view
    await user.click(screen.getByTestId("budget-bills-timeline-card-two_weeks"));
    expect(screen.getByTestId("budget-bills-timeline-card-two_weeks")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(sheetWrap).getByText("Mortgage")).toBeInTheDocument();
    expect(within(sheetWrap).getByText("Internet")).toBeInTheDocument();
    expect(within(sheetWrap).getByText("Insurance")).toBeInTheDocument();
  });

  it("redacts 100% of raw amounts in DOM when maskAmounts=true", () => {
    renderBudgetScreen({ maskAmounts: true });

    const strip = screen.getByTestId("budget-bills-timeline-strip");
    expect(screen.getByTestId("budget-bills-timeline-subtotal-week")).toHaveTextContent("••••");
    expect(screen.getByTestId("budget-bills-timeline-subtotal-week")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-bills-timeline-subtotal-two_weeks")).toHaveTextContent("••••");
    expect(screen.getByTestId("budget-bills-timeline-subtotal-later")).toHaveTextContent("••••");

    // Zero raw monetary strings leaked anywhere in the timeline strip DOM
    const html = strip.innerHTML;
    expect(html).not.toContain("1,695");
    expect(html).not.toContain("1695");
    expect(html).not.toContain("75.00");
    expect(html).not.toContain("220.00");
  });

  it("resets active window filter synchronously on lockEpoch increment", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-10" });
    const view = makeBudgetView(sampleLines);

    const makeTree = (lockEpoch: number) => (
      <I18nProvider>
        <ContextMenuProvider>
          <BudgetScreen
            client={backend.client}
            view={view}
            year={2026}
            month={11}
            onChangeMonth={vi.fn()}
            people={[QA_PERSON]}
            accounts={[]}
            properties={[]}
            policies={[]}
            viewMode="boxes"
            today="2026-11-10"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender } = render(makeTree(0));

    await user.click(screen.getByTestId("budget-bills-timeline-card-later"));
    expect(screen.getByTestId("budget-bills-timeline-card-later")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByTestId("budget-line-row-101")).not.toBeInTheDocument();

    // Increment lockEpoch -> filter resets immediately on render
    rerender(makeTree(1));
    expect(screen.getByTestId("budget-bills-timeline-card-later")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("budget-line-row-101")).toBeInTheDocument();
  });

  it("does not render the timeline strip when no active bills have a due_day", () => {
    renderBudgetScreen({
      lines: [makeBillLine({ id: 201, name: "Unscheduled Only", amount_minor: "5000", due_day: null })],
    });
    expect(screen.queryByTestId("budget-bills-timeline-strip")).not.toBeInTheDocument();
  });
});
