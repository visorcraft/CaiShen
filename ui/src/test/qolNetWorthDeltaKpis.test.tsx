// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeDeltaPctBps,
  computeNetWorthDeltas,
  formatDeltaPctBps,
  NetWorthDeltaKpiStrip,
} from "@/components/NetWorthDeltaKpiStrip";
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

describe("computeNetWorthDeltas (pure BigInt math)", () => {
  it("computes vs. Prior, cross-year YTD baseline, and All-Time High (at peak)", () => {
    // Deliberately unsorted input to verify chronological sorting.
    const snapshots: SnapshotDto[] = [
      makeSnap(3, "2026-06-01", "11000000"), // $110,000.00
      makeSnap(1, "2025-11-01", "9500000"), // $95,000.00
      makeSnap(2, "2025-12-31", "10000000"), // $100,000.00 (preferred YTD baseline)
      makeSnap(4, "2026-03-01", "10500000"), // $105,000.00
    ];

    const deltas = computeNetWorthDeltas(11500000n, snapshots, "2026-11-26");

    // vs. Prior: $115,000 - $110,000 = +$5,000 (+4.55% -> 455 bps -> +4.6%)
    expect(deltas.vsPrior).not.toBeNull();
    expect(deltas.vsPrior!.deltaMinor).toBe(500000n);
    expect(deltas.vsPrior!.baselineDate).toBe("2026-06-01");
    expect(deltas.vsPrior!.pctBps).toBe(455n);
    expect(formatDeltaPctBps(deltas.vsPrior!.pctBps!, deltas.vsPrior!.deltaMinor)).toBe("+4.6%");

    // YTD: $115,000 vs 2025-12-31 ($100,000) = +$15,000 (+15.0%)
    expect(deltas.ytd).not.toBeNull();
    expect(deltas.ytd!.deltaMinor).toBe(1500000n);
    expect(deltas.ytd!.baselineDate).toBe("2025-12-31");
    expect(deltas.ytd!.pctBps).toBe(1500n);
    expect(formatDeltaPctBps(deltas.ytd!.pctBps!, deltas.ytd!.deltaMinor)).toBe("+15.0%");

    // All-Time High: live $115,000 is the new peak
    expect(deltas.allTimeHigh).not.toBeNull();
    expect(deltas.allTimeHigh!.peakMinor).toBe(11500000n);
    expect(deltas.allTimeHigh!.peakDate).toBe("2026-11-26");
    expect(deltas.allTimeHigh!.isAtPeak).toBe(true);
    expect(deltas.allTimeHigh!.deltaFromPeakMinor).toBe(0n);
  });

  it("falls back to earliest same-year snapshot for YTD and detects drawdown below All-Time High", () => {
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2026-01-15", "18000000"), // $180,000.00 (same-year YTD baseline)
      makeSnap(2, "2026-05-01", "20000000"), // $200,000.00 (All-Time High)
      makeSnap(3, "2026-11-26", "19760000"), // $197,600.00 (snapshot taken today)
    ];

    const deltas = computeNetWorthDeltas(19760000n, snapshots, "2026-11-26");

    // Since today's snapshot exists, vs. Prior compares against 2026-05-01 ($200,000), not today.
    expect(deltas.vsPrior).not.toBeNull();
    expect(deltas.vsPrior!.baselineDate).toBe("2026-05-01");
    expect(deltas.vsPrior!.deltaMinor).toBe(-240000n);
    expect(deltas.vsPrior!.pctBps).toBe(-120n);
    expect(formatDeltaPctBps(deltas.vsPrior!.pctBps!, deltas.vsPrior!.deltaMinor)).toBe("-1.2%");

    // YTD compares against earliest 2026 snapshot (2026-01-15, $180,000)
    expect(deltas.ytd).not.toBeNull();
    expect(deltas.ytd!.baselineDate).toBe("2026-01-15");
    expect(deltas.ytd!.deltaMinor).toBe(1760000n);

    // All-Time High: $200,000 on 2026-05-01, currently -$2,400 (-1.2%) below peak
    expect(deltas.allTimeHigh).not.toBeNull();
    expect(deltas.allTimeHigh!.peakMinor).toBe(20000000n);
    expect(deltas.allTimeHigh!.peakDate).toBe("2026-05-01");
    expect(deltas.allTimeHigh!.isAtPeak).toBe(false);
    expect(deltas.allTimeHigh!.deltaFromPeakMinor).toBe(-240000n);
    expect(deltas.allTimeHigh!.deltaFromPeakPctBps).toBe(-120n);
  });

  it("handles negative-to-positive transitions with abs(denom) and avoids division by zero", () => {
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2025-12-31", "0"),
      makeSnap(2, "2026-06-01", "-100000"), // -$1,000.00
    ];

    const deltas = computeNetWorthDeltas(50000n, snapshots, "2026-11-26");

    // -$1,000 -> +$500 = +$1,500; abs(-$1,000) = $1,000 -> +150.0%
    expect(deltas.vsPrior).not.toBeNull();
    expect(deltas.vsPrior!.deltaMinor).toBe(150000n);
    expect(deltas.vsPrior!.pctBps).toBe(15000n);
    expect(formatDeltaPctBps(deltas.vsPrior!.pctBps!, deltas.vsPrior!.deltaMinor)).toBe("+150.0%");

    // Baseline 0n -> pctBps is null (no divide-by-zero)
    expect(deltas.ytd).not.toBeNull();
    expect(deltas.ytd!.deltaMinor).toBe(50000n);
    expect(deltas.ytd!.pctBps).toBeNull();
    expect(computeDeltaPctBps(100n, 0n)).toBeNull();
  });

  it("gracefully handles 0-1 snapshots and preserves large BigInt precision", () => {
    // 0 snapshots, null current
    const empty = computeNetWorthDeltas(null, [], "2026-11-26");
    expect(empty.vsPrior).toBeNull();
    expect(empty.ytd).toBeNull();
    expect(empty.allTimeHigh).toBeNull();

    // 1 snapshot taken today only -> vsPrior & ytd are null, ATH is at peak
    const singleToday = computeNetWorthDeltas(
      500000n,
      [makeSnap(1, "2026-11-26", "500000")],
      "2026-11-26",
    );
    expect(singleToday.vsPrior).toBeNull();
    expect(singleToday.ytd).toBeNull();
    expect(singleToday.allTimeHigh?.isAtPeak).toBe(true);

    // Exact BigInt beyond Number.MAX_SAFE_INTEGER (2^53 - 1 = 9007199254740991)
    const bigBase = 900719925474099300n;
    const bigCurr = 900719925474099301n;
    const bigDeltas = computeNetWorthDeltas(
      bigCurr,
      [makeSnap(1, "2025-12-31", bigBase.toString())],
      "2026-11-26",
    );
    expect(bigDeltas.vsPrior?.deltaMinor).toBe(1n);
    expect(bigDeltas.ytd?.deltaMinor).toBe(1n);
    expect(bigDeltas.allTimeHigh?.peakMinor).toBe(bigCurr);
  });
});

