// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  computeAccountEstimatedAnnualInterestMinor,
  computeBankEstimatedInterestSummary,
  computeEstimatedAnnualInterestMinor,
} from "@/components/BankAccountsKpiStrip";
import type { CashAccountRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeCashRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  extrasOverrides: Partial<Omit<CashAccountRowDto, "account">> = {},
): CashAccountRowDto {
  return {
    account: makeQaRow({
      kind: "savings",
      bucket: "cash",
      currency: "USD",
      currency_scale: 2,
      closed_on: null,
      ...accountOverrides,
    }),
    apy_bps: null,
    has_account_number: false,
    has_member_number: false,
    ...extrasOverrides,
  };
}

describe("computeEstimatedAnnualInterestMinor (exact BigInt math)", () => {
  it("computes exact half-away-from-zero rounding at exact boundaries", () => {
    // $12,500.00 @ 4.50% = $562.50 exact
    expect(computeEstimatedAnnualInterestMinor(1250000n, 450)).toBe(56250n);

    // 100 * 50 / 10000 = 0.5 -> rounds UP to 1n
    expect(computeEstimatedAnnualInterestMinor(100n, 50)).toBe(1n);
    // 100 * 49 / 10000 = 0.49 -> rounds DOWN to 0n
    expect(computeEstimatedAnnualInterestMinor(100n, 49)).toBe(0n);
    // 300 * 50 / 10000 = 1.5 -> half-away-from-zero rounds UP to 2n
    expect(computeEstimatedAnnualInterestMinor(300n, 50)).toBe(2n);
    // 500 * 50 / 10000 = 2.5 -> half-away-from-zero rounds UP to 3n
    expect(computeEstimatedAnnualInterestMinor(500n, 50)).toBe(3n);
  });

  it("returns 0n for zero/negative balances or invalid/non-positive APY", () => {
    expect(computeEstimatedAnnualInterestMinor(0n, 450)).toBe(0n);
    expect(computeEstimatedAnnualInterestMinor(-100000n, 450)).toBe(0n);
    expect(computeEstimatedAnnualInterestMinor(100000n, 0)).toBe(0n);
    expect(computeEstimatedAnnualInterestMinor(100000n, -250)).toBe(0n);
    expect(computeEstimatedAnnualInterestMinor(100000n, 300.5)).toBe(0n);
    expect(computeEstimatedAnnualInterestMinor(100000n, Number.NaN)).toBe(0n);
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const beyondMaxSafe = 9007199254740993n; // 2^53 + 1
    // (9007199254740993 * 500 + 5000) / 10000 = 450359962737050
    expect(computeEstimatedAnnualInterestMinor(beyondMaxSafe, 500)).toBe(450359962737050n);
  });
});

