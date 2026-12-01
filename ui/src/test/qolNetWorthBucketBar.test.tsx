// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeNetWorthBucketBreakdown,
  formatBpsAsCssPercent,
  formatShareBps,
  NetWorthBucketBar,
  type NetWorthBucketSource,
} from "@/components/NetWorthBucketBar";
import { NetWorthScreen } from "@/components/NetWorthScreen";
import type { ActiveScreen } from "@/hooks/appDefaults";
import type { NetWorthOverviewDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

describe("computeNetWorthBucketBreakdown (exact BigInt math)", () => {
  it("computes exact basis-point shares and debt-to-assets ratio across all real buckets", () => {
    const source: NetWorthBucketSource = {
      buckets: [
        { bucket: "cash", total_minor: "2500000" }, // $25,000.00
        { bucket: "invested", total_minor: "5000000" }, // $50,000.00
        { bucket: "retirement", total_minor: "1500000" }, // $15,000.00
        { bucket: "real_estate", total_minor: "1000000" }, // $10,000.00
        { bucket: "liability", total_minor: "-1250000" }, // -$12,500.00
      ],
    };

    const result = computeNetWorthBucketBreakdown(source);

    expect(result.hasData).toBe(true);
    expect(result.totalAssetsMinor).toBe(10000000n);
    expect(result.liabilitiesMinor).toBe(-1250000n);
    expect(result.liabilitiesAbsMinor).toBe(1250000n);
    expect(result.debtToAssetBps).toBe(1250n); // 12.50%
    expect(formatShareBps(result.debtToAssetBps!)).toBe("12.5%");

    expect(result.assetSegments.map((s) => [s.key, s.shareBps])).toEqual([
      ["cash", 2500n],
      ["invested", 5000n],
      ["retirement", 1500n],
      ["real_estate", 1000n],
    ]);
    expect(formatBpsAsCssPercent(2500n)).toBe("25.00%");
    expect(formatBpsAsCssPercent(3333n)).toBe("33.33%");
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER with half-away-from-zero rounding", () => {
    const bigCash = 900719925474099301n; // > 2^53 - 1
    const bigInvested = 900719925474099301n;
    const bigLiability = -900719925474099301n;

    const result = computeNetWorthBucketBreakdown({
      buckets: [
        { bucket: "cash", total_minor: bigCash.toString() },
        { bucket: "invested", total_minor: bigInvested.toString() },
        { bucket: "liability", total_minor: bigLiability.toString() },
      ],
    });

    expect(result.totalAssetsMinor).toBe(bigCash + bigInvested);
    expect(result.assetSegments[0]!.amountMinor).toBe(bigCash);
    expect(result.assetSegments[0]!.shareBps).toBe(5000n);
    expect(result.assetSegments[1]!.shareBps).toBe(5000n);
    expect(result.debtToAssetBps).toBe(5000n);
    expect(formatShareBps(5000n)).toBe("50.0%");

    // 1 / 3 -> 3333.33... bps -> 3333n -> 33.3%; 2 / 3 -> 6666.66... bps -> 6667n -> 66.7%
    const thirds = computeNetWorthBucketBreakdown({
      buckets: [
        { bucket: "cash", total_minor: "1" },
        { bucket: "invested", total_minor: "2" },
      ],
    });
    expect(thirds.assetSegments[0]!.shareBps).toBe(3333n);
    expect(thirds.assetSegments[1]!.shareBps).toBe(6667n);
    expect(formatShareBps(3333n)).toBe("33.3%");
    expect(formatShareBps(6667n)).toBe("66.7%");
  });

  it("handles zero assets, empty buckets, and liabilities-only states without divide-by-zero", () => {
    const empty = computeNetWorthBucketBreakdown({ buckets: [] });
    expect(empty.hasData).toBe(false);
    expect(empty.assetSegments).toEqual([]);
    expect(empty.totalAssetsMinor).toBe(0n);
    expect(empty.debtToAssetBps).toBeNull();

    const debtOnly = computeNetWorthBucketBreakdown({
      buckets: [
        { bucket: "cash", total_minor: "0" },
        { bucket: "liability", total_minor: "-450000" },
      ],
    });
    expect(debtOnly.hasData).toBe(true);
    expect(debtOnly.assetSegments).toEqual([]);
    expect(debtOnly.liabilitiesAbsMinor).toBe(450000n);
    expect(debtOnly.debtToAssetBps).toBeNull();
  });

  it("includes positive unallocated_minor when present on snapshots", () => {
    const withUnalloc = computeNetWorthBucketBreakdown({
      buckets: [{ bucket: "cash", total_minor: "750000" }],
      unallocated_minor: "250000",
    });
    expect(withUnalloc.assetSegments.map((s) => [s.key, s.shareBps])).toEqual([
      ["cash", 7500n],
      ["unallocated", 2500n],
    ]);
  });
});

describe("NetWorthBucketBar component", () => {
  const sampleSource: NetWorthBucketSource = {
    buckets: [
      { bucket: "cash", total_minor: "2000000" }, // $20,000.00 (20.0%)
      { bucket: "invested", total_minor: "4000000" }, // $40,000.00 (40.0%)
      { bucket: "retirement", total_minor: "3000000" }, // $30,000.00 (30.0%)
      { bucket: "real_estate", total_minor: "1000000" }, // $10,000.00 (10.0%)
      { bucket: "liability", total_minor: "-1500000" }, // -$15,000.00 (15.0% debt-to-assets)
    ],
  };

  it("highlights the matching bar segment on legend hover/focus and navigates on click", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn<(screen: ActiveScreen) => void>();

    render(
      <I18nProvider>
        <NetWorthBucketBar
          source={sampleSource}
          reportingCurrency="USD"
          reportingScale={2}
          onNavigateToScreen={onNavigate}
        />
      </I18nProvider>,
    );

    const bar = screen.getByTestId("nw-bucket-bar");
    expect(bar).toBeInTheDocument();
    expect(screen.getByTestId("nw-bucket-debt-ratio")).toHaveTextContent("Debt-to-assets: 15.0%");

    const cashPill = screen.getByTestId("nw-bucket-pill-cash");
    const cashSeg = screen.getByTestId("nw-bucket-seg-cash");
    const investedSeg = screen.getByTestId("nw-bucket-seg-invested");

    // Hovering cash pill activates cash segment and dims sibling segments
    await user.hover(cashPill);
    expect(cashSeg).toHaveAttribute("data-active", "true");
    expect(cashSeg).toHaveClass("nw-bucket-seg--active");
    expect(investedSeg).toHaveClass("nw-bucket-seg--dim");

    await user.unhover(cashPill);
    expect(cashSeg).toHaveAttribute("data-active", "false");

    // Keyboard focus on retirement pill activates retirement segment
    const retirementPill = screen.getByTestId("nw-bucket-pill-retirement");
    const retirementSeg = screen.getByTestId("nw-bucket-seg-retirement");
    fireEvent.focus(retirementPill);
    expect(retirementSeg).toHaveAttribute("data-active", "true");
    expect(retirementSeg).toHaveClass("nw-bucket-seg--active");

    // Clicking pills navigates to the corresponding screens
    await user.click(cashPill);
    await user.click(screen.getByTestId("nw-bucket-pill-invested"));
    await user.click(retirementPill);
    await user.click(screen.getByTestId("nw-bucket-pill-real_estate"));
    await user.click(screen.getByTestId("nw-bucket-pill-liability"));

    expect(onNavigate).toHaveBeenNthCalledWith(1, "bank-accounts");
    expect(onNavigate).toHaveBeenNthCalledWith(2, "investments");
    expect(onNavigate).toHaveBeenNthCalledWith(3, "retirement");
    expect(onNavigate).toHaveBeenNthCalledWith(4, "assets-property");
    expect(onNavigate).toHaveBeenNthCalledWith(5, "credit-cards");
  });

  it("resets active highlight synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <I18nProvider>
        <NetWorthBucketBar
          source={sampleSource}
          reportingCurrency="USD"
          reportingScale={2}
          lockEpoch={1}
        />
      </I18nProvider>,
    );

    const cashPill = screen.getByTestId("nw-bucket-pill-cash");
    const cashSeg = screen.getByTestId("nw-bucket-seg-cash");
    await user.hover(cashPill);
    expect(cashSeg).toHaveAttribute("data-active", "true");

    rerender(
      <I18nProvider>
        <NetWorthBucketBar
          source={sampleSource}
          reportingCurrency="USD"
          reportingScale={2}
          lockEpoch={2}
        />
      </I18nProvider>,
    );

    expect(cashSeg).toHaveAttribute("data-active", "false");
    expect(cashSeg).not.toHaveClass("nw-bucket-seg--active");
  });

  it("redacts all raw currency amounts from the DOM when maskAmounts is true", () => {
    const { container } = render(
      <I18nProvider>
        <NetWorthBucketBar
          source={sampleSource}
          reportingCurrency="USD"
          reportingScale={2}
          maskAmounts={true}
        />
      </I18nProvider>,
    );

    const domText = container.textContent ?? "";
    expect(domText).not.toContain("20,000");
    expect(domText).not.toContain("40,000");
    expect(domText).not.toContain("30,000");
    expect(domText).not.toContain("10,000");
    expect(domText).not.toContain("15,000");

    // Proportional track collapses to a single neutral masked segment (zero width leak)
    expect(screen.queryByTestId("nw-bucket-seg-cash")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-bucket-seg-masked")).toHaveAttribute("data-masked", "true");

    const cashAmount = screen.getByTestId("nw-bucket-amount-cash");
    expect(cashAmount).toHaveClass("amount-masked");
    expect(cashAmount).toHaveAttribute("data-masked", "true");
    expect(cashAmount).toHaveTextContent("••••");

    // Relative percentages and debt ratio are also hidden when masked
    expect(screen.getByTestId("nw-bucket-pct-cash")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-bucket-pct-cash")).toHaveTextContent("••••");
    expect(screen.getByTestId("nw-bucket-debt-ratio")).toHaveTextContent("••••");
    expect(screen.getByTestId("nw-bucket-debt-ratio")).not.toHaveTextContent("15.0%");
  });

  it("renders cleanly inside NetWorthScreen in both Boxes and Spreadsheet views", async () => {
    const backend = createMockBackend();
    const overview: NetWorthOverviewDto = {
      live: {
        as_of: "2026-11-28",
        person_id: null,
        include_entities: true,
        buckets: [
          { bucket: "cash", total_minor: "3000000" },
          { bucket: "invested", total_minor: "7000000" },
          { bucket: "liability", total_minor: "-1000000" },
        ],
        total_minor: "9000000",
        gaps: [],
      },
      snapshots: [],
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
            onDataUpdated={async () => undefined}
            onLockedError={() => undefined}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("nw-bucket-bar")).toBeInTheDocument();
    expect(screen.getByTestId("nw-bucket-pct-cash")).toHaveTextContent("30.0%");
    expect(screen.getByTestId("nw-bucket-pct-invested")).toHaveTextContent("70.0%");
    expect(screen.getByTestId("nw-bucket-debt-ratio")).toHaveTextContent("Debt-to-assets: 10.0%");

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
            onDataUpdated={async () => undefined}
            onLockedError={() => undefined}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("net-worth-spreadsheet")).toBeInTheDocument();
      expect(screen.getByTestId("nw-bucket-bar")).toBeInTheDocument();
    });
  });
});
