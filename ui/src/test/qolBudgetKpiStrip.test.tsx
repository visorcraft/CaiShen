// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  classifySavingsRateTone,
  computeBudgetCashflowKpis,
  formatSavingsRateBps,
} from "@/components/BudgetCashflowKpiStrip";
import { BudgetScreen } from "@/components/BudgetScreen";
import type { BudgetViewDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeBudgetView(overrides: Partial<BudgetViewDto> = {}): BudgetViewDto {
  return {
    year: 2026,
    month: 11,
    month_start: "2026-11-01",
    month_end: "2026-11-30",
    income_monthly_minor: "600000", // $6,000.00
    bills_monthly_minor: "405600", // $4,056.00 -> surplus $1,944.00 (32.4%)
    after_bills_monthly_minor: "194400",
    spending_monthly_minor: "405600",
    after_spending_monthly_minor: "194400",
    annualized_income_minor: "7200000",
    annualized_bills_minor: "4867200",
    annualized_after_bills_minor: "2332800",
    annualized_spending_minor: "4867200",
    stated_annual_after_tax_income_minor: null,
    budget_settings_version: 1,
    lines: [],
    employments: [],
    income_lines: [],
    housing_facts: [],
    services: [],
    contribution_facts: [],
    links: [],
    ...overrides,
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

describe("computeBudgetCashflowKpis (exact BigInt math)", () => {
  it("computes surplus, savings rate bps, and fresh tone (>= 20%)", () => {
    const kpis = computeBudgetCashflowKpis(
      {
        income_monthly_minor: "600000",
        bills_monthly_minor: "405600",
      },
      "USD",
      2,
    );

    expect(kpis.incomeMinor).toBe(600000n);
    expect(kpis.outflowMinor).toBe(405600n);
    expect(kpis.surplusMinor).toBe(194400n);
    expect(kpis.isDeficit).toBe(false);
    expect(kpis.savingsRateBps).toBe(3240n);
    expect(kpis.savingsRateTone).toBe("fresh");
    expect(formatSavingsRateBps(kpis.savingsRateBps)).toBe("32.4%");
  });

  it("computes modest savings rate (0..20% -> info) and exact break-even (0.0%)", () => {
    const modest = computeBudgetCashflowKpis(
      {
        income_monthly_minor: "500000",
        bills_monthly_minor: "425000",
      },
      "USD",
      2,
    );
    expect(modest.surplusMinor).toBe(75000n);
    expect(modest.isDeficit).toBe(false);
    expect(modest.savingsRateBps).toBe(1500n);
    expect(modest.savingsRateTone).toBe("info");
    expect(formatSavingsRateBps(modest.savingsRateBps)).toBe("15.0%");

    const breakEven = computeBudgetCashflowKpis(
      {
        income_monthly_minor: "500000",
        bills_monthly_minor: "500000",
      },
      "USD",
      2,
    );
    expect(breakEven.surplusMinor).toBe(0n);
    expect(breakEven.isDeficit).toBe(false);
    expect(breakEven.savingsRateBps).toBe(0n);
    expect(breakEven.savingsRateTone).toBe("info");
    expect(formatSavingsRateBps(breakEven.savingsRateBps)).toBe("0.0%");
  });

  it("computes deficit (< 0n -> stale) with half-away-from-zero negative rounding", () => {
    const deficit = computeBudgetCashflowKpis(
      {
        income_monthly_minor: "400000",
        bills_monthly_minor: "450000",
      },
      "USD",
      2,
    );
    expect(deficit.surplusMinor).toBe(-50000n);
    expect(deficit.isDeficit).toBe(true);
    expect(deficit.savingsRateBps).toBe(-1250n);
    expect(deficit.savingsRateTone).toBe("stale");
    expect(formatSavingsRateBps(deficit.savingsRateBps)).toBe("-12.5%");

    // Half-away-from-zero boundary check: -1 / 20000 = -0.5 bps -> -1n
    const negHalf = computeBudgetCashflowKpis(
      {
        income_monthly_minor: "20000",
        bills_monthly_minor: "20001",
      },
      "USD",
      2,
    );
    expect(negHalf.savingsRateBps).toBe(-1n);
    expect(negHalf.savingsRateTone).toBe("stale");
  });

  it("handles zero or negative income safely without dividing by zero", () => {
    const zeroIncome = computeBudgetCashflowKpis(
      {
        income_monthly_minor: "0",
        bills_monthly_minor: "150000",
      },
      "USD",
      2,
    );
    expect(zeroIncome.surplusMinor).toBe(-150000n);
    expect(zeroIncome.isDeficit).toBe(true);
    expect(zeroIncome.savingsRateBps).toBeNull();
    expect(zeroIncome.savingsRateTone).toBe("unknown");
    expect(formatSavingsRateBps(zeroIncome.savingsRateBps)).toBe("-");

    const negIncome = computeBudgetCashflowKpis(
      {
        income_monthly_minor: "-10000",
        bills_monthly_minor: "5000",
      },
      "USD",
      2,
    );
    expect(negIncome.savingsRateBps).toBeNull();
    expect(negIncome.savingsRateTone).toBe("unknown");
    expect(classifySavingsRateTone(null)).toBe("unknown");
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    // 900719925474099300n > Number.MAX_SAFE_INTEGER (9007199254740991)
    const hugeIncome = "900719925474099300";
    const hugeOutflow = "600479950316066200"; // exactly 2/3 of income
    const kpis = computeBudgetCashflowKpis(
      {
        income_monthly_minor: hugeIncome,
        bills_monthly_minor: hugeOutflow,
      },
      "USD",
      2,
    );

    expect(kpis.incomeMinor).toBe(900719925474099300n);
    expect(kpis.outflowMinor).toBe(600479950316066200n);
    expect(kpis.surplusMinor).toBe(300239975158033100n);
    expect(kpis.savingsRateBps).toBe(3333n);
    expect(kpis.savingsRateTone).toBe("fresh");
    expect(formatSavingsRateBps(kpis.savingsRateBps)).toBe("33.3%");
  });
});

describe("BudgetCashflowKpiStrip on BudgetScreen", () => {
  it("renders all 4 KPIs in both Boxes and Spreadsheet modes and updates when view changes", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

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

    const { rerender } = render(<Harness view={makeBudgetView()} />);

    // Boxes mode: verify all 4 KPIs
    expect(screen.getByTestId("budget-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$6,000.00");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveTextContent("$4,056.00");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveTextContent("+$1,944.00");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveClass("nw-delta--up");
    expect(screen.getByTestId("budget-kpi-surplus-badge")).toHaveClass("kpi-tone-badge--fresh");
    const netCard = screen.getByTestId("budget-kpi-surplus");
    expect(netCard.querySelector(".kpi-card-label")).toHaveTextContent(/^Monthly net$/);
    expect(screen.getByTestId("budget-kpi-surplus-badge")).toHaveTextContent(/^Net surplus$/);
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("32.4%");
    expect(screen.getByTestId("budget-kpi-savings-rate-badge")).toHaveClass("kpi-tone-badge--fresh");

    // Switch to Spreadsheet mode: KPI strip stays mounted and accurate
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    expect(screen.getByTestId("budget-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$6,000.00");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveTextContent("+$1,944.00");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("32.4%");

    // Update view to a deficit month
    rerender(
      <Harness
        view={makeBudgetView({
          month: 12,
          income_monthly_minor: "400000",
          bills_monthly_minor: "450000",
          after_bills_monthly_minor: "-50000",
        })}
      />,
    );
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveTextContent("-$500.00");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveClass("nw-delta--down");
    expect(screen.getByTestId("budget-kpi-surplus-badge")).toHaveClass("kpi-tone-badge--stale");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("-12.5%");
    expect(screen.getByTestId("budget-kpi-savings-rate-badge")).toHaveClass("kpi-tone-badge--stale");

    // Update view to zero income
    rerender(
      <Harness
        view={makeBudgetView({
          income_monthly_minor: "0",
          bills_monthly_minor: "100000",
          after_bills_monthly_minor: "-100000",
        })}
      />,
    );
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("-");
    expect(screen.getByTestId("budget-kpi-savings-rate-badge")).toHaveTextContent("No income");
  });

  it("masks all 4 KPI values and suppresses surplus/deficit tone leaks when maskAmounts=true", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(
      <I18nProvider>
        <ContextMenuProvider>
          <BudgetScreen
            client={backend.client}
            view={makeBudgetView({
              income_monthly_minor: "400000",
              bills_monthly_minor: "450000",
              after_bills_monthly_minor: "-50000",
            })}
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

    // All 4 KPI values are masked
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveClass("amount-masked");

    // Surplus/deficit & savings-rate semantic tone classes and badges are suppressed
    const surplusCard = screen.getByTestId("budget-kpi-surplus");
    expect(surplusCard).not.toHaveClass("kpi-card--fresh");
    expect(surplusCard).not.toHaveClass("kpi-card--stale");
    expect(screen.getByTestId("budget-kpi-surplus-value")).not.toHaveClass("nw-delta--up");
    expect(screen.getByTestId("budget-kpi-surplus-value")).not.toHaveClass("nw-delta--down");
    expect(screen.queryByTestId("budget-kpi-surplus-badge")).not.toBeInTheDocument();
    expect(surplusCard).toHaveTextContent("Monthly net");

    const rateCard = screen.getByTestId("budget-kpi-savings-rate");
    expect(rateCard).not.toHaveClass("kpi-card--fresh");
    expect(rateCard).not.toHaveClass("kpi-card--info");
    expect(rateCard).not.toHaveClass("kpi-card--stale");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).not.toHaveClass("nw-delta--up");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).not.toHaveClass("nw-delta--down");
    expect(screen.queryByTestId("budget-kpi-savings-rate-badge")).not.toBeInTheDocument();
  });
});
