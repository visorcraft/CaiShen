// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  classifyAnnualFeeCountdown,
  daysUntilAnnualFeeDue,
} from "@/components/AnnualFeeCountdownPill";
import { computeAnnualFeeSummary } from "@/components/CreditCardsKpiStrip";
import type { CardRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeCardRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  cardOverrides: Partial<Omit<CardRowDto, "account">> = {},
): CardRowDto {
  return {
    account: makeQaRow({
      kind: "credit_card",
      bucket: "liability",
      currency: "USD",
      currency_scale: 2,
      ...accountOverrides,
    }),
    has_full_number: false,
    has_expiration: false,
    has_cvv: false,
    has_pin: false,
    signup_bonus_status: "not_applicable",
    signup_bonus_urgent: false,
    prior_products: [],
    authorized_users: [],
    reward_rules: [],
    ...cardOverrides,
  };
}

describe("daysUntilAnnualFeeDue & classifyAnnualFeeCountdown (strict UTC civil-date math)", () => {
  it("computes exact civil day deltas across overdue, today, month boundaries, and leap years", () => {
    expect(daysUntilAnnualFeeDue("2026-11-26", "2026-11-26")).toBe(0);
    expect(daysUntilAnnualFeeDue("2026-11-20", "2026-11-26")).toBe(-6);
    expect(daysUntilAnnualFeeDue("2026-12-10", "2026-11-26")).toBe(14);
    // Leap year Feb 28 -> Mar 1 in 2028 is 2 days (includes Feb 29); in 2026 it is 1 day.
    expect(daysUntilAnnualFeeDue("2028-03-01", "2028-02-28")).toBe(2);
    expect(daysUntilAnnualFeeDue("2026-03-01", "2026-02-28")).toBe(1);
    // Year boundary Dec 31 -> Jan 1
    expect(daysUntilAnnualFeeDue("2027-01-01", "2026-12-31")).toBe(1);
    // Invalid dates return null
    expect(daysUntilAnnualFeeDue(null, "2026-11-26")).toBeNull();
    expect(daysUntilAnnualFeeDue("2026-02-29", "2026-02-28")).toBeNull();
    expect(daysUntilAnnualFeeDue("2026-11-26", "not-a-date")).toBeNull();
  });

  it("classifies overdue, due today, warning (<=30d), upcoming (31..60d), and later (>60d)", () => {
    expect(classifyAnnualFeeCountdown("2026-11-25", "2026-11-26")).toEqual({
      status: "overdue",
      tone: "urgent",
      daysUntilDue: -1,
    });
    expect(classifyAnnualFeeCountdown("2026-11-26", "2026-11-26")).toEqual({
      status: "today",
      tone: "urgent",
      daysUntilDue: 0,
    });
    expect(classifyAnnualFeeCountdown("2026-12-26", "2026-11-26")).toEqual({
      status: "soon",
      tone: "soon",
      daysUntilDue: 30,
    });
    expect(classifyAnnualFeeCountdown("2026-12-27", "2026-11-26")).toEqual({
      status: "upcoming",
      tone: "info",
      daysUntilDue: 31,
    });
    expect(classifyAnnualFeeCountdown("2027-01-25", "2026-11-26")).toEqual({
      status: "upcoming",
      tone: "info",
      daysUntilDue: 60,
    });
    expect(classifyAnnualFeeCountdown("2027-01-26", "2026-11-26")).toEqual({
      status: "later",
      tone: "normal",
      daysUntilDue: 61,
    });
  });
});

