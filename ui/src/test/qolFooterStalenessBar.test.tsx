// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  FooterAndSnapshot,
  computeStalenessDistribution,
} from "@/components/FooterAndSnapshot";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountRowDto, FooterDto, SnapshotDto } from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

const SAMPLE_FOOTER: FooterDto = {
  visible_total_minor: "150000",
  person_share_minor: "75000",
  household_total_minor: "250000",
  visible_excluded_count: 1,
  household_excluded_count: 1,
  credit_limit_total_minor: "500000",
  pending_total_minor: "12000",
  annual_fee_total_minor: "9500",
  open_card_balance_total_minor: "50000",
};

const SAMPLE_SNAPSHOT: SnapshotDto = {
  id: 1,
  as_of: "2026-11-28",
  origin: "computed",
  revised: false,
  include_entities: false,
  unallocated_minor: "0",
  total_minor: "250000",
  buckets: [
    { bucket: "cash", total_minor: "150000" },
    { bucket: "invested", total_minor: "100000" },
  ],
  gaps: [{ account_id: 6, reason: "unknown_balance", label: "qa-verify-unknown-1" }],
};

function makeStaleRows(): AccountRowDto[] {
  return [
    makeQaRow({ id: 1, name: "qa-verify-fresh-1", staleness: "fresh" }),
    makeQaRow({ id: 2, name: "qa-verify-fresh-2", staleness: "fresh" }),
    makeQaRow({ id: 3, name: "qa-verify-fresh-3", staleness: "fresh" }),
    makeQaRow({ id: 4, name: "qa-verify-aging-1", staleness: "aging" }),
    makeQaRow({ id: 5, name: "qa-verify-stale-1", staleness: "stale" }),
    makeQaRow({ id: 6, name: "qa-verify-unknown-1", staleness: "unknown", balance_minor: null, converted_balance_minor: null }),
  ];
}

