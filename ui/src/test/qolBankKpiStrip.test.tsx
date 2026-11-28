// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { computeBankAccountsKpiMetrics } from "@/components/BankAccountsKpiStrip";
import type { CashAccountRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeCashRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  extrasOverrides: Partial<Omit<CashAccountRowDto, "account">> = {},
): CashAccountRowDto {
  return {
    account: makeQaRow({
      kind: "checking",
      bucket: "cash",
      currency: "USD",
      currency_scale: 2,
      ...accountOverrides,
    }),
    apy_bps: null,
    has_account_number: false,
    has_member_number: false,
    ...extrasOverrides,
  };
}

describe("computeBankAccountsKpiMetrics (exact BigInt math)", () => {
  it("sums Total Cash, Checking, Savings, and Gift Cards/Cash with exact BigInt math and excludes unknown / missing-FX balances", () => {
    const rows: CashAccountRowDto[] = [
      // Checking: $2,500.50, 0.10% APY
      makeCashRow(
        {
          id: 1,
          name: "qa-verify-checking-1",
          kind: "checking",
          balance_minor: "250050",
          converted_balance_minor: "250050",
        },
        { apy_bps: 10 },
      ),
      // Checking with unknown balance (null): must be excluded, never treated as 0
      makeCashRow({
        id: 2,
        name: "qa-verify-checking-unknown",
        kind: "checking",
        balance_minor: null,
        converted_balance_minor: null,
      }),
      // Savings: $15,000.00, 4.50% APY (highest, high-yield >= 300 bps)
      makeCashRow(
        {
          id: 3,
          name: "qa-verify-hysa",
          kind: "savings",
          balance_minor: "1500000",
          converted_balance_minor: "1500000",
        },
        { apy_bps: 450 },
      ),
      // Savings with $0.00 known balance (zero IS known, unlike null)
      makeCashRow(
        {
          id: 4,
          name: "qa-verify-savings-zero",
          kind: "savings",
          balance_minor: "0",
          converted_balance_minor: "0",
        },
        { apy_bps: 425 },
      ),
      // Gift card: $125.00
      makeCashRow({
        id: 5,
        name: "qa-verify-gift-card",
        kind: "gift_card",
        balance_minor: "12500",
        converted_balance_minor: "12500",
      }),
      // Cash wallet: $75.00
      makeCashRow({
        id: 6,
        name: "qa-verify-cash-wallet",
        kind: "cash",
        balance_minor: "7500",
        converted_balance_minor: "7500",
      }),
      // Foreign currency savings without FX conversion: excluded via otherCurrencyCount
      makeCashRow({
        id: 7,
        name: "qa-verify-eur-savings",
        kind: "savings",
        currency: "EUR",
        balance_minor: "50000",
        converted_balance_minor: null,
      }),
    ];

    const metrics = computeBankAccountsKpiMetrics(rows, "USD", 2);

    // Total: 250050 + 1500000 + 0 + 12500 + 7500 = 1770050 ($17,700.50)
    expect(metrics.totalCashMinor).toBe("1770050");
    expect(metrics.totalCount).toBe(5);
    expect(metrics.totalExcludedCount).toBe(2);
    expect(metrics.unknownCount).toBe(1);
    expect(metrics.otherCurrencyCount).toBe(1);

    expect(metrics.checkingMinor).toBe("250050");
    expect(metrics.checkingCount).toBe(1);
    expect(metrics.checkingExcludedCount).toBe(1);

    expect(metrics.savingsMinor).toBe("1500000");
    expect(metrics.savingsCount).toBe(2);
    expect(metrics.savingsExcludedCount).toBe(1);

    expect(metrics.giftCashMinor).toBe("20000");
    expect(metrics.giftCashCount).toBe(2);
    expect(metrics.giftCashExcludedCount).toBe(0);

    expect(metrics.topApyBps).toBe(450);
    expect(metrics.topApyAccountName).toBe("qa-verify-hysa");
    expect(metrics.topApyHighYield).toBe(true);
  });

  it("handles missing or zero APY and standard APY (< 300 bps) accurately", () => {
    const noApyMetrics = computeBankAccountsKpiMetrics(
      [
        makeCashRow({ id: 1, name: "qa-verify-no-apy", balance_minor: "1000" }, { apy_bps: null }),
        makeCashRow({ id: 2, name: "qa-verify-zero-apy", balance_minor: "2000" }, { apy_bps: 0 }),
      ],
      "USD",
      2,
    );
    expect(noApyMetrics.topApyBps).toBeNull();
    expect(noApyMetrics.topApyAccountName).toBeNull();
    expect(noApyMetrics.topApyHighYield).toBe(false);

    const standardApyMetrics = computeBankAccountsKpiMetrics(
      [
        makeCashRow(
          { id: 3, name: "qa-verify-std-savings", kind: "savings", balance_minor: "50000" },
          { apy_bps: 250 },
        ),
      ],
      "USD",
      2,
    );
    expect(standardApyMetrics.topApyBps).toBe(250);
    expect(standardApyMetrics.topApyAccountName).toBe("qa-verify-std-savings");
    expect(standardApyMetrics.topApyHighYield).toBe(false);
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const huge = "9007199254740993";
    const rows: CashAccountRowDto[] = [
      makeCashRow({
        id: 1,
        kind: "checking",
        balance_minor: huge,
        converted_balance_minor: huge,
      }),
      makeCashRow({
        id: 2,
        kind: "savings",
        balance_minor: "2",
        converted_balance_minor: "2",
      }),
    ];
    const metrics = computeBankAccountsKpiMetrics(rows, "USD", 2);
    expect(metrics.totalCashMinor).toBe("9007199254740995");
  });
});

