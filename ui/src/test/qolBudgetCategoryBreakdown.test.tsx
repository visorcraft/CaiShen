// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeBudgetCategoryBreakdown,
  computeExactShareBps,
  formatCategoryShareBps,
} from "@/components/BudgetCategoryBreakdown";
import { BudgetScreen } from "@/components/BudgetScreen";
import type { BudgetLineDto, BudgetViewDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeLine(
  id: number,
  category: string,
  effectiveMonthlyMinor: string,
  overrides: Partial<BudgetLineDto> = {},
): BudgetLineDto {
  return {
    id,
    name: `qa-verify-bill-${id}`,
    amount_minor: effectiveMonthlyMinor,
    amount_kind: "fixed",
    cadence: "monthly",
    times_per_year: null,
    monthly_share_minor: effectiveMonthlyMinor,
    effective_monthly_minor: effectiveMonthlyMinor,
    due_rule_kind: "day_of_month",
    due_day: 1,
    due_date: null,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay: true,
    url: null,
    category,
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

describe("computeBudgetCategoryBreakdown (exact BigInt math)", () => {
  it("aggregates active positive outflows, sorts descending with deterministic tie-breaking, and folds >5 categories into Other", () => {
    const result = computeBudgetCategoryBreakdown([
      // Housing split across two lines with different casing -> merged
      { category: "housing", effective_monthly_minor: "150000", included: true },
      { category: "Housing", effective_monthly_minor: "50000", included: true },
      // Excluded and prepaid-skipped and non-positive lines -> ignored
      { category: "luxury", effective_monthly_minor: "999900", included: false },
      {
        category: "prepaid-tax",
        effective_monthly_minor: "400000",
        included: true,
        prepaid_skips_this_month: true,
      },
      { category: "zero-cat", effective_monthly_minor: "0", included: true },
      { category: "refund-cat", effective_monthly_minor: "-2500", included: true },
      // Exact ties: "food" vs "insurance" both 60000 -> alphabetical tie-break ("food" before "insurance")
      { category: "insurance", effective_monthly_minor: "60000", included: true },
      { category: "food", effective_monthly_minor: "60000", included: true },
      // Remaining categories to trigger Top 5 + Other folding
      { category: "utility", effective_monthly_minor: "40000", included: true },
      { category: "transport", effective_monthly_minor: "30000", included: true },
      { category: "telecom", effective_monthly_minor: "20000", included: true },
      { category: "   ", effective_monthly_minor: "10000", included: true }, // uncategorized -> folded into Other
    ]);

    // Total = 200000 + 60000 + 60000 + 40000 + 30000 + 20000 + 10000 = 420000
    expect(result.totalMinor).toBe(420000n);
    expect(result.totalCategoryCount).toBe(7);
    expect(result.foldedCategoryCount).toBe(2);
    expect(result.segments).toHaveLength(6);

    expect(result.segments.map((s) => s.category)).toEqual([
      "housing",
      "food",
      "insurance",
      "utility",
      "transport",
      "Other",
    ]);
    expect(result.segments.map((s) => s.amountMinor)).toEqual([
      200000n,
      60000n,
      60000n,
      40000n,
      30000n,
      30000n, // telecom (20000) + uncategorized (10000)
    ]);
    expect(result.segments[0]!.lineCount).toBe(2);
    expect(result.segments[5]!.isOther).toBe(true);
    expect(result.segments[5]!.lineCount).toBe(2);
    expect(result.segments.map((s) => s.paletteIndex)).toEqual([0, 1, 2, 3, 4, 5]);

    // Exact share bps:
    // 200000 / 420000 = 4761.904... -> 4762n -> 47.6%
    // 60000 / 420000 = 1428.571... -> 1429n -> 14.3%
    // 40000 / 420000 = 952.380... -> 952n -> 9.5%
    // 30000 / 420000 = 714.285... -> 714n -> 7.1%
    expect(result.segments[0]!.shareBps).toBe(4762n);
    expect(formatCategoryShareBps(result.segments[0]!.shareBps)).toBe("47.6%");
    expect(result.segments[1]!.shareBps).toBe(1429n);
    expect(formatCategoryShareBps(result.segments[1]!.shareBps)).toBe("14.3%");
    expect(result.segments[3]!.shareBps).toBe(952n);
    expect(formatCategoryShareBps(result.segments[3]!.shareBps)).toBe("9.5%");
    expect(result.segments[5]!.shareBps).toBe(714n);
    expect(formatCategoryShareBps(result.segments[5]!.shareBps)).toBe("7.1%");
  });

  it("handles blank categories cleanly as uncategorized when within top 5", () => {
    const result = computeBudgetCategoryBreakdown([
      { category: "   ", effective_monthly_minor: "50000", included: true },
      { category: "housing", effective_monthly_minor: "50000", included: true },
    ]);
    expect(result.segments).toHaveLength(2);
    // Named category tie-breaks ahead of uncategorized
    expect(result.segments[0]!.category).toBe("housing");
    expect(result.segments[0]!.isUncategorized).toBe(false);
    expect(result.segments[1]!.isUncategorized).toBe(true);
    expect(result.segments[0]!.shareBps).toBe(5000n);
    expect(result.segments[1]!.shareBps).toBe(5000n);
  });

  it("returns empty breakdown when total positive spend is 0n", () => {
    const result = computeBudgetCategoryBreakdown([
      { category: "housing", effective_monthly_minor: "0", included: true },
      { category: "food", effective_monthly_minor: "50000", included: false },
    ]);
    expect(result.totalMinor).toBe(0n);
    expect(result.segments).toEqual([]);
    expect(result.totalCategoryCount).toBe(0);
    expect(result.foldedCategoryCount).toBe(0);
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    // 900719925474099300n > Number.MAX_SAFE_INTEGER (9007199254740991)
    const hugeA = "900719925474099300";
    const hugeB = "300239975158033100"; // exactly 1/3 of hugeA -> 75% / 25% split
    const result = computeBudgetCategoryBreakdown([
      { category: "housing", effective_monthly_minor: hugeA, included: true },
      { category: "tax", effective_monthly_minor: hugeB, included: true },
    ]);

    expect(result.totalMinor).toBe(1200959900632132400n);
    expect(result.segments[0]!.amountMinor).toBe(900719925474099300n);
    expect(result.segments[1]!.amountMinor).toBe(300239975158033100n);
    expect(result.segments[0]!.shareBps).toBe(7500n);
    expect(result.segments[1]!.shareBps).toBe(2500n);
    expect(computeExactShareBps(1n, 20000n)).toBe(1n); // half-away-from-zero: 0.5 bps -> 1n
  });
});

describe("BudgetCategoryBreakdown on BudgetScreen", () => {
  it("renders ranked categories in both Boxes and Spreadsheet modes and hides when total spend is 0n", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const lines = [
      makeLine(1, "housing", "200000"),
      makeLine(2, "food", "80000"),
      makeLine(3, "utility", "40000"),
      makeLine(4, "insurance", "30000"),
      makeLine(5, "transport", "25000"),
      makeLine(6, "telecom", "15000"),
      makeLine(7, "", "10000"),
    ];

    function Harness({ view, maskAmounts = false }: { view: BudgetViewDto; maskAmounts?: boolean }) {
      const [viewMode, setViewMode] = useState<ViewMode>("boxes");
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
              maskAmounts={maskAmounts}
              today="2026-11-26"
              lockEpoch={0}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>
      );
    }

    const { rerender } = render(<Harness view={makeBudgetView(lines)} />);

    // Boxes mode: total = $4,000.00 -> housing 50.0%, food 20.0%, utility 10.0%, insurance 7.5%, transport 6.3%, Other 6.3%
    expect(screen.getByTestId("budget-category-breakdown")).toBeInTheDocument();
    expect(screen.getByTestId("budget-cat-seg-0")).toHaveStyle({ width: "50.00%" });
    expect(screen.getByTestId("budget-cat-item-name-0")).toHaveTextContent("housing");
    expect(screen.getByTestId("budget-cat-item-amount-0")).toHaveTextContent("$2,000.00");
    expect(screen.getByTestId("budget-cat-item-pct-0")).toHaveTextContent("50.0%");

    expect(screen.getByTestId("budget-cat-item-name-5")).toHaveTextContent("Other");
    expect(screen.getByTestId("budget-cat-item-amount-5")).toHaveTextContent("$250.00");
    expect(screen.getByTestId("budget-cat-item-pct-5")).toHaveTextContent("6.3%");

    // Switch to Spreadsheet mode: breakdown bar stays mounted
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    expect(screen.getByTestId("budget-category-breakdown")).toBeInTheDocument();
    expect(screen.getByTestId("budget-cat-item-amount-0")).toHaveTextContent("$2,000.00");

    // When total positive spend is 0n, breakdown section hides cleanly
    rerender(<Harness view={makeBudgetView([])} />);
    expect(screen.queryByTestId("budget-category-breakdown")).not.toBeInTheDocument();
  });

  it("masks amounts, percentages, and neutralizes proportional bar widths when maskAmounts=true", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const lines = [
      makeLine(1, "housing", "250000"),
      makeLine(2, "food", "100000"),
      makeLine(3, "", "50000"),
    ];

    render(
      <I18nProvider>
        <ContextMenuProvider>
          <BudgetScreen
            client={backend.client}
            view={makeBudgetView(lines)}
            year={2026}
            month={11}
            onChangeMonth={vi.fn()}
            people={[QA_PERSON]}
            accounts={[]}
            properties={[]}
            policies={[]}
            viewMode="boxes"
            maskAmounts
            today="2026-11-26"
            lockEpoch={0}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const breakdown = screen.getByTestId("budget-category-breakdown");
    expect(breakdown).toHaveAttribute("data-masked", "true");
    expect(screen.getByTestId("budget-cat-masked-note")).toHaveTextContent(
      "Category spend breakdown hidden",
    );

    // Track shows single neutral masked bar, zero proportional segments leaked
    const maskedSeg = screen.getByTestId("budget-cat-seg-masked");
    expect(maskedSeg).toHaveClass("asset-mix-seg--masked");
    expect(maskedSeg).toHaveStyle({ width: "100%" });
    expect(screen.queryByTestId("budget-cat-seg-0")).not.toBeInTheDocument();
    expect(screen.queryByTestId("budget-cat-seg-1")).not.toBeInTheDocument();

    // Track aria-label does not leak percentages
    expect(screen.getByTestId("budget-cat-track")).toHaveAttribute(
      "aria-label",
      "Category spend breakdown hidden",
    );

    // Amounts and % shares are masked; uncategorized label renders localized text
    expect(screen.getByTestId("budget-cat-item-name-2")).toHaveTextContent("Uncategorized");
    for (let idx = 0; idx < 3; idx += 1) {
      expect(screen.getByTestId(`budget-cat-item-amount-${idx}`)).toHaveClass("amount-masked");
      expect(screen.getByTestId(`budget-cat-item-pct-${idx}`)).toHaveClass("amount-masked");
    }
  });
});
