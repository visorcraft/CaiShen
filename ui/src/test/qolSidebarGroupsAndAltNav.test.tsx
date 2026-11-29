// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

const STORAGE_KEY = "caishen.sidebarCollapsed";

describe("Sidebar Visual Section Headers & Alt+1..9 Quick Nav", () => {
  beforeEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
  });

  afterEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
  });

  it("renders all 4 section headers in expanded mode and switches them to dividers in collapsed rail mode", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "QA Visa", kind: "credit_card", bucket: "credit_card" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const sidebar = screen.getByTestId("main-sidebar");
    const nav = within(sidebar).getByRole("navigation", { name: "Navigation" });

    // Expanded mode: all 4 section headers are rendered with expected labels and no collapsed dividers
    expect(within(nav).getByTestId("nav-group-header-overview")).toHaveTextContent("Overview");
    expect(within(nav).getByTestId("nav-group-header-accounts")).toHaveTextContent("Accounts");
    expect(within(nav).getByTestId("nav-group-header-wealth")).toHaveTextContent(
      "Wealth & Protection",
    );
    expect(within(nav).getByTestId("nav-group-header-planning")).toHaveTextContent(
      "Planning & Records",
    );
    expect(nav.querySelectorAll(".nav-group-divider")).toHaveLength(0);

    // Collapsed mode: section headers disappear and are replaced by 3 subtle horizontal dividers
    fireEvent.click(screen.getByTestId("sidebar-collapse-btn"));
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    expect(nav.querySelectorAll(".nav-group-header")).toHaveLength(0);
    expect(within(nav).getByTestId("nav-group-divider-accounts")).toBeInTheDocument();
    expect(within(nav).getByTestId("nav-group-divider-wealth")).toBeInTheDocument();
    expect(within(nav).getByTestId("nav-group-divider-planning")).toBeInTheDocument();
    expect(nav.querySelectorAll(".nav-group-divider")).toHaveLength(3);
  });

  it("jumps cleanly with Alt+1, Alt+2, Alt+4, ignores inputs and modals, and documents Alt+1-9 in ShortcutsModal", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "QA Visa", kind: "credit_card", bucket: "credit_card" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Alt+2 -> Net worth
    fireEvent.keyDown(window, { key: "2", altKey: true });
    expect(await screen.findByRole("heading", { name: "Net worth" })).toBeInTheDocument();

    // Alt+4 -> Credit cards
    fireEvent.keyDown(window, { key: "4", altKey: true });
    expect(await screen.findByRole("heading", { name: "Credit cards" })).toBeInTheDocument();

    // Alt+1 inside an editable input must NOT navigate away from Credit cards
    const searchInput = document.querySelector<HTMLInputElement>("header.topbar input");
    expect(searchInput).not.toBeNull();
    searchInput!.focus();
    fireEvent.keyDown(searchInput!, { key: "1", altKey: true });
    expect(screen.getByRole("heading", { name: "Credit cards" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Needs review" })).not.toBeInTheDocument();
    searchInput!.blur();

    // Alt+1 outside inputs -> Needs review
    fireEvent.keyDown(window, { key: "1", altKey: true });
    expect(await screen.findByRole("heading", { name: "Needs review" })).toBeInTheDocument();

    // Open ShortcutsModal -> documents Alt+1-9, and Alt+4 while modal is open must NOT navigate
    fireEvent.keyDown(window, { key: "?" });
    const shortcutsModal = await screen.findByTestId("shortcuts-modal");
    expect(within(shortcutsModal).getByText("Jump to screens 1-9")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "4", altKey: true });
    expect(screen.getByRole("heading", { name: "Needs review" })).toBeInTheDocument();
  });

  it("keeps fixed Alt digits when screens are hidden and labels visible sidebar shortcuts", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { hidden_nav_screens: ["education", "benefits"] },
    });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const sidebar = within(screen.getByTestId("main-sidebar"));
    expect(sidebar.queryByRole("button", { name: /^Education/ })).not.toBeInTheDocument();
    expect(sidebar.queryByRole("button", { name: /^Benefits/ })).not.toBeInTheDocument();

    const needs = sidebar.getByRole("button", { name: /^Needs review/ });
    expect(needs).toHaveAttribute("aria-keyshortcuts", "Alt+1");
    expect(needs).toHaveAttribute("title", "Needs review (Alt+1)");
    expect(needs).not.toHaveAttribute("aria-label");

    const retirement = sidebar.getByRole("button", { name: /^Retirement/ });
    expect(retirement).toHaveAttribute("aria-keyshortcuts", "Alt+7");
    expect(retirement).toHaveAttribute("title", "Retirement (Alt+7)");

    const investments = sidebar.getByRole("button", { name: /^Investments/ });
    expect(investments).toHaveAttribute("aria-keyshortcuts", "Alt+6");

    const assets = sidebar.getByRole("button", { name: /^Assets & property/ });
    expect(assets).not.toHaveAttribute("aria-keyshortcuts");
    expect(assets).not.toHaveAttribute("title");

    fireEvent.keyDown(window, { key: "8", altKey: true });
    expect(screen.getByRole("heading", { name: "Needs review" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "9", altKey: true });
    expect(screen.getByRole("heading", { name: "Needs review" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "7", altKey: true });
    expect(await screen.findByRole("heading", { name: "Retirement" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "6", altKey: true });
    expect(await screen.findByRole("heading", { name: "Investments" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "8", altKey: true });
    expect(screen.getByRole("heading", { name: "Investments" })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    fireEvent.click(await screen.findByTestId("settings-blade-workflow"));
    const modules = screen.getByRole("group", { name: "Optional sidebar modules" });
    fireEvent.click(within(modules).getByRole("checkbox", { name: "Education" }));
    fireEvent.click(within(modules).getByRole("checkbox", { name: "Benefits" }));
    fireEvent.click(screen.getByTestId("settings-back-btn"));

    const restored = within(screen.getByTestId("main-sidebar"));
    expect(restored.getByRole("button", { name: /^Education/ })).toHaveAttribute(
      "aria-keyshortcuts",
      "Alt+8",
    );
    expect(restored.getByRole("button", { name: /^Benefits/ })).toHaveAttribute(
      "aria-keyshortcuts",
      "Alt+9",
    );
    expect(restored.getByRole("button", { name: /^Retirement/ })).toHaveAttribute(
      "aria-keyshortcuts",
      "Alt+7",
    );

    fireEvent.keyDown(window, { key: "8", altKey: true });
    expect(await screen.findByRole("heading", { name: "Education" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "9", altKey: true });
    expect(await screen.findByRole("heading", { name: "Benefits" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "1", altKey: true });
    expect(await screen.findByRole("heading", { name: "Needs review" })).toBeInTheDocument();
  });
});
