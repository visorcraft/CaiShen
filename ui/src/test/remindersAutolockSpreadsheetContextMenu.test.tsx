// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { App } from "@/App";
import {
  ContextMenuProvider,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/ContextMenu";
import { RowDetailDrawer } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { useBookSession } from "@/hooks/useBookSession";
import { useIdleLock } from "@/hooks/useIdleLock";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { AccountRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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
    await user.click(screen.getByRole("button", { name: "About reminder exclusions" }));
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
    await user.click(screen.getByRole("button", { name: /^Identity & credit scores/i }));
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

  it("Spreadsheet single-line Actions & close/reopen UX: Needs Review Spreadsheet/Boxes, RowDetailDrawer, and all spreadsheet tables use compact single-line actions", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: {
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
          login_url: "https://example.com/checking",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-stale-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "25000",
          converted_balance_minor: "25000",
          last_checked: "2026-09-05",
          staleness: "stale",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-stale-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          last_checked: "2026-09-10",
          staleness: "stale",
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
          buckets: [{ bucket: "cash", total_minor: "1500000" }],
          total_minor: "1500000",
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

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // 1. Needs Review Spreadsheet uses compact single-line .spreadsheet-action-group inside td.spreadsheet-td--actions (zero .btn-row)
    const reviewSheet = await screen.findByTestId("needs-review-spreadsheet");
    expect(reviewSheet.querySelector("td .btn-row")).toBeNull();
    const row1 = screen.getByTestId("review-row-1");
    const actionsTd = row1.querySelector("td.spreadsheet-td--actions");
    expect(actionsTd).not.toBeNull();
    expect(actionsTd?.querySelector(".spreadsheet-action-group")).not.toBeNull();
    expect(screen.getByTestId("review-sheet-save-1")).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--primary",
    );
    expect(screen.getByTestId("review-sheet-confirm-1")).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--icon",
    );
    expect(screen.getByTestId("review-sheet-close-1")).toHaveClass("spreadsheet-action-btn");
    expect(screen.getByTestId("review-sheet-more-1")).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--icon",
    );

    // 2. Clicking [...] opens the full Grexa ContextMenu anchored to the button
    await user.click(screen.getByTestId("review-sheet-more-1"));
    const moreMenu = await screen.findByTestId("context-menu");
    expect(within(moreMenu).getByTestId("ctx-item-save-balance")).toBeInTheDocument();
    expect(within(moreMenu).getByTestId("ctx-item-confirm-unchanged")).toBeInTheDocument();
    expect(within(moreMenu).getByTestId("ctx-item-clear-unknown")).toBeInTheDocument();
    expect(within(moreMenu).getByTestId("ctx-item-open-login")).toBeInTheDocument();
    expect(within(moreMenu).getByTestId("ctx-item-open-details")).toBeInTheDocument();
    expect(within(moreMenu).getByTestId("ctx-item-copy-account-name")).toBeInTheDocument();
    expect(within(moreMenu).getByTestId("ctx-item-copy-balance")).toBeInTheDocument();
    expect(within(moreMenu).getByTestId("ctx-item-close-account")).toBeInTheDocument();

    // 3. Open Details from [...] menu -> test RowDetailDrawer Mark closed & Reopen account!
    await user.click(within(moreMenu).getByTestId("ctx-item-open-details"));
    const drawer = await screen.findByTestId("row-detail-drawer");
    const detailCloseBtn = within(drawer).getByTestId("detail-close-account-btn");
    expect(detailCloseBtn).toHaveTextContent("Mark closed");
    await user.click(detailCloseBtn);

    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "close_account" &&
            c.args?.account_id === 1 &&
            c.args?.closed_on === "2026-11-26",
        ),
      ).toBe(true);
    });
    expect(await within(drawer).findByTestId("detail-lifecycle-notice")).toHaveTextContent(
      /Marked qa-verify-stale-checking as closed/i,
    );
    expect(within(drawer).getByTestId("detail-closed-badge")).toBeInTheDocument();
    const detailReopenBtn = within(drawer).getByTestId("detail-reopen-account-btn");
    expect(detailReopenBtn).toHaveTextContent("Reopen account");

    // Reopen account from RowDetailDrawer
    await user.click(detailReopenBtn);
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) => c.command === "reopen_account" && c.args?.account_id === 1,
        ),
      ).toBe(true);
    });
    expect(await within(drawer).findByTestId("detail-lifecycle-notice")).toHaveTextContent(
      /Reopened qa-verify-stale-checking/i,
    );
    expect(within(drawer).getByTestId("detail-close-account-btn")).toBeInTheDocument();

    // Close the drawer
    await user.click(within(drawer).getByRole("button", { name: "Close details" }));
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();

    // 4. Direct 1-click Close button in Needs Review Spreadsheet calls close_account with today
    await user.click(screen.getByTestId("review-sheet-close-2"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "close_account" &&
            c.args?.account_id === 2 &&
            c.args?.closed_on === "2026-11-26",
        ),
      ).toBe(true);
    });

    // 5. Switch Needs Review to Boxes mode -> visible Mark closed button calls close_account with today
    await user.click(screen.getByTestId("needs-review-view-mode-boxes"));
    const boxCloseBtn = await screen.findByTestId("review-close-account-3");
    expect(boxCloseBtn).toHaveTextContent("Mark closed");
    await user.click(boxCloseBtn);
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "close_account" &&
            c.args?.account_id === 3 &&
            c.args?.closed_on === "2026-11-26",
        ),
      ).toBe(true);
    });

    // 6. Switch back to Spreadsheet mode and verify zero td .btn-row across Net Worth, Benefits, Contributions, Identity, and Reminders
    await user.click(screen.getByTestId("needs-review-view-mode-spreadsheet"));

    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    const nwSheet = await screen.findByTestId("net-worth-spreadsheet");
    expect(nwSheet.querySelector("td .btn-row")).toBeNull();
    expect(nwSheet.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: /^Benefits/i }));
    const benSheet = await screen.findByTestId("benefits-spreadsheet");
    expect(benSheet.querySelector("td .btn-row")).toBeNull();
    expect(benSheet.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: /^Contributions/i }));
    const ctrRoomsSheet = await screen.findByTestId("contributions-rooms-spreadsheet");
    expect(ctrRoomsSheet.querySelector("td .btn-row")).toBeNull();
    expect(
      ctrRoomsSheet.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group"),
    ).not.toBeNull();
    await user.click(screen.getByRole("tab", { name: /Limits/i }));
    const ctrLimitsSheet = await screen.findByTestId("contributions-limits-spreadsheet");
    expect(ctrLimitsSheet.querySelector("td .btn-row")).toBeNull();
    expect(
      ctrLimitsSheet.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group"),
    ).not.toBeNull();

    await user.click(screen.getByRole("button", { name: /^Identity & credit scores/i }));
    const docsSheet = await screen.findByTestId("identity-docs-spreadsheet");
    expect(docsSheet.querySelector("td .btn-row")).toBeNull();
    expect(docsSheet.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group")).not.toBeNull();
    await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
    const scoresSheet = await screen.findByTestId("identity-scores-spreadsheet");
    expect(scoresSheet.querySelector("td .btn-row")).toBeNull();
    expect(
      scoresSheet.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group"),
    ).not.toBeNull();

    await user.click(screen.getByRole("button", { name: /^Reminders/i }));
    const agSheet = await screen.findByTestId("agenda-spreadsheet");
    expect(agSheet.querySelector("td .btn-row")).toBeNull();
    expect(agSheet.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group")).not.toBeNull();
  });

  it("Security regression: locking while RowDetailDrawer close_account is in-flight drops stale completion without leaking row data or triggering onDataUpdated", async () => {
    const user = userEvent.setup();
    const row1 = makeQaRow({
      id: 1,
      name: "qa-verify-race-checking",
      kind: "checking",
      bucket: "cash",
      balance_minor: "777000",
      converted_balance_minor: "777000",
      last_checked: "2026-09-01",
      staleness: "stale",
      login_username: "qa-race-user",
      notes: "qa-verify-race-note",
      credit_limit_minor: null,
      annual_fee_minor: null,
    });
    const row2 = makeQaRow({
      id: 2,
      name: "qa-verify-race-savings",
      kind: "savings",
      bucket: "cash",
      balance_minor: "333000",
      converted_balance_minor: "333000",
      last_checked: "2026-09-02",
      staleness: "stale",
      credit_limit_minor: null,
      annual_fee_minor: null,
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { view_mode: "spreadsheet" },
      accounts: [row1, row2],
    });

    const closeGate = deferred<void>();
    let closeStarted = false;
    let lockedTriggered = false;
    const postLockCommands: string[] = [];

    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (lockedTriggered && command !== "lock_book" && command !== "book_status") {
          postLockCommands.push(command);
        }
        if (command === "close_account") {
          const result = await backend.transport.invoke<T>(command, args);
          closeStarted = true;
          await closeGate.promise;
          return result;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const wrappedClient = createClient(wrappedTransport);

    // 1. Full App flow: open RowDetailDrawer -> click Mark closed -> lock while in-flight -> resolve deferred promise.
    const { unmount } = render(<App client={wrappedClient} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(await screen.findByTestId("review-sheet-more-1"));
    const menu = await screen.findByTestId("context-menu");
    await user.click(within(menu).getByTestId("ctx-item-open-details"));

    const drawer = await screen.findByTestId("row-detail-drawer");
    expect(within(drawer).getByText("qa-verify-race-checking")).toBeInTheDocument();

    const closeBtn = within(drawer).getByTestId("detail-close-account-btn");
    fireEvent.click(closeBtn);
    await waitFor(() => {
      expect(closeStarted).toBe(true);
    });

    // Lock book via Ctrl+Shift+L while close_account is still in-flight.
    lockedTriggered = true;
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });

    await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-race-checking")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-race-note")).not.toBeInTheDocument();

    // Resolve the pre-lock close_account response after lock.
    await act(async () => {
      closeGate.resolve();
      await Promise.resolve();
    });
    await new Promise((r) => setTimeout(r, 30));

    // Drawer must stay closed, zero unlocked row strings in DOM, and zero post-lock onDataUpdated refreshes.
    expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-race-checking")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-race-note")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-race-user")).not.toBeInTheDocument();
    expect(postLockCommands).toEqual([]);
    unmount();

    // 2. Direct RowDetailDrawer scope-fence & synchronous double-click guard check.
    const directGate = deferred<AccountRowDto>();
    const closeAccountSpy = vi.fn(() => directGate.promise);
    const directClient = {
      ...backend.client,
      closeAccount: closeAccountSpy,
    };
    const onRowUpdated = vi.fn();
    const onDataUpdated = vi.fn(async () => {});
    const { rerender, unmount: unmountDrawer } = render(
      <I18nProvider initialLocale="en">
        <RowDetailDrawer
          client={directClient}
          row={row1}
          today="2026-11-26"
          lockEpoch={1}
          onRowUpdated={onRowUpdated}
          onDataUpdated={onDataUpdated}
          onClose={vi.fn()}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    const directBtn = screen.getByTestId("detail-close-account-btn");
    // Rapid double-click must be blocked synchronously by lifecycleInFlightRef.
    fireEvent.click(directBtn);
    fireEvent.click(directBtn);
    expect(closeAccountSpy).toHaveBeenCalledTimes(1);

    // Bump lockEpoch while request is in-flight (simulates lock while mounted).
    rerender(
      <I18nProvider initialLocale="en">
        <RowDetailDrawer
          client={directClient}
          row={row1}
          today="2026-11-26"
          lockEpoch={2}
          onRowUpdated={onRowUpdated}
          onDataUpdated={onDataUpdated}
          onClose={vi.fn()}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    await act(async () => {
      directGate.resolve({ ...row1, closed_on: "2026-11-26", version: row1.version + 1 });
      await Promise.resolve();
    });

    expect(onRowUpdated).not.toHaveBeenCalled();
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.queryByTestId("detail-lifecycle-notice")).not.toBeInTheDocument();
    unmountDrawer();

    // 3. Direct useBookSession guard check: handleSelectedRowUpdated ignores locked or mismatched-row updates.
    const hookBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [row1, row2],
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <I18nProvider initialLocale="en">{children}</I18nProvider>
    );
    const { result, unmount: unmountHook } = renderHook(
      () =>
        useBookSession({
          client: hookBackend.client,
          settings: DEFAULT_SETTINGS,
          onFlushSettingsSave: vi.fn(),
        }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.bookStatus.unlocked).toBe(true);
    });

    act(() => {
      result.current.handleSelectRow(row1);
    });
    await waitFor(() => {
      expect(result.current.selectedRow?.id).toBe(1);
    });

    // Stale update for another row id is ignored.
    act(() => {
      result.current.handleSelectedRowUpdated({
        ...row2,
        closed_on: "2026-11-26",
        version: row2.version + 1,
      });
    });
    expect(result.current.selectedRow?.id).toBe(1);

    // Lock synchronously clears selection and blocks subsequent stale handleSelectedRowUpdated.
    await act(async () => {
      await result.current.performLock("manual");
    });
    expect(result.current.selectedRow).toBeNull();

    act(() => {
      result.current.handleSelectedRowUpdated({
        ...row1,
        closed_on: "2026-11-26",
        version: row1.version + 1,
      });
    });
    expect(result.current.selectedRow).toBeNull();
    unmountHook();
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

