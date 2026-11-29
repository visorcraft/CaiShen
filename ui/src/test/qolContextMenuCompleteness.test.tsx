// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  buildAccountContextMenuEntries,
  ContextMenuProvider,
  normalizeContextMenuEntries,
  useContextMenu,
  usePageContextMenu,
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
      "ctx-item-page-toggle-header",
      "ctx-item-page-toggle-full-sheet-focus",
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
      "ctx-item-page-toggle-header": "Ctrl+Shift+H",
      "ctx-item-page-toggle-full-sheet-focus": "Ctrl+Shift+Z",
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

function renderMenuTree(ui: ReactNode) {
  return render(
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ContextMenuProvider>{ui}</ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>,
  );
}

function menuItem(
  id: string,
  label: string,
  onSelect: () => void = () => {},
  disabled = false,
): ContextMenuEntry {
  return { id, label, onSelect, disabled };
}

function installSelectionCounter(el: HTMLTextAreaElement | HTMLInputElement): () => number {
  let reads = 0;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const startDesc = Object.getOwnPropertyDescriptor(proto, "selectionStart");
  const endDesc = Object.getOwnPropertyDescriptor(proto, "selectionEnd");
  Object.defineProperty(el, "selectionStart", {
    configurable: true,
    get() {
      reads += 1;
      return startDesc?.get?.call(this) ?? 0;
    },
  });
  Object.defineProperty(el, "selectionEnd", {
    configurable: true,
    get() {
      reads += 1;
      return endDesc?.get?.call(this) ?? 0;
    },
  });
  return () => reads;
}

