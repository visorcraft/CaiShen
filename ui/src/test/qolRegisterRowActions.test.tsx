// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("RegisterGrid compact row actions and anchored more menu", () => {
  it("renders register-row-more alongside Files and Details, opens the anchored ContextMenu, and closes/reopens accounts", async () => {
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
          balance_minor: "125000",
          converted_balance_minor: "125000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          version: 3,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-closed-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          staleness: "fresh",
          last_checked: "2026-11-26",
          closed_on: "2026-10-01",
          version: 5,
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Show all accounts (open + closed) so both rows are visible.
    const statusFilter = screen.getByTestId("register-status-filter");
    await user.click(within(statusFilter).getByRole("button", { name: /^All/i }));
    await screen.findByTestId("balance-cell-2");

    // Row 1 renders Files, Details, and the anchored more-actions button.
    const row1 = screen.getByTestId("balance-cell-1").closest("[role='row']") as HTMLElement;
    expect(within(row1).getByTestId("row-attachments-btn-1")).toBeInTheDocument();
    expect(within(row1).getByRole("button", { name: "Details" })).toBeInTheDocument();
    const moreBtn1 = within(row1).getByTestId("register-row-more-1");
    expect(moreBtn1).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--icon",
      "register-row-more-btn",
    );
    expect(moreBtn1).toHaveAttribute("aria-haspopup", "menu");

    // Clicking the anchored button opens the row ContextMenu with all expected actions.
    await user.click(moreBtn1);
    const menu1 = await screen.findByRole("menu");
    expect(within(menu1).getByRole("menuitem", { name: "Confirm unchanged" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Open details" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Attachments" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Copy account name" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Copy balance" })).toBeInTheDocument();
    const closeItem = within(menu1).getByRole("menuitem", { name: "Close account" });
    expect(closeItem).toBeInTheDocument();

    // Clicking Close account inside the menu calls close_account cleanly.
    await user.click(closeItem);
    await waitFor(() => {
      const closeCall = backend.calls.find((c) => c.command === "close_account");
      expect(closeCall).toBeDefined();
      expect(closeCall?.args?.account_id).toBe(1);
    });

    // Closed row's anchored menu offers Reopen account.
    const moreBtn2 = screen.getByTestId("register-row-more-2");
    await user.click(moreBtn2);
    const menu2 = await screen.findByRole("menu");
    expect(within(menu2).getByRole("menuitem", { name: "Reopen account" })).toBeInTheDocument();
  });

  it("stops click propagation on register-row-more so clicking it does not steal active row selection", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-alpha",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-beta",
          kind: "savings",
          bucket: "cash",
          balance_minor: "75000",
          converted_balance_minor: "75000",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Select row 1 explicitly.
    const row1Balance = screen.getByTestId("balance-cell-1");
    await user.click(row1Balance);
    const row1 = row1Balance.closest("[role='row']") as HTMLElement;
    const row2 = screen.getByTestId("balance-cell-2").closest("[role='row']") as HTMLElement;
    expect(row1).toHaveClass("grid-row--active");
    expect(row2).not.toHaveClass("grid-row--active");

    // Clicking row 2's more button opens row 2's menu without changing active row selection to row 2.
    await user.click(screen.getByTestId("register-row-more-2"));
    await screen.findByRole("menu");
    expect(row1).toHaveClass("grid-row--active");
    expect(row2).not.toHaveClass("grid-row--active");
  });
});
