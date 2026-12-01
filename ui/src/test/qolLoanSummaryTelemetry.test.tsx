// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { LoansPropertyScreen } from "@/components/LoansPropertyScreen";
import {
  classifyAprTone,
  computeLoanPayoffProgress,
  computeLoansSummaryMetrics,
} from "@/components/LoanSummaryTelemetry";
import type { CaiShenClient } from "@/ipc/client";
import type { LoanRowDto, LoansViewDto, PersonDto, PropertiesViewDto } from "@/ipc/types";

function makeQaLoan(
  id: number,
  name: string,
  overrides: Partial<LoanRowDto> = {},
  accountOverrides: Partial<LoanRowDto["account"]> = {},
): LoanRowDto {
  return {
    account: {
      id,
      name,
      kind: "loan",
      subtype: "mortgage",
      bucket: "debt",
      currency: "USD",
      currency_scale: 2,
      balance_minor: "18600000", // $186,000.00
      converted_balance_minor: "18600000",
      last_checked: "2026-11-26",
      staleness: "fresh",
      owner_ids: [1],
      owner_names: ["qa-owner-1"],
      primary_owner_color: "#2D7FF9",
      is_joint: false,
      counts_toward_net_worth: true,
      business: false,
      closed_on: null,
      notes: null,
      has_secret_note: false,
      version: 1,
      ...accountOverrides,
    },
    interest_rate_bps: 375, // 3.75%
    payment_amount_minor: "185000", // $1,850.00
    payment_cadence: "monthly",
    next_due_on: "2026-12-01",
    original_amount_minor: "30000000", // $300,000.00 -> 38% paid off
    payoff_payment_amount_minor: null,
    payoff_cadence: null,
    payoff_target_date: null,
    linked_property_id: null,
    linked_property_nickname: null,
    linked_vehicle_id: null,
    ...overrides,
  };
}

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    preferred_name: "qa-owner-1",
    legal_name: "QA Owner One",
    kind: "adult",
    color: "#2D7FF9",
    archived: false,
  },
];

const EMPTY_PROPERTIES_VIEW: PropertiesViewDto = {
  rows: [],
  footer: {
    visible_value_total_minor: "0",
    visible_linked_loan_total_minor: "0",
    visible_equity_total_minor: "0",
    household_value_total_minor: "0",
    visible_excluded_count: 0,
    household_excluded_count: 0,
  },
  snapshot: null,
};

function makeLoansView(rows: LoanRowDto[]): LoansViewDto {
  return {
    rows,
    footer: {
      visible_total_minor: "0",
      household_total_minor: "0",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    },
    snapshot: null,
  };
}

