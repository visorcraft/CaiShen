// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  classifyLoanDueCountdown,
  classifyLoanMaturityCountdown,
  daysUntilLoanDueDay,
  diffCivilDaysUtc,
  LoanDueCountdownPill,
  LoanMaturityCountdownPill,
} from "@/components/LoanCountdownPills";
import { LoansPropertyScreen } from "@/components/LoansPropertyScreen";
import { LoansSpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { LoanRowDto, LoansViewDto, PropertiesViewDto } from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

const dummyClient = {} as unknown as CaiShenClient;
const EMPTY_PEOPLE: never[] = [];
const EMPTY_VEHICLES: never[] = [];

function wrap(ui: React.ReactNode) {
  return render(
    <I18nProvider>
      <ToastProvider>
        <ContextMenuProvider>{ui}</ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>,
  );
}

function makeQaLoan(overrides: Partial<LoanRowDto> = {}): LoanRowDto {
  const account =
    overrides.account ??
    makeQaRow({
      id: 401,
      name: "qa-verify-mortgage",
      kind: "loan",
      bucket: "liability",
      balance_minor: "30000000",
      converted_balance_minor: "30000000",
      due_day: 28,
      last_checked: "2026-11-20",
      staleness: "fresh",
      closed_on: null,
    });
  return {
    account,
    interest_rate_bps: 625,
    payment_amount_minor: "210000",
    payment_cadence: "monthly",
    next_due_on: "2026-11-28",
    original_amount_minor: "35000000",
    payoff_payment_amount_minor: null,
    payoff_cadence: null,
    payoff_target_date: "2029-05-26",
    linked_property_id: null,
    linked_property_nickname: null,
    linked_vehicle_id: null,
    ...overrides,
  };
}

describe("Loan due-day strict UTC helpers", () => {
  it("computes daysUntilLoanDueDay with month-end clamping and leap years", () => {
    // Due today -> 0
    expect(daysUntilLoanDueDay(15, "2026-11-15")).toBe(0);

    // Non-leap Feb: day 31 clamps to Feb 28
    expect(daysUntilLoanDueDay(31, "2026-02-25")).toBe(3);
    expect(daysUntilLoanDueDay(31, "2026-02-28")).toBe(0);

    // Leap Feb (2028): day 31 clamps to Feb 29
    expect(daysUntilLoanDueDay(31, "2028-02-25")).toBe(4);
    expect(daysUntilLoanDueDay(31, "2028-02-29")).toBe(0);

    // 30-day month (Apr): day 31 clamps to Apr 30
    expect(daysUntilLoanDueDay(31, "2026-04-28")).toBe(2);
    expect(daysUntilLoanDueDay(31, "2026-04-30")).toBe(0);

    // Year rollover Dec -> Jan
    expect(daysUntilLoanDueDay(5, "2026-12-28")).toBe(8);

    // Invalid inputs -> null
    expect(daysUntilLoanDueDay(0, "2026-11-26")).toBeNull();
    expect(daysUntilLoanDueDay(32, "2026-11-26")).toBeNull();
    expect(daysUntilLoanDueDay(15.5, "2026-11-26")).toBeNull();
    expect(daysUntilLoanDueDay(null, "2026-11-26")).toBeNull();
    expect(daysUntilLoanDueDay(15, "2026-02-30")).toBeNull();
    expect(daysUntilLoanDueDay(15, "not-a-date")).toBeNull();
  });

  it("classifies due countdown tones and omits closed loans", () => {
    // 0 days -> warning, due-today
    expect(classifyLoanDueCountdown(26, "2026-11-26", false)).toEqual({
      status: "due-today",
      tone: "warning",
      daysUntilDue: 0,
    });

    // 1..=3 days -> warning, due-soon
    expect(classifyLoanDueCountdown(29, "2026-11-26", false)).toEqual({
      status: "due-soon",
      tone: "warning",
      daysUntilDue: 3,
    });

    // 4..=7 days -> info, due-soon
    expect(classifyLoanDueCountdown(30, "2026-11-26", false)).toEqual({
      status: "due-soon",
      tone: "info",
      daysUntilDue: 4,
    });
    expect(classifyLoanDueCountdown(3, "2026-11-26", false)).toEqual({
      status: "due-soon",
      tone: "info",
      daysUntilDue: 7,
    });

    // > 7 days -> neutral, due-later
    expect(classifyLoanDueCountdown(10, "2026-11-26", false)).toEqual({
      status: "due-later",
      tone: "neutral",
      daysUntilDue: 14,
    });

    // Closed loan -> null
    expect(classifyLoanDueCountdown(26, "2026-11-26", true)).toBeNull();
    // Invalid due day -> null
    expect(classifyLoanDueCountdown(0, "2026-11-26", false)).toBeNull();
  });
});

describe("Loan maturity strict UTC helpers", () => {
  it("classifies matured, matures-today, days, months, multi-year, and closed loans", () => {
    expect(diffCivilDaysUtc("2026-11-26", "2026-11-25")).toBe(-1);

    // Past maturity -> matured (warning)
    expect(classifyLoanMaturityCountdown("2026-11-20", "2026-11-26", false)).toEqual({
      status: "matured",
      tone: "warning",
      daysUntilMaturity: -6,
    });

    // Matures today -> matures-today (warning)
    expect(classifyLoanMaturityCountdown("2026-11-26", "2026-11-26", false)).toEqual({
      status: "matures-today",
      tone: "warning",
      daysUntilMaturity: 0,
    });

    // 1..=30 days -> matures-days (warning)
    expect(classifyLoanMaturityCountdown("2026-12-16", "2026-11-26", false)).toEqual({
      status: "matures-days",
      tone: "warning",
      daysUntilMaturity: 20,
    });

    // 31..=90 days -> matures-days (info)
    expect(classifyLoanMaturityCountdown("2027-02-24", "2026-11-26", false)).toEqual({
      status: "matures-days",
      tone: "info",
      daysUntilMaturity: 90,
    });

    // 91..=365 days -> matures-months
    expect(classifyLoanMaturityCountdown("2027-03-26", "2026-11-26", false)).toEqual({
      status: "matures-months",
      tone: "info",
      daysUntilMaturity: 120,
      months: 4,
    });
    expect(classifyLoanMaturityCountdown("2027-11-26", "2026-11-26", false)).toEqual({
      status: "matures-months",
      tone: "neutral",
      daysUntilMaturity: 365,
      months: 12,
    });

    // > 365 days -> matures-years (years + optional remaining months)
    expect(classifyLoanMaturityCountdown("2028-11-25", "2026-11-26", false)).toEqual({
      status: "matures-years",
      tone: "neutral",
      daysUntilMaturity: 730,
      years: 2,
      remainingMonths: 0,
    });
    expect(classifyLoanMaturityCountdown("2029-05-26", "2026-11-26", false)).toEqual({
      status: "matures-years",
      tone: "neutral",
      daysUntilMaturity: 912,
      years: 2,
      remainingMonths: 6,
    });

    // Closed or missing/invalid -> null
    expect(classifyLoanMaturityCountdown("2026-11-26", "2026-11-26", true)).toBeNull();
    expect(classifyLoanMaturityCountdown(null, "2026-11-26", false)).toBeNull();
    expect(classifyLoanMaturityCountdown("2026-02-30", "2026-11-26", false)).toBeNull();
  });

  it("renders standalone pills with expected text and data attributes", () => {
    wrap(
      <div>
        <LoanDueCountdownPill dueDay={26} today="2026-11-26" testId="due-today" />
        <LoanDueCountdownPill dueDay={30} today="2026-11-26" testId="due-4d" />
        <LoanDueCountdownPill dueDay={26} today="2026-11-26" closed testId="due-closed" />
        <LoanMaturityCountdownPill maturityDate="2026-11-01" today="2026-11-26" testId="mat-past" />
        <LoanMaturityCountdownPill maturityDate="2026-11-26" today="2026-11-26" testId="mat-today" />
        <LoanMaturityCountdownPill maturityDate="2026-12-26" today="2026-11-26" testId="mat-30d" />
        <LoanMaturityCountdownPill maturityDate="2027-05-26" today="2026-11-26" testId="mat-6m" />
        <LoanMaturityCountdownPill maturityDate="2028-11-25" today="2026-11-26" testId="mat-2y" />
        <LoanMaturityCountdownPill maturityDate="2029-05-26" today="2026-11-26" testId="mat-2y6m" />
        <LoanMaturityCountdownPill maturityDate="2029-05-26" today="2026-11-26" closed testId="mat-closed" />
      </div>,
    );

    expect(screen.getByTestId("due-today")).toHaveTextContent("Due today");
    expect(screen.getByTestId("due-today")).toHaveAttribute("data-loan-due-tone", "warning");
    expect(screen.getByTestId("due-4d")).toHaveTextContent("Due in 4d");
    expect(screen.getByTestId("due-4d")).toHaveAttribute("data-loan-due-tone", "info");
    expect(screen.queryByTestId("due-closed")).toBeNull();

    expect(screen.getByTestId("mat-past")).toHaveTextContent("Matured");
    expect(screen.getByTestId("mat-today")).toHaveTextContent("Matures today");
    expect(screen.getByTestId("mat-30d")).toHaveTextContent("Matures in 30d");
    expect(screen.getByTestId("mat-6m")).toHaveTextContent("Matures in 6m");
    expect(screen.getByTestId("mat-2y")).toHaveTextContent("Matures in 2y");
    expect(screen.getByTestId("mat-2y6m")).toHaveTextContent("Matures in 2y 6m");
    expect(screen.queryByTestId("mat-closed")).toBeNull();
  });
});

describe("Loan countdown pills in Boxes and Spreadsheet views", () => {
  const openLoan = makeQaLoan({
    account: makeQaRow({
      id: 401,
      name: "qa-verify-open-mortgage",
      kind: "loan",
      bucket: "liability",
      balance_minor: "30000000",
      converted_balance_minor: "30000000",
      due_day: 28,
      closed_on: null,
    }),
    payoff_target_date: "2029-05-26",
  });

  const closedLoan = makeQaLoan({
    account: makeQaRow({
      id: 402,
      name: "qa-verify-closed-auto",
      kind: "loan",
      bucket: "liability",
      balance_minor: "0",
      converted_balance_minor: "0",
      due_day: 26,
      closed_on: "2026-10-01",
    }),
    payoff_target_date: "2026-11-26",
  });

  it("renders due-day and maturity pills on open loans and omits them on closed loans in Boxes view", async () => {
    const user = userEvent.setup();
    const loansView: LoansViewDto = {
      rows: [openLoan, closedLoan],
      footer: {
        visible_total_minor: "30000000",
        household_total_minor: "30000000",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
    };
    const propertiesView: PropertiesViewDto = {
      rows: [],
      footer: {
        visible_value_total_minor: "0",
        visible_linked_loan_total_minor: "0",
        visible_equity_total_minor: "0",
        visible_excluded_count: 0,
        household_value_total_minor: "0",
        household_excluded_count: 0,
      },
    };

    wrap(
      <LoansPropertyScreen
        client={dummyClient}
        loansView={loansView}
        propertiesView={propertiesView}
        vehicles={EMPTY_VEHICLES}
        people={EMPTY_PEOPLE}
        loansStatusFilter="all"
        viewMode="boxes"
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
        onSelectRow={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("lp-tab-loans"));

    const duePill = screen.getByTestId("loan-due-pill-401");
    expect(duePill).toHaveTextContent("Due in 2d");
    expect(duePill).toHaveAttribute("data-loan-due-tone", "warning");

    const maturityPill = screen.getByTestId("loan-maturity-pill-401");
    expect(maturityPill).toHaveTextContent("Matures in 2y 6m");
    expect(maturityPill).toHaveAttribute("data-loan-maturity-tone", "neutral");

    // Closed loan omits both countdown pills
    expect(screen.queryByTestId("loan-due-pill-402")).toBeNull();
    expect(screen.queryByTestId("loan-maturity-pill-402")).toBeNull();
  });

  it("renders compact due-day and maturity pills in LoansSpreadsheet without adding columns or breaking tfoot", () => {
    wrap(
      <LoansSpreadsheet
        client={dummyClient}
        rows={[openLoan, closedLoan]}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    const sheet = screen.getByTestId("loans-spreadsheet");
    const headers = sheet.querySelectorAll("thead th");
    expect(headers).toHaveLength(10);
    expect(headers[9]).toHaveClass("spreadsheet-th--actions");

    const duePill = screen.getByTestId("loan-sheet-due-pill-401");
    expect(duePill).toHaveTextContent("Due in 2d");
    expect(duePill).toHaveClass("loan-due-countdown-pill--compact");

    const maturityPill = screen.getByTestId("loan-sheet-maturity-pill-401");
    expect(maturityPill).toHaveTextContent("Matures in 2y 6m");
    expect(maturityPill).toHaveClass("loan-maturity-countdown-pill--compact");

    // Closed loan omits both countdown pills
    expect(screen.queryByTestId("loan-sheet-due-pill-402")).toBeNull();
    expect(screen.queryByTestId("loan-sheet-maturity-pill-402")).toBeNull();
  });
});
