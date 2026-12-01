// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  classifyUtilizationTone,
  computeCreditCardsKpiMetrics,
} from "@/components/CreditCardsKpiStrip";
import type { CardRowDto, SignupBonusViewDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeCardRow(overrides: Partial<Parameters<typeof makeQaRow>[0]> = {}): CardRowDto {
  return {
    account: makeQaRow({
      kind: "credit_card",
      bucket: "liability",
      currency: "USD",
      currency_scale: 2,
      ...overrides,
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
  };
}

function makeSub(overrides: Partial<SignupBonusViewDto> = {}): SignupBonusViewDto {
  return {
    id: 1,
    account_id: 1,
    account_name: "qa-verify-card-1",
    account_kind: "credit_card",
    account_currency: "USD",
    title: "qa-verify-bonus",
    status: "active",
    started_on: "2026-10-01",
    window_days: 90,
    deadline_on: "2026-12-30",
    effective_deadline_on: "2026-12-30",
    days_remaining: 34,
    reward_kind: "points",
    reward_points: "75000",
    reward_unit: "points",
    version: 1,
    requirements: [],
    all_requirements_met: false,
    ...overrides,
  };
}

describe("computeCreditCardsKpiMetrics (exact BigInt math)", () => {
  it("sums known balances and limits with exact BigInt math and excludes unknown balances from both debt and utilization", () => {
    const rows: CardRowDto[] = [
      // Known balance $1,840.00 / $10,000.00 limit -> 18.4%
      makeCardRow({
        id: 1,
        name: "qa-verify-card-a",
        balance_minor: "184000",
        converted_balance_minor: "184000",
        credit_limit_minor: "1000000",
      }),
      // Unknown balance (null) with $20,000.00 limit:
      // Must be excluded from Total Debt AND excluded from Aggregate Utilization (never treated as 0!)
      makeCardRow({
        id: 2,
        name: "qa-verify-card-unknown",
        balance_minor: null,
        converted_balance_minor: null,
        credit_limit_minor: "2000000",
      }),
      // Known balance $0.00 with $5,000.00 limit (zero IS known, unlike null!)
      makeCardRow({
        id: 3,
        name: "qa-verify-card-zero",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: "500000",
      }),
    ];

    const subs: SignupBonusViewDto[] = [
      makeSub({ id: 10, account_id: 1, status: "active" }),
      makeSub({ id: 11, account_id: 2, status: "active" }),
      makeSub({ id: 12, account_id: 3, status: "posted" }),
      // Bonus belonging to a non-visible card must not be counted.
      makeSub({ id: 13, account_id: 999, status: "active" }),
    ];

    const metrics = computeCreditCardsKpiMetrics(rows, subs, "USD");

    expect(metrics.totalDebtMinor).toBe("184000");
    expect(metrics.debtCount).toBe(2);
    expect(metrics.debtExcludedCount).toBe(1);

    expect(metrics.totalLimitMinor).toBe("3500000");
    expect(metrics.limitCount).toBe(3);
    expect(metrics.limitExcludedCount).toBe(0);

    // Utilization uses only cards 1 & 3 (both have known balance & positive limit):
    // 184000 / 1500000 = 0.122666... -> 1227 bps (12.3%) -> "info" (10-30%)
    expect(metrics.utilDebtMinor).toBe("184000");
    expect(metrics.utilLimitMinor).toBe("1500000");
    expect(metrics.utilBps).toBe(1227n);
    expect(metrics.utilTone).toBe("info");
    expect(metrics.utilCount).toBe(2);
    expect(metrics.utilExcludedCount).toBe(1);

    expect(metrics.activeSubCount).toBe(2);
  });

  it("classifies utilization tone thresholds accurately (<10%, 10-30%, 30-70%, >70%, unknown)", () => {
    expect(classifyUtilizationTone(null)).toBe("unknown");
    expect(classifyUtilizationTone(0n)).toBe("fresh");
    expect(classifyUtilizationTone(999n)).toBe("fresh");
    expect(classifyUtilizationTone(1000n)).toBe("info");
    expect(classifyUtilizationTone(3000n)).toBe("info");
    expect(classifyUtilizationTone(3001n)).toBe("aging");
    expect(classifyUtilizationTone(7000n)).toBe("aging");
    expect(classifyUtilizationTone(7001n)).toBe("stale");
  });

  it("handles zero/missing credit limits cleanly without dividing by zero", () => {
    const rows: CardRowDto[] = [
      makeCardRow({
        id: 1,
        balance_minor: "50000",
        converted_balance_minor: "50000",
        credit_limit_minor: null,
      }),
      makeCardRow({
        id: 2,
        balance_minor: "25000",
        converted_balance_minor: "25000",
        credit_limit_minor: "0",
      }),
    ];

    const metrics = computeCreditCardsKpiMetrics(rows, [], "USD");
    expect(metrics.totalDebtMinor).toBe("75000");
    expect(metrics.utilBps).toBeNull();
    expect(metrics.utilTone).toBe("unknown");
    expect(metrics.utilCount).toBe(0);
  });
});

describe("CreditCardsKpiStrip UI integration", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-open-visa",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "184000",
          converted_balance_minor: "184000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-open-unknown",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-closed-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "750000",
          converted_balance_minor: "750000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "0",
          closed_on: "2026-10-20",
        }),
      ],
    });

    await backend.client.createSignupBonus({
      account_id: 1,
      title: "qa-verify-visa-sub",
      status: "active",
      started_on: "2026-10-01",
      window_days: 90,
      reward_kind: "points",
      reward_points: "75000",
      reward_unit: "points",
      requirements: [],
    });

    await backend.client.createSignupBonus({
      account_id: 3,
      title: "qa-verify-closed-sub",
      status: "active",
      started_on: "2026-09-01",
      window_days: 90,
      reward_kind: "cash",
      reward_cash_minor: "30000",
      reward_currency: "USD",
      requirements: [],
    });

    return backend;
  }

  it("renders KPI strip in both Boxes and Spreadsheet modes and updates when switching Open / Closed / All status filters", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Default filter is Open: cards 1 ($1,840 / $10,000) and 2 (unknown / $5,000), 1 active SUB.
    const strip = screen.getByTestId("cards-kpi-strip");
    expect(within(strip).getByTestId("cards-kpi-debt-value")).toHaveTextContent("$1,840.00");
    expect(within(strip).getByTestId("cards-kpi-debt-excluded")).toHaveTextContent("1 excluded");
    expect(within(strip).getByTestId("cards-kpi-limit-value")).toHaveTextContent("$15,000.00");
    // Utilization excludes unknown card 2: 1840 / 10000 = 18.4% (Moderate / info)
    expect(within(strip).getByTestId("cards-kpi-utilization-value")).toHaveTextContent("18.4%");
    expect(within(strip).getByTestId("cards-kpi-utilization")).toHaveAttribute(
      "data-util-tone",
      "info",
    );
    expect(within(strip).getByTestId("cards-kpi-utilization-tone")).toHaveTextContent("Moderate");
    expect(within(strip).getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("1");

    // Switch to Spreadsheet view: KPI strip must stay visible with identical metrics.
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    await screen.findByTestId("credit-cards-spreadsheet");
    expect(screen.getByTestId("cards-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$1,840.00");
    expect(screen.getByTestId("cards-kpi-utilization-value")).toHaveTextContent("18.4%");

    // Switch status filter to Closed: only card 3 ($7,500 / $10,000 = 75.0% High/stale, 1 active SUB).
    await user.click(screen.getByTestId("cards-status-filter-closed"));
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$7,500.00");
    expect(screen.queryByTestId("cards-kpi-debt-excluded")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-limit-value")).toHaveTextContent("$10,000.00");
    expect(screen.getByTestId("cards-kpi-utilization-value")).toHaveTextContent("75.0%");
    expect(screen.getByTestId("cards-kpi-utilization")).toHaveAttribute("data-util-tone", "stale");
    expect(screen.getByTestId("cards-kpi-utilization-tone")).toHaveTextContent("High");
    expect(screen.getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("1");

    // Switch status filter to All: cards 1 + 2 + 3 -> debt $9,340.00 (1 excluded), limit $25,000.00,
    // util across cards 1 & 3 = 9340 / 20000 = 46.7% (Elevated / aging), 2 active SUBs.
    await user.click(screen.getByTestId("cards-status-filter-all"));
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$9,340.00");
    expect(screen.getByTestId("cards-kpi-limit-value")).toHaveTextContent("$25,000.00");
    expect(screen.getByTestId("cards-kpi-utilization-value")).toHaveTextContent("46.7%");
    expect(screen.getByTestId("cards-kpi-utilization")).toHaveAttribute("data-util-tone", "aging");
    expect(screen.getByTestId("cards-kpi-utilization-tone")).toHaveTextContent("Elevated");
    expect(screen.getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("2");
  });

  it("masks monetary KPI values and utilization cleanly when maskAmounts is enabled", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Unmasked initially
    expect(screen.getByTestId("cards-kpi-debt-value")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("cards-kpi-limit-value")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("cards-kpi-utilization-value")).not.toHaveClass("amount-masked");

    // Toggle global privacy mask on via topbar button
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("cards-kpi-limit-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("cards-kpi-utilization-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("cards-kpi-utilization")).toHaveAttribute("data-util-tone", "masked");
    expect(screen.queryByTestId("cards-kpi-utilization-tone")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-active-subs-value")).not.toHaveClass("amount-masked");
  });
});
