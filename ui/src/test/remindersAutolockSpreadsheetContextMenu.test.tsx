// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { useIdleLock } from "@/hooks/useIdleLock";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Items 1-4: Reminders rename, Never auto-lock, Spreadsheet views, and Right-Click Context Menu", () => {
  it("Item 1: renames Agenda to Reminders in nav, heading, exclusion note, and Thai locale while preserving internal testids", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const { unmount } = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const sidebar = screen.getByTestId("main-sidebar");
    expect(within(sidebar).queryByRole("button", { name: /^Agenda/i })).not.toBeInTheDocument();
    const remindersNavBtn = within(sidebar).getByRole("button", { name: /^Reminders/i });
    expect(remindersNavBtn).toBeInTheDocument();
    expect(within(remindersNavBtn).getByTestId("nav-count-agenda")).toBeInTheDocument();

    await user.click(remindersNavBtn);
    await screen.findByTestId("agenda-screen");
    expect(screen.getByRole("heading", { name: "Reminders" })).toBeInTheDocument();
    expect(screen.getByTestId("ag-exclusion-note")).toHaveTextContent(
      /never enter Reminders or OS notifications/i,
    );
    unmount();

    // Thai locale check
    const thBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { language: "th" },
    });
    render(<App client={thBackend.client} />);
    await screen.findByRole("heading", { name: "รายการที่ต้องตรวจสอบ" });
    const thRemindersBtn = within(screen.getByTestId("main-sidebar")).getByRole("button", {
      name: /^เตือนความจำ/,
    });
    await user.click(thRemindersBtn);
    await screen.findByTestId("agenda-screen");
    expect(screen.getByRole("heading", { name: "เตือนความจำ" })).toBeInTheDocument();
  });

  it("Item 2 (hook): useIdleLock does NOT auto-lock when idleMinutes === 0, while preserving mobile background lock and non-zero idle lock", () => {
    vi.useFakeTimers();
    try {
      const onLock = vi.fn();
      const { rerender } = renderHook(
        ({ unlocked, idleMinutes, isMobile }) =>
          useIdleLock({ unlocked, idleMinutes, isMobile, onLock }),
        { initialProps: { unlocked: true, idleMinutes: 0, isMobile: false } },
      );

      // Advance 12 hours and trigger activity/visibility wake - must NEVER auto-lock!
      act(() => {
        vi.advanceTimersByTime(12 * 60 * 60 * 1000);
        window.dispatchEvent(new MouseEvent("mousemove"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(onLock).not.toHaveBeenCalled();

      // Mobile background lock remains active even when idleMinutes === 0!
      rerender({ unlocked: true, idleMinutes: 0, isMobile: true });
      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(onLock).toHaveBeenCalledWith("background");
      onLock.mockClear();

      // Re-enabling idle timeout (idleMinutes = 1) arms the timer normally.
      rerender({ unlocked: true, idleMinutes: 1, isMobile: false });
      act(() => {
        vi.advanceTimersByTime(60 * 1000);
      });
      expect(onLock).toHaveBeenCalledWith("idle");
    } finally {
      vi.useRealTimers();
    }
  });

  it("Item 2 (UI): Settings supports Never auto-lock (idle_minutes = 0) via preset chip and custom input without coercing 0 to 5", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26", idleMinutes: 5 });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Open Settings -> Ledger & Security
    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-ledger-security"));
    await screen.findByTestId("settings-panel-ledger-security");

    expect(screen.getByTestId("settings-autolock-value")).toHaveTextContent("Auto-lock: 5 min");

    // Click Never preset (0) and save
    const neverChip = screen.getByTestId("settings-idle-preset-0");
    expect(neverChip).toHaveTextContent("Never");
    await user.click(neverChip);
    expect(neverChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("settings-book-idle-minutes")).toHaveValue(0);

    await user.click(screen.getByTestId("settings-book-save-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("settings-autolock-value")).toHaveTextContent("Auto-lock: Never");
      expect(
        backend.calls.some(
          (c) =>
            c.command === "update_book_settings" &&
            (c.args?.patch as { idle_minutes?: number })?.idle_minutes === 0,
        ),
      ).toBe(true);
    });

    // Leave Settings and come back -> value MUST stay 0 ("Auto-lock: Never"), NEVER coerced to 5!
    await user.click(screen.getByTestId("settings-back-btn"));
    await screen.findByRole("heading", { name: "Needs review" });
    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-ledger-security"));

    expect(await screen.findByTestId("settings-autolock-value")).toHaveTextContent(
      "Auto-lock: Never",
    );
    expect(screen.getByTestId("settings-book-idle-minutes")).toHaveValue(0);
    expect(screen.getByTestId("settings-idle-preset-0")).toHaveAttribute("aria-pressed", "true");

    // Also verify custom input accepts 15 then back to custom 0 cleanly
    const customInput = screen.getByTestId("settings-book-idle-minutes");
    await user.clear(customInput);
    await user.type(customInput, "15");
    await user.click(screen.getByTestId("settings-book-save-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("settings-autolock-value")).toHaveTextContent("Auto-lock: 15 min");
    });

    await user.clear(customInput);
    await user.type(customInput, "0");
    await user.click(screen.getByTestId("settings-book-save-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("settings-autolock-value")).toHaveTextContent("Auto-lock: Never");
    });
  });

  it("Item 3: Net Worth and all remaining 5 screens honor Spreadsheet mode from Settings and per-page toggle", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-stale-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-09-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-roth-ira",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
      snapshots: [
        {
          id: 10,
          as_of: "2026-06-01",
          origin: "computed",
          revised: false,
          include_entities: true,
          unallocated_minor: "0",
          buckets: [
            { bucket: "cash", total_minor: "1000000" },
            { bucket: "retirement", total_minor: "2500000" },
          ],
          total_minor: "3500000",
          gaps: [],
        },
      ],
      benefits: [
        {
          id: 1,
          person_id: 1,
          person_name: "qa-verify-adult-1",
          program_name: "Social Security",
          login_url: "https://example.com/ssa",
          login_username: "qa-user",
          notes: "Annual statement",
          version: 1,
        },
      ],
    });

    // Seed an expiring identity doc (shows up in both Identity & Reminders), a credit score, and a contribution limit + entry
    await backend.client.createIdentityDocument({
      person_id: 1,
      doc_type: "driver_license",
      issuing_region: "WA",
      expires_on: "2027-01-15",
    });
    await backend.client.addCreditScore({
      person_id: 1,
      bureau: "Experian",
      score: 790,
      recorded_on: "2026-11-20",
    });
    await backend.client.upsertContributionLimit({
      person_id: 1,
      subtype_id: 2,
      tax_year: 2026,
      limit_amount_minor: "700000",
    });
    await backend.client.addContributionEntry({
      account_id: 2,
      contributed_on: "2026-11-01",
      tax_year: 2026,
      amount_minor: "350000",
      source: "employee",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Switch globally to Spreadsheet mode from Settings -> Appearance
    await user.click(screen.getByTestId("topbar-settings-btn"));
    await screen.findByTestId("settings-panel-appearance");
    await user.click(screen.getByTestId("settings-view-mode-spreadsheet"));
    await user.click(screen.getByTestId("settings-back-btn"));

    // 1. Needs Review honors Spreadsheet mode + inline Enter save
    expect(await screen.findByTestId("needs-review-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("review-sheet-input-1")).toBeInTheDocument();

    // 2. Net Worth honors Spreadsheet mode immediately with live strip + snapshot Track table + optional chart toggle
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    expect(await screen.findByTestId("net-worth-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("nw-sheet-live-table")).toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-10")).toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-section")).not.toBeInTheDocument();

    // Toggle chart visible inside Spreadsheet mode
    await user.click(screen.getByTestId("nw-toggle-chart-btn"));
    expect(screen.getByTestId("nw-chart-section")).toBeInTheDocument();

    // Per-page ViewModeToggle flips Net Worth to Boxes and back to Spreadsheet
    await user.click(screen.getByTestId("net-worth-view-mode-boxes"));
    expect(screen.getByTestId("nw-live-card")).toBeInTheDocument();
    expect(screen.queryByTestId("net-worth-spreadsheet")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("net-worth-view-mode-spreadsheet"));
    expect(screen.getByTestId("net-worth-spreadsheet")).toBeInTheDocument();

    // 3. Benefits honors Spreadsheet mode
    await user.click(screen.getByRole("button", { name: /^Benefits/i }));
    expect(await screen.findByTestId("benefits-spreadsheet")).toBeInTheDocument();

    // 4. Contributions honors Spreadsheet mode across Rooms, Limits, and Entries tabs
    await user.click(screen.getByRole("button", { name: /^Contributions/i }));
    expect(await screen.findByTestId("contributions-rooms-spreadsheet")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Limits/i }));
    expect(await screen.findByTestId("contributions-limits-spreadsheet")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Entries/i }));
    expect(await screen.findByTestId("contributions-entries-spreadsheet")).toBeInTheDocument();

    // 5. Identity & scores honors Spreadsheet mode across Documents and Scores tabs
    await user.click(screen.getByRole("button", { name: /^Identity & scores/i }));
    expect(await screen.findByTestId("identity-docs-spreadsheet")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
    expect(await screen.findByTestId("identity-scores-spreadsheet")).toBeInTheDocument();

    // 6. Reminders (Agenda) honors Spreadsheet mode
    await user.click(screen.getByRole("button", { name: /^Reminders/i }));
    expect(await screen.findByTestId("agenda-spreadsheet")).toBeInTheDocument();
  });

  it("Item 4: custom Right-Click Context Menu suppresses browser menu globally and renders page, input edit, and row-level actions with keyboard navigation and Escape dismissal", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "25000",
          converted_balance_minor: "25000",
          last_checked: "2026-10-01",
          staleness: "stale",
        }),
      ],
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

    // 1. Background right-click suppresses default browser context menu and renders page actions
    const mainArea = document.querySelector("main.content-area") as HTMLElement;
    const bgEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 120,
      clientY: 140,
    });
    fireEvent(mainArea, bgEvent);
    expect(bgEvent.defaultPrevented).toBe(true);

    const pageMenu = await screen.findByTestId("context-menu");
    expect(pageMenu).toHaveAttribute("role", "menu");
    expect(within(pageMenu).getByTestId("ctx-item-page-refresh")).toBeInTheDocument();
    expect(within(pageMenu).getByTestId("ctx-item-page-toggle-view-mode")).toHaveTextContent(
      "Switch to Spreadsheet view",
    );
    expect(within(pageMenu).getByTestId("ctx-item-page-add-account")).toBeInTheDocument();
    expect(within(pageMenu).getByTestId("ctx-item-page-settings")).toBeInTheDocument();
    expect(within(pageMenu).getByTestId("ctx-item-page-lock-ledger")).toBeInTheDocument();

    // Keyboard navigation inside menu (ArrowDown -> ArrowUp -> End -> Home) + Escape dismiss
    const firstItem = within(pageMenu).getByTestId("ctx-item-page-refresh");
    const secondItem = within(pageMenu).getByTestId("ctx-item-page-toggle-view-mode");
    const lastItem = within(pageMenu).getByTestId("ctx-item-page-lock-ledger");
    expect(document.activeElement).toBe(firstItem);

    fireEvent.keyDown(pageMenu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(secondItem);
    fireEvent.keyDown(pageMenu, { key: "End" });
    expect(document.activeElement).toBe(lastItem);
    fireEvent.keyDown(pageMenu, { key: "Home" });
    expect(document.activeElement).toBe(firstItem);
    fireEvent.keyDown(pageMenu, { key: "Escape" });
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();

    // 2. Right-clicking on a text input shows Edit menu (Cut / Copy / Paste / Select all)
    const searchInput = document.querySelector("header.topbar input") as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    const inputEv = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 200,
      clientY: 50,
    });
    fireEvent(searchInput, inputEv);
    expect(inputEv.defaultPrevented).toBe(true);

    const editMenu = await screen.findByTestId("context-menu");
    expect(editMenu).toHaveAttribute("data-menu-kind", "editable");
    expect(within(editMenu).getByTestId("ctx-item-edit-cut")).toBeDisabled();
    expect(within(editMenu).getByTestId("ctx-item-edit-copy")).toBeDisabled();
    expect(within(editMenu).getByTestId("ctx-item-edit-paste")).toBeEnabled();
    expect(within(editMenu).getByTestId("ctx-item-edit-select-all")).toBeInTheDocument();
    fireEvent.keyDown(editMenu, { key: "Escape" });

    // 3. Register row right-click shows full account actions and Confirm unchanged works!
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("register-grid");
    const registerRow = document.querySelector('[data-row-id="1"]') as HTMLElement;
    const regEv = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 220,
      clientY: 220,
    });
    fireEvent(registerRow, regEv);
    expect(regEv.defaultPrevented).toBe(true);

    const rowMenu = await screen.findByTestId("context-menu");
    expect(within(rowMenu).getByTestId("ctx-item-confirm-unchanged")).toBeInTheDocument();
    expect(within(rowMenu).getByTestId("ctx-item-clear-unknown")).toBeInTheDocument();
    expect(within(rowMenu).getByTestId("ctx-item-open-details")).toBeInTheDocument();
    expect(within(rowMenu).getByTestId("ctx-item-attachments")).toBeInTheDocument();
    expect(within(rowMenu).getByTestId("ctx-item-open-login")).toBeInTheDocument();
    expect(within(rowMenu).getByTestId("ctx-item-copy-account-name")).toBeInTheDocument();
    expect(within(rowMenu).getByTestId("ctx-item-copy-balance")).toBeInTheDocument();
    expect(within(rowMenu).getByTestId("ctx-item-close-account")).toBeInTheDocument();

    await user.click(within(rowMenu).getByTestId("ctx-item-confirm-unchanged"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "save_balance" &&
            (c.args?.req as { account_id?: number; edit?: { kind?: string } })?.account_id === 1 &&
            (c.args?.req as { edit?: { kind?: string } })?.edit?.kind === "confirm_unchanged",
        ),
      ).toBe(true);
    });

    // 4. Credit Cards Spreadsheet row right-click opens account actions
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await user.click(await screen.findByTestId("credit-cards-view-mode-spreadsheet"));
    const ccRow = await screen.findByTestId("cc-sheet-row-2");
    fireEvent.contextMenu(ccRow, { clientX: 260, clientY: 260 });
    const ccMenu = await screen.findByTestId("context-menu");
    expect(within(ccMenu).getByTestId("ctx-item-confirm-unchanged")).toBeInTheDocument();
    expect(within(ccMenu).getByTestId("ctx-item-copy-account-name")).toBeInTheDocument();
    expect(within(ccMenu).getByTestId("ctx-item-close-account")).toBeInTheDocument();
    fireEvent.keyDown(ccMenu, { key: "Escape" });

    // 5. Net Worth Spreadsheet snapshot row right-click opens Revise / Copy total / Delete
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    const nwRow = await screen.findByTestId("nw-snapshot-row-10");
    fireEvent.contextMenu(nwRow, { clientX: 280, clientY: 280 });
    const nwMenu = await screen.findByTestId("context-menu");
    expect(within(nwMenu).getByTestId("ctx-item-revise")).toBeInTheDocument();
    expect(within(nwMenu).getByTestId("ctx-item-copy-total")).toBeInTheDocument();
    expect(within(nwMenu).getByTestId("ctx-item-delete")).toBeInTheDocument();

    await user.click(within(nwMenu).getByTestId("ctx-item-revise"));
    await waitFor(() => {
      expect(backend.calls.some((c) => c.command === "revise_snapshot")).toBe(true);
    });
  });

  it("Security regression: locking via Ctrl+Shift+L, Lock button, or mobile background lock immediately closes open row context menu above LockCurtain", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });

    const { unmount } = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Open row context menu on Needs Review
    const reviewCard = await screen.findByTestId("review-row-1");
    fireEvent.contextMenu(reviewCard, { clientX: 200, clientY: 200 });
    const openMenu = await screen.findByTestId("context-menu");
    expect(within(openMenu).getByTestId("ctx-item-copy-balance")).toBeInTheDocument();

    // Trigger lock via Ctrl+Shift+L shortcut (no outside click or Escape!)
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });

    // Context menu MUST close immediately so Copy balance cannot persist above LockCurtain
    await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ctx-item-copy-balance")).not.toBeInTheDocument();
    unmount();

    // Also verify direct Lock button click (without prior outside mousedown) closes menu immediately
    const backend2 = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });
    const { unmount: unmount2 } = render(<App client={backend2.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    fireEvent.contextMenu(await screen.findByTestId("review-row-1"), { clientX: 200, clientY: 200 });
    expect(await screen.findByTestId("ctx-item-copy-balance")).toBeInTheDocument();

    const lockBtn = within(screen.getByTestId("main-sidebar")).getByRole("button", {
      name: /^Lock book$/i,
    });
    fireEvent.click(lockBtn);

    await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    unmount2();

    // Also verify mobile background lock (pagehide) closes open row context menu synchronously
    const mobileBackend = createMockBackend({
      unlocked: true,
      isMobile: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });
    render(<App client={mobileBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("register-grid");
    const regRow = document.querySelector('[data-row-id="1"]') as HTMLElement;
    fireEvent.contextMenu(regRow, { clientX: 180, clientY: 180 });
    expect(await screen.findByTestId("ctx-item-copy-balance")).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
  });

  it("Context menu regression: right-clicking inside an open row context menu keeps it open without replacing it with the page fallback menu", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Open row context menu
    const reviewCard = await screen.findByTestId("review-row-1");
    fireEvent.contextMenu(reviewCard, { clientX: 200, clientY: 200 });
    const rowMenu = await screen.findByTestId("context-menu");
    expect(rowMenu).toHaveAttribute("data-menu-kind", "custom");
    const copyBalItem = within(rowMenu).getByTestId("ctx-item-copy-balance");
    expect(copyBalItem).toBeInTheDocument();

    // Right-click directly on an item inside the open context menu
    const innerItemEv = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 210,
      clientY: 230,
    });
    fireEvent(copyBalItem, innerItemEv);
    expect(innerItemEv.defaultPrevented).toBe(true);

    // Menu MUST remain the custom row menu, NOT replaced with the page fallback menu
    const stillOpen = screen.getByTestId("context-menu");
    expect(stillOpen).toHaveAttribute("data-menu-kind", "custom");
    expect(within(stillOpen).getByTestId("ctx-item-copy-balance")).toBeInTheDocument();
    expect(within(stillOpen).queryByTestId("ctx-item-page-refresh")).not.toBeInTheDocument();

    // Right-click directly on the menu container itself
    const containerEv = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 205,
      clientY: 205,
    });
    fireEvent(stillOpen, containerEv);
    expect(containerEv.defaultPrevented).toBe(true);
    expect(screen.getByTestId("context-menu")).toHaveAttribute("data-menu-kind", "custom");
    expect(screen.getByTestId("ctx-item-copy-balance")).toBeInTheDocument();

    // Password input selection must never enable Cut or Copy
    const pwdInput = document.createElement("input");
    pwdInput.type = "password";
    pwdInput.value = "qa-verify-passphrase";
    document.body.appendChild(pwdInput);
    try {
      pwdInput.focus();
      pwdInput.setSelectionRange(0, pwdInput.value.length);
      const pwdEv = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 120,
      });
      fireEvent(pwdInput, pwdEv);
      expect(pwdEv.defaultPrevented).toBe(true);
      const pwdMenu = await screen.findByTestId("context-menu");
      expect(pwdMenu).toHaveAttribute("data-menu-kind", "editable");
      expect(within(pwdMenu).getByTestId("ctx-item-edit-cut")).toBeDisabled();
      expect(within(pwdMenu).getByTestId("ctx-item-edit-copy")).toBeDisabled();
      expect(within(pwdMenu).getByTestId("ctx-item-edit-paste")).toBeEnabled();
    } finally {
      pwdInput.remove();
    }
  });

  it("Privacy masking regression: maskAmounts=true masks Needs Review inline balance input and Boxes totals across Net Worth, Needs Review, Reminders, and Contributions", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: {
        mask_amounts: true,
        view_mode: "spreadsheet",
      },
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-stale-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-09-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-roth-ira",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
      snapshots: [
        {
          id: 10,
          as_of: "2026-06-01",
          origin: "computed",
          revised: false,
          include_entities: true,
          unallocated_minor: "50000",
          buckets: [
            { bucket: "cash", total_minor: "1000000" },
            { bucket: "retirement", total_minor: "2500000" },
          ],
          total_minor: "3550000",
          gaps: [],
        },
      ],
    });

    await backend.client.upsertContributionLimit({
      person_id: 1,
      subtype_id: 2,
      tax_year: 2026,
      limit_amount_minor: "700000",
    });
    await backend.client.addContributionEntry({
      account_id: 2,
      contributed_on: "2026-11-01",
      tax_year: 2026,
      amount_minor: "650000",
      source: "employee",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // 1. Needs Review Spreadsheet mode: inline New balance input has amount-masked
    const sheetBalanceInput = await screen.findByTestId("review-sheet-input-1");
    expect(sheetBalanceInput).toHaveClass("amount-masked");

    // 2. Switch to Boxes mode: Needs Review card balance display & input both have amount-masked
    await user.click(screen.getByTestId("needs-review-view-mode-boxes"));
    const reviewCard = await screen.findByTestId("review-row-1");
    expect(reviewCard.querySelector("strong.amount-masked")).not.toBeNull();
    expect(reviewCard.querySelector("input.amount-masked")).not.toBeNull();

    // 3. Net Worth Boxes mode: live total, live buckets, snapshot total, snapshot buckets & unallocated all have amount-masked
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    await screen.findByTestId("nw-live-card");
    expect(screen.getByTestId("nw-live-total")).toHaveClass("amount-masked");
    expect(
      screen.getByTestId("nw-live-bucket-cash").querySelector(".amount-masked"),
    ).not.toBeNull();
    expect(screen.getByTestId("nw-snap-total-10")).toHaveClass("amount-masked");
    expect(
      screen.getByTestId("nw-snapshot-row-10").querySelector(".snapshot-buckets .amount-masked"),
    ).not.toBeNull();
    expect(
      screen.getByTestId("nw-unallocated-10").querySelector(".amount-masked"),
    ).not.toBeNull();

    // 4. Contributions Boxes mode: Limits & Entries amounts have amount-masked
    await user.click(screen.getByRole("button", { name: /^Contributions/i }));
    await screen.findByTestId("contributions-screen");
    await user.click(screen.getByRole("tab", { name: /Limits/i }));
    const limitRow = document.querySelector('[data-testid^="ctr-limit-row-"]') as HTMLElement;
    expect(limitRow).not.toBeNull();
    expect(limitRow.querySelector(".amount-masked")).not.toBeNull();
    await user.click(screen.getByRole("tab", { name: /Entries/i }));
    const entryRow = document.querySelector('[data-testid^="ctr-entry-row-"]') as HTMLElement;
    expect(entryRow).not.toBeNull();
    expect(entryRow.querySelector(".amount-masked")).not.toBeNull();

    // 5. Reminders Boxes mode: contribution room 90% alert amount line has amount-masked
    await user.click(screen.getByRole("button", { name: /^Reminders/i }));
    await screen.findByTestId("agenda-screen");
    const agList = screen.getByTestId("ag-list");
    expect(agList.querySelector(".amount-masked")).not.toBeNull();
  });
});
