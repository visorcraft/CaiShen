// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Cross-Screen Mutation Nav-Count & Staleness Refresh Cohesion (QoL Iteration 091)", () => {
  it("creating a Credit Card via topbar + Account while on Credit Cards immediately displays the new card and increments sidebar navCounts", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-existing-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "12000",
          converted_balance_minor: "12000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: "500000",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Credit cards
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await screen.findByText("qa-verify-existing-card");

    expect(screen.getByTestId("nav-count-credit-cards")).toHaveTextContent("1");
    expect(screen.getByTestId("nav-count-register")).toHaveTextContent("1");
    expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("0");

    // Open topbar + Account dialog (defaults to Credit card on Credit cards screen)
    await user.click(screen.getByRole("button", { name: "Add account" }));
    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText(/Account name/i);
    await user.type(nameInput, "qa-verify-new-travel-card");
    await user.click(within(dialog).getByRole("button", { name: /^Save$/i }));

    // New card appears immediately on Credit cards AND sidebar navCounts increment
    await waitFor(() => {
      expect(screen.getByText("qa-verify-new-travel-card")).toBeInTheDocument();
      expect(screen.getByTestId("nav-count-credit-cards")).toHaveTextContent("2");
      expect(screen.getByTestId("nav-count-register")).toHaveTextContent("2");
      expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("1");
    });
  });

  it("updating and confirming balance via RowDetailDrawer Quick Balance on Credit Cards and Needs Review updates active screen, selectedRow, and navCounts without redundant core reloads", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-stale-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "25000",
          converted_balance_minor: "25000",
          staleness: "stale",
          last_checked: "2026-09-01",
          credit_limit_minor: "200000",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-stale-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          staleness: "stale",
          last_checked: "2026-09-01",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("2");

    // Navigate to Credit Cards and open RowDetailDrawer on the stale card
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await screen.findByText("qa-verify-stale-card");
    await user.click(screen.getByRole("button", { name: "Details" }));

    const quickInput = (await screen.findByTestId(
      "drawer-quick-balance-input",
    )) as HTMLInputElement;
    expect(quickInput.value).toBe("250.00");

    const beforeSave = backend.calls.length;
    fireEvent.change(quickInput, { target: { value: "310.50" } });
    fireEvent.click(screen.getByTestId("drawer-quick-balance-save"));

    // Active screen row, selectedRow input, and sidebar needs-review count all update cleanly
    await waitFor(() => {
      expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("1");
      expect(quickInput.value).toBe("310.50");
      expect(screen.getAllByText("$310.50").length).toBeGreaterThanOrEqual(2);
    });

    // Scoped refresh check: no redundant refreshCore (book_status/list_people) and only 1 get_nav_counts!
    const saveCalls = backend.calls.slice(beforeSave).map((c) => c.command);
    expect(saveCalls).not.toContain("book_status");
    expect(saveCalls).not.toContain("list_people");
    expect(saveCalls.filter((c) => c === "get_nav_counts")).toHaveLength(1);

    // Close drawer, switch to Needs review -> stale card is gone, only checking remains
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /^Needs review/i }));
    await screen.findByTestId("review-row-2");
    expect(screen.queryByTestId("review-row-1")).not.toBeInTheDocument();

    // Open RowDetailDrawer from Needs review and click Confirm unchanged
    await user.click(within(screen.getByTestId("review-row-2")).getByRole("button", { name: "Details" }));
    const confirmBtn = await screen.findByTestId("drawer-quick-confirm-btn");
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("0");
      expect(screen.queryByTestId("review-row-2")).not.toBeInTheDocument();
    });
  });

  it("editing notes and closing an account on Credit Cards shows fresh data when switching to Register, and never returns a stale cached row in RowDetailDrawer", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-cohesion-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: "150000",
          notes: "Initial card note",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-cohesion-brokerage",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          staleness: "fresh",
          last_checked: "2026-11-26",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Visit Register first so accountsView is populated at version 1
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");
    await screen.findByTestId("balance-cell-2");
    expect(screen.getByTestId("nav-count-register")).toHaveTextContent("2");

    // Switch to Credit Cards, open RowDetailDrawer, edit ordinary notes inline
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await screen.findByText("qa-verify-cohesion-card");
    await user.click(screen.getByRole("button", { name: "Details" }));

    await user.click(await screen.findByTestId("drawer-notes-edit-btn"));
    const notesTextarea = screen.getByTestId("drawer-notes-textarea");
    await user.clear(notesTextarea);
    await user.type(notesTextarea, "Updated cohesion note");
    await user.click(screen.getByTestId("drawer-notes-save-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent("Updated cohesion note");
    });

    // Close the zero-balance card from RowDetailDrawer
    await user.click(screen.getByTestId("detail-close-account-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("nav-count-credit-cards")).toHaveTextContent("0");
      expect(screen.getByTestId("nav-count-register")).toHaveTextContent("1");
    });

    // Close drawer and switch to Credit Cards "All" filter -> sidebar count stays canonical open count (0)
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /^All/i }));
    await screen.findByText("qa-verify-cohesion-card");
    expect(screen.getByTestId("nav-count-credit-cards")).toHaveTextContent("0");

    // Re-open RowDetailDrawer on the closed card -> must show fresh version (Reopen button + updated note), not stale v1 from Register!
    await user.click(screen.getByRole("button", { name: "Details" }));
    await waitFor(() => {
      expect(screen.getByTestId("detail-reopen-account-btn")).toBeInTheDocument();
      expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent("Updated cohesion note");
    });
    await user.keyboard("{Escape}");

    // Switch back to Register (Open filter) -> closed card is gone, only brokerage remains
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();
      expect(screen.queryByTestId("balance-cell-1")).not.toBeInTheDocument();
    });
  });
});