describe("NetWorthDeltaKpiStrip UI & NetWorthScreen integration", () => {
  it("renders period-over-period delta KPI cards in both Boxes and Spreadsheet views on NetWorthScreen", async () => {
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
        makeSnap(1, "2025-12-31", "1000000"), // $10,000.00 (YTD baseline)
        makeSnap(2, "2026-06-01", "1200000"), // $12,000.00 (Prior snapshot)
      ],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /Net worth/i }));

    // Boxes view: KPI strip is visible with exact deltas
    const strip = await screen.findByTestId("nw-delta-kpi-strip");
    expect(within(strip).getByTestId("nw-kpi-vs-prior-value")).toHaveTextContent("+$3,000.00");
    expect(within(strip).getByTestId("nw-kpi-vs-prior-value")).toHaveClass("nw-delta--up");
    expect(within(strip).getByTestId("nw-kpi-vs-prior-pct")).toHaveTextContent("+25.0%");
    expect(within(strip).getByTestId("nw-kpi-vs-prior-pct")).toHaveClass("kpi-tone-badge--fresh");

    expect(within(strip).getByTestId("nw-kpi-ytd-value")).toHaveTextContent("+$5,000.00");
    expect(within(strip).getByTestId("nw-kpi-ytd-pct")).toHaveTextContent("+50.0%");

    expect(within(strip).getByTestId("nw-kpi-ath-value")).toHaveTextContent("$15,000.00");
    expect(within(strip).getByTestId("nw-kpi-ath-badge")).toHaveTextContent("At peak");

    // Switch to Spreadsheet view: KPI strip remains visible with identical values
    const toggle = screen.getByTestId("net-worth-view-mode");
    await user.click(within(toggle).getByRole("button", { name: /Spreadsheet/i }));

    await waitFor(() => {
      expect(screen.getByTestId("net-worth-spreadsheet")).toBeInTheDocument();
    });
    const sheetStrip = screen.getByTestId("nw-delta-kpi-strip");
    expect(within(sheetStrip).getByTestId("nw-kpi-vs-prior-value")).toHaveTextContent("+$3,000.00");
    expect(within(sheetStrip).getByTestId("nw-kpi-ytd-value")).toHaveTextContent("+$5,000.00");
    expect(within(sheetStrip).getByTestId("nw-kpi-ath-value")).toHaveTextContent("$15,000.00");
  });

  it("masks all monetary amounts and percentage deltas when maskAmounts=true (including below-peak drawdown)", () => {
    const snapshots: SnapshotDto[] = [
      makeSnap(1, "2025-12-31", "18000000"), // $180,000
      makeSnap(2, "2026-05-01", "20000000"), // $200,000 peak
    ];

    render(
      <I18nProvider>
        <ContextMenuProvider>
          <NetWorthDeltaKpiStrip
            currentNetWorthMinor={19760000n}
            snapshots={snapshots}
            todayIso="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    // Negative vs. Prior: masked value and masked % pill (semantic tones suppressed)
    expect(screen.getByTestId("nw-kpi-vs-prior-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-kpi-vs-prior-value")).not.toHaveClass("nw-delta--down");
    expect(screen.getByTestId("nw-kpi-vs-prior-pct")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-kpi-vs-prior-pct")).not.toHaveClass("kpi-tone-badge--stale");

    // Positive YTD: masked value and masked % pill (semantic tones suppressed)
    expect(screen.getByTestId("nw-kpi-ytd-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-kpi-ytd-value")).not.toHaveClass("nw-delta--up");
    expect(screen.getByTestId("nw-kpi-ytd-pct")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-kpi-ytd-pct")).not.toHaveClass("kpi-tone-badge--fresh");

    // All-Time High below peak: masked peak value, and drawdown/at-peak indicators suppressed so
    // DOM presence never leaks whether current net worth is at peak or below peak.
    expect(screen.getByTestId("nw-kpi-ath-value")).toHaveClass("amount-masked");
    expect(screen.queryByTestId("nw-kpi-ath-from-peak")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-kpi-ath-badge")).not.toBeInTheDocument();
  });

  it("renders graceful Needs 2+ snapshots fallback when 0 snapshots exist", () => {
    render(
      <I18nProvider>
        <ContextMenuProvider>
          <NetWorthDeltaKpiStrip
            currentNetWorthMinor={null}
            snapshots={[]}
            todayIso="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("nw-kpi-vs-prior-sub")).toHaveTextContent("Needs 2+ snapshots");
    expect(screen.getByTestId("nw-kpi-ytd-sub")).toHaveTextContent("Needs 2+ snapshots");
    expect(screen.getByTestId("nw-kpi-ath-sub")).toHaveTextContent("Needs 2+ snapshots");
  });
});
