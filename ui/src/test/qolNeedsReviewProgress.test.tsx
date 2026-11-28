// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountRowDto, NeedsReviewDto, ViewMode } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeReviewData(rows: AccountRowDto[], today = "2026-11-26"): NeedsReviewDto {
  return {
    today,
    rows,
    footer: {
      visible_total_minor: "400000",
      household_total_minor: "400000",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    },
    snapshot: null,
  };
}

function makeTwoStaleRows(): AccountRowDto[] {
  return [
    makeQaRow({
      id: 201,
      name: "qa-verify-progress-checking",
      kind: "checking",
      staleness: "stale",
      balance_minor: "150000",
      converted_balance_minor: "150000",
      last_checked: "2026-08-01",
      version: 2,
    }),
    makeQaRow({
      id: 202,
      name: "qa-verify-progress-savings",
      kind: "savings",
      staleness: "stale",
      balance_minor: "250000",
      converted_balance_minor: "250000",
      last_checked: "2026-08-02",
      version: 3,
    }),
  ];
}

function renderStatefulReview(opts?: { viewMode?: ViewMode; rows?: AccountRowDto[] }) {
  const initialRows = opts?.rows ?? makeTwoStaleRows();
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-26",
    accounts: initialRows,
  });

  function Harness({ lockEpoch }: { lockEpoch: number }) {
    const [reviewData, setReviewData] = useState<NeedsReviewDto>(() =>
      makeReviewData(initialRows),
    );
    const refreshFromBackend = async () => {
      const next = await backend.client.needsReview();
      setReviewData(next);
    };

    return (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <NeedsReviewScreen
              client={backend.client}
              data={reviewData}
              reportingCurrency="USD"
              reportingScale={2}
              viewMode={opts?.viewMode ?? "spreadsheet"}
              lockEpoch={lockEpoch}
              onDataUpdated={refreshFromBackend}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>
    );
  }

  const utils = render(<Harness lockEpoch={0} />);
  return {
    ...utils,
    backend,
    bumpLockEpoch: (nextEpoch: number) => utils.rerender(<Harness lockEpoch={nextEpoch} />),
  };
}

describe("Iteration 013: Needs Review session progress bar", () => {
  it("stays hidden before any review action is taken", () => {
    renderStatefulReview({ viewMode: "spreadsheet" });
    expect(screen.queryByTestId("review-progress-bar")).not.toBeInTheDocument();
  });

  it("updates to 50% after confirming 1 of 2 items and 100% All caught up after closing the last item", async () => {
    const user = userEvent.setup();
    renderStatefulReview({ viewMode: "spreadsheet" });

    expect(screen.queryByTestId("review-progress-bar")).not.toBeInTheDocument();

    // Confirm first row unchanged
    await user.click(screen.getByTestId("review-sheet-confirm-201"));

    await waitFor(() => {
      const bar = screen.getByTestId("review-progress-bar");
      expect(bar).toHaveAttribute("role", "progressbar");
      expect(bar).toHaveAttribute("aria-valuemin", "0");
      expect(bar).toHaveAttribute("aria-valuemax", "100");
      expect(bar).toHaveAttribute("aria-valuenow", "50");
    });

    expect(screen.getByTestId("review-progress-summary")).toHaveTextContent(
      "1 reviewed · 1 remaining",
    );
    expect(screen.getByTestId("review-progress-pct")).toHaveTextContent("50%");

    // Close the remaining row
    await user.click(screen.getByTestId("review-sheet-close-202"));

    await waitFor(() => {
      const bar = screen.getByTestId("review-progress-bar");
      expect(bar).toHaveAttribute("aria-valuenow", "100");
    });

    expect(screen.getByTestId("review-progress-summary")).toHaveTextContent(
      "2 reviewed · All caught up!",
    );
    expect(screen.getByTestId("review-progress-pct")).toHaveTextContent("100%");
    expect(
      screen.getByTestId("review-progress-bar").querySelector(".review-progress-fill--complete"),
    ).toBeInTheDocument();
  });

  it("increments by succeededCount on bulk confirm", async () => {
    const user = userEvent.setup();
    renderStatefulReview({ viewMode: "spreadsheet" });

    await user.click(screen.getByTestId("review-select-all"));
    await user.click(screen.getByTestId("review-bulk-confirm-btn"));

    await waitFor(() => {
      const bar = screen.getByTestId("review-progress-bar");
      expect(bar).toHaveAttribute("aria-valuenow", "100");
    });

    expect(screen.getByTestId("review-progress-summary")).toHaveTextContent(
      "2 reviewed · All caught up!",
    );
    expect(screen.getByTestId("review-progress-pct")).toHaveTextContent("100%");
  });

  it("resets the progress bar cleanly when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const { bumpLockEpoch } = renderStatefulReview({ viewMode: "spreadsheet" });

    await user.click(screen.getByTestId("review-sheet-confirm-201"));

    await waitFor(() => {
      expect(screen.getByTestId("review-progress-bar")).toBeInTheDocument();
    });

    bumpLockEpoch(1);

    await waitFor(() => {
      expect(screen.queryByTestId("review-progress-bar")).not.toBeInTheDocument();
    });
  });
});
