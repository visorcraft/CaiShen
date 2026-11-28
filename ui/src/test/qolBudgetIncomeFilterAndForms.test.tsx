// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import {
  BudgetScreen,
  computeIncomeCadenceCounts,
  filterBudgetIncomes,
} from "@/components/BudgetScreen";
import type {
  BudgetLineDto,
  BudgetViewDto,
  IncomeLineDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeIncome(
  id: number,
  name: string,
  overrides: Partial<IncomeLineDto> = {},
): IncomeLineDto {
  return {
    id,
    name,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    amount_minor: "100000",
    cadence: "monthly",
    times_per_year: null,
    included: true,
    monthly_share_minor: "100000",
    effective_monthly_minor: "100000",
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeBill(
  id: number,
  name: string,
  overrides: Partial<BudgetLineDto> = {},
): BudgetLineDto {
  return {
    id,
    name,
    amount_minor: "150000",
    amount_kind: "fixed",
    cadence: "monthly",
    times_per_year: null,
    monthly_share_minor: "150000",
    effective_monthly_minor: "150000",
    due_rule_kind: "day_of_month",
    due_day: 1,
    due_date: null,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay: true,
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
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeBudgetView(
  lines: BudgetLineDto[],
  incomeLines: IncomeLineDto[],
): BudgetViewDto {
  const incomeSum = incomeLines.reduce(
    (acc, inc) => (inc.included ? acc + BigInt(inc.effective_monthly_minor) : acc),
    0n,
  );
  const billsSum = lines.reduce(
    (acc, line) =>
      line.included && !line.prepaid_skips_this_month
        ? acc + BigInt(line.effective_monthly_minor)
        : acc,
    0n,
  );
  const after = incomeSum - billsSum;
  return {
    year: 2026,
    month: 11,
    month_start: "2026-11-01",
    month_end: "2026-11-30",
    income_monthly_minor: incomeSum.toString(),
    bills_monthly_minor: billsSum.toString(),
    after_bills_monthly_minor: after.toString(),
    spending_monthly_minor: billsSum.toString(),
    after_spending_monthly_minor: after.toString(),
    annualized_income_minor: (incomeSum * 12n).toString(),
    annualized_bills_minor: (billsSum * 12n).toString(),
    annualized_after_bills_minor: (after * 12n).toString(),
    annualized_spending_minor: (billsSum * 12n).toString(),
    stated_annual_after_tax_income_minor: null,
    budget_settings_version: 1,
    lines,
    employments: [],
    income_lines: incomeLines,
    housing_facts: [],
    services: [],
    contribution_facts: [],
    links: [],
  };
}

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-adult-1",
    kind: "adult",
    archived: false,
    color: "#2a7fff",
  },
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-adult-2",
    kind: "adult",
    archived: false,
    color: "#1b8a5a",
  },
];

const SAMPLE_INCOMES: IncomeLineDto[] = [
  makeIncome(1, "qa-verify-rental-duplex", {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    amount_minor: "180000",
    effective_monthly_minor: "180000",
    cadence: "monthly",
    notes: "Unit A tenant direct deposit",
  }),
  makeIncome(2, "qa-verify-dividend-etf", {
    person_id: 2,
    person_name: "qa-verify-adult-2",
    amount_minor: "90000",
    effective_monthly_minor: "30000",
    cadence: "quarterly",
    notes: "Brokerage distribution",
  }),
  makeIncome(3, "qa-verify-advisory-retainer", {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    amount_minor: "120000",
    effective_monthly_minor: "120000",
    cadence: "monthly",
    notes: "Consulting retainer invoice",
  }),
  makeIncome(4, "qa-verify-annual-royalty", {
    person_id: 2,
    person_name: "qa-verify-adult-2",
    amount_minor: "240000",
    effective_monthly_minor: "20000",
    cadence: "annual",
    notes: "Book licensing payout",
  }),
];

const SAMPLE_BILLS: BudgetLineDto[] = [
  makeBill(1, "qa-verify-mortgage", {
    category: "housing",
    cadence: "monthly",
    amount_minor: "220000",
    effective_monthly_minor: "220000",
  }),
];

function BudgetHarness({
  view,
  lockEpoch = 0,
  initialMode = "boxes",
}: {
  view: BudgetViewDto;
  lockEpoch?: number;
  initialMode?: ViewMode;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>(initialMode);
  const [backend] = useState(() => createMockBackend({ unlocked: true, today: "2026-11-26" }));
  return (
    <I18nProvider>
      <ToastProvider>
        <ContextMenuProvider>
          <BudgetScreen
            client={backend.client}
            view={view}
            year={view.year}
            month={view.month}
            onChangeMonth={vi.fn()}
            people={QA_PEOPLE}
            accounts={[]}
            properties={[]}
            policies={[]}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            today="2026-11-26"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

describe("Budget Income quick search + cadence filter helpers", () => {
  it("computes populated cadence counts in canonical order and handles empty lists", () => {
    const empty = computeIncomeCadenceCounts([]);
    expect(empty.total).toBe(0);
    expect(empty.populated).toEqual([]);
    expect(empty.byCadence).toEqual({});

    const counts = computeIncomeCadenceCounts(SAMPLE_INCOMES);
    expect(counts.total).toBe(4);
    expect(counts.byCadence).toEqual({
      monthly: 2,
      quarterly: 1,
      annual: 1,
    });
    expect(counts.populated).toEqual([
      { cadence: "monthly", count: 2 },
      { cadence: "quarterly", count: 1 },
      { cadence: "annual", count: 1 },
    ]);
  });

  it("filters incomes by name, person_name, notes, and cadence cleanly", () => {
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "", "all")).toHaveLength(4);
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "duplex", "all").map((x) => x.id)).toEqual([1]);
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "qa-verify-adult-2", "all").map((x) => x.id)).toEqual([
      2, 4,
    ]);
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "BROKERAGE", "all").map((x) => x.id)).toEqual([2]);
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "quarterly", "all").map((x) => x.id)).toEqual([2]);
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "", "monthly").map((x) => x.id)).toEqual([1, 3]);
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "retainer", "monthly").map((x) => x.id)).toEqual([3]);
    expect(filterBudgetIncomes(SAMPLE_INCOMES, "retainer", "annual")).toEqual([]);
  });
});

