// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen, sortNeedsReviewRows } from "@/components/NeedsReviewScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountRowDto, NeedsReviewDto, ViewMode } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeSortAndLoginRows(): AccountRowDto[] {
  return [
    makeQaRow({
      id: 601,
      name: "qa-verify-mid-card",
      kind: "credit_card",
      staleness: "stale",
      balance_minor: "-250000",
      converted_balance_minor: "-250000",
      last_checked: "2026-07-15",
      login_url: "https://card.example.com/login",
      version: 1,
    }),
    makeQaRow({
      id: 602,
      name: "qa-verify-never-checked",
      kind: "checking",
      staleness: "unknown",
      balance_minor: null,
      converted_balance_minor: null,
      last_checked: null,
      login_url: null,
      version: 1,
    }),
    makeQaRow({
      id: 603,
      name: "qa-verify-oldest-savings",
      kind: "savings",
      staleness: "stale",
      balance_minor: "15000",
      converted_balance_minor: "15000",
      last_checked: "2026-03-01",
      login_url: "https://bank.example.com/signin",
      version: 1,
    }),
    makeQaRow({
      id: 604,
      name: "qa-verify-whale-brokerage",
      kind: "brokerage",
      staleness: "stale",
      balance_minor: "900719925474099300",
      converted_balance_minor: "900719925474099300",
      last_checked: "2026-09-20",
      login_url: "   ",
      version: 1,
    }),
  ];
}

function makeReviewData(rows: AccountRowDto[], today = "2026-11-28"): NeedsReviewDto {
  return {
    today,
    rows,
    footer: {
      visible_total_minor: "900719925474364300",
      household_total_minor: "900719925474364300",
      visible_excluded_count: 1,
      household_excluded_count: 1,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    },
    snapshot: null,
  };
}

function getRenderedRowIds(): number[] {
  const nodes = document.querySelectorAll('[data-testid^="review-row-"]');
  return Array.from(nodes).map((el) =>
    Number((el.getAttribute("data-testid") ?? "").replace("review-row-", "")),
  );
}

function renderReviewScreen(opts?: {
  viewMode?: ViewMode;
  rows?: AccountRowDto[];
  maskAmounts?: boolean;
}) {
  const initialRows = opts?.rows ?? makeSortAndLoginRows();
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-28",
    accounts: initialRows,
  });

  function Harness({
    lockEpoch,
    viewMode,
  }: {
    lockEpoch: number;
    viewMode: ViewMode;
  }) {
    const [mode, setMode] = useState<ViewMode>(viewMode);
    return (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <NeedsReviewScreen
              client={backend.client}
              data={makeReviewData(initialRows)}
              reportingCurrency="USD"
              reportingScale={2}
              viewMode={mode}
              onChangeViewMode={setMode}
              maskAmounts={opts?.maskAmounts ?? false}
              lockEpoch={lockEpoch}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>
    );
  }

  const startMode = opts?.viewMode ?? "boxes";
  const utils = render(<Harness lockEpoch={0} viewMode={startMode} />);
  return {
    ...utils,
    bumpLockEpoch: (nextEpoch: number) =>
      utils.rerender(<Harness lockEpoch={nextEpoch} viewMode={startMode} />),
  };
}