describe("#052 and #063 secret textarea protection, focus return, and type-ahead", () => {
  it("#052 keeps Cut and Copy off secret textareas and on for ordinary notes", () => {
    renderMenuTree(<div data-testid="ctx-host" />);
    const secret = document.createElement("textarea");
    secret.dataset.passwordInput = "true";
    secret.value = "qa-verify-secret";
    secret.setSelectionRange(0, secret.value.length);
    document.body.appendChild(secret);
    let reads = 0;
    const startDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "selectionStart");
    const endDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "selectionEnd");
    Object.defineProperty(secret, "selectionStart", {
      configurable: true,
      get() {
        reads += 1;
        return startDesc?.get?.call(this) ?? 0;
      },
    });
    Object.defineProperty(secret, "selectionEnd", {
      configurable: true,
      get() {
        reads += 1;
        return endDesc?.get?.call(this) ?? 0;
      },
    });
    try {
      const before = reads;
      fireEvent.contextMenu(secret, { clientX: 16, clientY: 16 });
      const menu = screen.getByTestId("context-menu");
      expect(within(menu).getByTestId("ctx-item-edit-cut")).toBeDisabled();
      expect(within(menu).getByTestId("ctx-item-edit-copy")).toBeDisabled();
      expect(reads).toBe(before);

      const fresh = document.createElement("textarea");
      fresh.setAttribute("autocomplete", "new-password");
      fresh.value = "qa-verify-fresh-secret";
      document.body.appendChild(fresh);
      fireEvent.contextMenu(fresh, { clientX: 18, clientY: 18 });
      expect(within(screen.getByTestId("context-menu")).getByTestId("ctx-item-edit-copy")).toBeDisabled();
      fresh.remove();

      const notes = document.createElement("textarea");
      notes.value = "qa-verify-note";
      document.body.appendChild(notes);
      notes.focus();
      notes.setSelectionRange(0, notes.value.length);
      fireEvent.contextMenu(notes, { clientX: 20, clientY: 20 });
      const notesMenu = screen.getByTestId("context-menu");
      expect(within(notesMenu).getByTestId("ctx-item-edit-cut")).toBeEnabled();
      expect(within(notesMenu).getByTestId("ctx-item-edit-copy")).toBeEnabled();
      fireEvent.keyDown(notesMenu, { key: "Escape" });
      expect(document.activeElement).toBe(notes);
      notes.remove();
    } finally {
      secret.remove();
    }
  });

  it("#063 returns focus on Escape and inert actions, leaves Tab and outside clicks alone, and drops purge targets", () => {
    let ran = 0;
    const entries = [menuItem("alpha", "Alpha", () => { ran += 1; }), menuItem("beta", "Beta")];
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
          <button type="button" data-testid="ctx-outside">Outside</button>
        </>
      );
    }
    const view = renderMenuTree(<Harness />);
    const anchor = screen.getByTestId("ctx-anchor");
    fireEvent.click(anchor);
    const escapeSpy = vi.spyOn(anchor, "focus");
    fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "Escape" });
    expect(escapeSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(anchor);
    escapeSpy.mockRestore();

    fireEvent.click(anchor);
    fireEvent.pointerDown(screen.getByTestId("ctx-item-alpha"));
    fireEvent.click(screen.getByTestId("ctx-item-alpha"));
    expect(ran).toBe(1);
    expect(document.activeElement).toBe(anchor);

    fireEvent.click(anchor);
    let tabEvent: KeyboardEvent | null = null;
    const tabMenu = screen.getByTestId("context-menu");
    tabMenu.addEventListener("keydown", (event) => {
      tabEvent = event;
    });
    const tabSpy = vi.spyOn(anchor, "focus");
    fireEvent.keyDown(tabMenu, { key: "Tab" });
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
    expect(outsideSpy).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(outside);
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    outsideSpy.mockRestore();

    fireEvent.click(anchor);
    const purgeSpy = vi.spyOn(anchor, "focus");
    act(() => {
      box.close?.();
    });
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(purgeSpy).not.toHaveBeenCalled();
    view.unmount();

    function MoveHarness({ target }: { target: "dialog" | "curtain" }) {
      const api = useContextMenu();
      return (
        <>
          <button
            type="button"
            data-testid="ctx-anchor"
            onClick={(e) =>
              api.openMenuAtElement(e.currentTarget, [
                menuItem("go", "Go", () => {
                  screen.getByTestId(target === "dialog" ? "qa-modal-input" : "qa-curtain-button").focus();
                }),
              ])
            }
          >
            Anchor
          </button>
          {target === "dialog" ? (
            <div role="dialog" aria-modal="true">
              <input data-testid="qa-modal-input" />
            </div>
          ) : (
            <div data-testid="lock-privacy-curtain">
              <button type="button" data-testid="qa-curtain-button">Locked</button>
            </div>
          )}
        </>
      );
    }
    const moved = renderMenuTree(<MoveHarness target="dialog" />);
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    const moveSpy = vi.spyOn(screen.getByTestId("ctx-anchor"), "focus");
    fireEvent.click(screen.getByTestId("ctx-item-go"));
    expect(document.activeElement).toBe(screen.getByTestId("qa-modal-input"));
    expect(moveSpy).not.toHaveBeenCalled();
    moved.unmount();

    renderMenuTree(<MoveHarness target="curtain" />);
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    const curtainSpy = vi.spyOn(screen.getByTestId("ctx-anchor"), "focus");
    fireEvent.click(screen.getByTestId("ctx-item-go"));
    expect(screen.getByTestId("lock-privacy-curtain").contains(document.activeElement)).toBe(true);
    expect(curtainSpy).not.toHaveBeenCalled();

    const row = document.createElement("button");
    row.textContent = "qa-verify-row";
    document.body.appendChild(row);
    try {
      function Virt() {
        const api = useContextMenu();
        return (
          <button type="button" data-testid="open-virt" onClick={() => api.openMenuAtElement(row, entries)}>
            Open
          </button>
        );
      }
      const virt = renderMenuTree(<Virt />);
      fireEvent.click(screen.getByTestId("open-virt"));
      const rowSpy = vi.spyOn(row, "focus");
      row.remove();
      expect(() => fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "Escape" })).not.toThrow();
      expect(rowSpy).not.toHaveBeenCalled();
      virt.unmount();
    } finally {
      row.remove();
    }
  });

  it("#063 type-ahead cycles initials, skips disabled items, and matches localized prefixes", () => {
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
    const { rerender } = renderMenuTree(
      <Harness
        items={[
          menuItem("save", "Save"),
          menuItem("copy", "Copy"),
          menuItem("close", "Close"),
        ]}
      />,
    );
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    const now = vi.spyOn(Date, "now");
    try {
      now.mockReturnValue(5_000);
      fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "c" });
      expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-copy");
      now.mockReturnValue(5_200);
      fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "l" });
      expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-close");
    } finally {
      now.mockRestore();
    }

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <Harness
              items={[
                menuItem("alpha", "Alpha"),
                menuItem("amber", "Amber", () => {}, true),
                menuItem("apricot", "Apricot"),
                menuItem("beta", "Beta"),
                menuItem("review", "ตรวจสอบ"),
              ]}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    const cycleMenu = screen.getByTestId("context-menu");
    fireEvent.keyDown(cycleMenu, { key: "a" });
    expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-apricot");
    fireEvent.keyDown(cycleMenu, { key: "a" });
    expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-alpha");
    expect(screen.getByTestId("ctx-item-amber")).toBeDisabled();
    fireEvent.keyDown(cycleMenu, { key: "Escape" });
    fireEvent.click(screen.getByTestId("ctx-anchor"));
    fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "ต" });
    expect(document.activeElement).toHaveAttribute("data-testid", "ctx-item-review");
  });
});
