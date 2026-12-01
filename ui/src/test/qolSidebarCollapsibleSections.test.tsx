// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

const SIDEBAR_STORAGE_KEY = "caishen.sidebarCollapsed";
const SECTIONS_STORAGE_KEY = "caishen.sidebar.collapsedSections";

const EXPECTED_NAV_LABELS = [
  "Needs review",
  "Net worth",
  "Register",
  "Credit cards",
  "Bank accounts",
  "Investments",
  "Retirement",
  "Education",
  "Benefits",
  "Assets & property",
  "Insurance",
  "Budget",
  "Contributions",
  "Tax payments",
  "Loyalty programs",
  "Identity & credit scores",
  "Reminders",
];

describe("Collapsible Sidebar Section Groups (Persisted UI Layout, Active-Screen Safe)", () => {
  beforeEach(() => {
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
    window.localStorage.removeItem(SECTIONS_STORAGE_KEY);
  });

  afterEach(() => {
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
    window.localStorage.removeItem(SECTIONS_STORAGE_KEY);
  });

  it("starts with all 4 sections expanded and all 17 .nav-item buttons in exact order", async () => {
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

    const nav = within(screen.getByTestId("main-sidebar")).getByRole("navigation", {
      name: "Navigation",
    });

    for (const sectionId of ["overview", "accounts", "wealth", "planning"] as const) {
      const toggle = within(nav).getByTestId(`nav-section-toggle-${sectionId}`);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(toggle).not.toHaveClass("nav-item");
      expect(
        within(nav).queryByTestId(`nav-section-collapsed-count-${sectionId}`),
      ).not.toBeInTheDocument();
    }

    const navItemButtons = Array.from(nav.querySelectorAll<HTMLButtonElement>("button.nav-item"));
    const labels = navItemButtons.map((btn) => btn.querySelector("span")?.textContent?.trim() ?? "");
    expect(labels).toEqual(EXPECTED_NAV_LABELS);
  });

  it("collapses a section, hides its items, shows aggregate count badge, and persists strictly validated IDs across remount", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "QA Visa", kind: "credit_card", bucket: "credit_card" }),
      ],
    });
    // Ensure Planning & Records has a known positive count so the collapsed badge appears.
    await backend.client.createTaxYear({ year: 2026, label: "QA 2026" });
    await backend.client.createTaxYear({ year: 2025, label: "QA 2025" });

    const firstRender = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const nav = within(screen.getByTestId("main-sidebar")).getByRole("navigation", {
      name: "Navigation",
    });
    const planningToggle = within(nav).getByTestId("nav-section-toggle-planning");

    // Click planning toggle -> collapses Planning & Records
    fireEvent.click(planningToggle);
    expect(planningToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("button", { name: /^Budget/i })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: /^Reminders/i })).not.toBeInTheDocument();

    // Aggregate count badge appears when collapsed with positive attention count
    const collapsedBadge = within(nav).getByTestId("nav-section-collapsed-count-planning");
    expect(Number(collapsedBadge.textContent?.replace(/,/g, ""))).toBeGreaterThanOrEqual(2);

    // Persisted to localStorage with only valid section IDs
    expect(window.localStorage.getItem(SECTIONS_STORAGE_KEY)).toBe(JSON.stringify(["planning"]));

    // Unmount, inject an invalid/bogus ID into localStorage alongside "planning", and remount
    firstRender.unmount();
    window.localStorage.setItem(
      SECTIONS_STORAGE_KEY,
      JSON.stringify(["planning", "not-a-real-section", "secret-account-name"]),
    );

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const nav2 = within(screen.getByTestId("main-sidebar")).getByRole("navigation", {
      name: "Navigation",
    });
    expect(within(nav2).getByTestId("nav-section-toggle-planning")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(within(nav2).queryByRole("button", { name: /^Reminders/i })).not.toBeInTheDocument();

    // Clicking again expands it back and removes it from persisted storage
    fireEvent.click(within(nav2).getByTestId("nav-section-toggle-planning"));
    expect(within(nav2).getByTestId("nav-section-toggle-planning")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(nav2).getByRole("button", { name: /^Reminders/i })).toBeInTheDocument();
    expect(window.localStorage.getItem(SECTIONS_STORAGE_KEY)).toBe("[]");
  });

  it("auto-expands a collapsed section when navigating into it via Alt+9 or CommandPalette", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const nav = within(screen.getByTestId("main-sidebar")).getByRole("navigation", {
      name: "Navigation",
    });

    // Collapse both "accounts" (contains Benefits -> Alt+9) and "planning" (contains Reminders)
    fireEvent.click(within(nav).getByTestId("nav-section-toggle-accounts"));
    fireEvent.click(within(nav).getByTestId("nav-section-toggle-planning"));
    expect(within(nav).getByTestId("nav-section-toggle-accounts")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(within(nav).getByTestId("nav-section-toggle-planning")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(within(nav).queryByRole("button", { name: /^Benefits/i })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: /^Reminders/i })).not.toBeInTheDocument();

    // Navigate via Alt+9 -> Benefits (inside "accounts") -> auto-expands "accounts"
    fireEvent.keyDown(window, { key: "9", altKey: true });
    expect(await screen.findByRole("heading", { name: "Benefits" })).toBeInTheDocument();
    expect(within(nav).getByTestId("nav-section-toggle-accounts")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(nav).getByRole("button", { name: /^Benefits/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // "planning" stays collapsed until we navigate into it
    expect(within(nav).getByTestId("nav-section-toggle-planning")).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    // Navigate via Ctrl+J CommandPalette -> Reminders (inside "planning") -> auto-expands "planning"
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    const input = within(palette).getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "Reminders" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("heading", { name: "Reminders" })).toBeInTheDocument();
    expect(within(nav).getByTestId("nav-section-toggle-planning")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(nav).getByRole("button", { name: /^Reminders/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps all 17 icon buttons accessible in compact icon-rail mode (Ctrl+B) even when sections are collapsed", async () => {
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
    const nav = within(sidebar).getByRole("navigation", { name: "Navigation" });

    // Collapse "accounts" and "planning" in expanded sidebar mode
    fireEvent.click(within(nav).getByTestId("nav-section-toggle-accounts"));
    fireEvent.click(within(nav).getByTestId("nav-section-toggle-planning"));
    expect(nav.querySelectorAll("button.nav-item")).toHaveLength(5);

    // Press Ctrl+B -> compact icon-rail mode exposes all 17 screen icons directly
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    expect(nav.querySelectorAll("button.nav-item")).toHaveLength(17);
    expect(within(nav).getByRole("button", { name: /^Reminders/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /^Credit cards/i })).toBeInTheDocument();
  });
});
