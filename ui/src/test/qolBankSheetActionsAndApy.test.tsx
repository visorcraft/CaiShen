// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("BankAccountsSpreadsheet compact Actions column and high-yield APY pill", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-hysa-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          last_checked: "2026-11-01",
          staleness: "aging",
          login_url: "https://bank.example.com/login",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-standard-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "420000",
          converted_balance_minor: "420000",
          last_checked: "2026-11-20",
          staleness: "fresh",
          login_url: null,
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-closed-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-10-15",
          staleness: "fresh",
          login_url: null,
          closed_on: "2026-10-20",
        }),
      ],
    });

    await backend.client.setCashAccountExtras({
      account_id: 1,
      apy_bps: 450,
    });
    await backend.client.setCashAccountExtras({
      account_id: 2,
      apy_bps: 25,
    });
    backend.calls.length = 0;
    return backend;
  }

  async function openBankAccountsSpreadsheet(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await user.click(await screen.findByTestId("bank-accounts-view-mode-spreadsheet"));
    return screen.findByTestId("bank-accounts-spreadsheet");
  }

  it("renders compact single-line .spreadsheet-action-group with zero .btn-row inside <td>, accurate column spans, and APY tier styling", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    const sheet = await openBankAccountsSpreadsheet(user);
    await user.click(screen.getByTestId("cash-status-filter-all"));

    expect(sheet.querySelector("td .btn-row")).toBeNull();

    const headers = sheet.querySelectorAll("thead th");
    expect(headers).toHaveLength(11);
    expect(headers[10]).toHaveClass("spreadsheet-th--actions");

    // High-yield account (450 bps = 4.5%) renders green .badge--fresh pill with data-apy-tier="high"
    const hysaRow = screen.getByTestId("bank-sheet-row-1");
    const highApy = hysaRow.querySelector('[data-apy-tier="high"]');
    expect(highApy).not.toBeNull();
    expect(highApy).toHaveClass("badge", "badge--fresh");
    expect(highApy?.textContent).toBe("4.5%");

    const hysaActionsTd = hysaRow.querySelector("td.spreadsheet-td--actions");
    expect(hysaActionsTd).not.toBeNull();
    expect(hysaActionsTd?.querySelector(".spreadsheet-action-group")).not.toBeNull();
    expect(screen.getByTestId("bank-sheet-action-confirm-1")).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--icon",
    );
    expect(screen.getByTestId("bank-sheet-action-confirm-1")).not.toBeDisabled();
    expect(screen.getByTestId("bank-sheet-more-1")).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--icon",
    );

    // Standard-yield account (25 bps = 0.25%) renders standard tier without .badge--fresh
    const checkingRow = screen.getByTestId("bank-sheet-row-2");
    const standardApy = checkingRow.querySelector('[data-apy-tier="standard"]');
    expect(standardApy).not.toBeNull();
    expect(standardApy).not.toHaveClass("badge--fresh");
    expect(standardApy?.textContent).toBe("0.25%");

    // Closed account disables confirm button while keeping more menu enabled
    const closedRow = screen.getByTestId("bank-sheet-row-3");
    expect(closedRow.querySelector("[data-apy-tier]")).toBeNull();
    expect(screen.getByTestId("bank-sheet-action-confirm-3")).toBeDisabled();
    expect(screen.getByTestId("bank-sheet-more-3")).not.toBeDisabled();

    // Verify totals footer column span sums to 11 columns
    const totalsRow = screen.getByTestId("bank-sheet-totals");
    const totalColSpan = Array.from(totalsRow.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(totalColSpan).toBe(11);
  });

  it("opens anchored context menu from more button and executes confirm_unchanged and close_account", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await openBankAccountsSpreadsheet(user);
    await user.click(screen.getByTestId("cash-status-filter-all"));

    // Click compact confirm button on open high-yield account
    await user.click(screen.getByTestId("bank-sheet-action-confirm-1"));
    await waitFor(() => {
      expect(
        backend.calls.some((c) => {
          if (c.command !== "save_balance") {
            return false;
          }
          const req = c.args?.req as
            | { account_id?: number; edit?: { kind?: string } }
            | undefined;
          return req?.account_id === 1 && req?.edit?.kind === "confirm_unchanged";
        }),
      ).toBe(true);
    });

    // Open anchored more menu for open account with login URL
    await user.click(screen.getByTestId("bank-sheet-more-1"));
    const openMenu = await screen.findByTestId("context-menu");
    expect(within(openMenu).getByTestId("ctx-item-confirm-unchanged")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-edit")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-open-details")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-open-login")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-copy-account-name")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-copy-balance")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-close-account")).toBeInTheDocument();

    // Trigger close_account from menu
    await user.click(within(openMenu).getByTestId("ctx-item-close-account"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "close_account" &&
            c.args?.account_id === 1 &&
            c.args?.closed_on === "2026-11-26",
        ),
      ).toBe(true);
    });

    // Closed account menu shows Reopen instead of Mark closed and hides Open login
    await user.click(screen.getByTestId("bank-sheet-more-3"));
    const closedMenu = await screen.findByTestId("context-menu");
    expect(within(closedMenu).getByTestId("ctx-item-reopen-account")).toBeInTheDocument();
    expect(within(closedMenu).queryByTestId("ctx-item-open-login")).not.toBeInTheDocument();

    await user.click(within(closedMenu).getByTestId("ctx-item-edit"));
    expect(await screen.findByTestId("cash-extras-form-3")).toBeInTheDocument();
    expect(screen.getByTestId("bank-accounts-spreadsheet")).toBeInTheDocument();
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("bank-sheet-more-3"));
    await user.click(screen.getByTestId("ctx-item-open-details"));
    expect(await screen.findByTestId("row-detail-drawer")).toBeInTheDocument();
  });
});
