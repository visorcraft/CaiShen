// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { filterSnapshotsByTimeframe } from "@/components/NetWorthScreen";
import type { SnapshotDto } from "@/ipc/types";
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

describe("filterSnapshotsByTimeframe (pure UTC civil cutoff math)", () => {
  it("handles 3m, 6m, 1y, ytd, and all with exact inclusive boundaries", () => {
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2025-05-01", "800000"),
      makeSnap(2, "2025-11-26", "900000"), // exact 1y cutoff from 2026-11-26
      makeSnap(3, "2026-01-01", "950000"), // exact ytd cutoff from 2026-11-26
      makeSnap(4, "2026-05-26", "1000000"), // exact 6m cutoff from 2026-11-26
      makeSnap(5, "2026-08-26", "1100000"), // exact 3m cutoff from 2026-11-26
      makeSnap(6, "2026-11-01", "1200000"),
    ];

    expect(filterSnapshotsByTimeframe(snapshots, "all", "2026-11-26").map((s) => s.id)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    expect(filterSnapshotsByTimeframe(snapshots, "1y", "2026-11-26").map((s) => s.id)).toEqual([
      2, 3, 4, 5, 6,
    ]);
    expect(filterSnapshotsByTimeframe(snapshots, "ytd", "2026-11-26").map((s) => s.id)).toEqual([
      3, 4, 5, 6,
    ]);
    expect(filterSnapshotsByTimeframe(snapshots, "6m", "2026-11-26").map((s) => s.id)).toEqual([
      4, 5, 6,
    ]);
    expect(filterSnapshotsByTimeframe(snapshots, "3m", "2026-11-26").map((s) => s.id)).toEqual([
      5, 6,
    ]);
  });

  it("clamps month-end and leap-day cutoffs in strict UTC", () => {
    // 2026-05-31 - 3m -> 2026-02-28 (non-leap year)
    const may31Snaps: SnapshotDto[] = [
      makeSnap(1, "2026-02-27", "100"),
      makeSnap(2, "2026-02-28", "200"),
      makeSnap(3, "2026-03-01", "300"),
    ];
    expect(filterSnapshotsByTimeframe(may31Snaps, "3m", "2026-05-31").map((s) => s.id)).toEqual([
      2, 3,
    ]);

    // 2024-05-31 - 3m -> 2024-02-29 (leap year)
    const leapMay31Snaps: SnapshotDto[] = [
      makeSnap(1, "2024-02-28", "100"),
      makeSnap(2, "2024-02-29", "200"),
    ];
    expect(
      filterSnapshotsByTimeframe(leapMay31Snaps, "3m", "2024-05-31").map((s) => s.id),
    ).toEqual([2]);

    // 2026-03-31 - 6m -> 2025-09-30 (30-day month clamp across year boundary)
    const mar31Snaps: SnapshotDto[] = [
      makeSnap(1, "2025-09-29", "100"),
      makeSnap(2, "2025-09-30", "200"),
    ];
    expect(filterSnapshotsByTimeframe(mar31Snaps, "6m", "2026-03-31").map((s) => s.id)).toEqual([
      2,
    ]);

    // 2028-02-29 - 1y -> 2027-02-28 (leap day to non-leap year)
    const leapDaySnaps: SnapshotDto[] = [
      makeSnap(1, "2027-02-27", "100"),
      makeSnap(2, "2027-02-28", "200"),
      makeSnap(3, "2028-02-29", "300"),
    ];
    expect(
      filterSnapshotsByTimeframe(leapDaySnaps, "1y", "2028-02-29").map((s) => s.id),
    ).toEqual([2, 3]);
  });

  it("falls back to latest snapshot date when todayIso is invalid", () => {
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2025-12-31", "100"),
      makeSnap(2, "2026-02-01", "200"),
      makeSnap(3, "2026-06-01", "300"),
    ];
    expect(filterSnapshotsByTimeframe(snapshots, "ytd", "not-a-date").map((s) => s.id)).toEqual([
      2, 3,
    ]);
  });
});

