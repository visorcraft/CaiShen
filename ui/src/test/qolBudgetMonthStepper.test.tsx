// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  BudgetScreen,
  formatBudgetMonthLabel,
  formatBudgetMonthYm,
  stepBudgetMonth,
} from "@/components/BudgetScreen";
import type { BudgetViewDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeBudgetView(overrides: Partial<BudgetViewDto> = {}): BudgetViewDto {
  return {
    year: 2026,
    month: 11,
    month_start: "2026-11-01",
    month_end: "2026-11-30",
    income_monthly_minor: "600000",
    bills_monthly_minor: "405600",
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

describe("stepBudgetMonth & formatBudgetMonthLabel (pure UTC helpers)", () => {
  it("steps normal months forward and backward without timezone drift", () => {
    expect(stepBudgetMonth("2026-06", -1)).toBe("2026-05");
    expect(stepBudgetMonth("2026-06", 1)).toBe("2026-07");
    expect(stepBudgetMonth("2026-11", -1)).toBe("2026-10");
    expect(stepBudgetMonth("2026-11", 1)).toBe("2026-12");
  });

  it("handles Jan -> Dec (prev year) and Dec -> Jan (next year) rollovers cleanly", () => {
    expect(stepBudgetMonth("2026-01", -1)).toBe("2025-12");
    expect(stepBudgetMonth("2026-12", 1)).toBe("2027-01");
    expect(stepBudgetMonth("2026-01", -13)).toBe("2024-12");
    expect(stepBudgetMonth("2026-12", 13)).toBe("2028-01");
  });

  it("clamps at supported year boundaries and passes invalid strings through safely", () => {
    expect(stepBudgetMonth("1970-01", -1)).toBe("1970-01");
    expect(stepBudgetMonth("2200-12", 1)).toBe("2200-12");
    expect(stepBudgetMonth("not-a-month", 1)).toBe("not-a-month");
    expect(formatBudgetMonthYm(2026, 3)).toBe("2026-03");
  });

  it("formats YYYY-MM strictly in UTC without shifting month names", () => {
    expect(formatBudgetMonthLabel("2026-01", "en-US")).toBe("January 2026");
    expect(formatBudgetMonthLabel("2026-11", "en-US")).toBe("November 2026");
    expect(formatBudgetMonthLabel("2026-12", "en-US")).toBe("December 2026");
    expect(formatBudgetMonthLabel("bad-value", "en-US")).toBe("bad-value");
  });
});

describe("BudgetScreen month stepper controls", () => {
  it("steps Prev, Next, and Current accurately and disables Current when already on today's month", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const onChangeSpy = vi.fn();

    function Harness({ initialYear = 2026, initialMonth = 11 }: { initialYear?: number; initialMonth?: number }) {
      const [ym, setYm] = useState({ year: initialYear, month: initialMonth });
      const [viewMode, setViewMode] = useState<ViewMode>("boxes");
      const view = makeBudgetView({
        year: ym.year,
        month: ym.month,
        month_start: `${formatBudgetMonthYm(ym.year, ym.month)}-01`,
        month_end: `${formatBudgetMonthYm(ym.year, ym.month)}-28`,
      });
      return (
        <I18nProvider>
          <ContextMenuProvider>
            <BudgetScreen
              client={backend.client}
              view={view}
              year={ym.year}
              month={ym.month}
              onChangeMonth={(nextYear, nextMonth) => {
                onChangeSpy(nextYear, nextMonth);
                setYm({ year: nextYear, month: nextMonth });
              }}
              people={[QA_PERSON]}
              accounts={[]}
              properties={[]}
              policies={[]}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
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

    render(<Harness />);

    const stepper = screen.getByTestId("budget-month-stepper");
    expect(stepper).toBeInTheDocument();
    expect(screen.getByTestId("budget-month-label")).toHaveTextContent("November 2026");

    // Current is disabled when already on today's month (2026-11)
    const currentBtn = screen.getByTestId("budget-month-current");
    expect(currentBtn).toBeDisabled();

    // Click Prev -> 2026-10, Current becomes enabled
    await user.click(screen.getByTestId("budget-month-prev"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026, 10);
    expect(screen.getByTestId("budget-month-label")).toHaveTextContent("October 2026");
    expect(currentBtn).toBeEnabled();

    // Click Next twice -> 2026-11 -> 2026-12
    await user.click(screen.getByTestId("budget-month-next"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026, 11);
    expect(currentBtn).toBeDisabled();

    await user.click(screen.getByTestId("budget-month-next"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026, 12);
    expect(screen.getByTestId("budget-month-label")).toHaveTextContent("December 2026");
    expect(currentBtn).toBeEnabled();

    // Click Next across year boundary -> 2027-01
    await user.click(screen.getByTestId("budget-month-next"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2027, 1);
    expect(screen.getByTestId("budget-month-label")).toHaveTextContent("January 2027");

    // Click Prev across year boundary -> 2026-12
    await user.click(screen.getByTestId("budget-month-prev"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026, 12);

    // Click Current -> jumps directly back to 2026-11 and disables itself
    await user.click(currentBtn);
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026, 11);
    expect(screen.getByTestId("budget-month-label")).toHaveTextContent("November 2026");
    expect(currentBtn).toBeDisabled();

    // Switch to Spreadsheet mode: stepper stays visible and interactive
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    expect(screen.getByTestId("budget-month-stepper")).toBeInTheDocument();
    expect(screen.getByTestId("budget-month-current")).toBeDisabled();

    await user.click(screen.getByTestId("budget-month-prev"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026, 10);
    expect(screen.getByTestId("budget-month-label")).toHaveTextContent("October 2026");
    expect(screen.getByTestId("budget-month-current")).toBeEnabled();

    await user.click(screen.getByTestId("budget-month-current"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026, 11);
    expect(screen.getByTestId("budget-month-current")).toBeDisabled();
  });
});
