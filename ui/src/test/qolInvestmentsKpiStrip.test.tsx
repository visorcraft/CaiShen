// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { computeInvestmentsKpiMetrics } from "@/components/InvestmentsKpiStrip";
import type { InvestmentRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeInvRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  extrasOverrides: Partial<Omit<InvestmentRowDto, "account">> = {},
): InvestmentRowDto {
  return {
    account: makeQaRow({
      kind: "brokerage",
      bucket: "invested",
      currency: "USD",
      currency_scale: 2,
      ...accountOverrides,
    }),
    counterparty_name: null,
    inflow_reason: null,
    inflow_tax_year: null,
    inflow_status: null,
    inflow_received_on: null,
    missing_quote: false,
    ...extrasOverrides,
  };
}

describe("computeInvestmentsKpiMetrics (exact BigInt math)", () => {
  it("sums Brokerage, Crypto, Receivables, and Expected Inflows with exact BigInt math, excludes unknown and missing-quote rows, and computes exact share bps", () => {
    const rows: InvestmentRowDto[] = [
      // Brokerage: $7,250.00 (72.5% of $10,000 positive total)
      makeInvRow({
        id: 1,
        name: "qa-verify-brokerage-1",
        kind: "brokerage",
        balance_minor: "725000",
        converted_balance_minor: "725000",
      }),
      // Brokerage with unknown balance (null): excluded, never treated as 0
      makeInvRow({
        id: 2,
        name: "qa-verify-brokerage-unknown",
        kind: "brokerage",
        balance_minor: null,
        converted_balance_minor: null,
      }),
      // Crypto exchange: $1,200.00
      makeInvRow({
        id: 3,
        name: "qa-verify-crypto-ex",
        kind: "crypto_exchange",
        balance_minor: "120000",
        converted_balance_minor: "120000",
      }),
      // Crypto wallet: $600.00 -> combined Crypto = $1,800.00 (18.0%)
      makeInvRow({
        id: 4,
        name: "qa-verify-crypto-wallet",
        kind: "crypto_wallet",
        balance_minor: "60000",
        converted_balance_minor: "60000",
      }),
      // Crypto wallet with missing quote: excluded via missingQuoteCount
      makeInvRow(
        {
          id: 5,
          name: "qa-verify-crypto-missing-fx",
          kind: "crypto_wallet",
          currency: "QAUNIT",
          currency_scale: 4,
          balance_minor: "50000",
          converted_balance_minor: null,
        },
        { missing_quote: true },
      ),
      // Receivable: $650.00 (6.5%)
      makeInvRow({
        id: 6,
        name: "qa-verify-receivable",
        kind: "receivable",
        balance_minor: "65000",
        converted_balance_minor: "65000",
      }),
      // Expected inflow: $300.00 (3.0%) -> combined Receivables & Inflows = $950.00 (9.5%)
      makeInvRow({
        id: 7,
        name: "qa-verify-inflow",
        kind: "expected_inflow",
        balance_minor: "30000",
        converted_balance_minor: "30000",
      }),
    ];

    const metrics = computeInvestmentsKpiMetrics(rows, "USD", 2);

    // Total = 725000 + 120000 + 60000 + 65000 + 30000 = 1000000 ($10,000.00)
    expect(metrics.totalInvestedMinor).toBe("1000000");
    expect(metrics.positiveTotalMinor).toBe("1000000");
    expect(metrics.totalCount).toBe(5);
    expect(metrics.totalExcludedCount).toBe(2);
    expect(metrics.unknownCount).toBe(1);
    expect(metrics.missingQuoteCount).toBe(1);

    expect(metrics.brokerageMinor).toBe("725000");
    expect(metrics.brokerageCount).toBe(1);
    expect(metrics.brokerageExcludedCount).toBe(1);
    expect(metrics.brokerageShareBps).toBe(7250);

    expect(metrics.cryptoMinor).toBe("180000");
    expect(metrics.cryptoCount).toBe(2);
    expect(metrics.cryptoExcludedCount).toBe(1);
    expect(metrics.cryptoShareBps).toBe(1800);

    expect(metrics.receivablesMinor).toBe("95000");
    expect(metrics.receivablesCount).toBe(2);
    expect(metrics.receivablesExcludedCount).toBe(0);
    expect(metrics.receivablesShareBps).toBe(950);

    expect(metrics.segments).toEqual([
      { key: "brokerage", amountMinor: "725000", shareBps: 7250, count: 1 },
      { key: "crypto", amountMinor: "180000", shareBps: 1800, count: 2 },
      { key: "receivable", amountMinor: "65000", shareBps: 650, count: 1 },
      { key: "inflow", amountMinor: "30000", shareBps: 300, count: 1 },
    ]);
  });

  it("ignores negative balances when computing proportional asset-mix bar segments", () => {
    const rows: InvestmentRowDto[] = [
      makeInvRow({
        id: 1,
        kind: "brokerage",
        balance_minor: "60000",
        converted_balance_minor: "60000",
      }),
      makeInvRow({
        id: 2,
        kind: "brokerage",
        balance_minor: "-10000", // margin debit
        converted_balance_minor: "-10000",
      }),
      makeInvRow({
        id: 3,
        kind: "crypto_exchange",
        balance_minor: "40000",
        converted_balance_minor: "40000",
      }),
    ];

    const metrics = computeInvestmentsKpiMetrics(rows, "USD", 2);

    // Net total includes margin debit: 60000 - 10000 + 40000 = 90000
    expect(metrics.totalInvestedMinor).toBe("90000");
    // Positive total excludes negative balance: 60000 + 40000 = 100000
    expect(metrics.positiveTotalMinor).toBe("100000");
    expect(metrics.brokerageShareBps).toBe(6000);
    expect(metrics.cryptoShareBps).toBe(4000);
    expect(metrics.segments.map((s) => [s.key, s.shareBps])).toEqual([
      ["brokerage", 6000],
      ["crypto", 4000],
    ]);
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const huge = "9007199254740993";
    const rows: InvestmentRowDto[] = [
      makeInvRow({
        id: 1,
        kind: "brokerage",
        balance_minor: huge,
        converted_balance_minor: huge,
      }),
      makeInvRow({
        id: 2,
        kind: "crypto_wallet",
        balance_minor: "2",
        converted_balance_minor: "2",
      }),
    ];

    const metrics = computeInvestmentsKpiMetrics(rows, "USD", 2);
    expect(metrics.totalInvestedMinor).toBe("9007199254740995");
    expect(metrics.brokerageShareBps).toBe(10000);
  });

  it("returns empty segments when no positive balances exist", () => {
    const metrics = computeInvestmentsKpiMetrics(
      [
        makeInvRow({
          id: 1,
          kind: "brokerage",
          balance_minor: null,
          converted_balance_minor: null,
        }),
      ],
      "USD",
      2,
    );
    expect(metrics.totalInvestedMinor).toBeNull();
    expect(metrics.segments).toEqual([]);
  });
});

