// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { CardsCashExtrasScreen } from "@/components/CardsCashExtrasScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeCardNetworkOptions,
  computeCardQuickFilterCounts,
  filterCreditCards,
  hasActiveSignupBonus,
  hasAnnualFee,
  isHighUtilization,
} from "@/components/CreditCardsFilterBar";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CardRowDto, CardsViewDto, CashAccountsViewDto, FooterDto, SignupBonusViewDto } from "@/ipc/types";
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

const EMPTY_FOOTER: FooterDto = {
  visible_total_minor: "0",
  person_share_minor: null,
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
  open_card_balance_total_minor: "0",
};

describe("isHighUtilization (exact BigInt math)", () => {
  it("distinguishes exact 30.00% from 30.01% without floating-point drift", () => {
    // Exact 30%: 30000 / 100000 -> false (must be strictly > 30%)
    expect(isHighUtilization("30000", "100000")).toBe(false);
    // 30.01%: 30010 / 100000 -> true
    expect(isHighUtilization("30010", "100000")).toBe(true);
    // 1 minor unit over 30%: 30001 / 100000 -> true
    expect(isHighUtilization("30001", "100000")).toBe(true);
    // Under 30%: 29999 / 100000 -> false
    expect(isHighUtilization("29999", "100000")).toBe(false);
  });

  it("handles values larger than Number.MAX_SAFE_INTEGER with exact BigInt precision", () => {
    // Limit = 100 * (MAX_SAFE_INTEGER + 2) = 900719925474099300
    // Exact 30% = 30 * (MAX_SAFE_INTEGER + 2) = 270215977642229790
    const hugeLimit = "900719925474099300";
    const exactThirty = "270215977642229790";
    const oneOverThirty = "270215977642229791";

    expect(isHighUtilization(exactThirty, hugeLimit)).toBe(false);
    expect(isHighUtilization(oneOverThirty, hugeLimit)).toBe(true);
  });

  it("returns false for zero/null/negative limits and unknown/zero/negative balances", () => {
    expect(isHighUtilization("50000", null)).toBe(false);
    expect(isHighUtilization("50000", undefined)).toBe(false);
    expect(isHighUtilization("50000", "0")).toBe(false);
    expect(isHighUtilization("50000", "-100000")).toBe(false);

    expect(isHighUtilization(null, "100000")).toBe(false);
    expect(isHighUtilization(undefined, "100000")).toBe(false);
    expect(isHighUtilization("0", "100000")).toBe(false);
    expect(isHighUtilization("-50000", "100000")).toBe(false);
  });
});

describe("CreditCardsFilterBar pure helpers", () => {
  it("computes quick-filter counts, network options, and combined filter results accurately", () => {
    const rows: CardRowDto[] = [
      makeCardRow(
        {
          id: 1,
          name: "qa-verify-visa-high",
          balance_minor: "400000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
        },
        { network: "Visa", signup_bonus_status: "not_applicable" },
      ),
      makeCardRow(
        {
          id: 2,
          name: "qa-verify-amex-sub",
          balance_minor: "300000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "25000",
        },
        { network: "  amex ", signup_bonus_status: "in_progress" },
      ),
      makeCardRow(
        {
          id: 3,
          name: "qa-verify-visa-zero-fee",
          balance_minor: null,
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
        },
        { network: "visa", signup_bonus_status: "in_progress" },
      ),
      makeCardRow(
        {
          id: 4,
          name: "qa-verify-no-network",
          balance_minor: "10000",
          credit_limit_minor: "500000",
          annual_fee_minor: null,
        },
        { network: null },
      ),
    ];

    const subs: SignupBonusViewDto[] = [
      makeSub({ id: 10, account_id: 1, status: "active" }),
      // Card 3 has a modern posted bonus, which overrides legacy "in_progress"
      makeSub({ id: 11, account_id: 3, status: "posted" }),
    ];

    expect(hasAnnualFee("9500")).toBe(true);
    expect(hasAnnualFee("0")).toBe(false);
    expect(hasAnnualFee(null)).toBe(false);

    expect(hasActiveSignupBonus(rows[0]!, subs)).toBe(true);
    expect(hasActiveSignupBonus(rows[1]!, subs)).toBe(true); // legacy fallback
    expect(hasActiveSignupBonus(rows[2]!, subs)).toBe(false); // modern posted overrides legacy
    expect(hasActiveSignupBonus(rows[3]!, subs)).toBe(false);

    const counts = computeCardQuickFilterCounts(rows, subs);
    expect(counts).toEqual({
      all: 4,
      highUtil: 1,
      activeSub: 2,
      hasFee: 2,
    });

    const networks = computeCardNetworkOptions(rows, "en");
    expect(networks).toEqual([
      { key: "amex", label: "amex", count: 1 },
      { key: "visa", label: "Visa", count: 2 },
    ]);

    expect(
      filterCreditCards(rows, subs, { quickFilter: "high-util", networkKey: null }).map(
        (r) => r.account.id,
      ),
    ).toEqual([1]);

    expect(
      filterCreditCards(rows, subs, { quickFilter: "active-sub", networkKey: "amex" }).map(
        (r) => r.account.id,
      ),
    ).toEqual([2]);

    expect(
      filterCreditCards(rows, subs, { quickFilter: "has-fee", networkKey: "visa" }).map(
        (r) => r.account.id,
      ),
    ).toEqual([1]);

    expect(
      filterCreditCards(rows, subs, { quickFilter: "high-util", networkKey: "amex" }),
    ).toEqual([]);
  });
});