describe("LoanSummaryTelemetry pure exact-BigInt math", () => {
  it("classifies APR tiers across fresh (<=4%), info (4.01-7.5%), aging (7.51-10%), and stale (>10%)", () => {
    expect(classifyAprTone(0)).toBe("fresh");
    expect(classifyAprTone(375)).toBe("fresh");
    expect(classifyAprTone(400)).toBe("fresh");
    expect(classifyAprTone(401)).toBe("info");
    expect(classifyAprTone(625)).toBe("info");
    expect(classifyAprTone(750)).toBe("info");
    expect(classifyAprTone(751)).toBe("aging");
    expect(classifyAprTone(1000)).toBe("aging");
    expect(classifyAprTone(1001)).toBe("stale");
    expect(classifyAprTone(1499)).toBe("stale");
  });

  it("computes exact BigInt payoff progress including > MAX_SAFE_INTEGER and clamping", () => {
    // 300,000 original, 186,000 remaining -> 114,000 paid = 38.00%
    const normal = computeLoanPayoffProgress("30000000", "18600000");
    expect(normal).not.toBeNull();
    expect(normal?.paidMinor).toBe("11400000");
    expect(normal?.paidPctBps).toBe(3800n);
    expect(normal?.paidPct).toBe(38);
    expect(normal?.fillPct).toBe(38);

    // Beyond Number.MAX_SAFE_INTEGER (9_007_199_254_740_991)
    const hugeOrig = "100000000000000000000";
    const hugeCurr = "62000000000000000000";
    const huge = computeLoanPayoffProgress(hugeOrig, hugeCurr);
    expect(huge).not.toBeNull();
    expect(huge?.paidMinor).toBe("38000000000000000000");
    expect(huge?.paidPctBps).toBe(3800n);
    expect(huge?.paidPct).toBe(38);

    // Balance greater than original principal -> clamped to 0%
    const underwater = computeLoanPayoffProgress("100000", "125000");
    expect(underwater?.paidMinor).toBe("0");
    expect(underwater?.paidPctBps).toBe(0n);
    expect(underwater?.paidPct).toBe(0);

    // Zero or negative balance -> clamped to 100%
    const paidOff = computeLoanPayoffProgress("100000", "0");
    expect(paidOff?.paidMinor).toBe("100000");
    expect(paidOff?.paidPctBps).toBe(10000n);
    expect(paidOff?.paidPct).toBe(100);

    // Null or non-positive original principal -> null
    expect(computeLoanPayoffProgress(null, "50000")).toBeNull();
    expect(computeLoanPayoffProgress("0", "50000")).toBeNull();
    expect(computeLoanPayoffProgress("100000", null)).toBeNull();
  });

  it("computes exact BigInt monthly payment totals and balance-weighted APR (with > MAX_SAFE_INTEGER safety)", () => {
    const mortgage = makeQaLoan(
      1,
      "qa-verify-mortgage",
      {
        interest_rate_bps: 300, // 3.00%
        payment_amount_minor: "9007199254740993", // > MAX_SAFE_INTEGER
        payment_cadence: "monthly",
      },
      {
        balance_minor: "30000000000000000000", // 3x weight (> MAX_SAFE_INTEGER)
        converted_balance_minor: "30000000000000000000",
      },
    );
    const autoLoan = makeQaLoan(
      2,
      "qa-verify-auto",
      {
        interest_rate_bps: 700, // 7.00%
        payment_amount_minor: "2",
        payment_cadence: "monthly",
      },
      {
        balance_minor: "10000000000000000000", // 1x weight
        converted_balance_minor: "10000000000000000000",
      },
    );
    // Foreign currency loan with no converted balance: excluded from USD monthly sum and weighted APR
    const eurLoan = makeQaLoan(
      3,
      "qa-verify-eur",
      {
        interest_rate_bps: 1200,
        payment_amount_minor: "50000",
        payment_cadence: "monthly",
      },
      {
        currency: "EUR",
        balance_minor: "1000000",
        converted_balance_minor: null,
      },
    );

    const summary = computeLoansSummaryMetrics([mortgage, autoLoan, eurLoan], "USD", 2);
    // Exact BigInt sum: 9007199254740993 + 2 = 9007199254740995 (would lose precision in float)
    expect(summary.totalMonthlyPaymentMinor).toBe("9007199254740995");
    expect(summary.monthlyPaymentCount).toBe(2);
    expect(summary.monthlyPaymentExcludedCount).toBe(1);
    // Weighted APR: (3 * 300 + 1 * 700) / 4 = 1600 / 4 = 400 bps (4.00%, fresh)
    expect(summary.weightedAvgAprBps).toBe(400);
    expect(summary.weightedAvgAprTone).toBe("fresh");
    expect(summary.aprIsWeighted).toBe(true);
    expect(summary.totalLoansCount).toBe(3);
  });

  it("falls back to unweighted average APR when balances are unknown, and null when no APR exists", () => {
    const unknownBalA = makeQaLoan(
      10,
      "qa-verify-a",
      { interest_rate_bps: 500, payment_amount_minor: null },
      { balance_minor: null, converted_balance_minor: null },
    );
    const unknownBalB = makeQaLoan(
      11,
      "qa-verify-b",
      { interest_rate_bps: 801, payment_amount_minor: null },
      { balance_minor: null, converted_balance_minor: null },
    );

    const fallback = computeLoansSummaryMetrics([unknownBalA, unknownBalB], "USD", 2);
    // (500 + 801) / 2 = 650.5 -> half-away-from-zero = 651 bps ("info")
    expect(fallback.weightedAvgAprBps).toBe(651);
    expect(fallback.weightedAvgAprTone).toBe("info");
    expect(fallback.aprIsWeighted).toBe(false);
    expect(fallback.totalMonthlyPaymentMinor).toBeNull();

    const noApr = makeQaLoan(
      12,
      "qa-verify-no-apr",
      { interest_rate_bps: null, payment_amount_minor: null },
      { balance_minor: "500000", converted_balance_minor: "500000" },
    );
    const emptyApr = computeLoansSummaryMetrics([noApr], "USD", 2);
    expect(emptyApr.weightedAvgAprBps).toBeNull();
    expect(emptyApr.weightedAvgAprTone).toBeNull();
  });
});

