// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  HIGH_YIELD_MIN_BPS,
  computeBankYieldFilterCounts,
  filterBankAccounts,
  isBankHighYield,
  isBankPromoActive,
  isBankPromoExpiringSoon,
} from "@/components/BankAccountsFilterBar";
import { CardsCashExtrasScreen } from "@/components/CardsCashExtrasScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  CardsViewDto,
  CashAccountRowDto,
  CashAccountsViewDto,
  FooterDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeCashRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  cashOverrides: Partial<Omit<CashAccountRowDto, "account">> = {},
): CashAccountRowDto {
  return {
    account: makeQaRow({
      kind: "checking",
      bucket: "cash",
      currency: "USD",
      currency_scale: 2,
      ...accountOverrides,
    }),
    has_account_number: false,
    has_member_number: false,
    ...cashOverrides,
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

describe("BankAccountsFilterBar yield & promo pure helpers", () => {
  it("enforces exact integer >= 300 bps threshold for high-yield accounts", () => {
    expect(HIGH_YIELD_MIN_BPS).toBe(300);
    expect(isBankHighYield(makeCashRow({ id: 1 }, { apy_bps: 299 }))).toBe(false);
    expect(isBankHighYield(makeCashRow({ id: 2 }, { apy_bps: 300 }))).toBe(true);
    expect(isBankHighYield(makeCashRow({ id: 3 }, { apy_bps: 450 }))).toBe(true);
    expect(isBankHighYield(makeCashRow({ id: 4 }, { apy_bps: 0 }))).toBe(false);
    expect(isBankHighYield(makeCashRow({ id: 5 }, { apy_bps: null }))).toBe(false);
    expect(isBankHighYield(makeCashRow({ id: 6 }, { apy_bps: undefined }))).toBe(false);
    expect(isBankHighYield(makeCashRow({ id: 7 }, { apy_bps: 300.5 }))).toBe(false);
  });

  it("evaluates active promos using strict UTC civil dates and open-ended promo text", () => {
    const today = "2026-11-26";
    // Ends today (0d remaining) -> active
    expect(
      isBankPromoActive(makeCashRow({ id: 1 }, { promo_ends_on: "2026-11-26" }), today),
    ).toBe(true);
    // Ends in future -> active
    expect(
      isBankPromoActive(makeCashRow({ id: 2 }, { promo_ends_on: "2027-02-01" }), today),
    ).toBe(true);
    // Expired yesterday (-1d) -> inactive even with promo_text
    expect(
      isBankPromoActive(
        makeCashRow({ id: 3 }, { promo_text: "5.00% promo", promo_ends_on: "2026-11-25" }),
        today,
      ),
    ).toBe(false);
    // No end date, non-empty promo_text -> active
    expect(
      isBankPromoActive(makeCashRow({ id: 4 }, { promo_text: "Direct deposit bonus" }), today),
    ).toBe(true);
    // No end date, whitespace-only promo_text -> inactive
    expect(
      isBankPromoActive(makeCashRow({ id: 5 }, { promo_text: "   ", promo_ends_on: null }), today),
    ).toBe(false);
    // Malformed end date -> inactive
    expect(
      isBankPromoActive(makeCashRow({ id: 6 }, { promo_ends_on: "not-a-date" }), today),
    ).toBe(false);
  });

  it("evaluates promo expiring <= 30d strictly across month and leap-year boundaries in UTC", () => {
    // Month boundary: 2026-11-26 + 30d = 2026-12-26 (Nov has 30 days)
    const novToday = "2026-11-26";
    expect(
      isBankPromoExpiringSoon(makeCashRow({ id: 1 }, { promo_ends_on: "2026-11-25" }), novToday),
    ).toBe(false);
    expect(
      isBankPromoExpiringSoon(makeCashRow({ id: 2 }, { promo_ends_on: "2026-11-26" }), novToday),
    ).toBe(true);
    expect(
      isBankPromoExpiringSoon(makeCashRow({ id: 3 }, { promo_ends_on: "2026-12-26" }), novToday),
    ).toBe(true);
    expect(
      isBankPromoExpiringSoon(makeCashRow({ id: 4 }, { promo_ends_on: "2026-12-27" }), novToday),
    ).toBe(false);
    // Open-ended promo without end date is NOT expiring soon
    expect(
      isBankPromoExpiringSoon(
        makeCashRow({ id: 5 }, { promo_text: "Ongoing bonus", promo_ends_on: null }),
        novToday,
      ),
    ).toBe(false);

    // Leap year boundary: 2028 is a leap year (Feb has 29 days), so 2028-02-01 + 30d = 2028-03-02
    expect(
      isBankPromoExpiringSoon(
        makeCashRow({ id: 6 }, { promo_ends_on: "2028-03-02" }),
        "2028-02-01",
      ),
    ).toBe(true);
    expect(
      isBankPromoExpiringSoon(
        makeCashRow({ id: 7 }, { promo_ends_on: "2028-03-03" }),
        "2028-02-01",
      ),
    ).toBe(false);

    // Non-leap year boundary: 2026 Feb has 28 days, so 2026-02-01 + 30d = 2026-03-03
    expect(
      isBankPromoExpiringSoon(
        makeCashRow({ id: 8 }, { promo_ends_on: "2026-03-03" }),
        "2026-02-01",
      ),
    ).toBe(true);
    expect(
      isBankPromoExpiringSoon(
        makeCashRow({ id: 9 }, { promo_ends_on: "2026-03-04" }),
        "2026-02-01",
      ),
    ).toBe(false);

    // Custom windowDays
    expect(
      isBankPromoExpiringSoon(
        makeCashRow({ id: 10 }, { promo_ends_on: "2026-12-03" }),
        novToday,
        7,
      ),
    ).toBe(true);
    expect(
      isBankPromoExpiringSoon(
        makeCashRow({ id: 11 }, { promo_ends_on: "2026-12-04" }),
        novToday,
        7,
      ),
    ).toBe(false);
  });

  it("computes live yield counts and combines kind + yield filters cleanly", () => {
    const today = "2026-11-26";
    const rows: CashAccountRowDto[] = [
      // 1: Checking, 299 bps (not high-yield), promo expiring in 10d
      makeCashRow(
        { id: 1, name: "qa-verify-checking-promo", kind: "checking" },
        { apy_bps: 299, promo_text: "Checking promo", promo_ends_on: "2026-12-06" },
      ),
      // 2: Savings, 300 bps (high-yield boundary), promo expiring in 30d
      makeCashRow(
        { id: 2, name: "qa-verify-savings-expiring", kind: "savings" },
        { apy_bps: 300, promo_text: "Intro APY", promo_ends_on: "2026-12-26" },
      ),
      // 3: Savings, 450 bps (high-yield), promo active > 30d
      makeCashRow(
        { id: 3, name: "qa-verify-savings-long-promo", kind: "savings" },
        { apy_bps: 450, promo_text: "Long promo", promo_ends_on: "2027-02-15" },
      ),
      // 4: Savings, 425 bps (high-yield), expired promo
      makeCashRow(
        { id: 4, name: "qa-verify-savings-expired", kind: "savings" },
        { apy_bps: 425, promo_text: "Old promo", promo_ends_on: "2026-11-20" },
      ),
      // 5: Gift card, no APY, no promo
      makeCashRow({ id: 5, name: "qa-verify-gift", kind: "gift_card" }, { apy_bps: null }),
    ];

    expect(computeBankYieldFilterCounts(rows, today)).toEqual({
      all: 5,
      highYield: 3,
      promoActive: 3,
      promoExpiring: 2,
    });

    expect(filterBankAccounts(rows, "all", "all", today).map((r) => r.account.id)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(filterBankAccounts(rows, "all", "high-yield", today).map((r) => r.account.id)).toEqual([
      2, 3, 4,
    ]);
    expect(
      filterBankAccounts(rows, "all", "promo-active", today).map((r) => r.account.id),
    ).toEqual([1, 2, 3]);
    expect(
      filterBankAccounts(rows, "all", "promo-expiring", today).map((r) => r.account.id),
    ).toEqual([1, 2]);
    // Combined Kind + Yield
    expect(
      filterBankAccounts(rows, "savings", "promo-expiring", today).map((r) => r.account.id),
    ).toEqual([2]);
    expect(
      filterBankAccounts(rows, "checking", "high-yield", today).map((r) => r.account.id),
    ).toEqual([]);
  });
});

describe("BankAccountsFilterBar yield & promo UI integration (Boxes + Spreadsheet + KPI strip + lockEpoch)", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 10,
          name: "qa-verify-checking-promo",
          kind: "checking",
          bucket: "cash",
          balance_minor: "300000", // $3,000.00
          converted_balance_minor: "300000",
        }),
        makeQaRow({
          id: 11,
          name: "qa-verify-hysa-expiring",
          kind: "savings",
          bucket: "cash",
          balance_minor: "1200000", // $12,000.00
          converted_balance_minor: "1200000",
        }),
        makeQaRow({
          id: 12,
          name: "qa-verify-hysa-long-promo",
          kind: "savings",
          bucket: "cash",
          balance_minor: "800000", // $8,000.00
          converted_balance_minor: "800000",
        }),
        makeQaRow({
          id: 13,
          name: "qa-verify-store-gift",
          kind: "gift_card",
          bucket: "cash",
          balance_minor: "7500", // $75.00
          converted_balance_minor: "7500",
        }),
      ],
    });

    await backend.client.setCashAccountExtras({
      account_id: 10,
      apy_bps: 200,
      promo_text: "Checking intro bonus",
      promo_ends_on: "2026-12-10", // +14d (active + expiring)
    });
    await backend.client.setCashAccountExtras({
      account_id: 11,
      apy_bps: 475,
      promo_text: "HYSA teaser APY",
      promo_ends_on: "2026-12-26", // +30d (high-yield + active + expiring)
    });
    await backend.client.setCashAccountExtras({
      account_id: 12,
      apy_bps: 425,
      promo_text: "Long-term promo",
      promo_ends_on: "2027-02-01", // +67d (high-yield + active, NOT expiring)
    });

    return backend;
  }

  it("filters both Boxes and Spreadsheet views + KPI strip with combined Kind + Yield pills and Clear filters", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    // Verify live yield pill counts
    expect(screen.getByTestId("bank-yield-filter-all-count")).toHaveTextContent("4");
    expect(screen.getByTestId("bank-yield-filter-high-yield-count")).toHaveTextContent("2");
    expect(screen.getByTestId("bank-yield-filter-promo-active-count")).toHaveTextContent("3");
    expect(screen.getByTestId("bank-yield-filter-promo-expiring-count")).toHaveTextContent("2");

    // 1. Click High-yield (>= 3%) in Boxes view -> accounts 11 & 12 ($20,000.00)
    await user.click(screen.getByTestId("bank-yield-filter-high-yield"));
    expect(screen.queryByTestId("cash-row-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("cash-row-12")).toBeInTheDocument();
    expect(screen.queryByTestId("cash-row-13")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$20,000.00");
    expect(screen.getByTestId("bank-kpi-top-apy-value")).toHaveTextContent("4.75%");
    expect(screen.getByTestId("bank-filter-showing-count")).toHaveTextContent("Showing 2 of 4");

    // 2. Combine Kind = Savings + Yield = Promo expiring <= 30d -> only account 11 ($12,000.00)
    await user.click(screen.getByTestId("bank-kind-filter-savings"));
    await user.click(screen.getByTestId("bank-yield-filter-promo-expiring"));
    expect(screen.queryByTestId("cash-row-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-11")).toBeInTheDocument();
    expect(screen.queryByTestId("cash-row-12")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cash-row-13")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$12,000.00");

    // 3. Switch to Spreadsheet view -> same single intersection row (11) + KPI strip sync
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    await screen.findByTestId("bank-accounts-spreadsheet");
    expect(screen.queryByTestId("bank-sheet-row-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-11")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-sheet-row-12")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bank-sheet-row-13")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$12,000.00");

    // 4. Select Gift card + Promo expiring <= 30d -> 0 matches -> EmptyState Clear filters resets BOTH
    await user.click(screen.getByTestId("bank-kind-filter-gift_card"));
    expect(screen.getByTestId("bank-filter-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-accounts-spreadsheet")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("-");

    await user.click(screen.getByTestId("bank-filter-empty-clear"));
    expect(screen.queryByTestId("bank-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-12")).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-13")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$23,075.00");
    expect(
      within(screen.getByTestId("bank-kind-filter")).getByTestId("bank-kind-filter-all"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByTestId("bank-yield-filter")).getByTestId("bank-yield-filter-all"),
    ).toHaveAttribute("aria-pressed", "true");

    // 5. Filter by Promo active in Spreadsheet + use filter bar Clear filters button
    await user.click(screen.getByTestId("bank-yield-filter-promo-active"));
    expect(screen.getByTestId("bank-sheet-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-12")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-sheet-row-13")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("bank-clear-filters"));
    expect(screen.getByTestId("bank-sheet-row-13")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-clear-filters")).not.toBeInTheDocument();
  });

  it("resets BOTH kind and yield filters synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const cardsView: CardsViewDto = { rows: [], footer: EMPTY_FOOTER, snapshot: null };
    const cashView: CashAccountsViewDto = {
      rows: [
        makeCashRow(
          {
            id: 301,
            name: "qa-verify-checking-std",
            kind: "checking",
            balance_minor: "100000",
            converted_balance_minor: "100000",
          },
          { apy_bps: 50 },
        ),
        makeCashRow(
          {
            id: 302,
            name: "qa-verify-savings-promo",
            kind: "savings",
            balance_minor: "500000",
            converted_balance_minor: "500000",
          },
          { apy_bps: 450, promo_ends_on: "2026-12-10" },
        ),
      ],
      footer: EMPTY_FOOTER,
      snapshot: null,
    };

    const renderScreen = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <CardsCashExtrasScreen
              client={backend.client}
              mode="cash"
              cardsView={cardsView}
              cashView={cashView}
              allAccounts={cashView.rows.map((r) => r.account)}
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

    await user.click(screen.getByTestId("bank-kind-filter-savings"));
    await user.click(screen.getByTestId("bank-yield-filter-promo-expiring"));
    expect(screen.queryByTestId("cash-row-301")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-302")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kind-filter-savings")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("bank-yield-filter-promo-expiring")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Advance lockEpoch -> BOTH kind and yield filters reset synchronously on the very next render
    rerender(renderScreen(2));
    expect(screen.getByTestId("bank-kind-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("bank-yield-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("cash-row-301")).toBeInTheDocument();
    expect(screen.getByTestId("cash-row-302")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-clear-filters")).not.toBeInTheDocument();
  });
});