describe("Iteration 132: NeedsReviewScreen priority sort presets & Has login URL filter", () => {
  it("sortNeedsReviewRows preserves order on default, puts never-checked first on oldest, and sorts exact BigInt magnitude on highest-balance", () => {
    const rows = [
      makeQaRow({
        id: 1,
        name: "qa-verify-beta",
        last_checked: "2026-05-01",
        balance_minor: "900719925474099301",
        converted_balance_minor: "900719925474099301",
      }),
      makeQaRow({
        id: 2,
        name: "qa-verify-zeta",
        last_checked: null,
        balance_minor: null,
        converted_balance_minor: null,
      }),
      makeQaRow({
        id: 3,
        name: "qa-verify-alpha",
        last_checked: null,
        balance_minor: "-900719925474099305",
        converted_balance_minor: "-900719925474099305",
      }),
      makeQaRow({
        id: 4,
        name: "qa-verify-gamma",
        last_checked: "2026-01-10",
        balance_minor: "900719925474099302",
        converted_balance_minor: null,
      }),
    ];

    // Default preserves original input order without mutating input
    expect(sortNeedsReviewRows(rows, "default").map((r) => r.id)).toEqual([1, 2, 3, 4]);

    // Oldest: never-checked first (alphabetical tie-breaker: alpha before zeta), then earliest date
    expect(sortNeedsReviewRows(rows, "oldest").map((r) => r.id)).toEqual([3, 2, 4, 1]);

    // Highest balance: exact BigInt abs magnitude descending (> MAX_SAFE_INTEGER safe!), unknowns last
    // |-900719925474099305| > |900719925474099302| > |900719925474099301| > null
    expect(sortNeedsReviewRows(rows, "highest-balance").map((r) => r.id)).toEqual([3, 4, 1, 2]);
  });

  it("reorders rows cleanly in Boxes mode when clicking Oldest checked, Highest balance, and Default", () => {
    renderReviewScreen({ viewMode: "boxes" });

    expect(screen.getByTestId("review-sort-presets")).toBeInTheDocument();
    expect(screen.getByTestId("review-sort-default")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([601, 602, 603, 604]);

    // Oldest checked: 602 (null), 603 (2026-03-01), 601 (2026-07-15), 604 (2026-09-20)
    fireEvent.click(screen.getByTestId("review-sort-oldest"));
    expect(screen.getByTestId("review-sort-oldest")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([602, 603, 601, 604]);

    // Highest balance: 604 (900719925474099300), 601 (|-250000|), 603 (15000), 602 (null)
    fireEvent.click(screen.getByTestId("review-sort-balance"));
    expect(screen.getByTestId("review-sort-balance")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([604, 601, 603, 602]);

    // Default restores original order
    fireEvent.click(screen.getByTestId("review-sort-default"));
    expect(screen.getByTestId("review-sort-default")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([601, 602, 603, 604]);
  });

  it("reorders rows cleanly in Spreadsheet mode and lets column headers override priority sort", () => {
    renderReviewScreen({ viewMode: "spreadsheet" });

    // Oldest checked in Spreadsheet mode
    fireEvent.click(screen.getByTestId("review-sort-oldest"));
    expect(screen.getByTestId("review-sort-oldest")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([602, 603, 601, 604]);

    // Highest balance in Spreadsheet mode
    fireEvent.click(screen.getByTestId("review-sort-balance"));
    expect(screen.getByTestId("review-sort-balance")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([604, 601, 603, 602]);

    // Clicking a Spreadsheet column header overrides priority sort naturally
    const accountHeaderBtn = screen.getByRole("button", { name: /^Account$/ });
    fireEvent.click(accountHeaderBtn);
    expect(screen.getByTestId("review-sort-default")).toHaveAttribute("aria-pressed", "true");
    // Account sort toggles from initial asc to desc -> whale, oldest, never, mid
    expect(getRenderedRowIds()).toEqual([604, 603, 602, 601]);
  });

  it("filters by Has login URL with accurate count, resets via Clear filters, and resets on lockEpoch increment", () => {
    const { bumpLockEpoch } = renderReviewScreen({ viewMode: "boxes" });

    const loginChip = screen.getByTestId("review-filter-has-login");
    expect(loginChip).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("review-filter-has-login-count")).toHaveTextContent("2");

    // Toggle Has login URL -> shows only 601 and 603 (ignores null and whitespace-only login_url)
    fireEvent.click(loginChip);
    expect(loginChip).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([601, 603]);

    // Combine with Unknown staleness -> 0 matches, Clear filters resets Has login URL too
    fireEvent.click(screen.getByTestId("review-filter-unknown"));
    expect(screen.getByTestId("review-filter-empty")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("review-clear-filters-btn"));
    expect(loginChip).toHaveAttribute("aria-pressed", "false");
    expect(getRenderedRowIds()).toEqual([601, 602, 603, 604]);

    // Re-enable both Has login URL and Highest balance, then increment lockEpoch -> both reset synchronously
    fireEvent.click(loginChip);
    fireEvent.click(screen.getByTestId("review-sort-balance"));
    expect(loginChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("review-sort-balance")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([601, 603]);

    bumpLockEpoch(1);

    expect(loginChip).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("review-sort-default")).toHaveAttribute("aria-pressed", "true");
    expect(getRenderedRowIds()).toEqual([601, 602, 603, 604]);
  });

  it("ranks spreadsheet Balance by reporting-currency BigInt and keeps unquoted foreign balances last", () => {
    const rows = [
      makeQaRow({
        id: 701,
        name: "qa-verify-usd-small",
        currency: "USD",
        balance_minor: "100",
        converted_balance_minor: "100",
      }),
      makeQaRow({
        id: 702,
        name: "qa-verify-eur-quoted",
        currency: "EUR",
        currency_scale: 2,
        balance_minor: "1",
        converted_balance_minor: "5000",
      }),
      makeQaRow({
        id: 703,
        name: "qa-verify-jpy-unquoted",
        currency: "JPY",
        currency_scale: 0,
        balance_minor: "900719925474099999",
        converted_balance_minor: null,
      }),
      makeQaRow({
        id: 704,
        name: "qa-verify-eur-unquoted",
        currency: "EUR",
        balance_minor: "50",
        converted_balance_minor: null,
      }),
      makeQaRow({
        id: 705,
        name: "qa-verify-unknown",
        currency: "USD",
        balance_minor: null,
        converted_balance_minor: null,
      }),
      makeQaRow({
        id: 706,
        name: "qa-verify-usd-whale-native",
        currency: "USD",
        balance_minor: "900719925474099302",
        converted_balance_minor: null,
      }),
      makeQaRow({
        id: 707,
        name: "qa-verify-usd-negative",
        currency: "USD",
        balance_minor: "-50",
        converted_balance_minor: "-50",
      }),
    ];

    // Same-currency USD rows without a stored conversion stay comparable.
    // Unquoted EUR/JPY stay null so a scale-0 JPY amount cannot outrank USD.
    expect(sortNeedsReviewRows(rows, "highest-balance").map((r) => r.id)).toEqual([
      706, 702, 701, 707, 704, 703, 705,
    ]);
    expect(sortNeedsReviewRows(rows, "highest-balance", undefined, " eur ").map((r) => r.id)).toEqual([
      702, 701, 704, 707, 703, 705, 706,
    ]);

    renderReviewScreen({ viewMode: "spreadsheet", rows });
    fireEvent.click(screen.getByRole("button", { name: /^Balance$/ }));
    expect(getRenderedRowIds()).toEqual([707, 701, 702, 706, 704, 703, 705]);

    fireEvent.click(screen.getByRole("button", { name: /^Balance$/ }));
    expect(getRenderedRowIds()).toEqual([706, 702, 701, 707, 704, 703, 705]);

    fireEvent.click(screen.getByTestId("review-sort-balance"));
    expect(getRenderedRowIds()).toEqual([706, 702, 701, 707, 704, 703, 705]);
  });
});