describe("computeBankEstimatedInterestSummary", () => {
  const today = "2026-11-26";

  it("sums open earning accounts, converts FX, skips missing FX / unknown / closed / non-positive balances, and handles active vs expired promos", () => {
    const rows: CashAccountRowDto[] = [
      // Open HYSA with active promo: $12,500.00 @ 4.50% -> $562.50 (56250n)
      makeCashRow(
        {
          id: 1,
          name: "qa-verify-hysa-promo-active",
          balance_minor: "1250000",
          converted_balance_minor: "1250000",
        },
        { apy_bps: 450, promo_ends_on: "2026-12-31", promo_text: "Active promo" },
      ),
      // Open checking with expired promo: $3,200.00 @ 0.10% -> $3.20 (320n)
      makeCashRow(
        {
          id: 2,
          name: "qa-verify-checking-promo-expired",
          kind: "checking",
          balance_minor: "320000",
          converted_balance_minor: "320000",
        },
        { apy_bps: 10, promo_ends_on: "2026-11-20", promo_text: "Expired promo" },
      ),
      // Foreign currency account WITH converted_balance_minor: EUR 10,000 -> USD 11,000 @ 3.00% -> $330.00 (33000n)
      makeCashRow(
        {
          id: 3,
          name: "qa-verify-eur-converted",
          currency: "EUR",
          balance_minor: "1000000",
          converted_balance_minor: "1100000",
        },
        { apy_bps: 300 },
      ),
      // Foreign currency account WITHOUT FX conversion: skipped (excludedCount++)
      makeCashRow(
        {
          id: 4,
          name: "qa-verify-gbp-no-fx",
          currency: "GBP",
          balance_minor: "500000",
          converted_balance_minor: null,
        },
        { apy_bps: 400 },
      ),
      // Closed account with high APY and balance: excluded
      makeCashRow(
        {
          id: 5,
          name: "qa-verify-closed-hysa",
          balance_minor: "5000000",
          converted_balance_minor: "5000000",
          closed_on: "2026-10-15",
        },
        { apy_bps: 525 },
      ),
      // Unknown balance: excluded
      makeCashRow(
        {
          id: 6,
          name: "qa-verify-unknown-bal",
          balance_minor: null,
          converted_balance_minor: null,
        },
        { apy_bps: 425 },
      ),
      // Zero balance: not earning
      makeCashRow(
        {
          id: 7,
          name: "qa-verify-zero-bal",
          balance_minor: "0",
          converted_balance_minor: "0",
        },
        { apy_bps: 450 },
      ),
      // Negative balance: not earning
      makeCashRow(
        {
          id: 8,
          name: "qa-verify-negative-bal",
          balance_minor: "-50000",
          converted_balance_minor: "-50000",
        },
        { apy_bps: 450 },
      ),
      // Positive balance with null APY: not earning
      makeCashRow(
        {
          id: 9,
          name: "qa-verify-no-apy",
          balance_minor: "250000",
          converted_balance_minor: "250000",
        },
        { apy_bps: null },
      ),
    ];

    const summary = computeBankEstimatedInterestSummary(rows, "USD", today);

    // 56250 + 320 + 33000 = 89570n ($895.70)
    expect(summary.annualMinor).toBe(89570n);
    // (89570 + 6) / 12 = 89576 / 12 = 7464n ($74.64)
    expect(summary.monthlyMinor).toBe(7464n);
    expect(summary.earningCount).toBe(3);
    expect(summary.excludedCount).toBe(2); // GBP missing FX + unknown balance

    // Closed account helper returns 0n
    expect(computeAccountEstimatedAnnualInterestMinor(rows[4]!, today)).toBe(0n);
    // Native currency for EUR account (1000000 * 300 / 10000 = 30000n)
    expect(computeAccountEstimatedAnnualInterestMinor(rows[2]!, today)).toBe(30000n);
  });

  it("rounds monthlyMinor half-away-from-zero accurately at exact 6/12 boundary", () => {
    // 10000 * 6 / 10000 = 6n annual -> (6 + 6) / 12 = 1n monthly
    const roundUp = computeBankEstimatedInterestSummary(
      [makeCashRow({ id: 1, balance_minor: "10000", converted_balance_minor: "10000" }, { apy_bps: 6 })],
      "USD",
      today,
    );
    expect(roundUp.annualMinor).toBe(6n);
    expect(roundUp.monthlyMinor).toBe(1n);

    // 10000 * 5 / 10000 = 5n annual -> (5 + 6) / 12 = 0n monthly
    const roundDown = computeBankEstimatedInterestSummary(
      [makeCashRow({ id: 1, balance_minor: "10000", converted_balance_minor: "10000" }, { apy_bps: 5 })],
      "USD",
      today,
    );
    expect(roundDown.annualMinor).toBe(5n);
    expect(roundDown.monthlyMinor).toBe(0n);
  });
});

