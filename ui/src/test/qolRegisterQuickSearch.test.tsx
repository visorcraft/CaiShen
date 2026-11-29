// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { selectGlobalPerson } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import { RegisterGrid } from "@/components/RegisterGrid";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountsViewDto, PersonDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function buildQaPeople(): PersonDto[] {
  return [
    {
      id: 1,
      preferred_name: "qa-owner-alice",
      legal_name: "qa-owner-alice",
      kind: "adult",
      color: "#2563eb",
      archived: false,
    },
    {
      id: 2,
      preferred_name: "qa-owner-bob",
      legal_name: "qa-owner-bob",
      kind: "adult",
      color: "#16a34a",
      archived: false,
    },
  ];
}

function buildQaRows() {
  return [
    makeQaRow({
      id: 1,
      name: "qa-verify-sapphire",
      kind: "credit_card",
      bucket: "liability",
      currency: "USD",
      last4: "4821",
      notes: "Travel rewards card",
      owner_ids: [1],
      owner_names: ["qa-owner-alice"],
      balance_minor: "25000",
      converted_balance_minor: "25000",
      staleness: "fresh",
      last_checked: "2026-11-26",
    }),
    makeQaRow({
      id: 2,
      name: "qa-verify-tokyo-cash",
      kind: "checking",
      bucket: "cash",
      currency: "JPY",
      currency_scale: 0,
      last4: "9902",
      notes: "Emergency yen reserve",
      owner_ids: [2],
      owner_names: ["qa-owner-bob"],
      balance_minor: "150000",
      converted_balance_minor: "100000",
      staleness: "fresh",
      last_checked: "2026-11-26",
    }),
    makeQaRow({
      id: 3,
      name: "qa-verify-brokerage",
      kind: "brokerage",
      bucket: "investment",
      currency: "EUR",
      last4: "1133",
      notes: "Index ETF portfolio",
      owner_ids: [1],
      owner_names: ["qa-owner-alice"],
      balance_minor: "400000",
      converted_balance_minor: "430000",
      staleness: "fresh",
      last_checked: "2026-11-26",
    }),
  ];
}