describe("BankAccountsKpiStrip UI integration", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-open-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "320000",
          converted_balance_minor: "320000",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-open-hysa",
          kind: "savings",
          bucket: "cash",
          balance_minor: "1250000",
          converted_balance_minor: "1250000",
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-open-gift",
          kind: "gift_card",
          bucket: "cash",
          balance_minor: "15000",
          converted_balance_minor: "15000",
          closed_on: null,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-open-unknown",
          kind: "checking",
          bucket: "cash",
          balance_minor: null,
          converted_balance_minor: null,
          closed_on: null,
        }),
        makeQaRow({
          id: 5,
          name: "qa-verify-closed-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          closed_on: "2026-10-15",
        }),
      ],
    });

    await backend.client.setCashAccountExtras({
      account_id: 2,
      apy_bps: 450,
    });
    await backend.client.setCashAccountExtras({
      account_id: 5,
      apy_bps: 525,
    });

    return backend;
  }

  it("renders KPI strip in both Boxes and Spreadsheet modes and updates when switching Open / Closed / All status filters", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    // Default filter is Open:
    // Total = $3,200 + $12,500 + $150 = $15,850.00 (1 excluded unknown checking)
    const strip = screen.getByTestId("bank-kpi-strip");
    expect(within(strip).getByTestId("bank-kpi-total-value")).toHaveTextContent("$15,850.00");
    expect(within(strip).getByTestId("bank-kpi-total-excluded")).toHaveTextContent("1 excluded");
    expect(within(strip).getByTestId("bank-kpi-checking-value")).toHaveTextContent("$3,200.00");
    expect(within(strip).getByTestId("bank-kpi-checking-excluded")).toHaveTextContent("1 excluded");
    expect(within(strip).getByTestId("bank-kpi-savings-value")).toHaveTextContent("$12,500.00");
    expect(within(strip).getByTestId("bank-kpi-gift-cash-value")).toHaveTextContent("$150.00");
    expect(within(strip).getByTestId("bank-kpi-top-apy-value")).toHaveTextContent("4.5%");
    expect(within(strip).getByTestId("bank-kpi-top-apy")).toHaveAttribute("data-high-yield", "true");
    expect(within(strip).getByTestId("bank-kpi-top-apy-badge")).toHaveTextContent("High yield");
    expect(within(strip).getByTestId("bank-kpi-top-apy-sub")).toHaveTextContent(
      "qa-verify-open-hysa",
    );

    // Switch to Spreadsheet view: KPI strip must stay visible with identical metrics.
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    await screen.findByTestId("bank-accounts-spreadsheet");
    expect(screen.getByTestId("bank-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$15,850.00");
    expect(screen.getByTestId("bank-kpi-top-apy-value")).toHaveTextContent("4.5%");

    // Switch status filter to Closed: only account 5 ($5,000 savings, 5.25% APY).
    await user.click(screen.getByTestId("cash-status-filter-closed"));
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$5,000.00");
    expect(screen.queryByTestId("bank-kpi-total-excluded")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-savings-value")).toHaveTextContent("$5,000.00");
    expect(screen.getByTestId("bank-kpi-checking-value")).toHaveTextContent("-");
    expect(screen.getByTestId("bank-kpi-gift-cash-value")).toHaveTextContent("-");
    expect(screen.getByTestId("bank-kpi-top-apy-value")).toHaveTextContent("5.25%");
    expect(screen.getByTestId("bank-kpi-top-apy-sub")).toHaveTextContent(
      "qa-verify-closed-savings",
    );

    // Switch status filter to All: $15,850 + $5,000 = $20,850.00, Savings $17,500.00, top APY 5.25%.
    await user.click(screen.getByTestId("cash-status-filter-all"));
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$20,850.00");
    expect(screen.getByTestId("bank-kpi-total-excluded")).toHaveTextContent("1 excluded");
    expect(screen.getByTestId("bank-kpi-savings-value")).toHaveTextContent("$17,500.00");
    expect(screen.getByTestId("bank-kpi-top-apy-value")).toHaveTextContent("5.25%");
  });

  it("masks monetary KPI values cleanly when maskAmounts is enabled while leaving APY unmasked", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    // Unmasked initially
    expect(screen.getByTestId("bank-kpi-total-value")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-checking-value")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-savings-value")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-gift-cash-value")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-top-apy-value")).not.toHaveClass("amount-masked");

    // Toggle global privacy mask on via topbar button
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    expect(screen.getByTestId("bank-kpi-total-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-checking-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-savings-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-gift-cash-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-top-apy-value")).not.toHaveClass("amount-masked");
  });
});
