// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { RegisterGrid } from "@/components/RegisterGrid";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountsViewDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("RegisterGrid visible Undo toolbar button (QoL Iteration 030)", () => {
  it("hides the Undo button when the undo stack is empty", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-undo-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    expect(screen.queryByTestId("register-undo-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-undo-count")).not.toBeInTheDocument();
  });

  it("enables Undo with count badge and top action tooltip after edits, invokes undo_last on click, and shows toast feedback", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-undo-alpha",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-undo-beta",
          kind: "savings",
          bucket: "cash",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Edit first account balance: $500.00 -> $750.00
    await user.dblClick(screen.getByTestId("balance-cell-1"));
    const editor1 = await screen.findByTestId("balance-editor-1");
    await user.clear(editor1);
    await user.type(editor1, "750.00");
    fireEvent.keyDown(editor1, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$750.00");
    });

    const undoBtn = screen.getByTestId("register-undo-btn");
    expect(undoBtn).toBeEnabled();
    expect(screen.getByTestId("register-undo-count")).toHaveTextContent("1");
    expect(undoBtn).toHaveAttribute("title", "Undo: qa-verify-undo-alpha (Ctrl+Z)");

    // Edit second account balance: $1,000.00 -> $1,250.00
    await user.dblClick(screen.getByTestId("balance-cell-2"));
    const editor2 = await screen.findByTestId("balance-editor-2");
    await user.clear(editor2);
    await user.type(editor2, "1250.00");
    fireEvent.keyDown(editor2, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$1,250.00");
    });

    expect(screen.getByTestId("register-undo-count")).toHaveTextContent("2");
    expect(undoBtn).toHaveAttribute("title", "Undo: qa-verify-undo-beta (Ctrl+Z)");

    // Click Undo once -> restores second account, count drops to 1, tooltip shows first account, toast shown
    await user.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$1,000.00");
    });
    expect(backend.calls.filter((c) => c.command === "undo_last")).toHaveLength(1);
    expect(screen.getByTestId("register-undo-count")).toHaveTextContent("1");
    expect(undoBtn).toHaveAttribute("title", "Undo: qa-verify-undo-alpha (Ctrl+Z)");
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      "Undid last edit on qa-verify-undo-beta.",
    );

    // Click Undo again -> restores first account, the Undo button disappears
    await user.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$500.00");
    });
    expect(backend.calls.filter((c) => c.command === "undo_last")).toHaveLength(2);
    expect(screen.queryByTestId("register-undo-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-undo-count")).not.toBeInTheDocument();
  });

  it("resets standalone RegisterGrid local undo state cleanly when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const row = makeQaRow({
      id: 1,
      name: "qa-verify-lock-undo",
      kind: "checking",
      bucket: "cash",
      balance_minor: "50000",
      converted_balance_minor: "50000",
      staleness: "fresh",
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [row],
    });
    const view: AccountsViewDto = {
      rows: [row],
      footer: {
        visible_total_minor: "50000",
        person_share_minor: null,
        household_total_minor: "50000",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
      snapshot: null,
      filterable_fields: ["name"],
    };

    const renderGrid = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <RegisterGrid
            client={backend.client}
            registerTab="all"
            onRegisterTabChange={() => {}}
            view={view}
            people={[]}
            filter={{
              include_closed: false,
              include_entities: true,
              sort_by: "name",
              sort_desc: false,
            }}
            onFilterChange={() => {}}
            today="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            density="normal"
            onSaveLayout={() => {}}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
            lockEpoch={lockEpoch}
          />
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderGrid(0));

    // Edit balance to populate local undo stack
    await user.dblClick(screen.getByTestId("balance-cell-1"));
    const editor = await screen.findByTestId("balance-editor-1");
    await user.clear(editor);
    await user.type(editor, "600.00");
    fireEvent.keyDown(editor, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("register-undo-btn")).toBeEnabled();
    });
    expect(screen.getByTestId("register-undo-count")).toHaveTextContent("1");
    expect(screen.getByTestId("register-undo-btn")).toHaveAttribute(
      "title",
      "Undo: qa-verify-lock-undo (Ctrl+Z)",
    );

    // Increment lockEpoch -> clears undo stack and hides the button synchronously
    rerender(renderGrid(1));

    expect(screen.queryByTestId("register-undo-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-undo-count")).not.toBeInTheDocument();
  });

  it("clears the session undo stack and selected register category after locking the book", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-session-lock",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Edit balance so undo stack has 1 entry
    await user.dblClick(screen.getByTestId("balance-cell-1"));
    const editor = await screen.findByTestId("balance-editor-1");
    await user.clear(editor);
    await user.type(editor, "800.00");
    fireEvent.keyDown(editor, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("register-undo-count")).toHaveTextContent("1");
    });

    await user.click(screen.getByRole("tab", { name: /^Banks & cash/ }));
    expect(screen.getByRole("tab", { name: /^Banks & cash/ })).toHaveAttribute("aria-selected", "true");

    // Lock, unlock, and return to the default category with an empty undo stack.
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    const curtain = await screen.findByTestId("lock-privacy-curtain");
    await user.click(within(curtain).getByRole("button", { name: "Enter passphrase to unlock" }));

    const passInput = await screen.findByLabelText("Passphrase");
    await user.type(passInput, "test-passphrase");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));

    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    expect(screen.getByRole("tab", { name: /^All accounts/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("register-undo-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-undo-count")).not.toBeInTheDocument();
  });
});
