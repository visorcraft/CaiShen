// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Command Palette / Quick Screen Jump", () => {
  it("opens on Ctrl+J and Ctrl+Shift+P, filters screens, navigates on Enter, toggles Spreadsheet view, closes on Escape, and closes immediately on lock", async () => {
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

    // 1. Ctrl+J opens the Command Palette and auto-focuses the search input.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    expect(palette).toHaveAttribute("role", "dialog");
    expect(palette).toHaveAttribute("aria-modal", "true");
    const input = screen.getByTestId("command-palette-input");
    expect(document.activeElement).toBe(input);

    // Pressing Escape closes the palette cleanly.
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });

    // 2. Ctrl+Shift+P opens the palette; typing "credit" filters and Enter navigates to Credit cards.
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const palette2 = await screen.findByTestId("command-palette");
    const input2 = within(palette2).getByTestId("command-palette-input");
    fireEvent.change(input2, { target: { value: "credit" } });

    const creditOption = within(palette2).getByTestId("command-palette-item-nav-credit-cards");
    expect(creditOption).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input2, { key: "Enter" });
    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("heading", { name: "Credit cards" })).toBeInTheDocument();

    // 3. Re-open with Ctrl+J, filter for "spreadsheet", press Enter to toggle Spreadsheet view.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette3 = await screen.findByTestId("command-palette");
    const input3 = within(palette3).getByTestId("command-palette-input");
    fireEvent.change(input3, { target: { value: "spreadsheet" } });
    expect(
      within(palette3).getByTestId("command-palette-item-action-toggle-view-mode"),
    ).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input3, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Spreadsheet" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // 4. Keyboard navigation wraps cleanly with ArrowUp / ArrowDown / Home / End.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette4 = await screen.findByTestId("command-palette");
    const input4 = within(palette4).getByTestId("command-palette-input");
    const options = within(palette4).getAllByRole("option");
    expect(options.length).toBeGreaterThan(20);
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input4, { key: "ArrowUp" });
    expect(options[options.length - 1]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input4, { key: "ArrowDown" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input4, { key: "End" });
    expect(options[options.length - 1]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input4, { key: "Home" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    // 5. Locking via Ctrl+Shift+L closes the palette immediately with no stale modal above lock curtain.
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    });
  });

  it("opens from the page right-click context menu and navigates to Settings blades", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    fireEvent.contextMenu(document.body, { clientX: 120, clientY: 120 });
    const menu = await screen.findByRole("menu");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Command palette" }));

    const palette = await screen.findByTestId("command-palette");
    const input = within(palette).getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "ai mcp" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByRole("heading", { name: "AI & MCP" }),
    ).toBeInTheDocument();
  });
});
