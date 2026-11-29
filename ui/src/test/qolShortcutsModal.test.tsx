// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Keyboard Shortcuts Cheat Sheet Modal", () => {
  it("opens on ? and Ctrl+/, ignores ? inside inputs, closes on Escape and backdrop click, and closes immediately on lock", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Typing ? while focused inside an <input> must NOT open the shortcuts modal.
    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "?", shiftKey: true });
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();

    // Pressing ? outside an input opens the shortcuts modal with all three sections.
    searchInput.blur();
    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    const modal = await screen.findByTestId("shortcuts-modal");
    expect(modal).toHaveAttribute("role", "dialog");
    expect(modal).toHaveAttribute("aria-modal", "true");
    expect(within(modal).getByRole("heading", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    expect(within(modal).getByRole("heading", { name: "Navigation & shell" })).toBeInTheDocument();
    expect(
      within(modal).getByRole("heading", { name: "Spreadsheets & fast triage" }),
    ).toBeInTheDocument();
    expect(
      within(modal).getByRole("heading", { name: "Details, forms & overlays" }),
    ).toBeInTheDocument();
    expect(modal.querySelectorAll("kbd.kbd-key").length).toBeGreaterThanOrEqual(10);

    // Pressing Escape closes the modal cleanly.
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    });

    // Pressing Ctrl+/ opens the modal, and clicking the backdrop closes it.
    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    const modalViaCtrlSlash = await screen.findByTestId("shortcuts-modal");
    fireEvent.click(modalViaCtrlSlash);
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    });

    // Opening via the Command Palette works, and locking via Ctrl+Shift+L closes it immediately.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.click(await screen.findByTestId("command-palette-item-action-shortcuts"));
    expect(await screen.findByTestId("shortcuts-modal")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    });
  });

  it("opens from the page right-click context menu", async () => {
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
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Keyboard shortcuts" }));

    expect(await screen.findByTestId("shortcuts-modal")).toBeInTheDocument();
  });
});
