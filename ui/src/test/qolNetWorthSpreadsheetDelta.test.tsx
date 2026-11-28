// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import {
  NetWorthSpreadsheet,
  computeSnapshotDeltas,
} from "@/components/spreadsheet/NetWorthSpreadsheet";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { NetWorthOverviewDto, SnapshotDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeSnap(id: number, as_of: string, total_minor: string): SnapshotDto {
  return {
    id,
    as_of,
    origin: "computed",
    revised: false,
    include_entities: true,
    unallocated_minor: "0",
    buckets: [{ bucket: "cash", total_minor }],
    total_minor,
    gaps: [],
  };
}

describe("computeSnapshotDeltas (exact BigInt chronological math)", () => {
  it("computes chronological deltas regardless of input order and preserves >53-bit BigInt precision", () => {
    const snapshots: SnapshotDto[] = [
      // Deliberately unsorted
      makeSnap(3, "2026-03-01", "900719925474099500"),
      makeSnap(1, "2026-01-01", "900719925474099300"),
      makeSnap(2, "2026-02-01", "900719925474099401"),
    ];

    const map = computeSnapshotDeltas(snapshots);
    expect(map.get(1)).toEqual({ deltaMinor: null, deltaPctBps: null });
    expect(map.get(2)?.deltaMinor).toBe(101n);
    expect(map.get(3)?.deltaMinor).toBe(99n);
  });

  it("handles zero baseline cleanly without division by zero", () => {
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2026-01-01", "0"),
      makeSnap(2, "2026-02-01", "50000"),
    ];

    const map = computeSnapshotDeltas(snapshots);
    expect(map.get(1)).toEqual({ deltaMinor: null, deltaPctBps: null });
    expect(map.get(2)).toEqual({ deltaMinor: 50000n, deltaPctBps: null });
  });
});

