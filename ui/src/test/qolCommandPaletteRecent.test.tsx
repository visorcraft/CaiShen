// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CommandPalette, MAX_PALETTE_RECENT } from "@/components/CommandPalette";
import { I18nProvider } from "@/i18n/I18nProvider";
import { makeQaRow } from "./mockTransport";

function makeProps(
  overrides: Partial<React.ComponentProps<typeof CommandPalette>> = {},
): React.ComponentProps<typeof CommandPalette> {
  return {
    open: true,
    lockEpoch: 0,
    activeScreen: "needs-review",
    viewMode: "boxes",
    maskAmounts: false,
    sidebarCollapsed: false,
    readOnly: false,
    onClose: vi.fn(),
    onNavigateScreen: vi.fn(),
    onSelectAccount: vi.fn(),
    onToggleViewMode: vi.fn(),
    onToggleMaskAmounts: vi.fn(),
    onToggleSidebar: vi.fn(),
    onRefresh: vi.fn(),
    onAddAccount: vi.fn(),
    onAddPerson: vi.fn(),
    onOpenSettingsBlade: vi.fn(),
    onOpenShortcuts: vi.fn(),
    onLockLedger: vi.fn(),
    ...overrides,
  };
}

describe("CommandPalette In-Memory Recent Commands History", () => {
  it("records executed commands in MRU order (deduped, capped at 5, excluding lock) and shows Recent only when query is empty", () => {
    const props = makeProps();
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} />
      </I18nProvider>,
    );

    // Initially no Recent group is rendered.
    expect(screen.queryByTestId("palette-group-recent")).not.toBeInTheDocument();

    // Execute 6 distinct commands + a duplicate + lock.
    fireEvent.click(screen.getByTestId("command-palette-item-nav-credit-cards"));
    fireEvent.click(screen.getByTestId("command-palette-item-nav-bank-accounts"));
    fireEvent.click(screen.getByTestId("command-palette-item-nav-investments"));
    fireEvent.click(screen.getByTestId("command-palette-item-action-toggle-view-mode"));
    fireEvent.click(screen.getByTestId("command-palette-item-settings-appearance"));
    fireEvent.click(screen.getByTestId("command-palette-item-nav-budget"));
    // Re-running bank-accounts promotes it to the top without duplicating.
    fireEvent.click(screen.getByTestId("command-palette-item-nav-bank-accounts"));
    // Lock must NEVER be recorded in Recent.
    fireEvent.click(screen.getByTestId("command-palette-item-action-lock-ledger"));

    // Simulate closing and re-opening the palette.
    rerender(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} open={false} />
      </I18nProvider>,
    );
    rerender(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} open={true} />
      </I18nProvider>,
    );

    const recentGroup = screen.getByTestId("palette-group-recent");
    const recentOptions = within(recentGroup).getAllByRole("option");
    expect(recentOptions).toHaveLength(MAX_PALETTE_RECENT);

    // Exact MRU order: bank-accounts (promoted), budget, settings-appearance, toggle-view-mode, investments.
    // nav-credit-cards fell off the 5-item cap; action-lock-ledger was excluded.
    expect(recentOptions.map((el) => el.getAttribute("data-testid"))).toEqual([
      "palette-recent-nav-bank-accounts",
      "palette-recent-nav-budget",
      "palette-recent-settings-appearance",
      "palette-recent-action-toggle-view-mode",
      "palette-recent-nav-investments",
    ]);
    expect(recentOptions[0]).toHaveAttribute("aria-selected", "true");
    expect(recentOptions[0]).toHaveAttribute("data-palette-recent", "true");
    expect(screen.queryByTestId("palette-recent-action-lock-ledger")).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-recent-nav-credit-cards")).not.toBeInTheDocument();

    // Pressing Enter immediately re-runs the most recent command (2-keystroke repeat).
    const input = screen.getByTestId("command-palette-input");
    (props.onNavigateScreen as ReturnType<typeof vi.fn>).mockClear();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onNavigateScreen).toHaveBeenCalledTimes(1);
    expect(props.onNavigateScreen).toHaveBeenCalledWith("bank-accounts");

    // Typing a non-empty query hides the Recent group cleanly.
    fireEvent.change(input, { target: { value: "budget" } });
    expect(screen.queryByTestId("palette-group-recent")).not.toBeInTheDocument();

    // Clearing the query brings the Recent group back.
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByTestId("palette-group-recent")).toBeInTheDocument();
  });

  it("records a selected account in Recent and respects maskAmounts=true when re-opened", () => {
    const acct = makeQaRow({
      id: 42,
      name: "QA Sapphire Checking",
      kind: "checking",
      bucket: "cash",
      last4: "8842",
      balance_minor: "765432",
      owner_names: ["Alex"],
    });
    const props = makeProps({ accounts: [acct], maskAmounts: false });
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} />
      </I18nProvider>,
    );

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "Sapphire" } });
    fireEvent.click(screen.getByTestId("palette-item-account-42"));
    expect(props.onSelectAccount).toHaveBeenCalledWith(acct);

    // Close and re-open with maskAmounts=true.
    rerender(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} open={false} maskAmounts={true} />
      </I18nProvider>,
    );
    rerender(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} open={true} maskAmounts={true} />
      </I18nProvider>,
    );

    const recentGroup = screen.getByTestId("palette-group-recent");
    const recentAccount = within(recentGroup).getByTestId("palette-recent-account-42");
    expect(recentAccount).toBeInTheDocument();
    const balanceEl = recentAccount.querySelector(".command-palette-item-balance") as HTMLElement;
    expect(balanceEl).toHaveClass("mono-num", "amount-masked");
    expect(balanceEl).toHaveTextContent("••••");
    fireEvent.mouseEnter(balanceEl);
    expect(balanceEl).toHaveTextContent("$7,654.32");
  });

  it("clears recent history immediately when clicking palette-recent-clear", () => {
    const props = makeProps();
    render(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("command-palette-item-nav-tax"));
    expect(screen.getByTestId("palette-group-recent")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("palette-recent-clear"));
    expect(screen.queryByTestId("palette-group-recent")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByTestId("command-palette-input"));
  });

  it("synchronously purges recentIds when lockEpoch increments and never writes to localStorage", () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const acct = makeQaRow({
      id: 77,
      name: "QA Secret Vault",
      kind: "savings",
      bucket: "cash",
      balance_minor: "99900",
    });
    const props = makeProps({ accounts: [acct], lockEpoch: 0 });
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} />
      </I18nProvider>,
    );

    // Record both a screen and an account.
    fireEvent.click(screen.getByTestId("command-palette-item-nav-net-worth"));
    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "Secret Vault" } });
    fireEvent.click(screen.getByTestId("palette-item-account-77"));
    fireEvent.change(input, { target: { value: "" } });

    expect(screen.getByTestId("palette-group-recent")).toBeInTheDocument();
    expect(screen.getByTestId("palette-recent-account-77")).toBeInTheDocument();

    // Increment lockEpoch while closed (and also verify open -> closed transition).
    rerender(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} open={false} lockEpoch={1} />
      </I18nProvider>,
    );
    rerender(
      <I18nProvider initialLocale="en">
        <CommandPalette {...props} open={true} lockEpoch={1} />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("palette-group-recent")).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-recent-account-77")).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-recent-nav-net-worth")).not.toBeInTheDocument();

    // Privacy invariant: recent commands and account names must NEVER touch localStorage/sessionStorage.
    expect(setItemSpy).not.toHaveBeenCalled();
    setItemSpy.mockRestore();
  });
});
