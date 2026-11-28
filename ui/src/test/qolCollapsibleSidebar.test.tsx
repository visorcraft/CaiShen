// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

const STORAGE_KEY = "caishen.sidebarCollapsed";

describe("Collapsible / Compact Icon-Rail Sidebar", () => {
  beforeEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
  });

  afterEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
  });

  it("collapses and expands via sidebar-collapse-btn, persists across remount, and keeps nav buttons accessible and clickable while collapsed", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "QA Visa", kind: "credit_card", bucket: "credit_card" }),
      ],
    });

    const firstRender = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const sidebar = screen.getByTestId("main-sidebar");
    const shell = sidebar.closest(".app-shell") as HTMLElement;
    const collapseBtn = screen.getByTestId("sidebar-collapse-btn");

    // Starts expanded by default
    expect(shell).not.toHaveClass("app-shell--sidebar-collapsed");
    expect(shell).toHaveAttribute("data-sidebar-collapsed", "false");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    expect(collapseBtn).toHaveAttribute("title", "Collapse sidebar (Ctrl+B)");

    // Click collapse -> collapses into compact icon-rail and persists
    fireEvent.click(collapseBtn);
    expect(shell).toHaveClass("app-shell--sidebar-collapsed");
    expect(shell).toHaveAttribute("data-sidebar-collapsed", "true");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    expect(collapseBtn).toHaveAttribute("aria-expanded", "false");
    expect(collapseBtn).toHaveAttribute("title", "Expand sidebar (Ctrl+B)");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("true");

    // Nav buttons retain accessible names, tooltips with counts, icons, and remain clickable
    const nav = within(sidebar).getByRole("navigation", { name: "Navigation" });
    const creditCardsBtn = within(nav).getByRole("button", { name: /^Credit cards/i });
    expect(creditCardsBtn).toHaveAttribute("title", "Credit cards (1)");
    expect(creditCardsBtn).toHaveAttribute("aria-label", "Credit cards (1)");
    expect(creditCardsBtn.querySelector("svg")).not.toBeNull();

    fireEvent.click(creditCardsBtn);
    expect(await screen.findByRole("heading", { name: "Credit cards" })).toBeInTheDocument();

    // Unmount and remount -> persisted collapsed state is restored
    firstRender.unmount();

    const backend2 = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
      ],
    });
    render(<App client={backend2.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const sidebar2 = screen.getByTestId("main-sidebar");
    const shell2 = sidebar2.closest(".app-shell") as HTMLElement;
    const collapseBtn2 = screen.getByTestId("sidebar-collapse-btn");
    expect(shell2).toHaveClass("app-shell--sidebar-collapsed");
    expect(sidebar2).toHaveAttribute("data-sidebar-collapsed", "true");
    expect(collapseBtn2).toHaveAttribute("aria-expanded", "false");

    // Click expand -> expands back and persists false
    fireEvent.click(collapseBtn2);
    expect(shell2).not.toHaveClass("app-shell--sidebar-collapsed");
    expect(sidebar2).toHaveAttribute("data-sidebar-collapsed", "false");
    expect(collapseBtn2).toHaveAttribute("aria-expanded", "true");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("false");
  });

  it("toggles via Ctrl+B (ignored inside text inputs), Command Palette, and page context menu, and documents Ctrl+B in ShortcutsModal", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const sidebar = screen.getByTestId("main-sidebar");

    // 1. Ctrl+B toggles collapsed state on and off
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");

    // Ctrl+B inside a text input should NOT toggle the sidebar
    const searchInput = document.querySelector<HTMLInputElement>("header.topbar input");
    expect(searchInput).not.toBeNull();
    searchInput!.focus();
    fireEvent.keyDown(searchInput!, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    searchInput!.blur();

    // Ctrl+B outside text input expands it back
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");

    // 2. Command Palette toggles sidebar
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    const input = within(palette).getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "toggle sidebar" } });
    expect(
      within(palette).getByTestId("command-palette-item-action-toggle-sidebar"),
    ).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");

    // 3. Page context menu toggles sidebar back to expanded
    fireEvent.contextMenu(document.body, { clientX: 120, clientY: 120 });
    const menu = await screen.findByRole("menu");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Expand sidebar" }));
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");

    // 4. Shortcuts modal documents Ctrl+B
    fireEvent.keyDown(window, { key: "?" });
    const shortcutsModal = await screen.findByTestId("shortcuts-modal");
    expect(within(shortcutsModal).getByText("Collapse or expand sidebar")).toBeInTheDocument();
  });
});
