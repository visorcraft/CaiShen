// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { RegisterGrid, type RegisterTabId } from "@/components/RegisterGrid";
import {
  classifyRegisterKindGroup,
  computeRegisterKindCounts,
  filterRegisterRowsByKindGroup,
  type RegisterKindBucket,
} from "@/components/registerKinds";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountKind, AccountsViewDto, PersonDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function buildPeople(): PersonDto[] {
  return [
    {
      id: 1,
      preferred_name: "qa-owner-alice",
      legal_name: "qa-owner-alice",
      kind: "adult",
      color: "#2563eb",
      archived: false,
    },
  ];
}

function buildMixedRows() {
  return [
    makeQaRow({
      id: 1,
      name: "qa-verify-sapphire",
      kind: "credit_card",
      bucket: "liability",
      currency: "CAD",
      credit_limit_minor: "1400000",
      balance_minor: "17500",
      converted_balance_minor: "12500",
      staleness: "fresh",
      last_checked: "2026-11-28",
    }),
    makeQaRow({
      id: 2,
      name: "qa-verify-checking",
      kind: "checking",
      bucket: "cash",
      currency: "USD",
      balance_minor: "450000",
      converted_balance_minor: "450000",
      staleness: "fresh",
      last_checked: "2026-11-28",
    }),
    makeQaRow({
      id: 3,
      name: "qa-verify-savings",
      kind: "savings",
      bucket: "cash",
      currency: "USD",
      balance_minor: "800000",
      converted_balance_minor: "800000",
      staleness: "fresh",
      last_checked: "2026-11-28",
    }),
    makeQaRow({
      id: 4,
      name: "qa-verify-brokerage",
      kind: "brokerage",
      bucket: "invested",
      currency: "USD",
      balance_minor: "2500000",
      converted_balance_minor: "2500000",
      staleness: "fresh",
      last_checked: "2026-11-28",
    }),
    makeQaRow({
      id: 5,
      name: "qa-verify-401k",
      kind: "retirement",
      bucket: "retirement",
      currency: "USD",
      balance_minor: "9000000",
      converted_balance_minor: "9000000",
      staleness: "fresh",
      last_checked: "2026-11-28",
    }),
    makeQaRow({
      id: 6,
      name: "qa-verify-mortgage",
      kind: "loan",
      bucket: "liability",
      currency: "USD",
      balance_minor: "30000000",
      converted_balance_minor: "30000000",
      staleness: "fresh",
      last_checked: "2026-11-28",
    }),
  ];
}

function buildView(rows = buildMixedRows()): AccountsViewDto {
  return {
    rows,
    footer: {
      visible_total_minor: "42762500",
      person_share_minor: null,
      household_total_minor: "42762500",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "1000000",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
      open_card_balance_total_minor: "12500",
    },
    snapshot: null,
    filterable_fields: ["name", "kind", "bucket", "notes"],
  };
}

function renderRegisterGrid(lockEpoch = 1, rows = buildMixedRows()) {
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-28",
    people: buildPeople(),
    accounts: rows,
  });
  const view = buildView(rows);

  function Grid({ epoch }: { epoch: number }) {
    const [tab, setTab] = useState<RegisterTabId>("all");
    return (
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <RegisterGrid
              client={backend.client}
              registerTab={tab}
              onRegisterTabChange={setTab}
              view={view}
              people={buildPeople()}
              filter={{}}
              onFilterChange={() => {}}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              density="normal"
              onSaveLayout={() => {}}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
              onSelectRow={() => {}}
              lockEpoch={epoch}
              onToggleShowZeroBalances={() => {}}
              onOpenCustomColumns={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>
    );
  }

  const result = render(<Grid epoch={lockEpoch} />);
  return {
    backend,
    ...result,
    rerenderEpoch: (nextEpoch: number) => result.rerender(<Grid epoch={nextEpoch} />),
  };
}

