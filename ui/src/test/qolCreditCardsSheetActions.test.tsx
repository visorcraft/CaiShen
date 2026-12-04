// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("CreditCardsSpreadsheet compact single-line Actions column", () => {
  function setupBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-open-visa",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "125000",
          converted_balance_minor: "125000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
          last_checked: "2026-11-01",
          staleness: "aging",
          login_url: "https://card.example.com/login",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-closed-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          last_checked: "2026-10-15",
          staleness: "fresh",
          login_url: null,
          closed_on: "2026-10-20",
        }),
      ],
    });
  }

  async function openCreditCardsSpreadsheet(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    return screen.findByTestId("credit-cards-spreadsheet");
  }

  it("renders compact single-line .spreadsheet-action-group with zero .btn-row inside <td> and accurate column spans", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    const sheet = await openCreditCardsSpreadsheet(user);

    // Show all cards (open + closed) so both states are verified.
    await user.click(screen.getByTestId("cards-status-filter-all"));

    expect(sheet.querySelector("td .btn-row")).toBeNull();

    const headers = sheet.querySelectorAll("thead th");
    // 16 columns plus Expiration and CVV, which are visible while Privacy Mode is off.
    expect(headers).toHaveLength(18);
    expect(headers[headers.length - 1]).toHaveClass("spreadsheet-th--actions");

    const openRow = screen.getByTestId("cc-sheet-row-1");
    const openActionsTd = openRow.querySelector("td.spreadsheet-td--actions");
    expect(openActionsTd).not.toBeNull();
    expect(openActionsTd?.querySelector(".spreadsheet-action-group")).not.toBeNull();

    expect(screen.queryByTestId("cc-sheet-action-confirm-1")).toBeNull();
    expect(screen.getByTestId("cc-sheet-confirm-1")).not.toBeDisabled();

    const openMoreBtn = screen.getByTestId("cc-sheet-more-1");
    expect(openMoreBtn).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--icon",
    );

    const closedRow = screen.getByTestId("cc-sheet-row-2");
    const closedActionsTd = closedRow.querySelector("td.spreadsheet-td--actions");
    expect(closedActionsTd?.querySelector(".spreadsheet-action-group")).not.toBeNull();
    expect(screen.getByTestId("cc-sheet-confirm-2")).toBeDisabled();
    expect(screen.getByTestId("cc-sheet-more-2")).not.toBeDisabled();

    // Verify totals footer column span sums to the header count.
    const totalsRow = screen.getByTestId("cc-sheet-totals");
    const totalColSpan = Array.from(totalsRow.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(totalColSpan).toBe(headers.length);
  });

  it("opens anchored context menu from more button with full row actions for open and closed cards", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await openCreditCardsSpreadsheet(user);
    await user.click(screen.getByTestId("cards-status-filter-all"));

    // Open card menu
    await user.click(screen.getByTestId("cc-sheet-more-1"));
    const openMenu = await screen.findByTestId("context-menu");
    expect(within(openMenu).getByTestId("ctx-item-confirm-unchanged")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-edit")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-open-details")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-open-login")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-copy-account-name")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-copy-balance")).toBeInTheDocument();
    expect(within(openMenu).getByTestId("ctx-item-close-account")).toBeInTheDocument();

    // Closed card menu shows Reopen instead of Mark closed, and no Open login when URL is absent
    await user.click(screen.getByTestId("cc-sheet-more-2"));
    const closedMenu = await screen.findByTestId("context-menu");
    expect(within(closedMenu).getByTestId("ctx-item-confirm-unchanged")).toBeInTheDocument();
    expect(within(closedMenu).getByTestId("ctx-item-open-details")).toBeInTheDocument();
    expect(within(closedMenu).queryByTestId("ctx-item-open-login")).not.toBeInTheDocument();
    expect(within(closedMenu).getByTestId("ctx-item-copy-account-name")).toBeInTheDocument();
    expect(within(closedMenu).getByTestId("ctx-item-copy-balance")).toBeInTheDocument();
    expect(within(closedMenu).getByTestId("ctx-item-reopen-account")).toBeInTheDocument();

    await user.click(within(closedMenu).getByTestId("ctx-item-edit"));
    expect(await screen.findByTestId("card-extras-form-2")).toBeInTheDocument();
    expect(screen.getByTestId("credit-cards-spreadsheet")).toBeInTheDocument();
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("cc-sheet-more-2"));
    await user.click(screen.getByTestId("ctx-item-open-details"));
    expect(await screen.findByTestId("row-detail-drawer")).toBeInTheDocument();
  });

  it("invokes save_balance (confirm_unchanged) from confirm button and close_account from more menu", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await openCreditCardsSpreadsheet(user);

    // Click inline quick-confirm button
    await user.click(screen.getByTestId("cc-sheet-confirm-1"));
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

    // Click Mark closed inside the anchored more menu
    await user.click(screen.getByTestId("cc-sheet-more-1"));
    const menu = await screen.findByTestId("context-menu");
    await user.click(within(menu).getByTestId("ctx-item-close-account"));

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
  });
});
