// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { BudgetScreen, classifyBillCadence } from "@/components/BudgetScreen";
import type { BudgetLineDto, BudgetViewDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeBill(
  id: number,
  name: string,
  overrides: Partial<BudgetLineDto> = {},
): BudgetLineDto {
  return {
    id,
    name,
    amount_minor: "10000",
    amount_kind: "fixed",
    cadence: "monthly",
    times_per_year: null,
    monthly_share_minor: "10000",
    effective_monthly_minor: "10000",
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

function makeBudgetView(lines: BudgetLineDto[]): BudgetViewDto {
  const billsSum = lines.reduce(
    (acc, line) =>
      line.included && !line.prepaid_skips_this_month
        ? acc + BigInt(line.effective_monthly_minor)
        : acc,
    0n,
  );
  const income = 1000000n;
  const after = income - billsSum;
  return {
    year: 2026,
    month: 11,
    month_start: "2026-11-01",
    month_end: "2026-11-30",
    income_monthly_minor: income.toString(),
    bills_monthly_minor: billsSum.toString(),
    after_bills_monthly_minor: after.toString(),
    spending_monthly_minor: billsSum.toString(),
    after_spending_monthly_minor: after.toString(),
    annualized_income_minor: (income * 12n).toString(),
    annualized_bills_minor: (billsSum * 12n).toString(),
    annualized_after_bills_minor: (after * 12n).toString(),
    annualized_spending_minor: (billsSum * 12n).toString(),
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

const SAMPLE_BILLS: BudgetLineDto[] = [
  makeBill(1, "qa-verify-rent", {
    category: "housing",
    cadence: "monthly",
    autopay: true,
    effective_monthly_minor: "200000",
    amount_minor: "200000",
    notes: "Primary lease auto draft",
  }),
  makeBill(2, "qa-verify-water", {
    category: "utility",
    cadence: "quarterly",
    autopay: false,
    effective_monthly_minor: "3000",
    amount_minor: "9000",
    source_label: "City Water Dept",
    notes: "Pay by check before 15th",
  }),
  makeBill(3, "qa-verify-cloud-sub", {
    category: "telecom",
    cadence: "annual",
    autopay: true,
    effective_monthly_minor: "1000",
    amount_minor: "12000",
    notes: "Annual renewal",
  }),
  makeBill(4, "qa-verify-umbrella-ins", {
    category: "insurance",
    cadence: "yearly",
    autopay: false,
    effective_monthly_minor: "2500",
    amount_minor: "30000",
    notes: "Manual invoice via broker",
  }),
  makeBill(5, "qa-verify-lawn", {
    category: "housing",
    cadence: "biweekly",
    autopay: false,
    effective_monthly_minor: "12000",
    amount_minor: "6000",
    notes: "Seasonal mowing",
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
      <ContextMenuProvider>
        <BudgetScreen
          client={backend.client}
          view={view}
          year={view.year}
          month={view.month}
          onChangeMonth={vi.fn()}
          people={[QA_PERSON]}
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
    </I18nProvider>
  );
}

describe("Budget bills quick search + cadence & autopay filters", () => {
  it("classifies BudgetCadence values cleanly into monthly, annual, and other", () => {
    expect(classifyBillCadence("monthly")).toBe("monthly");
    expect(classifyBillCadence("annual")).toBe("annual");
    expect(classifyBillCadence("yearly")).toBe("annual");
    expect(classifyBillCadence("weekly")).toBe("other");
    expect(classifyBillCadence("biweekly")).toBe("other");
    expect(classifyBillCadence("semimonthly")).toBe("other");
    expect(classifyBillCadence("quarterly")).toBe("other");
    expect(classifyBillCadence("times_per_year")).toBe("other");
  });

  it("hides the filter bar when there are no bills and filters by name/category/notes with x and Escape clear", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BudgetHarness view={makeBudgetView([])} />);
    expect(screen.queryByTestId("budget-bills-filter-bar")).not.toBeInTheDocument();

    rerender(<BudgetHarness view={makeBudgetView(SAMPLE_BILLS)} />);
    expect(screen.getByTestId("budget-bills-filter-bar")).toBeInTheDocument();
    expect(screen.getByTestId("budget-autopay-manual-count")).toHaveTextContent("3");
    expect(screen.queryByTestId("budget-bills-count")).not.toBeInTheDocument();

    // Search by notes (case-insensitive)
    const searchInput = screen.getByTestId("budget-bills-search");
    await user.type(searchInput, "BROKER");
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("budget-line-row-4")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-line-row-1")).not.toBeInTheDocument();

    // Full household KPI strip and category breakdown remain un-distorted (full $2,185.00 outflow)
    expect(screen.getByTestId("budget-kpi-outflow")).toHaveTextContent("$2,185.00");
    expect(screen.getByTestId("budget-cat-item-name-0")).toHaveTextContent("housing");

    // Clear with inline x button
    await user.click(screen.getByTestId("budget-bills-search-clear"));
    expect(searchInput).toHaveValue("");
    expect(screen.queryByTestId("budget-bills-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-line-row-1")).toBeInTheDocument();

    // Search by category and clear with Escape
    await user.type(searchInput, "utility");
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("budget-line-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-line-row-3")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(searchInput).toHaveValue("");
    expect(screen.getByTestId("budget-line-row-3")).toBeInTheDocument();
  });

  it("combines cadence and autopay filter chips cleanly across both Boxes and Spreadsheet views", async () => {
    const user = userEvent.setup();
    render(<BudgetHarness view={makeBudgetView(SAMPLE_BILLS)} />);

    // Annual cadence matches both "annual" (id 3) and "yearly" (id 4)
    await user.click(screen.getByTestId("budget-cadence-annual"));
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 2 of 5");
    expect(screen.getByTestId("budget-line-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("budget-line-row-4")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-line-row-1")).not.toBeInTheDocument();

    // Combine with Manual pay -> only id 4 remains
    await user.click(screen.getByTestId("budget-autopay-manual"));
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("budget-line-row-4")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-line-row-3")).not.toBeInTheDocument();

    // Switch to Spreadsheet mode: same filter bar & filtered rows persist
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    expect(screen.getByTestId("budget-bills-filter-bar")).toBeInTheDocument();
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("bgt-sheet-bill-4")).toBeInTheDocument();
    expect(screen.queryByTestId("bgt-sheet-bill-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bgt-sheet-bill-1")).not.toBeInTheDocument();

    // Switch cadence to Other (quarterly id 2 + biweekly id 5, both manual pay)
    await user.click(screen.getByTestId("budget-cadence-other"));
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 2 of 5");
    expect(screen.getByTestId("bgt-sheet-bill-2")).toBeInTheDocument();
    expect(screen.getByTestId("bgt-sheet-bill-5")).toBeInTheDocument();

    // Switch autopay to Autopay -> 0 matches in Other + Autopay
    await user.click(screen.getByTestId("budget-autopay-auto"));
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 0 of 5");
    expect(screen.getByText("No bills match the current search or filters.")).toBeInTheDocument();

    // 1-click Clear filters restores all 5 rows
    await user.click(screen.getByTestId("budget-bills-clear-filters"));
    expect(screen.queryByTestId("budget-bills-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("bgt-sheet-bill-1")).toBeInTheDocument();
    expect(screen.getByTestId("bgt-sheet-bill-5")).toBeInTheDocument();
  });

  it("shows empty-filtered state with Clear filters in Boxes mode and resets filters on lockEpoch increment", async () => {
    const user = userEvent.setup();
    const view = makeBudgetView(SAMPLE_BILLS);
    const { rerender } = render(<BudgetHarness view={view} lockEpoch={1} />);

    // Trigger 0-match filter in Boxes mode
    await user.click(screen.getByTestId("budget-cadence-monthly"));
    await user.click(screen.getByTestId("budget-autopay-manual"));
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 0 of 5");
    expect(screen.getByTestId("budget-bills-empty-filtered")).toBeInTheDocument();

    // Clear via 1-click button
    await user.click(screen.getByTestId("budget-bills-clear-filters"));
    expect(screen.queryByTestId("budget-bills-empty-filtered")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-line-row-1")).toBeInTheDocument();

    // Activate search + chips, then increment lockEpoch -> all filters reset cleanly
    await user.type(screen.getByTestId("budget-bills-search"), "rent");
    await user.click(screen.getByTestId("budget-cadence-monthly"));
    await user.click(screen.getByTestId("budget-autopay-auto"));
    expect(screen.getByTestId("budget-bills-count")).toHaveTextContent("Showing 1 of 5");

    rerender(<BudgetHarness view={view} lockEpoch={2} />);
    expect(screen.getByTestId("budget-bills-search")).toHaveValue("");
    expect(screen.getByTestId("budget-cadence-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("budget-autopay-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("budget-bills-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-line-row-2")).toBeInTheDocument();
  });
});