describe("RegisterGrid quick Account Kind filter chips", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifies every AccountKind variant cleanly into the expected RegisterKindGroup", () => {
    const expected: Record<AccountKind, RegisterKindBucket> = {
      credit_card: "cards",
      debit_card: "cards",
      checking: "cash",
      savings: "cash",
      gift_card: "cash",
      cash: "cash",
      brokerage: "investments",
      crypto_exchange: "investments",
      crypto_wallet: "investments",
      receivable: "investments",
      expected_inflow: "investments",
      retirement: "retirement",
      loan: "loans",
      education: "education",
      other_asset: "other",
    };

    for (const [kind, group] of Object.entries(expected)) {
      expect(classifyRegisterKindGroup(kind)).toBe(group);
      expect(classifyRegisterKindGroup(`  ${kind.toUpperCase()}  `)).toBe(group);
    }

    // Aliases and unknown fallback
    expect(classifyRegisterKindGroup("crypto")).toBe("investments");
    expect(classifyRegisterKindGroup("inflow")).toBe("investments");
    expect(classifyRegisterKindGroup("unknown_custom_kind")).toBe("other");
  });

  it("computes exact counts per group and filters rows purely without mutating input", () => {
    const allKindRows = [
      { id: 1, kind: "credit_card" },
      { id: 2, kind: "debit_card" },
      { id: 3, kind: "checking" },
      { id: 4, kind: "savings" },
      { id: 5, kind: "gift_card" },
      { id: 6, kind: "cash" },
      { id: 7, kind: "brokerage" },
      { id: 8, kind: "crypto_exchange" },
      { id: 9, kind: "crypto_wallet" },
      { id: 10, kind: "receivable" },
      { id: 11, kind: "expected_inflow" },
      { id: 12, kind: "retirement" },
      { id: 13, kind: "loan" },
      { id: 14, kind: "education" },
      { id: 15, kind: "other_asset" },
    ] as const;

    const counts = computeRegisterKindCounts(allKindRows);
    expect(counts).toEqual({
      all: 15,
      cards: 2,
      cash: 4,
      investments: 5,
      retirement: 1,
      loans: 1,
      education: 1,
      other: 1,
    });

    const banksOnly = filterRegisterRowsByKindGroup(allKindRows, "cash");
    expect(banksOnly.map((r) => r.kind)).toEqual(["checking", "savings", "gift_card", "cash"]);

    const allCopy = filterRegisterRowsByKindGroup(allKindRows, "all");
    expect(allCopy).toHaveLength(15);
    expect(allCopy).not.toBe(allKindRows);
  });

  it("renders only populated kind chips, filters rows, and updates Copy TSV output with zero extra IPC calls", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { backend } = renderRegisterGrid(1);

    expect(screen.getAllByRole("tablist")).toHaveLength(1);
    const kindBar = screen.getByRole("tablist", { name: "Filter register by account kind" });
    expect(within(kindBar).getByTestId("register-kind-filter-all")).toHaveTextContent(/\(6\)$/);
    expect(within(kindBar).getByTestId("register-kind-filter-cards")).toHaveTextContent(/\(1\)$/);
    expect(within(kindBar).getByTestId("register-kind-filter-cash")).toHaveTextContent(/\(2\)$/);
    expect(within(kindBar).getByTestId("register-kind-filter-investments")).toHaveTextContent(/\(1\)$/);
    expect(within(kindBar).getByTestId("register-kind-filter-retirement")).toHaveTextContent(/\(1\)$/);
    expect(within(kindBar).getByTestId("register-kind-filter-loans")).toHaveTextContent(/\(1\)$/);
    // Unpopulated groups stay hidden
    expect(within(kindBar).queryByTestId("register-kind-filter-education")).not.toBeInTheDocument();
    expect(within(kindBar).queryByTestId("register-kind-filter-other")).not.toBeInTheDocument();

    const ipcCallsBefore = backend.calls.length;

    // Click "Banks & cash"
    await user.click(within(kindBar).getByTestId("register-kind-filter-cash"));
    expect(within(kindBar).getByTestId("register-kind-filter-cash")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");
    expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();
    expect(screen.getByTestId("balance-cell-3")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-6")).not.toBeInTheDocument();
    expect(screen.getByTestId("register-filter-chip-tab")).toHaveTextContent(
      "Tab: Banks & cash",
    );

    // Zero extra IPC calls fired
    expect(backend.calls.length).toBe(ipcCallsBefore);

    // Copy TSV exports only the 2 Banks & cash rows
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.click(screen.getByTestId("register-copy-tsv-btn"));
    expect(writeText).toHaveBeenCalledTimes(1);
    const tsv = writeText.mock.calls[0]?.[0] as string;
    const lines = tsv.split("\n");
    expect(lines).toHaveLength(3); // 1 header + 2 filtered rows
    expect(tsv).toContain("qa-verify-checking");
    expect(tsv).toContain("qa-verify-savings");
    expect(tsv).not.toContain("qa-verify-sapphire");
    expect(tsv).not.toContain("qa-verify-mortgage");
  });

  it("keeps the selected chip visible at count 0 and recovers cleanly via Clear filters", async () => {
    const user = userEvent.setup();
    renderRegisterGrid(1);

    // Select Credit cards (1 row)
    await user.click(screen.getByTestId("register-kind-filter-cards"));
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");

    // Combine with quick search matching only a checking account -> 0 rows
    await user.type(screen.getByTestId("register-quick-search"), "qa-verify-checking");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("0 rows");

    // Selected "Credit cards" chip stays visible with count 0 so the user can see why it is empty
    expect(screen.getByTestId("register-kind-filter-cards")).toBeInTheDocument();
    expect(screen.getByTestId("register-kind-filter-cards")).toHaveTextContent(/\(0\)$/);

    // Filtered EmptyState shows 1-click reset recovery
    expect(screen.getByTestId("register-empty-state")).toBeInTheDocument();
    expect(screen.getByTestId("register-empty-reset-btn")).toBeInTheDocument();

    // Clicking Clear filters in the kind bar resets both kind chip and quick search
    await user.click(screen.getByTestId("register-reset-filters-btn"));
    expect(screen.getByTestId("register-kind-filter-all")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("register-quick-search")).toHaveValue("");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("6 rows");
  });

  it("shows only the broad default columns on All accounts and card columns on Credit cards", async () => {
    const user = userEvent.setup();
    renderRegisterGrid();
    const grid = screen.getByRole("grid");
    const columns = () => within(grid).getAllByTestId(/^col-resize-handle-/).map(
      (handle) => handle.dataset.testid!.replace("col-resize-handle-", ""),
    );

    expect(columns()).toEqual(["name", "owners", "balance", "staleness", "last_checked", "kind", "notes"]);
    await user.click(screen.getByRole("tab", { name: /^Credit cards/ }));
    expect(columns()).toEqual(expect.arrayContaining([
      "credit_limit", "utilization", "pending_amount", "annual_fee", "due_day", "statement_close_day",
    ]));
    await user.click(screen.getByRole("button", { name: "Expand register summary" }));
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$125.00");
    expect(screen.getByTestId("footer-card-limit")).toHaveTextContent("$10,000.00");
    await user.click(screen.getByRole("tab", { name: /^All accounts/ }));
    expect(columns()).toHaveLength(7);
  });

  it("offers secondary actions in Table tools and closes on Escape, outside click, and lock", async () => {
    const user = userEvent.setup();
    const { rerenderEpoch } = renderRegisterGrid();
    const tools = screen.getByRole("button", { name: "Table tools" });
    expect(screen.queryByRole("checkbox", { name: "Include business entities" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-copy-tsv-btn")).not.toBeInTheDocument();

    await user.click(tools);
    const popover = document.getElementById(tools.getAttribute("aria-controls")!);
    expect(tools).toHaveAttribute("aria-expanded", "true");
    for (const name of [/Hide zero/, /Confirm .+ unchanged/, "Copy TSV", "Columns", "Custom columns"]) {
      expect(within(popover!).getByRole("button", { name })).toBeInTheDocument();
    }
    await user.tab();
    expect(within(popover!).getByRole("button", { name: /Hide zero/ })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(tools).toHaveFocus();
    expect(tools).toHaveAttribute("aria-expanded", "false");

    await user.click(tools);
    await user.click(screen.getByTestId("register-quick-search"));
    expect(tools).toHaveAttribute("aria-expanded", "false");

    await user.click(tools);
    rerenderEpoch(2);
    expect(tools).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("register-copy-tsv-btn")).not.toBeInTheDocument();
  });
});