describe("computeAnnualFeeSummary (exact BigInt math)", () => {
  it("sums exact BigInt fees > Number.MAX_SAFE_INTEGER without float precision loss", () => {
    const bigFeeA = "9007199254740993"; // 2^53 + 1
    const bigFeeB = "9007199254740995"; // 2^53 + 3
    const rows: CardRowDto[] = [
      makeCardRow({ id: 1, annual_fee_minor: bigFeeA }, { annual_fee_due_on: "2026-12-10" }),
      makeCardRow({ id: 2, annual_fee_minor: bigFeeB }, { annual_fee_due_on: "2027-03-01" }),
    ];

    const summary = computeAnnualFeeSummary(rows, "USD", 2, "2026-11-26");
    expect(summary.totalMinor).toBe("18014398509481988");
    expect(summary.currency).toBe("USD");
    expect(summary.feeCardCount).toBe(2);
    expect(summary.excludedCurrencyCount).toBe(0);
    expect(summary.dueWithin30Count).toBe(1);
    expect(summary.overdueCount).toBe(0);
  });

  it("excludes closed cards, handles zero/null fees cleanly, and counts overdue + due<=30d", () => {
    const rows: CardRowDto[] = [
      makeCardRow(
        { id: 1, annual_fee_minor: "9500", closed_on: null },
        { annual_fee_due_on: "2026-11-20" }, // overdue (-6d)
      ),
      makeCardRow(
        { id: 2, annual_fee_minor: "55000", closed_on: null },
        { annual_fee_due_on: "2026-12-10" }, // soon (+14d)
      ),
      makeCardRow(
        { id: 3, annual_fee_minor: "0", closed_on: null },
        { annual_fee_due_on: "2026-12-01" }, // zero fee ignored
      ),
      makeCardRow(
        { id: 4, annual_fee_minor: null, closed_on: null },
        { annual_fee_due_on: null },
      ),
      makeCardRow(
        { id: 5, annual_fee_minor: "69500", closed_on: "2026-10-01" }, // closed -> excluded
        { annual_fee_due_on: "2026-11-26" },
      ),
    ];

    const summary = computeAnnualFeeSummary(rows, "USD", 2, "2026-11-26");
    expect(summary.totalMinor).toBe("64500");
    expect(summary.feeCardCount).toBe(2);
    expect(summary.dueWithin30Count).toBe(2);
    expect(summary.overdueCount).toBe(1);
  });

  it("uses sole fee currency for single-currency non-base cards and filters multi-currency to reportingCurrency", () => {
    const singleEur = [
      makeCardRow({ id: 1, currency: "EUR", currency_scale: 2, annual_fee_minor: "12000" }),
      makeCardRow({ id: 2, currency: "EUR", currency_scale: 2, annual_fee_minor: "8000" }),
    ];
    const eurSummary = computeAnnualFeeSummary(singleEur, "USD", 2, "2026-11-26");
    expect(eurSummary.totalMinor).toBe("20000");
    expect(eurSummary.currency).toBe("EUR");
    expect(eurSummary.feeCardCount).toBe(2);
    expect(eurSummary.excludedCurrencyCount).toBe(0);

    const mixed = [
      makeCardRow({ id: 1, currency: "USD", currency_scale: 2, annual_fee_minor: "9500" }),
      makeCardRow({ id: 2, currency: "EUR", currency_scale: 2, annual_fee_minor: "12000" }),
    ];
    const mixedSummary = computeAnnualFeeSummary(mixed, "USD", 2, "2026-11-26");
    expect(mixedSummary.totalMinor).toBe("9500");
    expect(mixedSummary.currency).toBe("USD");
    expect(mixedSummary.feeCardCount).toBe(1);
    expect(mixedSummary.excludedCurrencyCount).toBe(1);
  });
});

