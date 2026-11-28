// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  buildAccountContextMenuEntries,
  ContextMenuProvider,
  normalizeContextMenuEntries,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

function Harness({ entries }: { entries: readonly ContextMenuEntry[] }) {
  const { openContextMenu } = useContextMenu();
  return (
    <div
      data-testid="ctx-trigger"
      onContextMenu={(e) => openContextMenu(e, entries)}
    >
      Trigger
    </div>
  );
}

function AccountMenuHarness({
  maskAmounts,
  closedOn = null,
}: {
  maskAmounts: boolean;
  closedOn?: string | null;
}) {
  const { openContextMenu } = useContextMenu();
  const { t } = useI18n();
  const row = makeQaRow({
    id: 77,
    name: "qa-verify-checking",
    balance_minor: "123456",
    currency: "USD",
    currency_scale: 2,
    login_url: "https://example.com/login",
    closed_on: closedOn,
  });
  return (
    <div
      data-testid="acct-row-trigger"
      onContextMenu={(e) =>
        openContextMenu(
          e,
          buildAccountContextMenuEntries({
            account: row,
            today: "2026-11-26",
            maskAmounts,
            formatMoney: (minor) => `$${Number(minor ?? "0") / 100}`,
            t,
            onConfirmUnchanged: () => {},
            onClearBalance: () => {},
            onOpenDetails: () => {},
            onOpenAttachments: () => {},
            onOpenLogin: () => {},
            onCloseAccount: () => {},
            onReopenAccount: () => {},
          }),
        )
      }
    >
      Account Row
    </div>
  );
}

