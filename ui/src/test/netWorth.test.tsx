import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { selectGlobalPerson } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 4: Net Worth screen (stacked SVG chart, live filters, snapshot now, revise imported, delete)", () => {
  it("hides the inline entity filter for a household without an entity person", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /Net worth/i }));
    await screen.findByTestId("nw-live-total");
    expect(screen.queryByRole("checkbox", { name: "Include business entities" })).not.toBeInTheDocument();
    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-ledger-security"));
    expect(await screen.findByTestId("settings-book-include-entities")).toBeVisible();
  });

  it("filters live view by person share and include-entities while keeping stored snapshots household, plots unallocated series, and supports Snapshot Now / Revise / Delete", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: [
        {
          id: 1,
          legal_name: "qa-verify-adult-1",
          preferred_name: "qa-verify-adult-1",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
        {
          id: 2,
          legal_name: "qa-verify-adult-2",
          preferred_name: "qa-verify-adult-2",
          kind: "adult",
          color: "#00A878",
          relationship: "spouse",
          archived: false,
        },
        {
          id: 3,
          legal_name: "qa-verify-biz",
          preferred_name: "qa-verify-biz",
          kind: "entity",
          color: "#E07A2F",
          relationship: "business",
          archived: false,
        },
      ],
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-joint-cash",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000", // $10,000 joint -> $5,000 each
          converted_balance_minor: "1000000",
          staleness: "fresh",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          is_joint: true,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-biz-cash",
          kind: "checking",
          bucket: "cash",
          business: true,
          balance_minor: "400000", // $4,000 business
          converted_balance_minor: "400000",
          staleness: "fresh",
          owner_ids: [3],
          owner_names: ["qa-verify-biz"],
          is_joint: false,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "100000", // -$1,000 debt (owned by adult-1)
          converted_balance_minor: "100000",
          staleness: "fresh",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-unknown-acct",
          kind: "savings",
          bucket: "cash",
          balance_minor: null,
          converted_balance_minor: null,
          staleness: "unknown",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
      ],
      snapshots: [
        {
          id: 10,
          as_of: "2026-06-01",
          origin: "imported",
          revised: false,
          include_entities: true,
          unallocated_minor: "25000", // $250 unallocated plug on imported snapshot
          buckets: [{ bucket: "cash", total_minor: "800000" }],
          total_minor: "825000",
          gaps: [],
        },
      ],
    });

    render(<App client={backend.client} />);

    // Open Net worth screen
    await user.click(await screen.findByRole("button", { name: /Net worth/i }));

    // Household live total = $10,000 + $4,000 - $1,000 = $13,000, with 1 unknown gap
    await waitFor(() => {
      expect(screen.getByTestId("nw-live-total")).toHaveTextContent("$13,000.00");
    });
    expect(screen.getByTestId("nw-live-gaps")).toHaveTextContent(
      "qa-verify-unknown-acct · Unknown balance",
    );

    // Imported snapshot renders distinct `unallocated` bar segment & badge
    const chartSvg = screen.getByTestId("nw-chart-svg");
    expect(chartSvg.querySelector('[data-series="unallocated"]')).toBeInTheDocument();
    expect(screen.getByTestId("nw-origin-10")).toHaveTextContent("Imported");
    expect(screen.getByTestId("nw-unallocated-10")).toHaveTextContent("$250.00");

    // Toggle Include business entities OFF -> drops $4,000 business account -> live total = $9,000
    await user.click(screen.getByLabelText("Include business entities"));
    await waitFor(() => {
      expect(screen.getByTestId("nw-live-total")).toHaveTextContent("$9,000.00");
    });

    // Person filter for qa-verify-adult-1 -> $5,000 joint share - $1,000 card = $4,000
    await selectGlobalPerson(user, 1);
    await waitFor(() => {
      expect(screen.getByTestId("nw-live-total")).toHaveTextContent("$4,000.00");
      expect(screen.getByTestId("nw-live-scope")).toHaveTextContent(
        "qa-verify-adult-1 attributed share",
      );
    });

    // Click Snapshot Now -> writes today's HOUSEHOLD snapshot ($13,000) and draws total polyline across 2 points
    await user.click(screen.getByRole("button", { name: "Snapshot now" }));
    await waitFor(() => {
      expect(screen.getByTestId("nw-chart-total-line")).toBeInTheDocument();
      expect(screen.getByTestId("nw-snap-total-11")).toHaveTextContent("$13,000.00");
    });

    // Explicitly Revise imported snapshot #10 -> origin becomes Computed, Revised badge appears, unallocated disappears
    const importedRow = screen.getByTestId("nw-snapshot-row-10");
    await user.click(within(importedRow).getByRole("button", { name: "Revise" }));
    await waitFor(() => {
      expect(screen.getByTestId("nw-origin-10")).toHaveTextContent("Computed");
      expect(screen.getByTestId("nw-revised-10")).toHaveTextContent("Revised");
      expect(screen.queryByTestId("nw-unallocated-10")).not.toBeInTheDocument();
    });

    // Delete snapshot #10 after confirming in themed ConfirmDialog.
    await user.click(
      within(screen.getByTestId("nw-snapshot-row-10")).getByRole("button", { name: "Delete" }),
    );
    expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-dialog-confirm"));
    await waitFor(() => {
      expect(screen.queryByTestId("nw-snapshot-row-10")).not.toBeInTheDocument();
    });
  });
});