describe("NetWorthScreen timeframe selector UI (Boxes + Spreadsheet)", () => {
  it("filters both Boxes chart/history and NetWorthSpreadsheet while keeping KPIs full-history", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1500000", // $15,000.00
          converted_balance_minor: "1500000",
          staleness: "fresh",
        }),
      ],
      snapshots: [
        makeSnap(1, "2025-12-31", "2000000"), // $20,000.00 (All-time high + YTD baseline)
        makeSnap(2, "2026-03-15", "1100000"), // $11,000.00 (YTD, outside 3M)
        makeSnap(3, "2026-10-01", "1200000"), // $12,000.00 (inside 3M + YTD)
      ],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /Net worth/i }));

    // Default "All": all 3 snapshots appear in chart and history
    const tfBar = await screen.findByTestId("nw-timeframe-bar");
    expect(within(tfBar).getByTestId("nw-tf-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-snapshot-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-total-dot-2025-12-31")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-total-dot-2026-03-15")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-total-dot-2026-10-01")).toBeInTheDocument();

    // KPI strip reflects full history: ATH = $20,000.00, YTD = -$5,000.00
    expect(screen.getByTestId("nw-kpi-ath-value")).toHaveTextContent("$20,000.00");
    expect(screen.getByTestId("nw-kpi-ytd-value")).toHaveTextContent("-$5,000.00");

    // Click 3M -> only snapshot 3 (2026-10-01) remains in chart and history
    await user.click(within(tfBar).getByTestId("nw-tf-3m"));
    expect(within(tfBar).getByTestId("nw-tf-3m")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("nw-snapshot-row-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-snapshot-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-3")).toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-total-dot-2025-12-31")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-total-dot-2026-10-01")).toBeInTheDocument();

    // KPI strip MUST still reflect full history ($20,000 ATH, -$5,000 YTD)!
    expect(screen.getByTestId("nw-kpi-ath-value")).toHaveTextContent("$20,000.00");
    expect(screen.getByTestId("nw-kpi-ytd-value")).toHaveTextContent("-$5,000.00");

    // Switch to Spreadsheet view: 3M filter persists and filters table rows
    const toggle = screen.getByTestId("net-worth-view-mode");
    await user.click(within(toggle).getByRole("button", { name: /Spreadsheet/i }));

    await waitFor(() => {
      expect(screen.getByTestId("net-worth-spreadsheet")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("nw-snapshot-row-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-snapshot-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-3")).toBeInTheDocument();

    // Click YTD in Spreadsheet view -> snapshots 2 and 3 appear
    const sheetTfBar = screen.getByTestId("nw-timeframe-bar");
    await user.click(within(sheetTfBar).getByTestId("nw-tf-ytd"));
    expect(screen.queryByTestId("nw-snapshot-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-3")).toBeInTheDocument();

    // Click All -> all 3 snapshots return
    await user.click(within(sheetTfBar).getByTestId("nw-tf-all"));
    expect(screen.getByTestId("nw-snapshot-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-3")).toBeInTheDocument();
  });

  it("shows 1-click Show all reset button when a narrower timeframe matches 0 snapshots", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1500000",
          converted_balance_minor: "1500000",
          staleness: "fresh",
        }),
      ],
      snapshots: [
        makeSnap(1, "2024-06-01", "1000000"), // Older than 1Y / YTD / 3M
      ],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /Net worth/i }));

    // Boxes mode: select 3M -> 0 matches -> shows nw-tf-reset-btn
    await user.click(await screen.findByTestId("nw-tf-3m"));
    expect(screen.queryByTestId("nw-snapshot-row-1")).not.toBeInTheDocument();
    const resetBtn = screen.getByTestId("nw-tf-reset-btn");
    expect(resetBtn).toHaveTextContent("Clear filters");

    await user.click(resetBtn);
    expect(screen.getByTestId("nw-tf-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-snapshot-row-1")).toBeInTheDocument();

    // Spreadsheet mode: select YTD -> 0 matches -> shows nw-tf-reset-btn -> click restores All
    const toggle = screen.getByTestId("net-worth-view-mode");
    await user.click(within(toggle).getByRole("button", { name: /Spreadsheet/i }));

    await waitFor(() => {
      expect(screen.getByTestId("net-worth-spreadsheet")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("nw-tf-ytd"));
    expect(screen.queryByTestId("nw-snapshot-row-1")).not.toBeInTheDocument();
    const sheetResetBtn = screen.getByTestId("nw-tf-reset-btn");
    await user.click(sheetResetBtn);
    expect(screen.getByTestId("nw-tf-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-snapshot-row-1")).toBeInTheDocument();
  });
});