describe("CreditCardsFilterBar UI integration (Boxes + Spreadsheet + KPI strip + lockEpoch)", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-visa-high",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "400000", // $4,000 / $10,000 = 40% (>30%)
          converted_balance_minor: "400000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-amex-sub",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "200000", // $2,000 / $10,000 = 20% (<=30%)
          converted_balance_minor: "200000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "25000",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-mc-nofee",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "50000", // $500 / $5,000 = 10%
          converted_balance_minor: "50000",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
        }),
      ],
    });

    await backend.client.setCardExtras({
      account_id: 1,
      network: "Visa",
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCardExtras({
      account_id: 2,
      network: "Amex",
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCardExtras({
      account_id: 3,
      network: "Mastercard",
      signup_bonus_status: "not_applicable",
    });

    await backend.client.createSignupBonus({
      account_id: 2,
      title: "qa-verify-amex-bonus",
      status: "active",
      started_on: "2026-10-01",
      window_days: 90,
      reward_kind: "points",
      reward_points: "90000",
      reward_unit: "points",
      requirements: [],
    });

    return backend;
  }

  it("filters both Boxes and Spreadsheet views + KPI strip with live counts and Clear filters recovery", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Live counts on quick-filter pills and network pills
    expect(screen.getByTestId("cards-quick-filter-all-count")).toHaveTextContent("3");
    expect(screen.getByTestId("cards-quick-filter-high-util-count")).toHaveTextContent("1");
    expect(screen.getByTestId("cards-quick-filter-active-sub-count")).toHaveTextContent("1");
    expect(screen.getByTestId("cards-quick-filter-has-fee-count")).toHaveTextContent("2");
    expect(screen.getByTestId("cards-network-filter-visa-count")).toHaveTextContent("1");
    expect(screen.getByTestId("cards-network-filter-amex-count")).toHaveTextContent("1");
    expect(screen.getByTestId("cards-network-filter-mastercard-count")).toHaveTextContent("1");

    // 1. Click High util (>30%) -> only card 1 visible in Boxes + KPI strip updates to $4,000.00
    await user.click(screen.getByTestId("cards-quick-filter-high-util"));
    expect(screen.getByTestId("card-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("card-row-2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("card-row-3")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$4,000.00");
    expect(screen.getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("0");

    // 2. Switch to Spreadsheet view -> same filtered card 1 + same KPI strip
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    await screen.findByTestId("credit-cards-spreadsheet");
    expect(screen.getByTestId("cc-sheet-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("cc-sheet-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$4,000.00");

    // 3. Combine with Mastercard network -> 0 matches -> empty state with 1-click Clear filters
    await user.click(screen.getByTestId("cards-network-filter-mastercard"));
    expect(screen.getByTestId("cards-filter-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("credit-cards-spreadsheet")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("cards-filter-empty-clear"));
    expect(screen.queryByTestId("cards-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("cc-sheet-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("cc-sheet-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("cc-sheet-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$6,500.00");

    // 4. Click Active SUB in Spreadsheet -> only card 2 visible, KPI active subs = 1
    await user.click(screen.getByTestId("cards-quick-filter-active-sub"));
    expect(screen.queryByTestId("cc-sheet-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("cc-sheet-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("cc-sheet-row-3")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$2,000.00");
    expect(screen.getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("1");

    // 5. Click Has annual fee + filter bar Clear filters button
    await user.click(screen.getByTestId("cards-quick-filter-has-fee"));
    expect(screen.getByTestId("cc-sheet-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("cc-sheet-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("cc-sheet-row-3")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$6,000.00");

    const clearBtn = screen.getByTestId("cards-clear-filters");
    await user.click(clearBtn);
    expect(screen.getByTestId("cc-sheet-row-3")).toBeInTheDocument();
    expect(within(screen.getByTestId("cards-quick-filter")).getByTestId("cards-quick-filter-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("resets quick-filter and network pills synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const cardsView: CardsViewDto = {
      rows: [
        makeCardRow(
          {
            id: 101,
            name: "qa-verify-visa-card",
            balance_minor: "400000",
            converted_balance_minor: "400000",
            credit_limit_minor: "1000000",
            annual_fee_minor: "9500",
          },
          { network: "Visa" },
        ),
        makeCardRow(
          {
            id: 102,
            name: "qa-verify-amex-card",
            balance_minor: "100000",
            converted_balance_minor: "100000",
            credit_limit_minor: "1000000",
            annual_fee_minor: "0",
          },
          { network: "Amex" },
        ),
      ],
      footer: EMPTY_FOOTER,
      snapshot: null,
    };
    const cashView: CashAccountsViewDto = { rows: [], footer: EMPTY_FOOTER, snapshot: null };

    const renderScreen = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <CardsCashExtrasScreen
              client={backend.client}
              mode="cards"
              cardsView={cardsView}
              cashView={cashView}
              allAccounts={cardsView.rows.map((r) => r.account)}
              signupBonuses={[]}
              today="2026-11-26"
              lockEpoch={lockEpoch}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn().mockResolvedValue(undefined)}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderScreen(1));

    // Activate both quick-filter and network pills
    await user.click(screen.getByTestId("cards-quick-filter-high-util"));
    await user.click(screen.getByTestId("cards-network-filter-visa"));
    expect(screen.getByTestId("card-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("card-row-102")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-quick-filter-high-util")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("cards-network-filter-visa")).toHaveAttribute("aria-pressed", "true");

    // Advance lockEpoch -> both pills reset synchronously on the very next render
    rerender(renderScreen(2));
    expect(screen.getByTestId("cards-quick-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("cards-network-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("card-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-102")).toBeInTheDocument();
    expect(screen.queryByTestId("cards-clear-filters")).not.toBeInTheDocument();
  });
});