describe("RegisterGrid instant quick-search and active filter chips", () => {
  it("filters rows instantaneously across name, owner, last4, notes, kind, and currency with zero list_accounts IPCs and clears via Escape and clear button", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: buildQaPeople(),
      accounts: buildQaRows(),
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    expect(screen.queryByTestId("register-active-filters")).not.toBeInTheDocument();

    const beforeSearchCalls = backend.calls.filter((c) => c.command === "list_accounts").length;
    const quickSearch = screen.getByTestId("register-quick-search");

    // Match by name (case-insensitive)
    await user.type(quickSearch, "SAPPHIRE");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    expect(screen.getByTestId("balance-cell-1")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-2")).not.toBeInTheDocument();

    // Active filters bar shows removable search chip + Showing 1 of 3
    const activeBar = screen.getByTestId("register-active-filters");
    expect(within(activeBar).getByTestId("register-filter-chip-search")).toHaveTextContent(
      'Search: "SAPPHIRE"',
    );
    expect(within(activeBar).getByTestId("register-active-filters-count")).toHaveTextContent(
      "Showing 1 of 3",
    );

    // Zero extra list_accounts IPCs fired!
    expect(backend.calls.filter((c) => c.command === "list_accounts").length).toBe(
      beforeSearchCalls,
    );

    // Escape clears quick search
    await user.keyboard("{Escape}");
    expect(quickSearch).toHaveValue("");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("3 rows");
    expect(screen.queryByTestId("register-active-filters")).not.toBeInTheDocument();

    // Match by last4, notes, currency, owner, and kind with zero IPCs
    await user.type(quickSearch, "9902");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();

    // Inline x clear button clears quick search
    await user.click(screen.getByTestId("register-quick-search-clear"));
    expect(quickSearch).toHaveValue("");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("3 rows");

    await user.type(quickSearch, "etf");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    expect(screen.getByTestId("balance-cell-3")).toBeInTheDocument();

    await user.click(screen.getByTestId("register-quick-search-clear"));
    await user.type(quickSearch, "jpy");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();

    await user.click(screen.getByTestId("register-quick-search-clear"));
    await user.type(quickSearch, "qa-owner-bob");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();

    await user.click(screen.getByTestId("register-quick-search-clear"));
    await user.type(quickSearch, "brokerage");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    expect(screen.getByTestId("balance-cell-3")).toBeInTheDocument();

    // Still zero extra list_accounts IPCs across all quick-search queries!
    expect(backend.calls.filter((c) => c.command === "list_accounts").length).toBe(
      beforeSearchCalls,
    );
  });

  it("combines person chip and quick search, allows removing one while preserving the other, and resets all filters with one click", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: buildQaPeople(),
      accounts: buildQaRows(),
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Select person chip for qa-owner-alice (2 accounts: sapphire + brokerage)
    await selectGlobalPerson(user, 1);
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");
    });

    // Combine with quick search "sapphire" -> 1 row
    const quickSearch = screen.getByTestId("register-quick-search");
    await user.type(quickSearch, "sapphire");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");

    const activeBar = screen.getByTestId("register-active-filters");
    expect(within(activeBar).getByTestId("register-filter-chip-search")).toHaveTextContent(
      'Search: "sapphire"',
    );
    expect(within(activeBar).getByTestId("register-filter-chip-owner")).toHaveTextContent(
      "Owner: qa-owner-alice",
    );
    expect(within(activeBar).getByTestId("register-active-filters-count")).toHaveTextContent(
      "Showing 1 of 2",
    );

    // Removing the quick-search chip preserves the owner filter
    await user.click(screen.getByTestId("register-filter-chip-remove-search"));
    expect(quickSearch).toHaveValue("");
    expect(screen.queryByTestId("register-filter-chip-search")).not.toBeInTheDocument();
    expect(screen.getByTestId("register-filter-chip-owner")).toBeInTheDocument();
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");

    // Re-add quick search + switch to Credit cards tab, then reset all filters in 1 click
    await user.click(screen.getByRole("tab", { name: /^Credit cards/ }));
    await waitFor(() => {
      expect(screen.getByTestId("register-filter-chip-tab")).toHaveTextContent("Tab: Credit cards");
    });
    await user.type(quickSearch, "sapphire");
    expect(screen.getByTestId("register-filter-chip-search")).toBeInTheDocument();

    await user.click(screen.getByTestId("register-reset-filters-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("3 rows");
    });
    expect(quickSearch).toHaveValue("");
    expect(screen.queryByTestId("register-active-filters")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^All accounts/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("clears quickSearch cleanly when lockEpoch changes", async () => {
    const user = userEvent.setup();
    const rows = buildQaRows();
    const backend = createMockBackend({ unlocked: true, accounts: rows });
    const view: AccountsViewDto = {
      rows,
      footer: {
        visible_total_minor: "555000",
        person_share_minor: null,
        household_total_minor: "555000",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
      snapshot: null,
      filterable_fields: ["name"],
    };

    const props = {
      client: backend.client,
      registerTab: "all" as const,
      onRegisterTabChange: () => {},
      view,
      people: buildQaPeople(),
      filter: { include_closed: false, include_entities: true, sort_by: "name", sort_desc: false },
      onFilterChange: () => {},
      today: "2026-11-26",
      reportingCurrency: "USD",
      reportingScale: 2,
      density: "normal" as const,
      onSaveLayout: () => {},
      onDataUpdated: async () => {},
      onLockedError: () => {},
      onSelectRow: () => {},
    };

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <RegisterGrid {...props} lockEpoch={1} />
      </I18nProvider>,
    );

    const quickSearch = screen.getByTestId("register-quick-search");
    await user.type(quickSearch, "sapphire");
    expect(quickSearch).toHaveValue("sapphire");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");

    rerender(
      <I18nProvider initialLocale="en">
        <RegisterGrid {...props} lockEpoch={2} />
      </I18nProvider>,
    );

    expect(screen.getByTestId("register-quick-search")).toHaveValue("");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("3 rows");
    expect(screen.queryByTestId("register-active-filters")).not.toBeInTheDocument();
  });
});