describe("Loans summary chips & payoff visuals in Boxes and Spreadsheet modes", () => {
  const sampleLoans: LoanRowDto[] = [
    makeQaLoan(
      101,
      "qa-verify-home-mortgage",
      {
        interest_rate_bps: 375, // 3.75% -> fresh
        payment_amount_minor: "185000", // $1,850.00/mo
        payment_cadence: "monthly",
        original_amount_minor: "30000000",
      },
      {
        balance_minor: "18600000", // 38% paid off
        converted_balance_minor: "18600000",
      },
    ),
    makeQaLoan(
      102,
      "qa-verify-personal-loan",
      {
        interest_rate_bps: 1125, // 11.25% -> stale
        payment_amount_minor: "45000", // $450.00/mo
        payment_cadence: "monthly",
        original_amount_minor: "2000000",
      },
      {
        subtype: "personal",
        balance_minor: "1000000", // 50% paid off
        converted_balance_minor: "1000000",
      },
    ),
  ];

  function renderLoansScreen(opts: { viewMode?: "boxes" | "spreadsheet"; maskAmounts?: boolean } = {}) {
    const mockClient = {} as CaiShenClient;
    return render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={mockClient}
            loansView={makeLoansView(sampleLoans)}
            propertiesView={EMPTY_PROPERTIES_VIEW}
            vehicles={[]}
            people={QA_PEOPLE}
            viewMode={opts.viewMode ?? "boxes"}
            maskAmounts={opts.maskAmounts ?? false}
            today="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
            onSelectRow={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );
  }

  it("renders summary bar, APR tier pills, payment chips, and payoff progress bars in Boxes mode", async () => {
    const user = userEvent.setup();
    renderLoansScreen({ viewMode: "boxes", maskAmounts: false });

    // Switch to Loans tab
    await user.click(screen.getByRole("tab", { name: /Loans/i }));

    // Summary bar present with total monthly payment ($2,300.00), weighted APR, and count
    const summaryBar = screen.getByTestId("loans-summary-bar");
    expect(within(summaryBar).getByTestId("loans-summary-monthly")).toHaveTextContent("$2,300.00");
    expect(within(summaryBar).getByTestId("loans-summary-count")).toHaveTextContent("2 active");
    const avgAprPill = within(summaryBar).getByTestId("loans-summary-apr-pill");
    // Weighted APR: (18600000 * 375 + 1000000 * 1125) / 19600000 = 413 bps -> 4.13% ("info")
    expect(avgAprPill).toHaveTextContent("4.13%");
    expect(avgAprPill).toHaveAttribute("data-apr-tone", "info");

    // Per-loan chips for Mortgage (101)
    const mortgageChips = screen.getByTestId("loan-chips-101");
    const mortgageApr = within(mortgageChips).getByTestId("loan-chips-101-apr");
    expect(mortgageApr).toHaveTextContent("3.75% APR");
    expect(mortgageApr).toHaveAttribute("data-apr-tone", "fresh");
    expect(within(mortgageChips).getByTestId("loan-chips-101-payment")).toHaveTextContent(
      "$1,850.00/mo",
    );
    const mortgageBar = within(mortgageChips).getByTestId("loan-chips-101-payoff-bar");
    expect(mortgageBar).toHaveAttribute("role", "progressbar");
    expect(mortgageBar).toHaveAttribute("aria-valuenow", "38");
    expect(within(mortgageChips).getByTestId("loan-chips-101-payoff")).toHaveTextContent(
      "38% paid off",
    );

    // Per-loan chips for Personal loan (102)
    const personalApr = screen.getByTestId("loan-chips-102-apr");
    expect(personalApr).toHaveTextContent("11.25% APR");
    expect(personalApr).toHaveAttribute("data-apr-tone", "stale");
    const personalBar = screen.getByTestId("loan-chips-102-payoff-bar");
    expect(personalBar).toHaveAttribute("aria-valuenow", "50");
  });

  it("renders summary bar and compact APR/payoff badges in Spreadsheet mode", async () => {
    const user = userEvent.setup();
    renderLoansScreen({ viewMode: "spreadsheet", maskAmounts: false });

    await user.click(screen.getByRole("tab", { name: /Loans/i }));

    expect(screen.getByTestId("loans-summary-bar")).toBeInTheDocument();
    expect(screen.getByTestId("loans-spreadsheet")).toBeInTheDocument();

    const sheetApr101 = screen.getByTestId("loan-sheet-apr-101");
    expect(sheetApr101).toHaveTextContent("3.75%");
    expect(sheetApr101).toHaveAttribute("data-apr-tone", "fresh");

    const sheetPayoff101 = screen.getByTestId("loan-sheet-payoff-101");
    expect(sheetPayoff101).toHaveTextContent("38% paid");
    expect(sheetPayoff101).toHaveAttribute("data-payoff-masked", "false");
  });

  it("masks monthly totals, per-loan payment chips, and payoff width/aria-valuenow when maskAmounts=true", async () => {
    const user = userEvent.setup();
    const { unmount } = renderLoansScreen({ viewMode: "boxes", maskAmounts: true });

    await user.click(screen.getByRole("tab", { name: /Loans/i }));

    expect(screen.getByTestId("loans-summary-monthly-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loan-chips-101-payment")).toHaveClass("amount-masked");

    const maskedBar = screen.getByTestId("loan-chips-101-payoff-bar");
    expect(maskedBar).toHaveAttribute("role", "progressbar");
    expect(maskedBar.getAttribute("aria-valuenow")).toBeNull();
    expect(maskedBar).toHaveAttribute("aria-valuetext", "Payoff progress hidden");
    const fill = maskedBar.querySelector(".loan-payoff-fill") as HTMLElement | null;
    expect(fill).not.toBeNull();
    expect(fill?.style.width).toBe("0%");

    unmount();

    // Spreadsheet mode masking
    renderLoansScreen({ viewMode: "spreadsheet", maskAmounts: true });
    await user.click(screen.getByRole("tab", { name: /Loans/i }));
    expect(screen.getByTestId("loans-summary-monthly-value")).toHaveClass("amount-masked");
    const sheetPayoff = screen.getByTestId("loan-sheet-payoff-101");
    expect(sheetPayoff.querySelector(".amount-masked")).not.toBeNull();
    expect(sheetPayoff).toHaveTextContent("••••");
    expect(sheetPayoff).toHaveAttribute("data-payoff-masked", "true");
  });
});