describe("Budget Income filter bar across Boxes & Spreadsheet + lockEpoch reset", () => {
  it("filters incomes via search (with Ctrl+F attribute & Escape clear) and cadence pills across Boxes and Spreadsheet including tfoot totals", async () => {
    const user = userEvent.setup();
    const view = makeBudgetView(SAMPLE_BILLS, SAMPLE_INCOMES);
    const { rerender } = render(<BudgetHarness view={view} lockEpoch={1} />);

    // Switch to Income tab
    await user.click(screen.getByTestId("budget-tab-income"));
    expect(screen.getByTestId("budget-income-filter-bar")).toBeInTheDocument();

    // Quick search input carries data-screen-filter-input="true" for global Ctrl+F
    const searchInput = screen.getByTestId("budget-income-search-input");
    expect(searchInput).toHaveAttribute("data-screen-filter-input", "true");

    // Only populated cadences + All render with live counts
    expect(screen.getByTestId("budget-income-cadence-all")).toHaveTextContent("4");
    expect(screen.getByTestId("budget-income-cadence-monthly")).toHaveTextContent("2");
    expect(screen.getByTestId("budget-income-cadence-quarterly")).toHaveTextContent("1");
    expect(screen.getByTestId("budget-income-cadence-annual")).toHaveTextContent("1");
    expect(screen.queryByTestId("budget-income-cadence-weekly")).not.toBeInTheDocument();

    // Search by notes and clear via Escape
    await user.type(searchInput, "brokerage");
    expect(screen.getByTestId("budget-income-count")).toHaveTextContent("Showing 1 of 4");
    expect(screen.getByTestId("budget-inc-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-inc-row-1")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(searchInput).toHaveValue("");
    expect(screen.queryByTestId("budget-income-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-inc-row-1")).toBeInTheDocument();

    // Filter by Monthly cadence (ids 1 & 3 -> $1,800 + $1,200 = $3,000/mo, $36,000/yr)
    await user.click(screen.getByTestId("budget-income-cadence-monthly"));
    expect(screen.getByTestId("budget-income-count")).toHaveTextContent("Showing 2 of 4");
    expect(screen.getByTestId("budget-inc-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("budget-inc-row-3")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-inc-row-2")).not.toBeInTheDocument();

    // Switch to Spreadsheet view -> filtered rows & pinned tfoot totals stay in sync
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    expect(screen.getByTestId("budget-income-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("bgt-sheet-inc-1")).toBeInTheDocument();
    expect(screen.getByTestId("bgt-sheet-inc-3")).toBeInTheDocument();
    expect(screen.queryByTestId("bgt-sheet-inc-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-income-sheet-total-monthly")).toHaveTextContent("$3,000.00");
    expect(screen.getByTestId("budget-income-sheet-total-annual")).toHaveTextContent("$36,000.00");

    // Combine with non-matching search -> 0 matches + Clear filters recovery
    await user.type(screen.getByTestId("budget-income-search-input"), "nonexistent-xyz");
    expect(screen.getByTestId("budget-income-count")).toHaveTextContent("Showing 0 of 4");
    expect(screen.queryByTestId("budget-income-sheet-tfoot")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("budget-income-sheet-clear-filters"));
    expect(screen.queryByTestId("budget-income-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-income-sheet-total-monthly")).toHaveTextContent("$3,500.00");

    // Switch back to Boxes, trigger 0-match recovery, then verify synchronous lockEpoch reset
    await user.click(screen.getByTestId("budget-view-mode-boxes"));
    await user.type(screen.getByTestId("budget-income-search-input"), "no-match-abc");
    expect(screen.getByTestId("budget-income-empty-filtered")).toBeInTheDocument();
    await user.click(screen.getByTestId("budget-income-empty-clear"));
    expect(screen.queryByTestId("budget-income-empty-filtered")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-inc-row-4")).toBeInTheDocument();

    // Activate search + cadence chip, then increment lockEpoch -> resets synchronously
    await user.type(screen.getByTestId("budget-income-search-input"), "duplex");
    await user.click(screen.getByTestId("budget-income-cadence-monthly"));
    expect(screen.getByTestId("budget-income-count")).toHaveTextContent("Showing 1 of 4");

    rerender(<BudgetHarness view={view} lockEpoch={2} />);
    expect(screen.getByTestId("budget-income-search-input")).toHaveValue("");
    expect(screen.getByTestId("budget-income-cadence-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("budget-income-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-inc-row-2")).toBeInTheDocument();
  });
});

describe("Budget collapsible Add Bill & Add Income form cards", () => {
  it("expands Add Bill and Add Income by default when empty", async () => {
    const user = userEvent.setup();
    render(<BudgetHarness view={makeBudgetView([], [])} lockEpoch={0} />);

    // Bills tab: 0 bills -> Add Bill form expanded by default
    expect(screen.getByTestId("toggle-add-bill-form")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("budget-line-form")).toBeInTheDocument();

    // Income tab: 0 incomes -> Add Income form expanded by default, filter bar hidden
    await user.click(screen.getByTestId("budget-tab-income"));
    expect(screen.queryByTestId("budget-income-filter-bar")).not.toBeInTheDocument();
    expect(screen.getByTestId("toggle-add-income-form")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("budget-income-line-form")).toBeInTheDocument();
  });

  it("collapses Add Bill and Add Income by default when populated, supports toggle/Escape/Edit, and collapses on lockEpoch", async () => {
    const user = userEvent.setup();
    const view = makeBudgetView(SAMPLE_BILLS, SAMPLE_INCOMES);
    const { rerender } = render(<BudgetHarness view={view} lockEpoch={1} />);

    // Bills tab: populated -> Add Bill form collapsed by default
    const billToggle = screen.getByTestId("toggle-add-bill-form");
    expect(billToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("budget-line-form")).not.toBeInTheDocument();

    // Expand via toggle button, then collapse via Escape
    await user.click(billToggle);
    expect(billToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("budget-line-form")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(billToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("budget-line-form")).not.toBeInTheDocument();
    expect(billToggle).toHaveFocus();

    // Clicking Edit on an existing bill auto-expands the form
    const billRow = screen.getByTestId("budget-line-row-1");
    await user.click(within(billRow).getByRole("button", { name: "Edit" }));
    expect(billToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("budget-line-form")).toBeInTheDocument();

    // Incrementing lockEpoch synchronously collapses the open bill form
    rerender(<BudgetHarness view={view} lockEpoch={2} />);
    expect(screen.getByTestId("toggle-add-bill-form")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("budget-line-form")).not.toBeInTheDocument();

    // Switch to Income tab: populated -> Add Income form collapsed by default
    await user.click(screen.getByTestId("budget-tab-income"));
    const incToggle = screen.getByTestId("toggle-add-income-form");
    expect(incToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("budget-income-line-form")).not.toBeInTheDocument();

    // Expand via toggle, collapse via Escape
    await user.click(incToggle);
    expect(incToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("budget-income-line-form")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(incToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("budget-income-line-form")).not.toBeInTheDocument();

    // Expand again and verify synchronous collapse on lockEpoch increment
    await user.click(incToggle);
    expect(screen.getByTestId("budget-income-line-form")).toBeInTheDocument();
    rerender(<BudgetHarness view={view} lockEpoch={3} />);
    expect(screen.getByTestId("toggle-add-income-form")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("budget-income-line-form")).not.toBeInTheDocument();
  });
});