describe("InvestmentsKpiStrip UI integration", () => {
  function setupBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      currencies: [
        { code: "USD", scale: 2 },
        { code: "QAUNIT", scale: 4 },
      ],
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-open-brokerage",
          kind: "brokerage",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "725000",
          converted_balance_minor: "725000",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-open-crypto",
          kind: "crypto_exchange",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "180000",
          converted_balance_minor: "180000",
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-open-receivable",
          kind: "receivable",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "65000",
          converted_balance_minor: "65000",
          closed_on: null,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-open-inflow",
          kind: "expected_inflow",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "30000",
          converted_balance_minor: "30000",
          closed_on: null,
        }),
        makeQaRow({
          id: 5,
          name: "qa-verify-open-missing-fx",
          kind: "crypto_wallet",
          bucket: "invested",
          currency: "QAUNIT",
          currency_scale: 4,
          balance_minor: "20000",
          converted_balance_minor: null,
          closed_on: null,
        }),
        makeQaRow({
          id: 6,
          name: "qa-verify-closed-brokerage",
          kind: "brokerage",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "500000",
          converted_balance_minor: "500000",
          closed_on: "2026-10-15",
        }),
      ],
    });
  }

  it("renders KPI strip and stacked asset-mix bar in both Boxes and Spreadsheet modes and responds to status filter", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    await screen.findByTestId("investments-screen");

    // Default Open filter: $10,000.00 total, 1 excluded (missing quote QAUNIT)
    const strip = screen.getByTestId("inv-kpi-strip");
    expect(within(strip).getByTestId("inv-kpi-total-value")).toHaveTextContent("$10,000.00");
    expect(within(strip).getByTestId("inv-kpi-total-excluded")).toHaveTextContent("1 excluded");
    expect(within(strip).getByTestId("inv-kpi-brokerage-value")).toHaveTextContent("$7,250.00");
    expect(within(strip).getByTestId("inv-kpi-brokerage-share")).toHaveTextContent("72.5%");
    expect(within(strip).getByTestId("inv-kpi-crypto-value")).toHaveTextContent("$1,800.00");
    expect(within(strip).getByTestId("inv-kpi-crypto-share")).toHaveTextContent("18.0%");
    expect(within(strip).getByTestId("inv-kpi-crypto-excluded")).toHaveTextContent("1 excluded");
    expect(within(strip).getByTestId("inv-kpi-receivables-value")).toHaveTextContent("$950.00");
    expect(within(strip).getByTestId("inv-kpi-receivables-share")).toHaveTextContent("9.5%");

    // Stacked asset-mix bar renders proportional segments + legend
    const mixBar = screen.getByTestId("inv-mix-bar");
    expect(mixBar).toHaveAttribute("data-masked", "false");
    expect(within(mixBar).getByTestId("inv-mix-seg-brokerage")).toHaveStyle({ width: "72.50%" });
    expect(within(mixBar).getByTestId("inv-mix-seg-crypto")).toHaveStyle({ width: "18.00%" });
    expect(within(mixBar).getByTestId("inv-mix-seg-receivable")).toHaveStyle({ width: "6.50%" });
    expect(within(mixBar).getByTestId("inv-mix-seg-inflow")).toHaveStyle({ width: "3.00%" });
    expect(within(mixBar).getByTestId("inv-mix-legend-pct-brokerage")).toHaveTextContent("72.5%");
    expect(within(mixBar).getByTestId("inv-mix-legend-pct-crypto")).toHaveTextContent("18.0%");
    expect(within(mixBar).getByTestId("inv-mix-legend-pct-receivable")).toHaveTextContent("6.5%");
    expect(within(mixBar).getByTestId("inv-mix-legend-pct-inflow")).toHaveTextContent("3.0%");

    // Switch to Spreadsheet view: KPI strip + mix bar stay visible
    await user.click(screen.getByTestId("investments-view-mode-spreadsheet"));
    await screen.findByTestId("investments-spreadsheet");
    expect(screen.getByTestId("inv-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("inv-mix-bar")).toBeInTheDocument();
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$10,000.00");

    // Switch status filter to Closed: only closed brokerage ($5,000.00, 100.0%)
    await user.click(screen.getByTestId("investments-status-filter-closed"));
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$5,000.00");
    expect(screen.queryByTestId("inv-kpi-total-excluded")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-kpi-brokerage-value")).toHaveTextContent("$5,000.00");
    expect(screen.getByTestId("inv-kpi-brokerage-share")).toHaveTextContent("100.0%");
    expect(screen.getByTestId("inv-kpi-crypto-value")).toHaveTextContent("-");
    expect(screen.getByTestId("inv-mix-seg-brokerage")).toHaveStyle({ width: "100.00%" });
    expect(screen.queryByTestId("inv-mix-seg-crypto")).not.toBeInTheDocument();

    // Switch status filter to All: $15,000.00 total
    await user.click(screen.getByTestId("investments-status-filter-all"));
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$15,000.00");
    expect(screen.getByTestId("inv-kpi-total-excluded")).toHaveTextContent("1 excluded");
  });

  it("masks monetary values, percentages, and neutralizes stacked asset-mix bar widths when maskAmounts is enabled", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    await screen.findByTestId("investments-screen");

    // Initially unmasked
    expect(screen.getByTestId("inv-kpi-total-value")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-kpi-brokerage-share")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-mix-legend-pct-brokerage")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-mix-seg-brokerage")).toBeInTheDocument();
    expect(screen.queryByTestId("inv-mix-seg-masked")).not.toBeInTheDocument();

    // Enable global privacy mask
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    expect(screen.getByTestId("inv-kpi-total-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-kpi-brokerage-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-kpi-crypto-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-kpi-receivables-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-kpi-brokerage-share")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-kpi-crypto-share")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-kpi-receivables-share")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-mix-legend-pct-brokerage")).toHaveClass("amount-masked");
    expect(screen.getByTestId("inv-mix-legend-pct-crypto")).toHaveClass("amount-masked");

    // Stacked bar proportions are completely neutralized
    expect(screen.getByTestId("inv-mix-bar")).toHaveAttribute("data-masked", "true");
    expect(screen.getByTestId("inv-mix-masked-note")).toBeInTheDocument();
    expect(screen.getByTestId("inv-mix-seg-masked")).toHaveStyle({ width: "100%" });
    expect(screen.queryByTestId("inv-mix-seg-brokerage")).not.toBeInTheDocument();
    expect(screen.queryByTestId("inv-mix-seg-crypto")).not.toBeInTheDocument();
    expect(screen.queryByTestId("inv-mix-seg-receivable")).not.toBeInTheDocument();
    expect(screen.queryByTestId("inv-mix-seg-inflow")).not.toBeInTheDocument();
  });
});
