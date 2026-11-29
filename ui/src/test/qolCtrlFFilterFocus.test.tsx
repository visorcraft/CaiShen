// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Global Ctrl+F / Cmd+F smart screen filter focus", () => {
  afterEach(() => {
    window.localStorage.removeItem("caishen.headerCollapsed");
  });
  it("focuses and selects register-quick-search on RegisterGrid", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "QA Sapphire", kind: "credit_card", bucket: "debt" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Register.
    fireEvent.click(screen.getByRole("button", { name: /^Register/ }));
    const quickSearch = (await screen.findByTestId("register-quick-search")) as HTMLInputElement;
    expect(quickSearch).toHaveAttribute("data-screen-filter-input", "true");

    // Pre-fill a query and blur so we can verify both focus and text selection.
    fireEvent.change(quickSearch, { target: { value: "Sapphire" } });
    quickSearch.blur();
    expect(document.activeElement).not.toBe(quickSearch);

    // Pressing Ctrl+F focuses and selects register-quick-search.
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(quickSearch);
    expect(quickSearch.selectionStart).toBe(0);
    expect(quickSearch.selectionEnd).toBe("Sapphire".length);

    // Pressing Cmd+F (metaKey) also works identically.
    quickSearch.blur();
    fireEvent.keyDown(window, { key: "F", metaKey: true });
    expect(document.activeElement).toBe(quickSearch);
    expect(quickSearch.selectionStart).toBe(0);
    expect(quickSearch.selectionEnd).toBe("Sapphire".length);
  });

  it("focuses and selects the SpreadsheetToolbar filter input on Credit Cards spreadsheet view", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { view_mode: "spreadsheet" },
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "QA Freedom Card", kind: "credit_card", bucket: "debt" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Credit cards (in spreadsheet mode).
    fireEvent.click(screen.getByRole("button", { name: /^Credit cards/ }));
    await screen.findByRole("heading", { name: "Credit cards" });
    const main = screen.getByRole("main");
    const sheetSearch = (await within(main).findByRole("searchbox")) as HTMLInputElement;
    expect(sheetSearch).toHaveAttribute("data-screen-filter-input", "true");

    fireEvent.change(sheetSearch, { target: { value: "Freedom" } });
    sheetSearch.blur();
    expect(document.activeElement).not.toBe(sheetSearch);

    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(sheetSearch);
    expect(sheetSearch.selectionStart).toBe(0);
    expect(sheetSearch.selectionEnd).toBe("Freedom".length);
  });

  it.each(["boxes", "spreadsheet"] as const)("focuses the single Benefits %s filter with the ribbon expanded or collapsed", async (viewMode) => {
    const backend = createMockBackend({
      unlocked: true,
      settings: { view_mode: viewMode },
      benefits: [{
        id: 1, person_id: 1, person_name: "qa-verify-person", program_name: "qa-verify-program",
        login_url: null, login_username: null, notes: null, version: 1,
      }],
    });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    fireEvent.click(screen.getByRole("button", { name: /^Benefits/ }));
    const main = screen.getByRole("main");
    const id = viewMode === "boxes" ? "benefits-search" : "benefits-sheet-toolbar-search";
    const toggle = await within(main).findByTestId("screen-header-collapse-btn");
    for (const collapsed of [false, true]) {
      if (collapsed) fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", String(!collapsed));
      const search = await within(main).findByTestId(id);
      expect(Array.from(main.querySelectorAll('input[data-screen-filter-input="true"]'))).toEqual([search]);
      expect(search).toBeVisible();
      search.blur();
      fireEvent.keyDown(window, { key: "f", ctrlKey: true });
      expect(search).toHaveFocus();
    }
  });

  it("falls back to the global SearchBar input on screens without a local filter input", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Net worth in Boxes view (no local filter input).
    fireEvent.click(screen.getByRole("button", { name: /^Net worth/ }));
    await screen.findByRole("heading", { name: "Net worth" });
    const main = screen.getByRole("main");
    expect(main.querySelector('input[data-screen-filter-input="true"]')).toBeNull();

    const globalSearch = screen.getByRole("combobox", {
      name: /Search book/i,
    }) as HTMLInputElement;
    globalSearch.blur();
    expect(document.activeElement).not.toBe(globalSearch);

    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(globalSearch);
  });

  it("does not hijack focus while CommandPalette is open or while locked behind LockCurtain", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Register so register-quick-search is mounted behind the modal.
    fireEvent.click(screen.getByRole("button", { name: /^Register/ }));
    const quickSearch = (await screen.findByTestId("register-quick-search")) as HTMLInputElement;

    // Open CommandPalette via Ctrl+J.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    expect(palette).toHaveAttribute("role", "dialog");
    expect(palette).toHaveAttribute("aria-modal", "true");
    const paletteInput = screen.getByTestId("command-palette-input") as HTMLInputElement;
    await waitFor(() => {
      expect(document.activeElement).toBe(paletteInput);
    });

    // Pressing Ctrl+F while CommandPalette is open must NOT steal focus to background inputs.
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(paletteInput);
    expect(document.activeElement).not.toBe(quickSearch);

    // Close CommandPalette and lock the book via Ctrl+Shift+L.
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    });

    // Pressing Ctrl+F while locked must not focus any background input or throw.
    const beforeLockedFocus = document.activeElement;
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(beforeLockedFocus);
    expect(screen.queryByTestId("register-quick-search")).not.toBeInTheDocument();
  });
});
