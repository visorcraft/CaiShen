// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("ShortcutsModal refresh & quick-filter search (Wave 19)", () => {
  it("documents all verified Round 1 & Round 2 shortcuts in grouped sections", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({ id: 1, name: "qa-verify-checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    const modal = await screen.findByTestId("shortcuts-modal");

    // Three refreshed section headings
    expect(within(modal).getByRole("heading", { name: "Navigation & shell" })).toBeInTheDocument();
    expect(
      within(modal).getByRole("heading", { name: "Spreadsheets & fast triage" }),
    ).toBeInTheDocument();
    expect(
      within(modal).getByRole("heading", { name: "Details, forms & overlays" }),
    ).toBeInTheDocument();

    // Navigation & shell: Ctrl+F, Tab skip links, Ctrl+J, Ctrl+K, Ctrl+B, Ctrl+Shift+L, ?
    const screenFilterRow = within(modal).getByTestId("shortcuts-row-global-screen-filter");
    expect(screenFilterRow).toHaveTextContent(/Focus active screen filter/i);
    expect(screenFilterRow).toHaveTextContent(/Ctrl\+F/);

    const skipLinksRow = within(modal).getByTestId("shortcuts-row-global-skip-links");
    expect(skipLinksRow).toHaveTextContent(/Skip links/i);
    expect(skipLinksRow).toHaveTextContent(/Tab/);

    const paletteRow = within(modal).getByTestId("shortcuts-row-global-palette");
    expect(paletteRow).toHaveTextContent("Ctrl+J");
    expect(paletteRow).toHaveTextContent("Cmd+J");
    expect(paletteRow).toHaveTextContent("Ctrl+Shift+P");
    expect(paletteRow).toHaveTextContent("Cmd+Shift+P");

    const refreshRow = within(modal).getByTestId("shortcuts-row-global-refresh");
    expect(refreshRow).toHaveTextContent("Refresh");
    expect(refreshRow).toHaveTextContent("F5");

    const f2Row = within(modal).getByTestId("shortcuts-row-register-f2");
    expect(f2Row).toHaveTextContent("Edit focused cell in Register");
    expect(f2Row).toHaveTextContent("F2");

    // Spreadsheets & fast triage: Ctrl+Home/Ctrl+End, PageUp/PageDown, Shift+Enter
    const colEndsRow = within(modal).getByTestId("shortcuts-row-register-column-ends");
    expect(colEndsRow).toHaveTextContent(/First or last row in column/i);
    expect(colEndsRow).toHaveTextContent(/Ctrl\+Home/);
    expect(colEndsRow).toHaveTextContent(/Ctrl\+End/);

    const colPageRow = within(modal).getByTestId("shortcuts-row-register-column-page");
    expect(colPageRow).toHaveTextContent(/Jump 10 rows/i);
    expect(colPageRow).toHaveTextContent(/PageUp/);
    expect(colPageRow).toHaveTextContent(/PageDown/);

    const shiftEnterRow = within(modal).getByTestId("shortcuts-row-register-shift-enter");
    expect(shiftEnterRow).toHaveTextContent(/Confirm unchanged and advance/i);
    expect(shiftEnterRow).toHaveTextContent(/Shift\+Enter/);

    // Details, forms & overlays: Alt+Up/Alt+Down, Ctrl+Enter, Esc
    const drawerNavRow = within(modal).getByTestId("shortcuts-row-details-drawer-nav");
    expect(drawerNavRow).toHaveTextContent(/Previous or next account in Details drawer/i);
    expect(drawerNavRow).toHaveTextContent(/Alt\+Up/);
    expect(drawerNavRow).toHaveTextContent(/Alt\+Down/);

    const notesSaveRow = within(modal).getByTestId("shortcuts-row-details-notes-save");
    expect(notesSaveRow).toHaveTextContent(/Quick-save account notes/i);
    expect(notesSaveRow).toHaveTextContent(/Ctrl\+Enter/);

    const escRow = within(modal).getByTestId("shortcuts-row-register-esc");
    expect(escRow).toHaveTextContent(/Clear active filter/i);
    expect(escRow).toHaveTextContent(/Esc/);
  });

  it("filters live by key combo and description, hides empty sections, shows empty state + Clear, supports two-stage Escape, and resets on close/lock", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({ id: 1, name: "qa-verify-checking", kind: "checking", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    const modal = await screen.findByTestId("shortcuts-modal");
    const filterInput = within(modal).getByTestId("shortcuts-filter-input") as HTMLInputElement;
    expect(filterInput).toHaveValue("");

    // 1. Filter by key combo ("Ctrl+Home") -> hides empty sections, shows only Spreadsheets section
    fireEvent.change(filterInput, { target: { value: "ctrl+home" } });
    expect(within(modal).queryByTestId("shortcuts-section-global")).not.toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-section-register")).toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-menus")).not.toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-row-register-column-ends")).toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-row-register-column-page")).not.toBeInTheDocument();

    // 2. Filter by description ("notes") -> shows only Details, forms & overlays section
    fireEvent.change(filterInput, { target: { value: "NOTES" } });
    expect(within(modal).queryByTestId("shortcuts-section-global")).not.toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-register")).not.toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-section-menus")).toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-row-details-notes-save")).toBeInTheDocument();

    fireEvent.change(filterInput, { target: { value: "overlays" } });
    expect(within(modal).getByTestId("shortcuts-section-menus")).toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-global")).not.toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-register")).not.toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-row-details-notes-save")).toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-row-menus-context")).toBeInTheDocument();

    fireEvent.change(filterInput, { target: { value: "overlays notes" } });
    expect(within(modal).getByTestId("shortcuts-section-menus")).toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-row-details-notes-save")).toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-row-menus-context")).not.toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-row-register-esc")).not.toBeInTheDocument();

    fireEvent.change(filterInput, { target: { value: "shell refresh" } });
    expect(within(modal).getByTestId("shortcuts-section-global")).toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-row-global-refresh")).toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-row-global-palette")).not.toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-register")).not.toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-menus")).not.toBeInTheDocument();

    fireEvent.change(filterInput, { target: { value: "triage" } });
    expect(within(modal).getByTestId("shortcuts-section-register")).toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-row-register-f2")).toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-global")).not.toBeInTheDocument();
    expect(within(modal).queryByTestId("shortcuts-section-menus")).not.toBeInTheDocument();

    // 3. Unmatched query -> shows "No matching shortcuts" + 1-click Clear button
    fireEvent.change(filterInput, { target: { value: "no-such-shortcut-xyz" } });
    const emptyState = within(modal).getByTestId("shortcuts-filter-empty");
    expect(emptyState).toHaveTextContent("No matching shortcuts");
    expect(within(modal).queryByTestId("shortcuts-section-global")).not.toBeInTheDocument();

    fireEvent.click(within(emptyState).getByTestId("shortcuts-filter-empty-clear"));
    expect(filterInput).toHaveValue("");
    expect(within(modal).getByTestId("shortcuts-section-global")).toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-section-register")).toBeInTheDocument();
    expect(within(modal).getByTestId("shortcuts-section-menus")).toBeInTheDocument();

    // 4. Two-stage Escape: first Escape clears filter without closing modal, second Escape closes modal
    fireEvent.change(filterInput, { target: { value: "Alt+Up" } });
    expect(within(modal).getByTestId("shortcuts-row-details-drawer-nav")).toBeInTheDocument();

    fireEvent.keyDown(filterInput, { key: "Escape" });
    expect(screen.getByTestId("shortcuts-modal")).toBeInTheDocument();
    expect(filterInput).toHaveValue("");
    expect(within(modal).getByTestId("shortcuts-section-global")).toBeInTheDocument();

    fireEvent.keyDown(filterInput, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    });

    // 5. Reopen, type filter, close via backdrop -> reopening has clean empty filter
    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    const reopened = await screen.findByTestId("shortcuts-modal");
    const reopenedInput = within(reopened).getByTestId("shortcuts-filter-input") as HTMLInputElement;
    fireEvent.change(reopenedInput, { target: { value: "PageDown" } });
    expect(reopenedInput).toHaveValue("PageDown");
    fireEvent.click(reopened);
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    const reopenedAgain = await screen.findByTestId("shortcuts-modal");
    expect(within(reopenedAgain).getByTestId("shortcuts-filter-input")).toHaveValue("");

    // 6. Locking while filter is populated dismisses modal and resets filter cleanly
    fireEvent.change(within(reopenedAgain).getByTestId("shortcuts-filter-input"), {
      target: { value: "Ctrl+F" },
    });
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    });
  });
});