describe("#052 and #063 context menu secret fields, focus return, and type-ahead", () => {
  it("#052 disables Cut and Copy for secret textareas without reading the selection", () => {
    renderMenuTree(<div data-testid="ctx-host" />);
    const secret = document.createElement("textarea");
    secret.dataset.passwordInput = "true";
    secret.value = "qa-verify-secret";
    secret.setSelectionRange(0, secret.value.length);
    document.body.appendChild(secret);
    const reads = installSelectionCounter(secret);
    try {
      const before = reads();
      fireEvent.contextMenu(secret, { clientX: 24, clientY: 24 });
      const menu = screen.getByTestId("context-menu");
      expect(menu).toHaveAttribute("data-menu-kind", "editable");
      expect(within(menu).getByTestId("ctx-item-edit-cut")).toBeDisabled();
      expect(within(menu).getByTestId("ctx-item-edit-copy")).toBeDisabled();
      expect(within(menu).getByTestId("ctx-item-edit-paste")).toBeEnabled();
      expect(reads()).toBe(before);

      const passwordLike = document.createElement("textarea");
      passwordLike.setAttribute("autocomplete", "new-password");
      passwordLike.value = "qa-verify-new-secret";
      document.body.appendChild(passwordLike);
      fireEvent.contextMenu(passwordLike, { clientX: 28, clientY: 28 });
      const passwordMenu = screen.getByTestId("context-menu");
      expect(within(passwordMenu).getByTestId("ctx-item-edit-cut")).toBeDisabled();
      expect(within(passwordMenu).getByTestId("ctx-item-edit-copy")).toBeDisabled();
      passwordLike.remove();

      const token = document.createElement("input");
      token.type = "text";
      token.dataset.passwordInput = "true";
      token.value = "qa-verify-token";
      document.body.appendChild(token);
      fireEvent.contextMenu(token, { clientX: 30, clientY: 30 });
      expect(within(screen.getByTestId("context-menu")).getByTestId("ctx-item-edit-copy")).toBeDisabled();
      token.remove();

      const notes = document.createElement("textarea");
      notes.value = "qa-verify-ordinary-note";
      document.body.appendChild(notes);
      notes.focus();
      notes.setSelectionRange(0, notes.value.length);
      fireEvent.contextMenu(notes, { clientX: 32, clientY: 32 });
      const notesMenu = screen.getByTestId("context-menu");
      expect(within(notesMenu).getByTestId("ctx-item-edit-cut")).toBeEnabled();
      expect(within(notesMenu).getByTestId("ctx-item-edit-copy")).toBeEnabled();
      fireEvent.keyDown(notesMenu, { key: "Escape" });
      expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(notes);
      notes.remove();
    } finally {
      secret.remove();
    }
  });

  it("#063 restores focus on Escape and on a non-navigating action, and lets Tab continue", () => {
    let ran = 0;
    const entries = [
      menuItem("alpha", "Alpha", () => {
        ran += 1;
      }),
      menuItem("beta", "Beta"),
    ];
    const box: { close: (() => void) | null } = { close: null };
    function Harness() {
      const api = useContextMenu();
      box.close = api.closeContextMenu;
      return (
        <>
          <button
            type="button"
            data-testid="ctx-anchor"
            onClick={(e) => api.openMenuAtElement(e.currentTarget, entries)}
          >
            Anchor
          </button>
          <button type="button" data-testid="ctx-outside">
            Outside
          </button>
        </>
      );
    }
    renderMenuTree(<Harness />);
    const anchor = screen.getByTestId("ctx-anchor");
    anchor.focus();
    fireEvent.click(anchor);
    const menu = screen.getByTestId("context-menu");
    expect(document.activeElement).toBe(screen.getByTestId("ctx-item-alpha"));

    const escapeSpy = vi.spyOn(anchor, "focus");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(escapeSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(anchor);
    escapeSpy.mockRestore();

    fireEvent.click(anchor);
    const openMenu = screen.getByTestId("context-menu");
    const actionSpy = vi.spyOn(anchor, "focus");
    fireEvent.pointerDown(screen.getByTestId("ctx-item-alpha"));
    fireEvent.mouseDown(screen.getByTestId("ctx-item-alpha"));
    expect(screen.getByTestId("context-menu")).toBe(openMenu);
    fireEvent.click(screen.getByTestId("ctx-item-alpha"));
    expect(ran).toBe(1);
    expect(actionSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(anchor);
    actionSpy.mockRestore();

    fireEvent.click(anchor);
    const enterMenu = screen.getByTestId("context-menu");
    fireEvent.keyDown(enterMenu, { key: "Enter" });
    expect(ran).toBe(2);
    expect(document.activeElement).toBe(anchor);

    fireEvent.click(anchor);
    const spaceMenu = screen.getByTestId("context-menu");
    fireEvent.keyDown(spaceMenu, { key: " " });
    expect(ran).toBe(3);
    expect(document.activeElement).toBe(anchor);

    fireEvent.click(anchor);
    const tabMenu = screen.getByTestId("context-menu");
    let tabEvent: KeyboardEvent | null = null;
    const remember = (event: Event) => {
      tabEvent = event as KeyboardEvent;
    };
    tabMenu.addEventListener("keydown", remember);
    const tabSpy = vi.spyOn(anchor, "focus");
    fireEvent.keyDown(tabMenu, { key: "Tab" });
    tabMenu.removeEventListener("keydown", remember);
    expect(tabEvent).not.toBeNull();
    expect(tabEvent!.defaultPrevented).toBe(false);
    expect(tabSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    tabSpy.mockRestore();

    fireEvent.click(anchor);
    const outside = screen.getByTestId("ctx-outside");
    outside.focus();
    const outsideSpy = vi.spyOn(anchor, "focus");
    fireEvent.pointerDown(outside);
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(outsideSpy).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(outside);
    outsideSpy.mockRestore();

    fireEvent.click(anchor);
    outside.focus();
    const mouseSpy = vi.spyOn(anchor, "focus");
    fireEvent.mouseDown(outside);
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(mouseSpy).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(outside);
    mouseSpy.mockRestore();

    fireEvent.click(anchor);
    const purgeSpy = vi.spyOn(anchor, "focus");
    act(() => {
      box.close?.();
    });
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(purgeSpy).not.toHaveBeenCalled();
    purgeSpy.mockRestore();
  });

  it("#063 keeps focus an action moved onto an overlay, dialog, or lock curtain", () => {
    function Harness({ mode }: { mode: "input" | "dialog" | "curtain" }) {
      const api = useContextMenu();
      const entries = [
        menuItem("go", "Go", () => {
          if (mode === "input") {
            screen.getByTestId("qa-moved-focus").focus();
          } else if (mode === "dialog") {
            screen.getByTestId("qa-modal-input").focus();
          } else {
            screen.getByTestId("qa-curtain-button").focus();
          }
        }),
      ];
      return (
        <>
          <button
            type="button"
            data-testid="ctx-anchor"
            onClick={(e) => api.openMenuAtElement(e.currentTarget, entries)}
          >
            Anchor
          </button>
          {mode === "input" ? <input data-testid="qa-moved-focus" /> : null}
          {mode === "dialog" ? (
            <div role="dialog" aria-modal="true" data-testid="qa-modal">
              <input data-testid="qa-modal-input" />
            </div>
          ) : null}
          {mode === "curtain" ? (
            <div data-testid="lock-privacy-curtain" tabIndex={-1}>
              <button type="button" data-testid="qa-curtain-button">
                Locked
              </button>
            </div>
          ) : null}
        </>
      );
    }

    const { rerender } = renderMenuTree(<Harness mode="input" />);
    const anchor = () => screen.getByTestId("ctx-anchor");
    fireEvent.click(anchor());
    const inputSpy = vi.spyOn(anchor(), "focus");
    fireEvent.click(screen.getByTestId("ctx-item-go"));
    expect(document.activeElement).toBe(screen.getByTestId("qa-moved-focus"));
    expect(inputSpy).not.toHaveBeenCalled();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <Harness mode="dialog" />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(anchor());
    const dialogSpy = vi.spyOn(anchor(), "focus");
    fireEvent.click(screen.getByTestId("ctx-item-go"));
    expect(document.activeElement).toBe(screen.getByTestId("qa-modal-input"));
    expect(dialogSpy).not.toHaveBeenCalled();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <Harness mode="curtain" />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(anchor());
    const curtainSpy = vi.spyOn(anchor(), "focus");
    fireEvent.click(screen.getByTestId("ctx-item-go"));
    expect(screen.getByTestId("lock-privacy-curtain").contains(document.activeElement)).toBe(true);
    expect(curtainSpy).not.toHaveBeenCalled();
  });

  it("#063 does not restore a disconnected virtualized trigger", () => {
    const row = document.createElement("button");
    row.textContent = "qa-verify-row";
    document.body.appendChild(row);
    function Harness() {
      const api = useContextMenu();
      return (
        <button
          type="button"
          data-testid="open-virt"
          onClick={() => api.openMenuAtElement(row, [menuItem("alpha", "Alpha")])}
        >
          Open
        </button>
      );
    }
    renderMenuTree(<Harness />);
    try {
      fireEvent.click(screen.getByTestId("open-virt"));
      expect(screen.getByTestId("context-menu")).toBeInTheDocument();
      const spy = vi.spyOn(row, "focus");
      row.remove();
      expect(() => {
        fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "Escape" });
      }).not.toThrow();
      expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      row.remove();
    }
  });

  it("#063 cycles type-ahead by initial, matches a prefix, skips disabled items, and accepts localized labels", () => {
    const entries: ContextMenuEntry[] = [
      menuItem("save", "Save"),
      { id: "div-1", kind: "divider" },
      menuItem("copy", "Copy"),
      menuItem("close", "Close"),
    ];
    function Harness({ items }: { items: readonly ContextMenuEntry[] }) {
      const api = useContextMenu();
      return (
        <button
          type="button"
          data-testid="ctx-anchor"
          onClick={(e) => api.openMenuAtElement(e.currentTarget, items)}
        >
          Anchor
        </button>
      );
    }
    const { rerender } = renderMenuTree(<Harness items={entries} />);
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    const menu = screen.getByTestId("context-menu");
    const now = vi.spyOn(Date, "now");
    try {
      now.mockReturnValue(5_000);
      const ctrl = new KeyboardEvent("keydown", {
        key: "c",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      menu.dispatchEvent(ctrl);
      expect(ctrl.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(screen.getByTestId("ctx-item-save"));

      fireEvent.keyDown(menu, { key: "C" });
      expect(document.activeElement).toBe(screen.getByTestId("ctx-item-copy"));
      now.mockReturnValue(5_200);
      fireEvent.keyDown(menu, { key: "l" });
      expect(document.activeElement).toBe(screen.getByTestId("ctx-item-close"));
    } finally {
      now.mockRestore();
    }

    fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "Escape" });
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    const timeoutMenu = screen.getByTestId("context-menu");
    const later = vi.spyOn(Date, "now");
    try {
      later.mockReturnValue(8_000);
      fireEvent.keyDown(timeoutMenu, { key: "c" });
      expect(document.activeElement).toBe(screen.getByTestId("ctx-item-copy"));
      later.mockReturnValue(8_700);
      fireEvent.keyDown(timeoutMenu, { key: "l" });
      expect(document.activeElement).toBe(screen.getByTestId("ctx-item-copy"));
    } finally {
      later.mockRestore();
    }

    const cycle: ContextMenuEntry[] = [
      menuItem("alpha", "Alpha"),
      menuItem("amber", "Amber", () => {}, true),
      menuItem("apricot", "Apricot"),
      menuItem("beta", "Beta"),
    ];
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <Harness items={cycle} />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    const cycleMenu = screen.getByTestId("context-menu");
    expect(screen.getByTestId("ctx-item-amber")).toBeDisabled();
    fireEvent.keyDown(cycleMenu, { key: "a" });
    expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-apricot");
    fireEvent.keyDown(cycleMenu, { key: "a" });
    expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-alpha");
    fireEvent.keyDown(cycleMenu, { key: "a" });
    expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-apricot");

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <Harness items={[menuItem("alpha", "Alpha"), menuItem("review", "ตรวจสอบ")]} />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "ต" });
    expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-review");
  });

  it("#063 captures the focused control from openContextMenu and the page menu", () => {
    function Harness() {
      const api = useContextMenu();
      usePageContextMenu(() => [menuItem("refresh", "Refresh")]);
      return (
        <>
          <input data-testid="invoke-input" />
          <div
            data-testid="invoke-row"
            onContextMenu={(e) => api.openContextMenu(e, [menuItem("alpha", "Alpha")])}
          >
            Row
          </div>
          <button type="button" data-testid="page-anchor">
            Page
          </button>
        </>
      );
    }
    renderMenuTree(<Harness />);
    const input = screen.getByTestId("invoke-input");
    input.focus();
    fireEvent.contextMenu(screen.getByTestId("invoke-row"), { clientX: 40, clientY: 40 });
    fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "Escape" });
    expect(document.activeElement).toBe(input);

    const pageAnchor = screen.getByTestId("page-anchor");
    pageAnchor.focus();
    fireEvent.contextMenu(document.body, { clientX: 12, clientY: 12 });
    expect(screen.getByTestId("context-menu")).toHaveAttribute("data-menu-kind", "page");
    fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "Escape" });
    expect(document.activeElement).toBe(pageAnchor);
  });
});
