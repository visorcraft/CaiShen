// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeBudgetCashflowKpis,
  formatSavingsRateBps,
  scaleBudgetMinorForPeriod,
} from "@/components/BudgetCashflowKpiStrip";
import { BudgetScreen } from "@/components/BudgetScreen";
import type { BudgetViewDto, PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeBudgetView(overrides: Partial<BudgetViewDto> = {}): BudgetViewDto {
  return {
    year: 2026,
    month: 11,
    month_start: "2026-11-01",
    month_end: "2026-11-30",
    income_monthly_minor: "600000", // $6,000.00 -> x12 = $72,000.00
    bills_monthly_minor: "405600", // $4,056.00 -> x12 = $48,672.00
    after_bills_monthly_minor: "194400", // +$1,944.00 -> x12 = +$23,328.00 (32.4%)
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

describe("scaleBudgetMinorForPeriod (exact BigInt math)", () => {
  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const huge = 900719925474099301n; // > Number.MAX_SAFE_INTEGER (9007199254740991)
    expect(scaleBudgetMinorForPeriod(huge, "monthly")).toBe(900719925474099301n);
    expect(scaleBudgetMinorForPeriod(huge, "annualized")).toBe(10808639105689191612n);
  });

  it("handles negative net deficit and zero exactly", () => {
    expect(scaleBudgetMinorForPeriod(-50000n, "monthly")).toBe(-50000n);
    expect(scaleBudgetMinorForPeriod(-50000n, "annualized")).toBe(-600000n);
    expect(scaleBudgetMinorForPeriod(0n, "monthly")).toBe(0n);
    expect(scaleBudgetMinorForPeriod(0n, "annualized")).toBe(0n);
  });

  it("keeps savings rate invariant between monthly and annualized modes (including odd minor units)", () => {
    const summary = {
      income_monthly_minor: "300001",
      bills_monthly_minor: "199999",
    };
    const monthly = computeBudgetCashflowKpis(summary, "USD", 2, "monthly");
    const annualized = computeBudgetCashflowKpis(summary, "USD", 2, "annualized");

    expect(annualized.incomeMinor).toBe(monthly.incomeMinor * 12n);
    expect(annualized.outflowMinor).toBe(monthly.outflowMinor * 12n);
    expect(annualized.surplusMinor).toBe(monthly.surplusMinor * 12n);
    expect(annualized.savingsRateBps).toBe(monthly.savingsRateBps);
    expect(formatSavingsRateBps(annualized.savingsRateBps)).toBe(
      formatSavingsRateBps(monthly.savingsRateBps),
    );
  });
});

describe("Budget Cashflow KPI Monthly vs Annualized (x12) toggle", () => {
  it("defaults to Monthly and scales Income, Bills, and Net by exact 12n while keeping Savings Rate invariant", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(
      <I18nProvider>
        <ContextMenuProvider>
          <BudgetScreen
            client={backend.client}
            view={makeBudgetView()}
            year={2026}
            month={11}
            onChangeMonth={vi.fn()}
            people={[QA_PERSON]}
            accounts={[]}
            properties={[]}
            policies={[]}
            viewMode="boxes"
            maskAmounts={false}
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

    const toggle = screen.getByTestId("budget-period-toggle");
    const monthlyBtn = screen.getByTestId("budget-period-monthly");
    const annualizedBtn = screen.getByTestId("budget-period-annualized");

    expect(toggle).toBeInTheDocument();
    expect(monthlyBtn).toHaveAttribute("aria-pressed", "true");
    expect(annualizedBtn).toHaveAttribute("aria-pressed", "false");

    // Monthly mode values and labels
    expect(screen.getByTestId("budget-kpi-income")).toHaveTextContent("Monthly income");
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$6,000.00");
    expect(screen.getByTestId("budget-kpi-outflow")).toHaveTextContent("Monthly bills & outflow");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveTextContent("$4,056.00");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveTextContent("+$1,944.00");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("32.4%");

    // Switch to Annualized (x12)
    await user.click(annualizedBtn);
    expect(monthlyBtn).toHaveAttribute("aria-pressed", "false");
    expect(annualizedBtn).toHaveAttribute("aria-pressed", "true");

    expect(screen.getByTestId("budget-kpi-income")).toHaveTextContent("Est. annual income");
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$72,000.00");
    expect(screen.getByTestId("budget-kpi-outflow")).toHaveTextContent("Est. annual bills");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveTextContent("$48,672.00");
    expect(screen.getByTestId("budget-kpi-surplus")).toHaveTextContent("Est. annual surplus");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveTextContent("+$23,328.00");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("32.4%");

    // Switch back to Monthly
    await user.click(monthlyBtn);
    expect(monthlyBtn).toHaveAttribute("aria-pressed", "true");
    expect(annualizedBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$6,000.00");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveTextContent("$4,056.00");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveTextContent("+$1,944.00");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("32.4%");
  });

  it("enforces 100% maskAmounts DOM redaction in both modes and resets synchronously on lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    function Harness({
      maskAmounts,
      lockEpoch,
    }: {
      maskAmounts: boolean;
      lockEpoch: number;
    }) {
      return (
        <I18nProvider>
          <ContextMenuProvider>
            <BudgetScreen
              client={backend.client}
              view={makeBudgetView({
                income_monthly_minor: "400000", // $4,000.00 -> $48,000.00
                bills_monthly_minor: "450000", // $4,500.00 -> $54,000.00
                after_bills_monthly_minor: "-50000", // -$500.00 -> -$6,000.00 (-12.5%)
              })}
              year={2026}
              month={11}
              onChangeMonth={vi.fn()}
              people={[QA_PERSON]}
              accounts={[]}
              properties={[]}
              policies={[]}
              viewMode="boxes"
              maskAmounts={maskAmounts}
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

    const { rerender } = render(<Harness maskAmounts lockEpoch={0} />);

    // Monthly masked: ZERO raw amounts in DOM
    const strip = screen.getByTestId("budget-kpi-strip");
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveClass("amount-masked");
    expect(strip.textContent).not.toContain("4,000");
    expect(strip.textContent).not.toContain("4,500");
    expect(strip.textContent).not.toContain("500");
    expect(strip.textContent).not.toContain("12.5%");

    // Toggle to Annualized while masked: ZERO raw annual amounts in DOM
    await user.click(screen.getByTestId("budget-period-annualized"));
    expect(screen.getByTestId("budget-period-annualized")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("budget-kpi-surplus")).toHaveTextContent("Est. annual net");
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveClass("amount-masked");
    expect(strip.textContent).not.toContain("48,000");
    expect(strip.textContent).not.toContain("54,000");
    expect(strip.textContent).not.toContain("6,000");
    expect(strip.textContent).not.toContain("12.5%");

    // Increment lockEpoch while unmasked: resets synchronously back to Monthly
    rerender(<Harness maskAmounts={false} lockEpoch={1} />);
    expect(screen.getByTestId("budget-period-monthly")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("budget-period-annualized")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$4,000.00");
    expect(screen.getByTestId("budget-kpi-outflow-value")).toHaveTextContent("$4,500.00");
    expect(screen.getByTestId("budget-kpi-surplus-value")).toHaveTextContent("-$500.00");
    expect(screen.getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent("-12.5%");
  });
});