describe("FooterAndSnapshot proportional staleness mini-bar and review gap pill", () => {
  it("computeStalenessDistribution accurately counts fresh, aging, stale, and unknown rows with exact integer percentages", () => {
    expect(computeStalenessDistribution([])).toEqual({
      fresh: 0,
      aging: 0,
      stale: 0,
      unknown: 0,
      total: 0,
      needsAttention: 0,
      freshPct: 0,
      agingPct: 0,
      stalePct: 0,
      unknownPct: 0,
    });

    const dist = computeStalenessDistribution(makeStaleRows());
    expect(dist.fresh).toBe(3);
    expect(dist.aging).toBe(1);
    expect(dist.stale).toBe(1);
    expect(dist.unknown).toBe(1);
    expect(dist.total).toBe(6);
    expect(dist.needsAttention).toBe(2);
    expect(dist.freshPct).toBe(50);
    expect(dist.freshPct + dist.agingPct + dist.stalePct + dist.unknownPct).toBe(100);
    expect(dist.agingPct).toBeGreaterThanOrEqual(16);
    expect(dist.stalePct).toBeGreaterThanOrEqual(16);
    expect(dist.unknownPct).toBeGreaterThanOrEqual(16);
  });

  it("renders footer-staleness-bar with proportional segments and legend counts, and omits it when rows is empty", () => {
    const rows = makeStaleRows();
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <FooterAndSnapshot
          footer={SAMPLE_FOOTER}
          snapshot={SAMPLE_SNAPSHOT}
          rows={rows}
          reportingCurrency="USD"
          reportingScale={2}
          isFiltered={false}
        />
      </I18nProvider>,
    );

    const bar = screen.getByTestId("footer-staleness-bar");
    expect(bar).toBeInTheDocument();
    expect(within(bar).getByText("Fresh 3")).toBeInTheDocument();
    expect(within(bar).getByText("Aging 1")).toBeInTheDocument();
    expect(within(bar).getByText("Stale 1")).toBeInTheDocument();
    expect(within(bar).getByText("Unknown 1")).toBeInTheDocument();

    expect(bar.querySelector(".footer-stale-seg--fresh")).toHaveAttribute("data-count", "3");
    expect(bar.querySelector(".footer-stale-seg--aging")).toHaveAttribute("data-count", "1");
    expect(bar.querySelector(".footer-stale-seg--stale")).toHaveAttribute("data-count", "1");
    expect(bar.querySelector(".footer-stale-seg--unknown")).toHaveAttribute("data-count", "1");

    // Empty rows omits staleness bar cleanly
    rerender(
      <I18nProvider initialLocale="en">
        <FooterAndSnapshot
          footer={SAMPLE_FOOTER}
          snapshot={SAMPLE_SNAPSHOT}
          rows={[]}
          reportingCurrency="USD"
          reportingScale={2}
          isFiltered={false}
        />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("footer-staleness-bar")).not.toBeInTheDocument();
  });

  it("invokes onOpenNeedsReview when clicking footer-review-gap-btn and hides the button when stale + unknown === 0", async () => {
    const user = userEvent.setup();
    const onOpenNeedsReview = vi.fn();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <FooterAndSnapshot
          footer={SAMPLE_FOOTER}
          snapshot={SAMPLE_SNAPSHOT}
          rows={makeStaleRows()}
          reportingCurrency="USD"
          reportingScale={2}
          isFiltered={false}
          onOpenNeedsReview={onOpenNeedsReview}
        />
      </I18nProvider>,
    );

    const btn = screen.getByTestId("footer-review-gap-btn");
    expect(btn).toHaveTextContent("Review 2 stale/unknown ->");
    await user.click(btn);
    expect(onOpenNeedsReview).toHaveBeenCalledTimes(1);

    // When all rows are fresh or aging (stale + unknown === 0), button is hidden
    rerender(
      <I18nProvider initialLocale="en">
        <FooterAndSnapshot
          footer={SAMPLE_FOOTER}
          snapshot={SAMPLE_SNAPSHOT}
          rows={[
            makeQaRow({ id: 1, name: "qa-verify-fresh", staleness: "fresh" }),
            makeQaRow({ id: 2, name: "qa-verify-aging", staleness: "aging" }),
          ]}
          reportingCurrency="USD"
          reportingScale={2}
          isFiltered={false}
          onOpenNeedsReview={onOpenNeedsReview}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("footer-staleness-bar")).toBeInTheDocument();
    expect(screen.queryByTestId("footer-review-gap-btn")).not.toBeInTheDocument();
  });

  it("starts with a masked one-line Register summary and reveals the full footer on demand", async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider initialLocale="en">
        <FooterAndSnapshot
          footer={SAMPLE_FOOTER}
          snapshot={SAMPLE_SNAPSHOT}
          rows={makeStaleRows()}
          reportingCurrency="USD"
          reportingScale={2}
          isFiltered={false}
          maskAmounts
          defaultCollapsed
        />
      </I18nProvider>,
    );

    const footer = screen.getByTestId("ledger-footer");
    const toggle = within(footer).getByRole("button", { name: "Expand register summary" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(footer).toHaveClass("footer-strip--compact");
    expect(within(footer).getByTestId("register-row-count")).toHaveTextContent("6 rows");
    expect(within(footer).getByTestId("register-row-count")).toHaveClass("mono-num");
    expect(within(footer).getByTestId("footer-visible-total").querySelector(".metric-value")).toHaveClass("amount-masked");
    expect(within(footer).getByTestId("snapshot-total")).toHaveClass("amount-masked");
    expect(within(footer).getByTestId("snapshot-total")).toHaveTextContent("••••");
    expect(within(footer).queryByTestId("footer-card-limit")).not.toBeInTheDocument();
    expect(within(footer).queryByTestId("footer-staleness-bar")).not.toBeInTheDocument();

    for (const [id, label] of [["excluded", "1 excluded"], ["stale", "Stale 1"], ["unknown", "Unknown 1"]] as const) {
      const badge = within(footer).getByTestId(`footer-compact-${id}`);
      expect(badge).toHaveTextContent(label);
      expect(badge.closest(".amount-masked")).toBeNull();
    }
    expect(screen.queryByTestId("footer-compact-review-btn")).toBeNull();

    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAccessibleName("Collapse register summary");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(footer).not.toHaveClass("footer-strip--compact");
    expect(within(footer).getByTestId("footer-card-limit")).toHaveTextContent("••••");
    expect(within(footer).getByTestId("footer-staleness-bar")).toBeInTheDocument();
    expect(within(footer).getByTestId("snapshot-summary")).toHaveTextContent("Cash: ••••");

    await user.click(toggle);
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(footer).toHaveClass("footer-strip--compact");
    expect(within(footer).queryByTestId("snapshot-summary")).not.toBeInTheDocument();
  });

  it("requests controlled collapse changes and shows compact review only for positive counts", async () => {
    const user = userEvent.setup();
    const onCollapsedChange = vi.fn();
    const onOpenNeedsReview = vi.fn();
    const footer = (collapsed: boolean, hasGaps = true) => (
      <FooterAndSnapshot
        collapsed={collapsed}
        onCollapsedChange={onCollapsedChange}
        onOpenNeedsReview={onOpenNeedsReview}
        footer={{ ...SAMPLE_FOOTER, visible_excluded_count: hasGaps ? 1 : 0 }}
        snapshot={SAMPLE_SNAPSHOT}
        rows={hasGaps ? makeStaleRows() : []}
        reportingCurrency="USD"
        reportingScale={2}
        isFiltered={false}
      />
    );
    const { rerender } = render(footer(true), { wrapper: I18nProvider });
    const review = screen.getByTestId("footer-compact-review-btn");
    expect(review).toHaveTextContent("Review 2 stale/unknown");
    await user.click(review);
    expect(onOpenNeedsReview).toHaveBeenCalledTimes(1);
    const toggle = screen.getByRole("button", { name: "Expand register summary" });
    await user.click(toggle);
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    rerender(footer(false));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(toggle);
    expect(onCollapsedChange).toHaveBeenLastCalledWith(true);
    rerender(footer(true, false));
    for (const id of ["excluded", "stale", "unknown", "review-btn"]) {
      expect(screen.queryByTestId(`footer-compact-${id}`)).toBeNull();
    }
  });

  it("masks monetary footer totals when maskAmounts=true while keeping staleness counts visible", () => {
    render(
      <I18nProvider initialLocale="en">
        <FooterAndSnapshot
          footer={SAMPLE_FOOTER}
          snapshot={SAMPLE_SNAPSHOT}
          rows={makeStaleRows()}
          reportingCurrency="USD"
          reportingScale={2}
          isFiltered={true}
          activePersonName="qa-verify-adult-1"
          showCardTotals={true}
          maskAmounts={true}
          onOpenNeedsReview={() => {}}
        />
      </I18nProvider>,
    );

    // Monetary footer totals carry amount-masked
    expect(
      screen.getByTestId("footer-visible-total").querySelector(".metric-value"),
    ).toHaveClass("amount-masked");
    expect(
      screen.getByTestId("footer-household-total").querySelector(".metric-value"),
    ).toHaveClass("amount-masked");
    expect(
      screen.getByTestId("footer-person-share").querySelector(".metric-value"),
    ).toHaveClass("amount-masked");
    expect(
      screen.getByTestId("footer-card-limit").querySelector(".metric-value"),
    ).toHaveClass("amount-masked");
    expect(
      screen.getByTestId("snapshot-total").querySelector(".amount-masked"),
    ).not.toBeNull();

    // Non-monetary counts (excluded count & staleness bar) stay unmasked
    expect(
      screen.getByTestId("footer-excluded-count").querySelector(".metric-value"),
    ).not.toHaveClass("amount-masked");

    const bar = screen.getByTestId("footer-staleness-bar");
    expect(bar.querySelector(".amount-masked")).toBeNull();
    expect(within(bar).getByText("Fresh 3")).not.toHaveClass("amount-masked");
    expect(within(bar).getByText("Stale 1")).not.toHaveClass("amount-masked");
  });
});