describe("Iteration 092: Context Menu completeness, grouping order & shortcut hint badges", () => {
  it("normalizes leading, trailing, and consecutive duplicate separators and renders aria-hidden .context-menu-shortcut badges", async () => {
    const raw: ContextMenuEntry[] = [
      { id: "lead-1", kind: "divider" },
      { id: "lead-2", kind: "divider" },
      {
        id: "alpha",
        label: "Alpha action",
        shortcut: "Ctrl+J",
        onSelect: () => {},
      },
      { id: "mid-1", kind: "divider" },
      { id: "mid-2", kind: "divider" },
      {
        id: "beta",
        label: "Beta action",
        shortcut: "?",
        onSelect: () => {},
      },
      { id: "trail-1", kind: "divider" },
      { id: "trail-2", kind: "divider" },
    ];

    const normalized = normalizeContextMenuEntries(raw);
    expect(normalized.map((e) => e.id)).toEqual(["alpha", "mid-1", "beta"]);

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <Harness entries={raw} />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.contextMenu(screen.getByTestId("ctx-trigger"), { clientX: 80, clientY: 90 });
    const menu = await screen.findByTestId("context-menu");
    const children = Array.from(menu.children);
    expect(children).toHaveLength(3);
    expect(children[0]).toHaveAttribute("role", "menuitem");
    expect(children[1]).toHaveAttribute("role", "separator");
    expect(children[2]).toHaveAttribute("role", "menuitem");

    const alphaItem = within(menu).getByTestId("ctx-item-alpha");
    const alphaBadge = alphaItem.querySelector(".context-menu-shortcut");
    expect(alphaBadge).not.toBeNull();
    expect(alphaBadge?.tagName).toBe("KBD");
    expect(alphaBadge).toHaveAttribute("aria-hidden", "true");
    expect(alphaBadge).toHaveTextContent("Ctrl+J");

    const betaItem = within(menu).getByTestId("ctx-item-beta");
    const betaBadge = betaItem.querySelector(".context-menu-shortcut");
    expect(betaBadge).not.toBeNull();
    expect(betaBadge).toHaveAttribute("aria-hidden", "true");
    expect(betaBadge).toHaveTextContent("?");
  });

  it("renders global page context menu in 3 cleanly separated groups with truthful shortcut badges", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const mainArea = document.querySelector("main.content-area") as HTMLElement;
    fireEvent.contextMenu(mainArea, { clientX: 120, clientY: 140 });

    const menu = await screen.findByTestId("context-menu");
    const sequence = Array.from(menu.children).map((el) =>
      el.getAttribute("role") === "separator"
        ? "---"
        : el.getAttribute("data-testid") ?? "",
    );

    expect(sequence).toEqual([
      "ctx-item-page-refresh",
      "ctx-item-page-toggle-view-mode",
      "ctx-item-page-toggle-sidebar",
      "ctx-item-page-toggle-mask-amounts",
      "---",
      "ctx-item-page-command-palette",
      "ctx-item-page-add-account",
      "ctx-item-page-shortcuts",
      "ctx-item-page-settings",
      "---",
      "ctx-item-page-lock-ledger",
    ]);

    const expectedShortcuts: Record<string, string> = {
      "ctx-item-page-toggle-sidebar": "Ctrl+B",
      "ctx-item-page-toggle-mask-amounts": "Ctrl+Shift+M",
      "ctx-item-page-command-palette": "Ctrl+J",
      "ctx-item-page-shortcuts": "?",
      "ctx-item-page-lock-ledger": "Ctrl+Shift+L",
    };

    for (const [testId, expected] of Object.entries(expectedShortcuts)) {
      const item = within(menu).getByTestId(testId);
      const badge = item.querySelector(".context-menu-shortcut");
      expect(badge).not.toBeNull();
      expect(badge).toHaveAttribute("aria-hidden", "true");
      expect(badge).toHaveTextContent(expected);
    }

    // Items without global key bindings must not display fake shortcuts
    for (const noShortcutId of [
      "ctx-item-page-refresh",
      "ctx-item-page-toggle-view-mode",
      "ctx-item-page-add-account",
      "ctx-item-page-settings",
    ]) {
      const item = within(menu).getByTestId(noShortcutId);
      expect(item.querySelector(".context-menu-shortcut")).toBeNull();
    }

    expect(within(menu).getByTestId("ctx-item-page-lock-ledger")).toHaveClass(
      "context-menu-item--danger",
    );
  });

  it("keeps account row grouping consistent, separates Close/Reopen at the end, and disables Copy balance when maskAmounts=true", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <AccountMenuHarness maskAmounts={true} />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.contextMenu(screen.getByTestId("acct-row-trigger"), {
      clientX: 100,
      clientY: 100,
    });
    const maskedMenu = await screen.findByTestId("context-menu");
    const maskedOrder = Array.from(maskedMenu.children).map((el) =>
      el.getAttribute("role") === "separator"
        ? "---"
        : el.getAttribute("data-testid") ?? "",
    );

    expect(maskedOrder).toEqual([
      "ctx-item-confirm-unchanged",
      "ctx-item-clear-unknown",
      "ctx-item-open-details",
      "ctx-item-attachments",
      "ctx-item-open-login",
      "---",
      "ctx-item-copy-account-name",
      "ctx-item-copy-balance",
      "---",
      "ctx-item-close-account",
    ]);

    const copyBalanceBtn = within(maskedMenu).getByTestId("ctx-item-copy-balance");
    expect(copyBalanceBtn).toBeDisabled();
    fireEvent.click(copyBalanceBtn);
    expect(writeText).not.toHaveBeenCalled();

    // Non-secret account name copy still works while amounts are masked
    const copyNameBtn = within(maskedMenu).getByTestId("ctx-item-copy-account-name");
    expect(copyNameBtn).toBeEnabled();
    fireEvent.click(copyNameBtn);
    expect(writeText).toHaveBeenCalledWith("qa-verify-checking");

    // Closed account keeps Reopen cleanly separated at the end
    rerender(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <AccountMenuHarness maskAmounts={false} closedOn="2026-10-01" />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.contextMenu(screen.getByTestId("acct-row-trigger"), {
      clientX: 100,
      clientY: 100,
    });
    const closedMenu = await screen.findByTestId("context-menu");
    const closedOrder = Array.from(closedMenu.children).map((el) =>
      el.getAttribute("role") === "separator"
        ? "---"
        : el.getAttribute("data-testid") ?? "",
    );
    expect(closedOrder.slice(-2)).toEqual(["---", "ctx-item-reopen-account"]);
    expect(within(closedMenu).getByTestId("ctx-item-copy-balance")).toBeEnabled();
  });

  it("prevents plaintext balance/total clipboard leaks in Register and Net Worth row menus when maskAmounts=true", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { mask_amounts: true },
      snapshots: [
        {
          id: 10,
          as_of: "2026-06-01",
          origin: "imported",
          revised: false,
          include_entities: true,
          unallocated_minor: "0",
          buckets: [{ bucket: "cash", total_minor: "1000000" }],
          total_minor: "1000000",
          gaps: [],
        },
      ],
    });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Register row context menu
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("register-grid");
    const registerRow = document.querySelector('[data-row-id="1"]') as HTMLElement;
    fireEvent.contextMenu(registerRow, { clientX: 200, clientY: 200 });

    const regMenu = await screen.findByTestId("context-menu");
    expect(within(regMenu).getByTestId("ctx-item-copy-balance")).toBeDisabled();
    expect(within(regMenu).getByTestId("ctx-item-copy-account-name")).toBeEnabled();
    fireEvent.keyDown(regMenu, { key: "Escape" });

    // Net Worth snapshot row context menu
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    const nwRow = await screen.findByTestId("nw-snapshot-row-10");
    fireEvent.contextMenu(nwRow, { clientX: 200, clientY: 200 });

    const nwMenu = await screen.findByTestId("context-menu");
    expect(within(nwMenu).getByTestId("ctx-item-copy-total")).toBeDisabled();
    fireEvent.click(within(nwMenu).getByTestId("ctx-item-copy-total"));
    expect(writeText).not.toHaveBeenCalled();
  });
});
