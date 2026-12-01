// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { CommandPalette, MAX_PALETTE_ACCOUNT_RESULTS } from "@/components/CommandPalette";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

function renderPalette(
  overrides: Partial<React.ComponentProps<typeof CommandPalette>> = {},
) {
  const onClose = overrides.onClose ?? vi.fn();
  const onSelectAccount = overrides.onSelectAccount ?? vi.fn();
  render(
    <I18nProvider initialLocale="en">
      <CommandPalette
        open={true}
        lockEpoch={0}
        activeScreen="needs-review"
        viewMode="boxes"
        maskAmounts={false}
        sidebarCollapsed={false}
        readOnly={false}
        onClose={onClose}
        onNavigateScreen={vi.fn()}
        onSelectAccount={onSelectAccount}
        onToggleViewMode={vi.fn()}
        onToggleMaskAmounts={vi.fn()}
        onToggleSidebar={vi.fn()}
        onRefresh={vi.fn()}
        onAddAccount={vi.fn()}
        onAddPerson={vi.fn()}
        onOpenSettingsBlade={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onLockLedger={vi.fn()}
        {...overrides}
      />
    </I18nProvider>,
  );
  return { onClose, onSelectAccount };
}

describe("CommandPalette Live Account Jump", () => {
  it("hides the Accounts group on an empty query, then filters by name or last4 with open & prefix ranking capped at 8", () => {
    const accounts = [
      makeQaRow({
        id: 1,
        name: "QA Vault Closed",
        kind: "savings",
        bucket: "cash",
        last4: "9001",
        closed_on: "2025-12-31",
        balance_minor: "50000",
        owner_names: ["Alex"],
      }),
      makeQaRow({
        id: 2,
        name: "My QA Vault Substring",
        kind: "checking",
        bucket: "cash",
        last4: "9002",
        balance_minor: "120000",
        owner_names: ["Alex"],
      }),
      makeQaRow({
        id: 3,
        name: "QA Vault",
        kind: "checking",
        bucket: "cash",
        last4: "4242",
        balance_minor: "250050",
        owner_names: ["Alex", "Jordan"],
      }),
      makeQaRow({
        id: 4,
        name: "QA Vault Plus",
        kind: "savings",
        bucket: "cash",
        last4: "9004",
        balance_minor: "75000",
        owner_names: ["Jordan"],
      }),
      ...Array.from({ length: 8 }, (_, idx) =>
        makeQaRow({
          id: 10 + idx,
          name: `My QA Vault Extra ${idx + 1}`,
          kind: "checking",
          bucket: "cash",
          last4: `${8100 + idx}`,
          balance_minor: "10000",
        }),
      ),
    ];

    renderPalette({ accounts });

    // Empty query must NOT flood the palette with an Accounts section.
    expect(screen.queryByTestId("palette-group-accounts")).not.toBeInTheDocument();

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "QA Vault" } });

    const group = screen.getByTestId("palette-group-accounts");
    const options = within(group).getAllByRole("option");
    expect(options).toHaveLength(MAX_PALETTE_ACCOUNT_RESULTS);

    // Exact open match first, then prefix open match, then substring open match.
    // Closed account is demoted behind open matches (and pushed past the top-8 cap here).
    expect(options[0]).toHaveAttribute("data-testid", "palette-item-account-3");
    expect(options[1]).toHaveAttribute("data-testid", "palette-item-account-4");
    expect(within(options[0]!).getByText("QA Vault")).toBeInTheDocument();
    expect(within(options[0]!).getByText(/Checking/)).toBeInTheDocument();
    expect(within(options[0]!).getByText(/\u2022\u2022\u2022\u20224242/)).toBeInTheDocument();
    expect(within(options[0]!).getByText(/Alex, Jordan/)).toBeInTheDocument();
    expect(within(options[0]!).getByText("$2,500.50")).toBeInTheDocument();
    expect(screen.queryByTestId("palette-item-account-1")).not.toBeInTheDocument();

    // Searching by last4 finds the exact account immediately.
    fireEvent.change(input, { target: { value: "4242" } });
    const last4Group = screen.getByTestId("palette-group-accounts");
    const last4Options = within(last4Group).getAllByRole("option");
    expect(last4Options).toHaveLength(1);
    expect(last4Options[0]).toHaveAttribute("data-testid", "palette-item-account-3");

    // Searching for the closed account displays the Closed badge.
    fireEvent.change(input, { target: { value: "9001" } });
    const closedOption = screen.getByTestId("palette-item-account-1");
    expect(within(closedOption).getByText("Closed")).toBeInTheDocument();
  });

  it("invokes onSelectAccount and closes on Enter or click", () => {
    const acctA = makeQaRow({
      id: 21,
      name: "QA Sapphire Reserve",
      kind: "credit_card",
      bucket: "liability",
      last4: "7788",
      balance_minor: "43210",
    });
    const acctB = makeQaRow({
      id: 22,
      name: "QA Sapphire Preferred",
      kind: "credit_card",
      bucket: "liability",
      last4: "6655",
      balance_minor: "12000",
    });

    const onClose = vi.fn();
    const onSelectAccount = vi.fn();
    renderPalette({ accounts: [acctA, acctB], onClose, onSelectAccount });

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "7788" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectAccount).toHaveBeenCalledTimes(1);
    expect(onSelectAccount).toHaveBeenCalledWith(acctA);

    onClose.mockClear();
    onSelectAccount.mockClear();
    fireEvent.change(input, { target: { value: "6655" } });
    fireEvent.click(screen.getByTestId("palette-item-account-22"));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectAccount).toHaveBeenCalledTimes(1);
    expect(onSelectAccount).toHaveBeenCalledWith(acctB);
  });

  it("masks account balances with amount-masked when maskAmounts is true", () => {
    const acct = makeQaRow({
      id: 31,
      name: "QA Private Checking",
      kind: "checking",
      bucket: "cash",
      balance_minor: "987654",
    });

    renderPalette({ accounts: [acct], maskAmounts: true });

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "Private Checking" } });

    const item = screen.getByTestId("palette-item-account-31");
    const balanceEl = item.querySelector(".command-palette-item-balance") as HTMLElement;
    expect(balanceEl).toHaveClass("mono-num", "amount-masked");
    expect(balanceEl).toHaveTextContent("••••");
    fireEvent.mouseEnter(balanceEl);
    expect(balanceEl).toHaveTextContent("$9,876.54");
  });

  it("works cleanly when accounts prop is omitted", () => {
    renderPalette({ accounts: undefined, onSelectAccount: undefined });
    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "credit" } });
    expect(screen.queryByTestId("palette-group-accounts")).not.toBeInTheDocument();
    expect(screen.getByTestId("command-palette-item-nav-credit-cards")).toBeInTheDocument();
  });

  it("opens RowDetailDrawer from full App via Ctrl+J -> account name -> Enter", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 101,
          name: "QA Emerald Checking",
          kind: "checking",
          bucket: "cash",
          last4: "3141",
          balance_minor: "555000",
          staleness: "stale",
          owner_names: ["Alex"],
        }),
        makeQaRow({
          id: 102,
          name: "QA Ruby Card",
          kind: "credit_card",
          bucket: "liability",
          last4: "2718",
          balance_minor: "8800",
          staleness: "stale",
          owner_names: ["Jordan"],
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    expect(within(palette).queryByTestId("palette-group-accounts")).not.toBeInTheDocument();

    const input = within(palette).getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "Emerald" } });

    const accountOption = within(palette).getByTestId("palette-item-account-101");
    expect(accountOption).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });

    const drawer = await screen.findByRole("dialog", { name: "QA Emerald Checking" });
    expect(drawer).toBeInTheDocument();
  });
});
