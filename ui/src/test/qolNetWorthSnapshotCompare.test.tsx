// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeSnapshotBucketDiff,
  computeSnapshotComparison,
  NetWorthSnapshotCompare,
} from "@/components/NetWorthSnapshotCompare";
import { NetWorthScreen } from "@/components/NetWorthScreen";
import type { NetWorthOverviewDto, SnapshotDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeSnapshot(
  id: number,
  asOf: string,
  totalMinor: string,
  buckets: Array<{ bucket: string; total_minor: string }>,
  unallocatedMinor = "0",
): SnapshotDto {
  return {
    id,
    as_of: asOf,
    origin: "computed",
    revised: false,
    include_entities: true,
    unallocated_minor: unallocatedMinor,
    buckets,
    total_minor: totalMinor,
    gaps: [],
  };
}

describe("computeSnapshotBucketDiff (exact BigInt math)", () => {
  it("preserves exact precision beyond Number.MAX_SAFE_INTEGER", () => {
    const bigFrom = 900719925474099300n; // > 2^53 - 1
    const bigTo = 900719925474099300n + 450359962737049650n; // +50.00%
    const diff = computeSnapshotBucketDiff(bigFrom, bigTo);

    expect(diff.fromMinor).toBe(bigFrom);
    expect(diff.toMinor).toBe(bigTo);
    expect(diff.deltaMinor).toBe(450359962737049650n);
    expect(diff.pctBps).toBe(5000n);
  });

  it("returns pctBps = null when baseline fromVal is 0n", () => {
    const upFromZero = computeSnapshotBucketDiff(0n, 250000n);
    expect(upFromZero.deltaMinor).toBe(250000n);
    expect(upFromZero.pctBps).toBeNull();

    const zeroToZero = computeSnapshotBucketDiff(0n, 0n);
    expect(zeroToZero.deltaMinor).toBe(0n);
    expect(zeroToZero.pctBps).toBeNull();
  });

  it("handles negative-to-positive transitions cleanly using abs(from)", () => {
    const diff = computeSnapshotBucketDiff(-10000n, 5000n);
    expect(diff.deltaMinor).toBe(15000n);
    expect(diff.pctBps).toBe(15000n); // +150.00%
  });

  it("applies strict half-away-from-zero rounding for positive and negative bps", () => {
    // 1 / 20000 = 0.005% = 0.5 bps -> rounds half away from zero to 1n
    expect(computeSnapshotBucketDiff(20000n, 20001n).pctBps).toBe(1n);
    expect(computeSnapshotBucketDiff(20000n, 19999n).pctBps).toBe(-1n);

    // 1 / 3 -> 3333.33... -> 3333n; 2 / 3 -> 6666.66... -> 6667n
    expect(computeSnapshotBucketDiff(300n, 400n).pctBps).toBe(3333n);
    expect(computeSnapshotBucketDiff(300n, 500n).pctBps).toBe(6667n);
    expect(computeSnapshotBucketDiff(300n, 100n).pctBps).toBe(-6667n);

    // Flat delta -> 0n
    expect(computeSnapshotBucketDiff(50000n, 50000n).pctBps).toBe(0n);
  });
});

describe("computeSnapshotComparison", () => {
  it("computes Net Worth + every real bucket, UTC day span, and liability direction", () => {
    const fromSnap = makeSnapshot(
      1,
      "2026-01-15",
      "10000000", // $100,000.00
      [
        { bucket: "cash", total_minor: "2000000" },
        { bucket: "invested", total_minor: "5000000" },
        { bucket: "retirement", total_minor: "3000000" },
        { bucket: "real_estate", total_minor: "2000000" },
        { bucket: "liability", total_minor: "-2000000" }, // -$20,000.00
      ],
      "0",
    );
    const toSnap = makeSnapshot(
      2,
      "2026-04-15",
      "12500000", // $125,000.00
      [
        { bucket: "cash", total_minor: "2500000" }, // +$5,000 (+25.0%)
        { bucket: "invested", total_minor: "6000000" }, // +$10,000 (+20.0%)
        { bucket: "retirement", total_minor: "3000000" }, // $0 (0.0%)
        { bucket: "real_estate", total_minor: "2000000" },
        { bucket: "other_asset", total_minor: "500000" }, // $0 -> $5,000 (pctBps = null)
        { bucket: "liability", total_minor: "-1500000" }, // -$20,000 -> -$15,000 (debt reduced -> favorable)
      ],
      "0",
    );

    const res = computeSnapshotComparison(fromSnap, toSnap);
    // Jan 15 -> Apr 15 in non-leap 2026 = 16 + 28 + 31 + 15 = 90 days
    expect(res.daysBetween).toBe(90);

    const byKey = new Map(res.rows.map((r) => [r.key, r]));
    expect(res.rows[0]!.key).toBe("net_worth");
    expect(byKey.get("net_worth")!.diff.deltaMinor).toBe(2500000n);
    expect(byKey.get("net_worth")!.diff.pctBps).toBe(2500n);
    expect(byKey.get("net_worth")!.tone).toBe("favorable");

    expect(byKey.get("cash")!.diff.deltaMinor).toBe(500000n);
    expect(byKey.get("cash")!.diff.pctBps).toBe(2500n);

    expect(byKey.get("other_asset")!.diff.fromMinor).toBe(0n);
    expect(byKey.get("other_asset")!.diff.toMinor).toBe(500000n);
    expect(byKey.get("other_asset")!.diff.pctBps).toBeNull();

    // Liability went from -$20k to -$15k -> debt decreased -> favorable
    const liability = byKey.get("liability")!;
    expect(liability.isLiability).toBe(true);
    expect(liability.diff.deltaMinor).toBe(500000n);
    expect(liability.tone).toBe("favorable");

    // Swapped: liability went from -$15k to -$20k -> debt increased -> unfavorable
    const reversed = computeSnapshotComparison(toSnap, fromSnap);
    expect(reversed.daysBetween).toBe(-90);
    const revLiability = reversed.rows.find((r) => r.key === "liability")!;
    expect(revLiability.diff.deltaMinor).toBe(-500000n);
    expect(revLiability.tone).toBe("unfavorable");
  });
});

describe("NetWorthSnapshotCompare component & NetWorthScreen integration", () => {
  const snapJan = makeSnapshot(10, "2026-01-01", "8000000", [
    { bucket: "cash", total_minor: "2000000" },
    { bucket: "invested", total_minor: "7000000" },
    { bucket: "liability", total_minor: "-1000000" },
  ]);
  const snapMar = makeSnapshot(11, "2026-03-01", "9500000", [
    { bucket: "cash", total_minor: "2500000" },
    { bucket: "invested", total_minor: "8000000" },
    { bucket: "liability", total_minor: "-1000000" },
  ]);
  const snapJun = makeSnapshot(12, "2026-06-01", "11000000", [
    { bucket: "cash", total_minor: "3000000" },
    { bucket: "invested", total_minor: "8500000" },
    { bucket: "liability", total_minor: "-500000" },
  ]);

  it("stays completely hidden when fewer than 2 snapshots exist", () => {
    const { rerender } = render(
      <I18nProvider>
        <NetWorthSnapshotCompare
          snapshots={[]}
          reportingCurrency="USD"
          reportingScale={2}
        />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("nw-compare-toggle-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-compare-panel")).not.toBeInTheDocument();

    rerender(
      <I18nProvider>
        <NetWorthSnapshotCompare
          snapshots={[snapJan]}
          reportingCurrency="USD"
          reportingScale={2}
        />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("nw-compare-toggle-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-compare-panel")).not.toBeInTheDocument();
  });

  it("opens, changes From/To selects, swaps, shows exact deltas, and collapses on Escape", async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <NetWorthSnapshotCompare
          snapshots={[snapJan, snapMar, snapJun]}
          reportingCurrency="USD"
          reportingScale={2}
        />
      </I18nProvider>,
    );

    const toggle = screen.getByTestId("nw-compare-toggle-btn");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("nw-compare-panel")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("nw-compare-panel")).toBeInTheDocument();

    // Defaults: From = snapMar (11), To = snapJun (12)
    const fromSelect = screen.getByTestId("nw-compare-from-select") as HTMLSelectElement;
    const toSelect = screen.getByTestId("nw-compare-to-select") as HTMLSelectElement;
    expect(fromSelect.value).toBe("11");
    expect(toSelect.value).toBe("12");

    // Mar ($95,000) -> Jun ($110,000): +$15,000.00
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("+$15,000.00");
    // Liability: -$10,000 -> -$5,000: +$5,000.00, favorable ("Debt reduced")
    expect(screen.getByTestId("nw-compare-row-liability")).toHaveAttribute(
      "data-tone",
      "favorable",
    );
    expect(screen.getByTestId("nw-compare-hint-liability")).toHaveTextContent("Debt reduced");

    // Change From to Jan (10): Jan ($80,000) -> Jun ($110,000): +$30,000.00 (+37.5%)
    await user.selectOptions(fromSelect, "10");
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("+$30,000.00");
    expect(screen.getByTestId("nw-compare-pct-net_worth")).toHaveTextContent("+37.5%");

    // Click Swap: Jun ($110,000) -> Jan ($80,000): -$30,000.00
    await user.click(screen.getByTestId("nw-compare-swap-btn"));
    expect(fromSelect.value).toBe("12");
    expect(toSelect.value).toBe("10");
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("-$30,000.00");
    expect(screen.getByTestId("nw-compare-row-liability")).toHaveAttribute(
      "data-tone",
      "unfavorable",
    );
    expect(screen.getByTestId("nw-compare-hint-liability")).toHaveTextContent("Debt increased");

    // Escape collapses the panel
    fireEvent.keyDown(screen.getByTestId("nw-compare-panel"), { key: "Escape" });
    expect(screen.queryByTestId("nw-compare-panel")).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("redacts all raw amounts from DOM when maskAmounts is true and resets synchronously on lockEpoch", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(
      <I18nProvider>
        <NetWorthSnapshotCompare
          snapshots={[snapJan, snapMar, snapJun]}
          reportingCurrency="USD"
          reportingScale={2}
          maskAmounts={true}
          lockEpoch={1}
        />
      </I18nProvider>,
    );

    await user.click(screen.getByTestId("nw-compare-toggle-btn"));
    expect(screen.getByTestId("nw-compare-panel")).toBeInTheDocument();

    // Change From select away from default
    await user.selectOptions(screen.getByTestId("nw-compare-from-select"), "10");
    expect((screen.getByTestId("nw-compare-from-select") as HTMLSelectElement).value).toBe("10");

    // Zero raw amounts in DOM when masked
    const domText = container.textContent ?? "";
    expect(domText).not.toContain("80,000");
    expect(domText).not.toContain("95,000");
    expect(domText).not.toContain("110,000");
    expect(domText).not.toContain("30,000");
    expect(domText).not.toContain("20,000");

    const fromCell = screen.getByTestId("nw-compare-from-net_worth");
    const toCell = screen.getByTestId("nw-compare-to-net_worth");
    const deltaCell = screen.getByTestId("nw-compare-delta-net_worth");
    expect(fromCell).toHaveClass("amount-masked");
    expect(toCell).toHaveClass("amount-masked");
    expect(deltaCell).toHaveClass("amount-masked");
    expect(fromCell).toHaveTextContent("••••");
    expect(toCell).toHaveTextContent("••••");
    expect(deltaCell).toHaveTextContent("••••");

    // Increment lockEpoch -> panel closes and selections reset synchronously
    rerender(
      <I18nProvider>
        <NetWorthSnapshotCompare
          snapshots={[snapJan, snapMar, snapJun]}
          reportingCurrency="USD"
          reportingScale={2}
          maskAmounts={true}
          lockEpoch={2}
        />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("nw-compare-panel")).not.toBeInTheDocument();

    // Reopen -> From should be back to default (11 = Mar), not stale 10 (Jan)
    await user.click(screen.getByTestId("nw-compare-toggle-btn"));
    expect((screen.getByTestId("nw-compare-from-select") as HTMLSelectElement).value).toBe("11");
    expect((screen.getByTestId("nw-compare-to-select") as HTMLSelectElement).value).toBe("12");
  });

  it("integrates cleanly into NetWorthScreen in both Boxes and Spreadsheet views and resets on lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend();
    const overview: NetWorthOverviewDto = {
      live: {
        as_of: "2026-06-01",
        person_id: null,
        include_entities: true,
        buckets: snapJun.buckets,
        total_minor: snapJun.total_minor,
        gaps: [],
      },
      snapshots: [snapJan, snapMar, snapJun],
      default_include_entities: true,
    };

    const { rerender } = render(
      <I18nProvider>
        <ContextMenuProvider>
          <NetWorthScreen
            client={backend.client}
            overview={overview}
            people={[]}
            filter={{ person_id: null, include_entities: true }}
            onFilterChange={() => undefined}
            viewMode="boxes"
            reportingCurrency="USD"
            reportingScale={2}
            lockEpoch={1}
            onDataUpdated={async () => undefined}
            onLockedError={() => undefined}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const toggle = screen.getByTestId("nw-compare-toggle-btn");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.getByTestId("nw-compare-panel")).toBeInTheDocument();

    // Switch to Spreadsheet view -> comparison panel stays cleanly rendered
    rerender(
      <I18nProvider>
        <ContextMenuProvider>
          <NetWorthScreen
            client={backend.client}
            overview={overview}
            people={[]}
            filter={{ person_id: null, include_entities: true }}
            onFilterChange={() => undefined}
            viewMode="spreadsheet"
            reportingCurrency="USD"
            reportingScale={2}
            lockEpoch={1}
            onDataUpdated={async () => undefined}
            onLockedError={() => undefined}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("net-worth-spreadsheet")).toBeInTheDocument();
      expect(screen.getByTestId("nw-compare-panel")).toBeInTheDocument();
    });

    // Lock epoch change closes comparison panel synchronously
    rerender(
      <I18nProvider>
        <ContextMenuProvider>
          <NetWorthScreen
            client={backend.client}
            overview={overview}
            people={[]}
            filter={{ person_id: null, include_entities: true }}
            onFilterChange={() => undefined}
            viewMode="spreadsheet"
            reportingCurrency="USD"
            reportingScale={2}
            lockEpoch={2}
            onDataUpdated={async () => undefined}
            onLockedError={() => undefined}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("nw-compare-panel")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-compare-toggle-btn")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});
