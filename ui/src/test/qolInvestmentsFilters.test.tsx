// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  computeInvestmentKindCounts,
  computeInvestmentPersonCounts,
  filterInvestmentAccounts,
  normalizeInvestmentAccountKind,
} from "@/components/InvestmentsFilterBar";
import { InvestmentsQuotesScreen } from "@/components/InvestmentsQuotesScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  FooterDto,
  InvestmentRowDto,
  InvestmentsViewDto,
  PersonDto,
} from "@/ipc/types";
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

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "QA Verify One",
    preferred_name: "qa-verify-alice",
    kind: "adult",
    color: "#3b82f6",
    archived: false,
  },
  {
    id: 2,
    legal_name: "QA Verify Two",
    preferred_name: "qa-verify-bob",
    kind: "adult",
    color: "#10b981",
    archived: false,
  },
  {
    id: 3,
    legal_name: "QA Verify Three",
    preferred_name: "qa-verify-carol",
    kind: "adult",
    color: "#f59e0b",
    archived: false,
  },
];

describe("InvestmentsFilterBar pure helpers", () => {
  it("normalizes all 6 supported Investments AccountKind variants and rejects non-investment kinds", () => {
    expect(normalizeInvestmentAccountKind("brokerage")).toBe("brokerage");
    expect(normalizeInvestmentAccountKind("  CRYPTO_EXCHANGE ")).toBe("crypto_exchange");
    expect(normalizeInvestmentAccountKind("Crypto_Wallet")).toBe("crypto_wallet");
    expect(normalizeInvestmentAccountKind("receivable")).toBe("receivable");
    expect(normalizeInvestmentAccountKind("expected_inflow")).toBe("expected_inflow");
    expect(normalizeInvestmentAccountKind("other_asset")).toBe("other_asset");

    expect(normalizeInvestmentAccountKind("checking")).toBeNull();
    expect(normalizeInvestmentAccountKind("credit_card")).toBeNull();
    expect(normalizeInvestmentAccountKind("")).toBeNull();
    expect(normalizeInvestmentAccountKind(null)).toBeNull();
    expect(normalizeInvestmentAccountKind(undefined)).toBeNull();
  });

  it("computes live kind counts, per-person counts (including joint/additional owners), and combined filters with zero IPC calls", () => {
    const rows: InvestmentRowDto[] = [
      makeInvRow({
        id: 1,
        name: "qa-verify-brokerage-1",
        kind: "brokerage",
        owner_ids: [1],
        owner_names: ["qa-verify-alice"],
        is_joint: false,
      }),
      makeInvRow({
        id: 2,
        name: "qa-verify-crypto-ex-joint",
        kind: "crypto_exchange",
        owner_ids: [1, 2],
        owner_names: ["qa-verify-alice", "qa-verify-bob"],
        is_joint: true,
      }),
      makeInvRow({
        id: 3,
        name: "qa-verify-crypto-wallet-bob",
        kind: "crypto_wallet",
        owner_ids: [2],
        owner_names: ["qa-verify-bob"],
        is_joint: false,
      }),
      makeInvRow({
        id: 4,
        name: "qa-verify-receivable-alice",
        kind: "receivable",
        owner_ids: [1, 1], // duplicate owner_id must be deduplicated
        owner_names: ["qa-verify-alice"],
        is_joint: false,
      }),
      makeInvRow({
        id: 5,
        name: "qa-verify-inflow-joint",
        kind: "expected_inflow",
        owner_ids: [1, 2],
        owner_names: ["qa-verify-alice", "qa-verify-bob"],
        is_joint: true,
      }),
      makeInvRow({
        id: 6,
        name: "qa-verify-other-bob",
        kind: "other_asset",
        owner_ids: [2],
        owner_names: ["qa-verify-bob"],
        is_joint: false,
      }),
    ];

    expect(computeInvestmentKindCounts(rows)).toEqual({
      all: 6,
      brokerage: 1,
      crypto_exchange: 1,
      crypto_wallet: 1,
      receivable: 1,
      expected_inflow: 1,
      other_asset: 1,
    });

    const personCounts = computeInvestmentPersonCounts(rows);
    expect(personCounts.get(1)).toBe(4); // rows 1, 2 (joint), 4 (deduped), 5 (joint)
    expect(personCounts.get(2)).toBe(4); // rows 2 (joint), 3, 5 (joint), 6
    expect(personCounts.get(3)).toBeUndefined();

    // All + no person filter
    expect(filterInvestmentAccounts(rows, null, "all").map((r) => r.account.id)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    // Person filter includes joint/additional owners
    expect(filterInvestmentAccounts(rows, 1, "all").map((r) => r.account.id)).toEqual([1, 2, 4, 5]);
    expect(filterInvestmentAccounts(rows, 2, "all").map((r) => r.account.id)).toEqual([2, 3, 5, 6]);
    expect(filterInvestmentAccounts(rows, 3, "all")).toEqual([]);

    // Kind filter alone
    expect(filterInvestmentAccounts(rows, null, "brokerage").map((r) => r.account.id)).toEqual([1]);
    expect(
      filterInvestmentAccounts(rows, null, "crypto_exchange").map((r) => r.account.id),
    ).toEqual([2]);
    expect(filterInvestmentAccounts(rows, null, "crypto_wallet").map((r) => r.account.id)).toEqual([
      3,
    ]);
    expect(filterInvestmentAccounts(rows, null, "receivable").map((r) => r.account.id)).toEqual([
      4,
    ]);
    expect(
      filterInvestmentAccounts(rows, null, "expected_inflow").map((r) => r.account.id),
    ).toEqual([5]);
    expect(filterInvestmentAccounts(rows, null, "other_asset").map((r) => r.account.id)).toEqual([
      6,
    ]);

    // Combined person + kind filter
    expect(filterInvestmentAccounts(rows, 1, "crypto_exchange").map((r) => r.account.id)).toEqual([
      2,
    ]);
    expect(filterInvestmentAccounts(rows, 1, "crypto_wallet")).toEqual([]);
    expect(filterInvestmentAccounts(rows, 2, "expected_inflow").map((r) => r.account.id)).toEqual([
      5,
    ]);
  });
});

describe("InvestmentsQuotesScreen person + kind filters (Boxes + Spreadsheet + KPI/footer + lockEpoch)", () => {
  function setupBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 101,
          name: "qa-verify-brokerage-alice",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "500000", // $5,000.00
          converted_balance_minor: "500000",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
          primary_owner_color: "#3b82f6",
          is_joint: false,
        }),
        makeQaRow({
          id: 102,
          name: "qa-verify-crypto-joint",
          kind: "crypto_exchange",
          bucket: "invested",
          balance_minor: "200000", // $2,000.00
          converted_balance_minor: "200000",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-alice", "qa-verify-bob"],
          primary_owner_color: "#3b82f6",
          is_joint: true,
        }),
        makeQaRow({
          id: 103,
          name: "qa-verify-receivable-bob",
          kind: "receivable",
          bucket: "invested",
          balance_minor: "100000", // $1,000.00
          converted_balance_minor: "100000",
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
          primary_owner_color: "#10b981",
          is_joint: false,
        }),
      ],
    });
  }

  it("filters both Boxes and Spreadsheet views with zero extra IPC calls, syncs KPI/footer, and recovers via Clear filters", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    await screen.findByTestId("investments-screen");

    // Verify live zero-IPC person chip counts (Everyone=3, Alice=2 incl. joint, Bob=2 incl. joint, Carol=0)
    const personBar = screen.getByTestId("investments-person-filter");
    expect(within(personBar).getByTestId("person-chip-count-all")).toHaveTextContent("3");
    expect(within(personBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(personBar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(within(personBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");

    // Verify live zero-IPC kind pill counts
    expect(screen.getByTestId("inv-kind-filter-all-count")).toHaveTextContent("3");
    expect(screen.getByTestId("inv-kind-filter-brokerage-count")).toHaveTextContent("1");
    expect(screen.getByTestId("inv-kind-filter-crypto_exchange-count")).toHaveTextContent("1");
    expect(screen.getByTestId("inv-kind-filter-crypto_wallet-count")).toHaveTextContent("0");
    expect(screen.getByTestId("inv-kind-filter-receivable-count")).toHaveTextContent("1");
    expect(screen.getByTestId("inv-kind-filter-expected_inflow-count")).toHaveTextContent("0");
    expect(screen.getByTestId("inv-kind-filter-other_asset-count")).toHaveTextContent("0");

    // Record IPC call count before client-side filter interactions
    const callsBefore = backend.calls.length;

    // 1. Filter by person Bob -> sees joint crypto (102) + receivable (103) = $3,000.00
    await user.click(within(personBar).getByRole("button", { name: /qa-verify-bob/i }));
    expect(screen.queryByTestId("inv-row-101")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("inv-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$3,000.00");
    expect(screen.getByTestId("inv-kpi-brokerage-value")).toHaveTextContent("-");
    expect(screen.getByTestId("inv-kpi-crypto-value")).toHaveTextContent("$2,000.00");
    expect(screen.getByTestId("inv-kpi-receivables-value")).toHaveTextContent("$1,000.00");
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$3,000.00");
    // Kind counts update dynamically for Bob's visible rows
    expect(screen.getByTestId("inv-kind-filter-all-count")).toHaveTextContent("2");
    expect(screen.getByTestId("inv-kind-filter-brokerage-count")).toHaveTextContent("0");
    expect(screen.getByTestId("inv-kind-filter-crypto_exchange-count")).toHaveTextContent("1");
    expect(screen.getByTestId("inv-kind-filter-receivable-count")).toHaveTextContent("1");

    // 2. Combine with kind filter (Receivable) -> only 103 ($1,000.00)
    await user.click(screen.getByTestId("inv-kind-filter-receivable"));
    expect(screen.queryByTestId("inv-row-101")).not.toBeInTheDocument();
    expect(screen.queryByTestId("inv-row-102")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$1,000.00");
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$1,000.00");

    // 3. Switch to Spreadsheet view -> same filtered row 103 + synced KPI & sheet totals
    await user.click(screen.getByTestId("investments-view-mode-spreadsheet"));
    await screen.findByTestId("investments-spreadsheet");
    expect(screen.queryByTestId("inv-sheet-row-101")).not.toBeInTheDocument();
    expect(screen.queryByTestId("inv-sheet-row-102")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-sheet-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("inv-sheet-totals")).toHaveTextContent("$1,000.00");
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$1,000.00");
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$1,000.00");

    // 4. Filter to Crypto wallet (0 matches) -> empty filter match state with 1-click Clear filters
    await user.click(screen.getByTestId("inv-kind-filter-crypto_wallet"));
    expect(screen.getByTestId("inv-filter-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("investments-spreadsheet")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("-");
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$0.00");

    await user.click(screen.getByTestId("inv-filter-empty-clear"));
    expect(screen.queryByTestId("inv-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("inv-sheet-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("inv-sheet-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$8,000.00");
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$8,000.00");

    // 5. Person with 0 accounts (Carol) -> empty filter match state + 1-click Clear filters
    await user.click(within(personBar).getByRole("button", { name: /qa-verify-carol/i }));
    expect(screen.getByTestId("inv-filter-empty")).toBeInTheDocument();
    expect(screen.getByTestId("inv-filter-empty")).toHaveTextContent(/qa-verify-carol/i);
    await user.click(screen.getByTestId("inv-filter-empty-clear"));
    expect(screen.queryByTestId("inv-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-sheet-row-101")).toBeInTheDocument();

    // 6. Filter bar inline Clear filters button resets kind filter back to All
    await user.click(screen.getByTestId("inv-kind-filter-brokerage"));
    expect(screen.getByTestId("inv-sheet-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("inv-sheet-row-102")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("inv-clear-filters"));
    expect(screen.getByTestId("inv-sheet-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("inv-kind-filter-all")).toHaveAttribute("aria-pressed", "true");

    // Zero extra list_investments IPC calls triggered during all person/kind filtering
    const listInvestmentsCallsAfter = backend.calls
      .slice(callsBefore)
      .filter((c) => c.command === "list_investments");
    expect(listInvestmentsCallsAfter).toHaveLength(0);
  });

  it("resets BOTH person filter and kind filter synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28", people: QA_PEOPLE });

    const view: InvestmentsViewDto = {
      rows: [
        makeInvRow({
          id: 201,
          name: "qa-verify-brokerage",
          kind: "brokerage",
          balance_minor: "400000",
          converted_balance_minor: "400000",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeInvRow({
          id: 202,
          name: "qa-verify-crypto",
          kind: "crypto_wallet",
          balance_minor: "150000",
          converted_balance_minor: "150000",
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
        }),
      ],
      footer: {
        ...EMPTY_FOOTER,
        visible_total_minor: "550000",
        household_total_minor: "550000",
      },
      snapshot: null,
    };

    const renderScreen = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <InvestmentsQuotesScreen
              client={backend.client}
              view={view}
              people={QA_PEOPLE}
              currencies={[]}
              quotes={[]}
              today="2026-11-28"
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

    const personBar = screen.getByTestId("investments-person-filter");
    await user.click(within(personBar).getByRole("button", { name: /qa-verify-alice/i }));
    await user.click(screen.getByTestId("inv-kind-filter-brokerage"));

    expect(screen.getByTestId("inv-row-201")).toBeInTheDocument();
    expect(screen.queryByTestId("inv-row-202")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-kind-filter-brokerage")).toHaveAttribute("aria-pressed", "true");
    expect(within(personBar).getByRole("button", { name: /qa-verify-alice/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Advance lockEpoch -> BOTH person filter and kind filter reset synchronously on the next render
    rerender(renderScreen(2));

    expect(screen.getByTestId("inv-row-201")).toBeInTheDocument();
    expect(screen.getByTestId("inv-row-202")).toBeInTheDocument();
    expect(screen.getByTestId("inv-kind-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(within(personBar).getByRole("button", { name: /qa-verify-alice/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("inv-kpi-total-value")).toHaveTextContent("$5,500.00");
  });
});