describe("NetWorthSpreadsheet Change vs. prev column", () => {
  it("displays invariant chronological deltas across Date asc/desc, sorts by exact BigInt delta with null last, and preserves prior-window delta on 3M slice", async () => {
    const user = userEvent.setup();
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2025-12-31", "10000000"), // $100,000.00 -> earliest: "-"
      makeSnap(2, "2026-03-31", "10425000"), // $104,250.00 -> +$4,250.00 (+4.3%)
      makeSnap(3, "2026-06-30", "10425000"), // $104,250.00 -> $0.00 (0.0%)
      makeSnap(4, "2026-10-01", "10315000"), // $103,150.00 -> -$1,100.00 (-1.1%)
    ];

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "10315000",
          converted_balance_minor: "10315000",
          staleness: "fresh",
        }),
      ],
      snapshots,
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /Net worth/i }));
    const toggle = await screen.findByTestId("net-worth-view-mode");
    await user.click(within(toggle).getByRole("button", { name: /Spreadsheet/i }));

    await waitFor(() => {
      expect(screen.getByTestId("net-worth-spreadsheet")).toBeInTheDocument();
    });

    const table = screen.getByTestId("net-worth-spreadsheet").querySelector(
      'table[data-spreadsheet-table="net-worth"]',
    ) as HTMLTableElement;
    expect(table).toBeTruthy();

    const assertDeltasInvariant = () => {
      const d1 = within(table).getByTestId("nw-sheet-delta-1");
      expect(d1).toHaveTextContent("-");
      expect(d1).not.toHaveClass("nw-delta--up", "nw-delta--down", "nw-delta--flat");

      const d2 = within(table).getByTestId("nw-sheet-delta-2");
      expect(d2).toHaveTextContent("+$4,250.00 (+4.3%)");
      expect(d2).toHaveClass("nw-delta--up");

      const d3 = within(table).getByTestId("nw-sheet-delta-3");
      expect(d3).toHaveTextContent("$0.00 (0.0%)");
      expect(d3).toHaveClass("nw-delta--flat");

      const d4 = within(table).getByTestId("nw-sheet-delta-4");
      expect(d4).toHaveTextContent("-$1,100.00 (-1.1%)");
      expect(d4).toHaveClass("nw-delta--down");
    };

    const getRowIds = () =>
      Array.from(table.querySelectorAll("tbody tr[data-testid^='nw-snapshot-row-']")).map((tr) =>
        tr.getAttribute("data-testid"),
      );

    // Default sort: Date descending (4, 3, 2, 1)
    expect(getRowIds()).toEqual([
      "nw-snapshot-row-4",
      "nw-snapshot-row-3",
      "nw-snapshot-row-2",
      "nw-snapshot-row-1",
    ]);
    assertDeltasInvariant();

    // Flip Date sort to ascending (1, 2, 3, 4) -> deltas stay identical!
    const dateHeaderBtn = within(table).getByRole("button", { name: /Date/i });
    await user.click(dateHeaderBtn);
    expect(getRowIds()).toEqual([
      "nw-snapshot-row-1",
      "nw-snapshot-row-2",
      "nw-snapshot-row-3",
      "nw-snapshot-row-4",
    ]);
    assertDeltasInvariant();

    // Sort by Change vs. prev ascending: -$1,100 (4), $0 (3), +$4,250 (2), null/"-" (1 last)
    const deltaHeaderBtn = within(table).getByRole("button", { name: /Change vs\. prev/i });
    await user.click(deltaHeaderBtn);
    expect(getRowIds()).toEqual([
      "nw-snapshot-row-4",
      "nw-snapshot-row-3",
      "nw-snapshot-row-2",
      "nw-snapshot-row-1",
    ]);

    // Sort by Change vs. prev descending: +$4,250 (2), $0 (3), -$1,100 (4), null/"-" (1 STILL last)
    await user.click(deltaHeaderBtn);
    expect(getRowIds()).toEqual([
      "nw-snapshot-row-2",
      "nw-snapshot-row-3",
      "nw-snapshot-row-4",
      "nw-snapshot-row-1",
    ]);

    // Copy TSV includes Change vs. prev column and signed delta values
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const copyTsvBtn = screen.getByTestId("sheet-copy-tsv-btn");
    expect(copyTsvBtn).not.toBeDisabled();
    await user.click(copyTsvBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copiedTsv = String(writeText.mock.calls[0]?.[0] ?? "");
    expect(copiedTsv).toContain("Change vs. prev");
    expect(copiedTsv).toContain("+$4,250.00");
    expect(copiedTsv).toContain("-$1,100.00");

    // Timeframe 3M slices to only snapshot 4 (2026-10-01), but its delta vs. prior snapshot 3 is preserved!
    const tfBar = screen.getByTestId("nw-timeframe-bar");
    await user.click(within(tfBar).getByTestId("nw-tf-3m"));
    expect(getRowIds()).toEqual(["nw-snapshot-row-4"]);
    const slicedDelta4 = within(table).getByTestId("nw-sheet-delta-4");
    expect(slicedDelta4).toHaveTextContent("-$1,100.00 (-1.1%)");
    expect(slicedDelta4).toHaveClass("nw-delta--down");
  });

  it("masks delta values and hides gain/loss color cues cleanly when maskAmounts=true", () => {
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2026-01-01", "1000000"),
      makeSnap(2, "2026-02-01", "1250000"), // +$2,500.00 (+25.0%)
      makeSnap(3, "2026-03-01", "1100000"), // -$1,500.00 (-12.0%)
    ];
    const overview: NetWorthOverviewDto = {
      live: {
        as_of: "2026-03-15",
        include_entities: true,
        buckets: [{ bucket: "cash", total_minor: "1100000" }],
        total_minor: "1100000",
        gaps: [],
      },
      snapshots,
      default_include_entities: true,
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <NetWorthSpreadsheet
              overview={overview}
              snapshots={snapshots}
              allSnapshots={snapshots}
              activePerson={null}
              effectiveIncludeEntities={true}
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts={true}
              onRevise={() => {}}
              onDelete={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    // Earliest snapshot still shows "-"
    const d1 = screen.getByTestId("nw-sheet-delta-1");
    expect(d1).toHaveTextContent("-");

    // Gain & loss rows must be masked with amount-masked and must NOT leak sign, percentage, or gain/loss classes
    for (const id of [2, 3]) {
      const cell = screen.getByTestId(`nw-sheet-delta-${id}`);
      expect(cell).not.toHaveClass("nw-delta--up", "nw-delta--down", "nw-delta--flat");
      expect(cell.textContent).toBe("••••");
      expect(cell.textContent).not.toMatch(/[+\-$%]/);
      const maskedSpan = cell.querySelector(".amount-masked");
      expect(maskedSpan).not.toBeNull();
    }

    // Copy TSV is disabled while masked
    expect(screen.getByTestId("sheet-copy-tsv-btn")).toBeDisabled();
  });
});