describe("Bank Accounts Estimated Annual Interest UI (KPI strip, Boxes, Spreadsheet, maskAmounts)", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-open-hysa",
          kind: "savings",
          bucket: "cash",
          balance_minor: "1250000", // $12,500.00 @ 4.50% -> $562.50/yr
          converted_balance_minor: "1250000",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-open-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "320000", // $3,200.00 @ 0.10% -> $3.20/yr
          converted_balance_minor: "320000",
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-open-no-apy",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          closed_on: null,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-closed-hysa",
          kind: "savings",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          closed_on: "2026-10-15",
        }),
      ],
    });

    await backend.client.setCashAccountExtras({
      account_id: 1,
      apy_bps: 450,
      promo_ends_on: "2026-12-31",
    });
    await backend.client.setCashAccountExtras({
      account_id: 2,
      apy_bps: 10,
    });
    await backend.client.setCashAccountExtras({
      account_id: 4,
      apy_bps: 525,
    });

    return backend;
  }

  it("renders Est. annual interest in KPI strip, Boxes, and Spreadsheet views and redacts all interest figures when maskAmounts is enabled", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    // Open filter by default:
    // Annual = $562.50 + $3.20 = $565.70 (56570n)
    // Monthly = (56570 + 6) / 12 = 4714n ($47.14)
    const kpiCard = screen.getByTestId("bank-kpi-est-interest");
    expect(within(kpiCard).getByTestId("bank-kpi-est-interest-value")).toHaveTextContent("$565.70");
    expect(within(kpiCard).getByTestId("bank-kpi-est-interest-value")).not.toHaveClass(
      "amount-masked",
    );
    expect(within(kpiCard).getByTestId("bank-kpi-est-interest-monthly")).toHaveTextContent(
      "~$47.14/mo",
    );
    expect(within(kpiCard).getByTestId("bank-kpi-est-interest-earning")).toHaveTextContent(
      "2 earning",
    );

    // Boxes view per-account pills
    expect(screen.getByTestId("cash-est-interest-1")).toHaveTextContent("~$562.50/yr");
    expect(screen.getByTestId("cash-est-interest-2")).toHaveTextContent("~$3.20/yr");
    expect(screen.queryByTestId("cash-est-interest-3")).not.toBeInTheDocument();

    // Switch to All accounts: closed account (id 4) must NOT show an estimated interest pill or add to KPI
    await user.click(screen.getByTestId("cash-status-filter-all"));
    expect(screen.queryByTestId("cash-est-interest-4")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-est-interest-value")).toHaveTextContent("$565.70");

    // Toggle global maskAmounts ON in Boxes view: verify ZERO raw interest figures leak
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    const maskedKpiVal = screen.getByTestId("bank-kpi-est-interest-value");
    const maskedKpiMonthly = screen.getByTestId("bank-kpi-est-interest-monthly");
    const maskedBoxPill1 = screen.getByTestId("cash-est-interest-1");
    const maskedBoxPill2 = screen.getByTestId("cash-est-interest-2");

    expect(maskedKpiVal).toHaveClass("amount-masked");
    expect(maskedKpiVal).toHaveTextContent("••••");
    expect(maskedKpiVal).not.toHaveTextContent("$565.70");

    expect(maskedKpiMonthly).toHaveClass("amount-masked");
    expect(maskedKpiMonthly).toHaveTextContent("••••");
    expect(maskedKpiMonthly).not.toHaveTextContent("$47.14");
    expect(screen.getByTestId("bank-kpi-est-interest-earning")).toHaveTextContent("2 earning");

    expect(maskedBoxPill1).toHaveClass("amount-masked");
    expect(maskedBoxPill1).toHaveTextContent("••••");
    expect(maskedBoxPill1).not.toHaveTextContent("$562.50");

    expect(maskedBoxPill2).toHaveClass("amount-masked");
    expect(maskedBoxPill2).toHaveTextContent("••••");
    expect(maskedBoxPill2).not.toHaveTextContent("$3.20");

    // Switch to Spreadsheet view while masked: verify Spreadsheet pills are also redacted
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    const sheet = await screen.findByTestId("bank-accounts-spreadsheet");

    // Column count stays 13 (Bank Accounts sheet columns, including Routing #)
    expect(sheet.querySelectorAll("thead th")).toHaveLength(13);

    const maskedSheetPill1 = screen.getByTestId("sheet-bank-est-interest-1");
    const maskedSheetPill2 = screen.getByTestId("sheet-bank-est-interest-2");
    expect(maskedSheetPill1).toHaveClass("amount-masked");
    expect(maskedSheetPill1).toHaveTextContent("••••");
    expect(maskedSheetPill1).not.toHaveTextContent("$562.50");
    expect(maskedSheetPill2).toHaveClass("amount-masked");
    expect(maskedSheetPill2).toHaveTextContent("••••");
    expect(maskedSheetPill2).not.toHaveTextContent("$3.20");
    expect(screen.queryByTestId("sheet-bank-est-interest-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sheet-bank-est-interest-4")).not.toBeInTheDocument();

    // Unmask in Spreadsheet view: verify exact interest figures appear cleanly
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(screen.getByTestId("sheet-bank-est-interest-1")).toHaveTextContent("~$562.50/yr");
    expect(screen.getByTestId("sheet-bank-est-interest-1")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("sheet-bank-est-interest-2")).toHaveTextContent("~$3.20/yr");
    expect(screen.getByTestId("bank-kpi-est-interest-value")).toHaveTextContent("$565.70");
  });
});