describe("Credit Cards Annual Fee KPI chip & renewal countdown pills (Boxes + Spreadsheet)", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-af-today",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          credit_limit_minor: "500000",
          annual_fee_minor: "9500",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-af-soon",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "20000",
          converted_balance_minor: "20000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "55000",
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-af-upcoming",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "5000",
          converted_balance_minor: "5000",
          credit_limit_minor: "300000",
          annual_fee_minor: "25000",
          closed_on: null,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-af-overdue",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "15000",
          converted_balance_minor: "15000",
          credit_limit_minor: "400000",
          annual_fee_minor: "10000",
          closed_on: null,
        }),
        makeQaRow({
          id: 5,
          name: "qa-verify-af-far",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          credit_limit_minor: "200000",
          annual_fee_minor: "4900",
          closed_on: null,
        }),
      ],
    });

    await backend.client.setCardExtras({
      account_id: 1,
      annual_fee_due_on: "2026-11-26", // due today
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCardExtras({
      account_id: 2,
      annual_fee_due_on: "2026-12-10", // due in 14d (warning)
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCardExtras({
      account_id: 3,
      annual_fee_due_on: "2027-01-10", // next fee in 45d (info)
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCardExtras({
      account_id: 4,
      annual_fee_due_on: "2026-11-20", // overdue (-6d)
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCardExtras({
      account_id: 5,
      annual_fee_due_on: "2027-05-01", // > 60d -> no pill
      signup_bonus_status: "not_applicable",
    });

    return backend;
  }

  it("renders the Annual fees KPI chip and renewal countdown pills in both Boxes and Spreadsheet modes, honoring maskAmounts", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Total annual fees: 95 + 550 + 250 + 100 + 49 = $1,044.00 across 5 cards; 3 due <= 30d (today, +14d, overdue)
    const kpiCard = screen.getByTestId("cards-kpi-annual-fees");
    expect(kpiCard).toHaveAttribute("data-af-tone", "stale");
    expect(within(kpiCard).getByTestId("cards-kpi-annual-fees-value")).toHaveTextContent("$1,044.00");
    expect(within(kpiCard).getByTestId("cards-kpi-annual-fees-value")).toHaveClass("mono-num");
    expect(within(kpiCard).getByTestId("cards-kpi-annual-fees-count")).toHaveTextContent("5 with fee");
    expect(within(kpiCard).getByTestId("cards-kpi-annual-fees-due")).toHaveTextContent("3 due <= 30d");

    // Boxes view countdown pills
    expect(screen.getByTestId("card-af-countdown-1")).toHaveTextContent("Fee due today");
    expect(screen.getByTestId("card-af-countdown-1")).toHaveAttribute("data-af-tone", "urgent");
    expect(screen.getByTestId("card-af-countdown-2")).toHaveTextContent("Fee due in 14d");
    expect(screen.getByTestId("card-af-countdown-2")).toHaveAttribute("data-af-tone", "soon");
    expect(screen.getByTestId("card-af-countdown-3")).toHaveTextContent("Next fee in 45d");
    expect(screen.getByTestId("card-af-countdown-3")).toHaveAttribute("data-af-tone", "info");
    expect(screen.getByTestId("card-af-countdown-4")).toHaveTextContent("Fee overdue");
    expect(screen.getByTestId("card-af-countdown-4")).toHaveAttribute("data-af-tone", "urgent");
    expect(screen.queryByTestId("card-af-countdown-5")).not.toBeInTheDocument();

    // Privacy mask masks the annual fee KPI total
    expect(screen.getByTestId("cards-kpi-annual-fees-value")).not.toHaveClass("amount-masked");
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(screen.getByTestId("cards-kpi-annual-fees-value")).toHaveClass("amount-masked");

    // Switch to Spreadsheet view: KPI stays visible & masked, compact pills render in AF column
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    await screen.findByTestId("credit-cards-spreadsheet");

    expect(screen.getByTestId("cards-kpi-annual-fees-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("sheet-card-af-countdown-1")).toHaveTextContent("Fee due today");
    expect(screen.getByTestId("sheet-card-af-countdown-2")).toHaveTextContent("Fee due in 14d");
    expect(screen.getByTestId("sheet-card-af-countdown-3")).toHaveTextContent("Next fee in 45d");
    expect(screen.getByTestId("sheet-card-af-countdown-4")).toHaveTextContent("Fee overdue");
    expect(screen.queryByTestId("sheet-card-af-countdown-5")).not.toBeInTheDocument();
  });
});
