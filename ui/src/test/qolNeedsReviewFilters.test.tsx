// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountRowDto, NeedsReviewDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-alice",
    preferred_name: "Alice",
    kind: "adult",
    color: "#2a9d8f",
    relationship: null,
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-bob",
    preferred_name: "Bob",
    kind: "adult",
    color: "#e76f51",
    relationship: null,
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-carol",
    preferred_name: "Carol",
    kind: "adult",
    color: "#264653",
    relationship: null,
    archived: false,
  },
];

function makeFilterRows(): AccountRowDto[] {
  return [
    makeQaRow({
      id: 401,
      name: "qa-verify-alice-card",
      kind: "credit_card",
      staleness: "stale",
      owner_ids: [1],
      owner_names: ["Alice"],
      is_joint: false,
      balance_minor: "15000",
      converted_balance_minor: "15000",
      last_checked: "2026-08-01",
      version: 1,
    }),
    makeQaRow({
      id: 402,
      name: "qa-verify-joint-checking",
      kind: "checking",
      staleness: "unknown",
      owner_ids: [1, 2],
      owner_names: ["Alice", "Bob"],
      is_joint: true,
      balance_minor: null,
      converted_balance_minor: null,
      last_checked: null,
      version: 1,
    }),
    makeQaRow({
      id: 403,
      name: "qa-verify-bob-brokerage",
      kind: "brokerage",
      staleness: "stale",
      owner_ids: [2],
      owner_names: ["Bob"],
      is_joint: false,
      balance_minor: "500000",
      converted_balance_minor: "500000",
      last_checked: "2026-08-10",
      version: 1,
    }),
  ];
}

function makeReviewData(
  rows: AccountRowDto[],
  today = "2026-11-28",
  footerOverrides?: Partial<NeedsReviewDto["footer"]>,
): NeedsReviewDto {
  return {
    today,
    rows,
    footer: {
      visible_total_minor: "515000",
      household_total_minor: "515000",
      visible_excluded_count: 1,
      household_excluded_count: 1,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
      ...footerOverrides,
    },
    snapshot: null,
  };
}

