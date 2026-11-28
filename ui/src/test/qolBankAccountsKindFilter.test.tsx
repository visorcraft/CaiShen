// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  computeBankKindFilterCounts,
  filterBankAccountsByKind,
  normalizeBankAccountKind,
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

describe("BankAccountsFilterBar pure helpers", () => {
  it("normalizes supported bank/cash account kinds and rejects unknown kinds", () => {
    expect(normalizeBankAccountKind("checking")).toBe("checking");
    expect(normalizeBankAccountKind("  SAVINGS ")).toBe("savings");
    expect(normalizeBankAccountKind("Gift_Card")).toBe("gift_card");
    expect(normalizeBankAccountKind("cash")).toBe("cash");
    expect(normalizeBankAccountKind("credit_card")).toBeNull();
    expect(normalizeBankAccountKind("")).toBeNull();
    expect(normalizeBankAccountKind(null)).toBeNull();
  });

  it("computes live counts and filters across all Bank Accounts kinds with zero IPC calls", () => {
    const rows: CashAccountRowDto[] = [
      makeCashRow({ id: 1, name: "qa-verify-checking-1", kind: "checking", balance_minor: "250000" }),
      makeCashRow({ id: 2, name: "qa-verify-checking-2", kind: "checking", balance_minor: "150000" }),
      makeCashRow({ id: 3, name: "qa-verify-savings-1", kind: "savings", balance_minor: "1000000" }),
      makeCashRow({ id: 4, name: "qa-verify-gift-1", kind: "gift_card", balance_minor: "5000" }),
      makeCashRow({ id: 5, name: "qa-verify-cash-1", kind: "cash", balance_minor: "20000" }),
    ];

    expect(computeBankKindFilterCounts(rows)).toEqual({
      all: 5,
      checking: 2,
      savings: 1,
      gift_card: 1,
      cash: 1,
    });

    expect(filterBankAccountsByKind(rows, "all").map((r) => r.account.id)).toEqual([1, 2, 3, 4, 5]);
    expect(filterBankAccountsByKind(rows, "checking").map((r) => r.account.id)).toEqual([1, 2]);
    expect(filterBankAccountsByKind(rows, "savings").map((r) => r.account.id)).toEqual([3]);
    expect(filterBankAccountsByKind(rows, "gift_card").map((r) => r.account.id)).toEqual([4]);
    expect(filterBankAccountsByKind(rows, "cash").map((r) => r.account.id)).toEqual([5]);
  });
});

describe("BankAccountsFilterBar UI integration (Boxes + Spreadsheet + KPI strip + lockEpoch)", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 10,
          name: "qa-verify-main-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "300000", // $3,000.00
          converted_balance_minor: "300000",
        }),
        makeQaRow({
          id: 11,
          name: "qa-verify-hy-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "1200000", // $12,000.00
          converted_balance_minor: "1200000",
        }),
        makeQaRow({
          id: 12,
          name: "qa-verify-store-gift",
          kind: "gift_card",
          bucket: "cash",
          balance_minor: "7500", // $75.00
          converted_balance_minor: "7500",
        }),
      ],
    });

    await backend.client.setCashAccountExtras({
      account_id: 11,
      apy_bps: 450,
    });

    return backend;
  }

  it("filters both Boxes and Spreadsheet views + KPI strip with live counts and Clear filters recovery", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    // Live counts on kind pills (checking=1, savings=1, gift_card=1, cash=0)
    expect(screen.getByTestId("bank-kind-filter-all-count")).toHaveTextContent("3");
    expect(screen.getByTestId("bank-kind-filter-checking-count")).toHaveTextContent("1");
    expect(screen.getByTestId("bank-kind-filter-savings-count")).toHaveTextContent("1");
    expect(screen.getByTestId("bank-kind-filter-gift_card-count")).toHaveTextContent("1");
    expect(screen.getByTestId("bank-kind-filter-cash-count")).toHaveTextContent("0");

    // 1. Filter to Savings in Boxes view -> only account 11 visible + KPI strip syncs
    await user.click(screen.getByTestId("bank-kind-filter-savings"));
    expect(screen.queryByTestId("cash-row-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-11")).toBeInTheDocument();
    expect(screen.queryByTestId("cash-row-12")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$12,000.00");
    expect(screen.getByTestId("bank-kpi-savings-value")).toHaveTextContent("$12,000.00");
    expect(screen.getByTestId("bank-kpi-checking-value")).toHaveTextContent("-");
    expect(screen.getByTestId("bank-kpi-top-apy-value")).toHaveTextContent("4.5%");

    // 2. Switch to Spreadsheet view -> same filtered account 11 + same KPI strip
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    await screen.findByTestId("bank-accounts-spreadsheet");
    expect(screen.queryByTestId("bank-sheet-row-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-11")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-sheet-row-12")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$12,000.00");

    // 3. Select Cash (0 matches) -> empty filter match state with 1-click Clear filters
    await user.click(screen.getByTestId("bank-kind-filter-cash"));
    expect(screen.getByTestId("bank-filter-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-accounts-spreadsheet")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("-");

    await user.click(screen.getByTestId("bank-filter-empty-clear"));
    expect(screen.queryByTestId("bank-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-12")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$15,075.00");

    // 4. Filter to Gift card in Spreadsheet + use filter bar Clear filters button
    await user.click(screen.getByTestId("bank-kind-filter-gift_card"));
    expect(screen.queryByTestId("bank-sheet-row-10")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bank-sheet-row-11")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-row-12")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$75.00");
    expect(screen.getByTestId("bank-kpi-gift-cash-value")).toHaveTextContent("$75.00");

    await user.click(screen.getByTestId("bank-clear-filters"));
    expect(screen.getByTestId("bank-sheet-row-10")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("bank-kind-filter")).getByTestId("bank-kind-filter-all"),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("resets kind filter pill synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const cardsView: CardsViewDto = { rows: [], footer: EMPTY_FOOTER, snapshot: null };
    const cashView: CashAccountsViewDto = {
      rows: [
        makeCashRow({
          id: 201,
          name: "qa-verify-checking",
          kind: "checking",
          balance_minor: "100000",
          converted_balance_minor: "100000",
        }),
        makeCashRow({
          id: 202,
          name: "qa-verify-savings",
          kind: "savings",
          balance_minor: "500000",
          converted_balance_minor: "500000",
        }),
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

    await user.click(screen.getByTestId("bank-kind-filter-checking"));
    expect(screen.getByTestId("cash-row-201")).toBeInTheDocument();
    expect(screen.queryByTestId("cash-row-202")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kind-filter-checking")).toHaveAttribute("aria-pressed", "true");

    // Advance lockEpoch -> resets synchronously on the very next render
    rerender(renderScreen(2));
    expect(screen.getByTestId("bank-kind-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("cash-row-201")).toBeInTheDocument();
    expect(screen.getByTestId("cash-row-202")).toBeInTheDocument();
    expect(screen.queryByTestId("bank-clear-filters")).not.toBeInTheDocument();
  });
});