function renderFilterScreen(opts?: {
  viewMode?: ViewMode;
  rows?: AccountRowDto[];
  people?: PersonDto[];
  maskAmounts?: boolean;
  footer?: Partial<NeedsReviewDto["footer"]>;
}) {
  const initialRows = opts?.rows ?? makeFilterRows();
  const initialPeople = opts?.people ?? PEOPLE;
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-28",
    accounts: initialRows,
  });

  function Harness({
    lockEpoch,
    viewMode,
    people,
  }: {
    lockEpoch: number;
    viewMode: ViewMode;
    people: PersonDto[];
  }) {
    const [mode, setMode] = useState<ViewMode>(viewMode);
    return (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <NeedsReviewScreen
              client={backend.client}
              data={makeReviewData(initialRows, "2026-11-28", opts?.footer)}
              people={people}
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
  const utils = render(
    <Harness lockEpoch={0} viewMode={startMode} people={initialPeople} />,
  );
  return {
    ...utils,
    bumpLockEpoch: (nextEpoch: number) =>
      utils.rerender(
        <Harness lockEpoch={nextEpoch} viewMode={startMode} people={initialPeople} />,
      ),
  };
}

describe("Iteration 131: NeedsReviewScreen staleness, person & account kind filter chips", () => {
  it("filters Boxes view by PersonFilterBar (with live joint counts), Staleness pills, and Kind pills", () => {
    renderFilterScreen({ viewMode: "boxes" });

    const filterBar = screen.getByTestId("review-filter-bar");
    expect(filterBar).toBeInTheDocument();

    // PersonFilterBar shows totalCount=3 and joint-inclusive counts: Alice=2, Bob=2, Carol=0
    expect(screen.getByTestId("person-chip-count-all")).toHaveTextContent("3");
    expect(screen.getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(screen.getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(screen.getByTestId("person-chip-count-3")).toHaveTextContent("0");

    // Filter by Alice -> shows Alice's card (401) and Joint checking (402), hides Bob's brokerage (403)
    const aliceChip = filterBar.querySelector('[data-person-chip="1"]') as HTMLButtonElement;
    fireEvent.click(aliceChip);
    expect(aliceChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("review-row-401")).toBeInTheDocument();
    expect(screen.getByTestId("review-row-402")).toBeInTheDocument();
    expect(screen.queryByTestId("review-row-403")).not.toBeInTheDocument();

    // Combine with Unknown staleness pill -> shows only Joint checking (402)
    const unknownPill = screen.getByTestId("review-filter-unknown");
    fireEvent.click(unknownPill);
    expect(unknownPill).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("review-row-401")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-row-402")).toBeInTheDocument();

    // Reset person to Everyone and staleness to All, then filter by Kind (Brokerage)
    fireEvent.click(aliceChip); // toggle off
    fireEvent.click(screen.getByTestId("review-filter-all"));
    const brokerageChip = screen.getByTestId("review-kind-filter-brokerage");
    fireEvent.click(brokerageChip);
    expect(brokerageChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("review-row-401")).not.toBeInTheDocument();
    expect(screen.queryByTestId("review-row-402")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-row-403")).toBeInTheDocument();
  });

  it("filters Spreadsheet view identically and auto-prunes bulk selection when rows are filtered out", () => {
    renderFilterScreen({ viewMode: "spreadsheet" });

    // Select rows 401 (stale) and 402 (unknown)
    fireEvent.click(screen.getByTestId("review-select-401"));
    fireEvent.click(screen.getByTestId("review-select-402"));
    expect(screen.getByTestId("review-bulk-count")).toHaveTextContent("2 selected");

    // Filter to Stale -> 402 is hidden and auto-pruned from bulk selection
    fireEvent.click(screen.getByTestId("review-filter-stale"));
    expect(screen.getByTestId("review-row-401")).toBeInTheDocument();
    expect(screen.queryByTestId("review-row-402")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-row-403")).toBeInTheDocument();
    expect(screen.getByTestId("review-bulk-count")).toHaveTextContent("1 selected");

    // Filter to Bob -> 401 is also hidden, bulk bar disappears
    const filterBar = screen.getByTestId("review-filter-bar");
    const bobChip = filterBar.querySelector('[data-person-chip="2"]') as HTMLButtonElement;
    fireEvent.click(bobChip);
    expect(screen.queryByTestId("review-row-401")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-row-403")).toBeInTheDocument();
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();
  });

  it("renders filtered EmptyState with 1-click Clear filters button when filter combination matches 0 rows", () => {
    renderFilterScreen({ viewMode: "boxes" });

    // Alice + Brokerage -> 0 matches
    const filterBar = screen.getByTestId("review-filter-bar");
    const aliceChip = filterBar.querySelector('[data-person-chip="1"]') as HTMLButtonElement;
    fireEvent.click(aliceChip);
    fireEvent.click(screen.getByTestId("review-kind-filter-brokerage"));

    const empty = screen.getByTestId("review-filter-empty");
    expect(empty).toHaveAttribute("data-variant", "filtered");
    const clearBtn = screen.getByTestId("review-clear-filters-btn");
    fireEvent.click(clearBtn);

    // All 3 rows restored
    expect(screen.queryByTestId("review-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-row-401")).toBeInTheDocument();
    expect(screen.getByTestId("review-row-402")).toBeInTheDocument();
    expect(screen.getByTestId("review-row-403")).toBeInTheDocument();
  });

  it("hides kind filter group when all rows share a single account kind", () => {
    const singleKindRows = [
      makeQaRow({ id: 501, name: "qa-verify-chk-1", kind: "checking", staleness: "stale" }),
      makeQaRow({ id: 502, name: "qa-verify-chk-2", kind: "checking", staleness: "unknown" }),
    ];
    renderFilterScreen({ viewMode: "boxes", rows: singleKindRows });

    expect(screen.getByTestId("review-staleness-filter")).toBeInTheDocument();
    expect(screen.queryByTestId("review-kind-filter")).not.toBeInTheDocument();
  });

  it("synchronously resets all active review filters when lockEpoch increments", () => {
    const { bumpLockEpoch } = renderFilterScreen({ viewMode: "spreadsheet" });

    const filterBar = screen.getByTestId("review-filter-bar");
    const bobChip = filterBar.querySelector('[data-person-chip="2"]') as HTMLButtonElement;
    fireEvent.click(bobChip);
    fireEvent.click(screen.getByTestId("review-filter-stale"));
    fireEvent.click(screen.getByTestId("review-kind-filter-brokerage"));

    expect(screen.queryByTestId("review-row-401")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-row-403")).toBeInTheDocument();

    // Increment lockEpoch -> all filters reset synchronously
    bumpLockEpoch(1);

    expect(screen.getByTestId("review-row-401")).toBeInTheDocument();
    expect(screen.getByTestId("review-row-402")).toBeInTheDocument();
    expect(screen.getByTestId("review-row-403")).toBeInTheDocument();
    expect(screen.getByTestId("review-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("review-kind-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(within(screen.getByTestId("review-person-filter")).getByRole("button", { name: /^Everyone/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("clears the spreadsheet query from Reset filters and shows it while the header is collapsed", () => {
    renderFilterScreen({ viewMode: "spreadsheet" });
    const search = screen.getByTestId("needs-review-sheet-toolbar-search");
    fireEvent.change(search, { target: { value: "nomatch-qa-verify" } });
    expect(search).toHaveValue("nomatch-qa-verify");
    expect(screen.getByTestId("review-clear-filters-btn")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("screen-header-collapse-btn"));
    expect(screen.getByTestId("review-active-sheet-query")).toHaveTextContent("nomatch-qa-verify");

    fireEvent.click(screen.getByTestId("review-clear-filters-btn"));
    expect(screen.getByTestId("needs-review-sheet-toolbar-search")).toHaveValue("");
    expect(screen.queryByTestId("review-clear-filters-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("review-active-sheet-query")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-row-401")).toBeInTheDocument();
    expect(screen.getByTestId("review-row-402")).toBeInTheDocument();
    expect(screen.getByTestId("review-row-403")).toBeInTheDocument();
  });

  it("masks Needs review footer amounts and uses today for closed-card utilization", () => {
    const rows = [
      makeQaRow({
        id: 801,
        name: "qa-verify-future-card",
        kind: "credit_card",
        staleness: "stale",
        closed_on: "2026-12-01",
        balance_minor: "5000",
        converted_balance_minor: "5000",
        credit_limit_minor: "10000",
      }),
      makeQaRow({
        id: 802,
        name: "qa-verify-closed-card",
        kind: "credit_card",
        staleness: "stale",
        closed_on: "2026-01-01",
        balance_minor: "9000",
        converted_balance_minor: "9000",
        credit_limit_minor: "10000",
      }),
    ];
    renderFilterScreen({
      viewMode: "boxes",
      rows,
      maskAmounts: true,
      footer: { credit_limit_total_minor: "10000" },
    });

    const footer = screen.getByTestId("ledger-footer");
    expect(footer.querySelectorAll(".amount-masked").length).toBeGreaterThan(0);
    expect(screen.getByTestId("footer-visible-total").querySelector(".amount-masked")).not.toBeNull();
    const utilization = screen.getByTestId("footer-card-utilization");
    const maskedUtil = utilization.querySelector(".amount-masked") as HTMLElement;
    expect(maskedUtil).toHaveTextContent("••••");
    fireEvent.mouseEnter(maskedUtil);
    expect(maskedUtil).toHaveTextContent(/50\.0%/);
  });
});
