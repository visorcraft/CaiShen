// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openGlobalPersonFilter } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import type { PersonDto, SnapshotDto } from "@/ipc/types";
import { GREXA_THEMES } from "@/themes/themes";
import { createMockBackend, makeQaRow } from "./mockTransport";

const SIDEBAR_STORAGE_KEY = "caishen.sidebarCollapsed";

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-alice",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-bob",
    kind: "adult",
    color: "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-entity-1",
    preferred_name: "qa-verify-trust",
    kind: "entity",
    color: "#8B5CF6",
    relationship: "trust",
    archived: false,
  },
];

function makeSnapshot(
  id: number,
  asOf: string,
  cashMinor: string,
  liabilityMinor: string,
  totalMinor: string,
): SnapshotDto {
  return {
    id,
    as_of: asOf,
    origin: "computed",
    revised: false,
    include_entities: true,
    unallocated_minor: "0",
    buckets: [
      { bucket: "cash", total_minor: cashMinor },
      { bucket: "liability", total_minor: liabilityMinor },
    ],
    total_minor: totalMinor,
    gaps: [],
  };
}

describe("Comprehensive End-to-End QoL User Journeys (Waves 1-10)", () => {
  beforeEach(() => {
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
    document.documentElement.removeAttribute("data-mask-amounts");
    document.documentElement.removeAttribute("data-density");
  });

  afterEach(() => {
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
  });

  it("Journey 1: unlocks ledger, jumps via Command Palette to Credit Cards, verifies KPIs/util/due-day/person counts, collapses sidebar, toggles Privacy Mask, and opens/closes ShortcutsModal", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      today: "2026-11-26",
      settings: {
        recent_books: ["/tmp/qa-verify-book"],
      },
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-sapphire",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "184000", // $1,840.00 / $10,000.00 = 18.4%
          converted_balance_minor: "184000",
          credit_limit_minor: "1000000",
          due_day: 30, // 4 days after 2026-11-26 -> "Due in 4d" (soon)
          last_checked: "2026-11-26",
          staleness: "fresh",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-joint-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null, // Unknown balance excluded from debt & utilization
          converted_balance_minor: null,
          credit_limit_minor: "500000",
          due_day: 26, // Same day -> "Due today" (urgent)
          last_checked: null,
          staleness: "unknown",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-alice", "qa-verify-bob"],
          is_joint: true,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // 1. Unlock ledger from UnlockScreen
    const passInput = await screen.findByLabelText("Passphrase");
    await user.type(passInput, "qa-verify-passphrase");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));
    await screen.findByRole("heading", { name: "Needs review" });

    // 2. Press Ctrl+J to open CommandPalette and jump straight to Credit cards
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    const paletteInput = within(palette).getByTestId("command-palette-input");
    fireEvent.change(paletteInput, { target: { value: "credit" } });
    expect(
      within(palette).getByTestId("command-palette-item-nav-credit-cards"),
    ).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(paletteInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });
    await screen.findByTestId("credit-cards-screen");

    // 3. Verify cards-kpi-strip, per-card utilization bar, due-day countdown pill, and PersonFilterBar live counts
    const kpiStrip = screen.getByTestId("cards-kpi-strip");
    expect(within(kpiStrip).getByTestId("cards-kpi-debt-value")).toHaveTextContent("$1,840.00");
    expect(within(kpiStrip).getByTestId("cards-kpi-debt-excluded")).toHaveTextContent("1 excluded");
    expect(within(kpiStrip).getByTestId("cards-kpi-limit-value")).toHaveTextContent("$15,000.00");
    expect(within(kpiStrip).getByTestId("cards-kpi-utilization-value")).toHaveTextContent("18.4%");

    const utilBar1 = screen.getByTestId("card-util-bar-1");
    expect(utilBar1).toHaveAttribute("data-util-tone", "info");
    expect(utilBar1).toHaveTextContent("18.4%");
    expect(within(utilBar1).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "18.4");

    const duePill1 = screen.getByTestId("card-due-countdown-1");
    expect(duePill1).toHaveTextContent("Due in 4d");
    expect(duePill1).toHaveAttribute("data-due-tone", "soon");

    const duePill2 = screen.getByTestId("card-due-countdown-2");
    expect(duePill2).toHaveTextContent("Due today");
    expect(duePill2).toHaveAttribute("data-due-tone", "urgent");

    const personBar = await openGlobalPersonFilter(user);
    expect(within(personBar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(personBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(personBar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(within(personBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");
    expect(within(personBar).getByRole("option", { name: "qa-verify-trust" })).toHaveClass(
      "person-chip--zero",
    );

    await user.keyboard("{Escape}");

    // 4. Press Ctrl+B to collapse sidebar into compact icon rail
    const sidebar = screen.getByTestId("main-sidebar");
    const shell = sidebar.closest(".app-shell") as HTMLElement;
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    expect(shell).toHaveClass("app-shell--sidebar-collapsed");

    // 5. Press Ctrl+Shift+M to toggle Privacy Mask ON and verify KPIs & utilization bar mask cleanly
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("topbar-mask-amounts-btn")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("cards-kpi-debt-value")).toHaveClass("amount-masked");
      expect(screen.getByTestId("cards-kpi-limit-value")).toHaveClass("amount-masked");
      expect(screen.getByTestId("cards-kpi-utilization-value")).toHaveClass("amount-masked");
      expect(screen.getByTestId("cards-kpi-utilization-tone")).toHaveClass("amount-masked");
      const maskedUtilBar = screen.getByTestId("card-util-bar-1");
      expect(maskedUtilBar).toHaveAttribute("data-util-masked", "true");
      expect(within(maskedUtilBar).queryByRole("progressbar")).not.toBeInTheDocument();
      expect(maskedUtilBar.querySelector(".util-meter-value")).toHaveClass("amount-masked");
    });

    // 6. Toggle Privacy Mask OFF via Ctrl+Shift+M
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("topbar-mask-amounts-btn")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByTestId("cards-kpi-debt-value")).not.toHaveClass("amount-masked");
      expect(within(screen.getByTestId("card-util-bar-1")).getByRole("progressbar")).toBeInTheDocument();
    });

    // 7. Press ? to open ShortcutsModal and close via Escape
    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    const shortcutsModal = await screen.findByTestId("shortcuts-modal");
    expect(within(shortcutsModal).getByRole("heading", { name: "Keyboard shortcuts" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    });
  });

  it("Journey 2: jumps to Register via Alt+3, uses quick-search & Hide $0 chip, updates balance with BigInt expression in RowDetailDrawer, verifies history & Ctrl+Enter notes, and undoes via register-undo-btn", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-main-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000", // $500.00
          converted_balance_minor: "50000",
          last_checked: "2026-11-01",
          staleness: "aging",
          notes: "Initial checking note",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-zero-gift",
          kind: "gift_card",
          bucket: "cash",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-unknown-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
      balanceObservations: [
        {
          id: 10,
          account_id: 1,
          amount_minor: "50000",
          currency_code: "USD",
          as_of: "2026-11-01",
          recorded_at: 1700000010,
          source: "manual",
          correction_of: null,
        },
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // 1. Jump via Alt+3 to Register
    fireEvent.keyDown(window, { key: "3", altKey: true });
    await screen.findByTestId("balance-cell-1");
    expect(screen.getByText("qa-verify-main-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-zero-gift")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();

    // 2. Filter with register-quick-search (zero extra list_accounts IPCs) and clear
    const listCallsBeforeSearch = backend.calls.filter((c) => c.command === "list_accounts").length;
    const quickSearch = screen.getByTestId("register-quick-search");
    await user.type(quickSearch, "checking");
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    expect(screen.getByTestId("balance-cell-1")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-2")).not.toBeInTheDocument();
    expect(backend.calls.filter((c) => c.command === "list_accounts").length).toBe(
      listCallsBeforeSearch,
    );

    await user.click(screen.getByTestId("register-quick-search-clear"));
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("3 rows");

    // 3. Toggle Hide $0 chip -> $0 account hides while null (Unknown) stays visible
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const hideZeroChip = screen.getByTestId("register-hide-zero-chip");
    await user.click(hideZeroChip);
    await waitFor(() => {
      expect(hideZeroChip).toHaveAttribute("aria-pressed", "true");
    });
    expect(hideZeroChip).toHaveTextContent("Hide zero (1)");
    expect(screen.getByText("qa-verify-main-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-zero-gift")).not.toBeInTheDocument();

    // 4. Open RowDetailDrawer on qa-verify-main-checking
    const checkingRow = screen.getByTestId("balance-cell-1").closest('[role="row"]') as HTMLElement;
    await user.click(within(checkingRow).getByRole("button", { name: "qa-verify-main-checking" }));
    const drawer = await screen.findByTestId("row-detail-drawer");
    await within(drawer).findByTestId("drawer-history-row-10");

    // 5. Update balance using exact BigInt expression "1000.50 + 49.50" -> saves exact "105000"
    const quickInput = within(drawer).getByTestId(
      "drawer-quick-balance-input",
    ) as HTMLInputElement;
    fireEvent.change(quickInput, { target: { value: "1000.50 + 49.50" } });
    expect(within(drawer).getByTestId("drawer-quick-balance-preview")).toHaveTextContent(
      "= $1,050.00",
    );
    await user.click(within(drawer).getByTestId("drawer-quick-balance-save"));

    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$1,050.00");
    });

    const saveBalanceCalls = backend.calls.filter((c) => c.command === "save_balance");
    expect(saveBalanceCalls).toHaveLength(1);
    const saveReq = saveBalanceCalls[0]?.args?.req as {
      account_id: number;
      edit: { kind: string; amount_minor?: string };
    };
    expect(saveReq.account_id).toBe(1);
    expect(saveReq.edit.kind).toBe("set");
    expect(saveReq.edit.amount_minor).toBe("105000");

    // Verify balance history mini-table updates with the newly recorded observation + sparkline
    await waitFor(() => {
      const historySection = within(drawer).getByTestId("drawer-balance-history");
      expect(historySection.querySelectorAll("tbody tr")).toHaveLength(2);
      expect(historySection).toHaveTextContent("$1,050.00");
      expect(historySection).toHaveTextContent("+$550.00");
      expect(within(drawer).getByTestId("drawer-balance-sparkline")).toBeInTheDocument();
    });

    // 6. Edit ordinary notes inline & save via Ctrl+Enter
    await user.click(within(drawer).getByTestId("drawer-notes-edit-btn"));
    const notesTextarea = within(drawer).getByTestId("drawer-notes-textarea");
    await user.clear(notesTextarea);
    await user.type(notesTextarea, "Verified via end-to-end journey");
    fireEvent.keyDown(notesTextarea, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(within(drawer).getByTestId("drawer-notes-display")).toHaveTextContent(
        "Verified via end-to-end journey",
      );
    });

    // 7. Close drawer and click register-undo-btn -> undoes the balance edit cleanly
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    });

    const undoBtn = screen.getByTestId("register-undo-btn");
    expect(undoBtn).toBeEnabled();
    expect(screen.getByTestId("register-undo-count")).toHaveTextContent("1");

    await user.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$500.00");
      expect(undoBtn).toBeDisabled();
    });
    expect(backend.calls.filter((c) => c.command === "undo_last")).toHaveLength(1);
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      /Undid last edit on qa-verify-main-checking/i,
    );
  });

  it("Journey 3: exercises Net Worth deltas/timeframes/crosshair/spreadsheet, Budget KPIs & month stepper, and Settings search/health/13 theme swatches/density preview", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1500000", // $15,000.00
          converted_balance_minor: "1500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
      ],
      snapshots: [
        makeSnapshot(1, "2025-12-31", "1000000", "0", "1000000"), // $10,000.00 (YTD baseline)
        makeSnapshot(2, "2026-06-01", "1300000", "-100000", "1200000"), // $12,000.00 (+$2,000.00)
        makeSnapshot(3, "2026-10-01", "1450000", "-150000", "1300000"), // $13,000.00 (+$1,000.00, inside 3M)
      ],
    });

    // Seed a budget income line and bill so Budget KPI strip has real non-zero cashflow
    await backend.client.createIncomeLine({
      name: "qa-verify-salary",
      amount_minor: "600000",
      cadence: "monthly",
      person_id: 1,
    });
    await backend.client.createBudgetLine({
      name: "qa-verify-rent",
      category: "housing",
      amount_minor: "240000",
      amount_kind: "fixed",
      cadence: "monthly",
      due_day: 1,
      autopay: true,
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // --- Part A: Net Worth ---
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    const nwStrip = await screen.findByTestId("nw-delta-kpi-strip");
    expect(within(nwStrip).getByTestId("nw-kpi-vs-prior-value")).toHaveTextContent("+$2,000.00");
    expect(within(nwStrip).getByTestId("nw-kpi-ytd-value")).toHaveTextContent("+$5,000.00");
    expect(within(nwStrip).getByTestId("nw-kpi-ath-value")).toHaveTextContent("$15,000.00");
    expect(within(nwStrip).getByTestId("nw-kpi-ath-badge")).toHaveTextContent("At peak");

    // Timeframe 3M filters to snapshot 3 while KPIs stay full-history
    const tfBar = screen.getByTestId("nw-timeframe-bar");
    await user.click(within(tfBar).getByTestId("nw-tf-3m"));
    expect(within(tfBar).getByTestId("nw-tf-3m")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("nw-snapshot-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("nw-kpi-ytd-value")).toHaveTextContent("+$5,000.00");

    // Switch back to All and inspect interactive SVG chart hover crosshair
    await user.click(within(tfBar).getByTestId("nw-tf-all"));
    expect(screen.getByTestId("nw-snapshot-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("nw-snapshot-row-2")).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByTestId("nw-chart-point-1"));
    expect(screen.getByTestId("nw-chart-crosshair")).toBeInTheDocument();
    const readout = screen.getByTestId("nw-chart-readout");
    expect(within(readout).getByTestId("nw-chart-readout-total")).toHaveTextContent("$12,000.00");
    expect(within(readout).getByTestId("nw-chart-readout-delta")).toHaveTextContent("+$2,000.00");

    fireEvent.mouseLeave(screen.getByTestId("nw-chart-svg"));
    expect(screen.queryByTestId("nw-chart-crosshair")).not.toBeInTheDocument();

    // Switch to Spreadsheet view and verify Change vs. prev column
    const nwToggle = screen.getByTestId("net-worth-view-mode");
    await user.click(within(nwToggle).getByRole("button", { name: /Spreadsheet/i }));
    await screen.findByTestId("net-worth-spreadsheet");
    expect(screen.getByTestId("nw-sheet-delta-1")).toHaveTextContent("-");
    expect(screen.getByTestId("nw-sheet-delta-2")).toHaveTextContent("+$2,000.00 (+20.0%)");
    expect(screen.getByTestId("nw-sheet-delta-3")).toHaveTextContent("+$1,000.00 (+8.3%)");

    // --- Part B: Budget ---
    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    const budgetStrip = await screen.findByTestId("budget-kpi-strip");
    expect(within(budgetStrip).getByTestId("budget-kpi-income-value")).toHaveTextContent(
      "$6,000.00",
    );
    expect(within(budgetStrip).getByTestId("budget-kpi-outflow-value")).toHaveTextContent(
      "$2,400.00",
    );
    expect(within(budgetStrip).getByTestId("budget-kpi-surplus-value")).toHaveTextContent(
      "+$3,600.00",
    );
    expect(within(budgetStrip).getByTestId("budget-kpi-savings-rate-value")).toHaveTextContent(
      "60.0%",
    );

    const stepper = screen.getByTestId("budget-month-stepper");
    expect(within(stepper).getByTestId("budget-month-label")).toHaveTextContent("November 2026");
    expect(within(stepper).getByTestId("budget-month-current")).toBeDisabled();

    await user.click(within(stepper).getByTestId("budget-month-prev"));
    await waitFor(() => {
      expect(within(stepper).getByTestId("budget-month-label")).toHaveTextContent("October 2026");
      expect(within(stepper).getByTestId("budget-month-current")).toBeEnabled();
    });

    await user.click(within(stepper).getByTestId("budget-month-next"));
    await waitFor(() => {
      expect(within(stepper).getByTestId("budget-month-label")).toHaveTextContent("November 2026");
      expect(within(stepper).getByTestId("budget-month-current")).toBeDisabled();
    });

    await user.click(within(stepper).getByTestId("budget-month-next"));
    await waitFor(() => {
      expect(within(stepper).getByTestId("budget-month-label")).toHaveTextContent("December 2026");
      expect(within(stepper).getByTestId("budget-month-current")).toBeEnabled();
    });

    await user.click(within(stepper).getByTestId("budget-month-current"));
    await waitFor(() => {
      expect(within(stepper).getByTestId("budget-month-label")).toHaveTextContent("November 2026");
      expect(within(stepper).getByTestId("budget-month-current")).toBeDisabled();
    });

    // --- Part C: Settings (Blade search -> Health Check -> Appearance 13 swatches + Density Preview) ---
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const settingsPage = await screen.findByTestId("settings-page");
    const bladeSearch = within(settingsPage).getByTestId("settings-blade-search");

    await user.type(bladeSearch, "health");
    expect(
      within(settingsPage).getByTestId("settings-blade-ledger-security"),
    ).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await within(settingsPage).findByTestId("settings-panel-ledger-security");

    // Run Health Check and expand per-table row counts
    await user.click(within(settingsPage).getByTestId("settings-health-check-btn"));
    const healthCard = await within(settingsPage).findByTestId("health-status-card");
    expect(within(healthCard).getByTestId("health-status-badge")).toHaveTextContent("Healthy");
    expect(within(healthCard).getByTestId("health-metric-schema")).toHaveTextContent("v20");

    const tableToggle = within(healthCard).getByTestId("health-table-counts-toggle");
    expect(tableToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(tableToggle);
    expect(tableToggle).toHaveAttribute("aria-expanded", "true");
    const tableCounts = within(healthCard).getByTestId("health-table-counts");
    expect(within(tableCounts).getByTestId("health-table-row-person")).toBeInTheDocument();
    expect(within(tableCounts).getByTestId("health-table-row-account")).toBeInTheDocument();

    // Clear search and switch to Appearance -> verify all 13 Grexa theme palette swatches + live density preview
    await user.click(within(settingsPage).getByTestId("settings-blade-search-clear"));
    await user.click(within(settingsPage).getByTestId("settings-blade-appearance"));
    const appearancePanel = await within(settingsPage).findByTestId("settings-panel-appearance");

    expect(GREXA_THEMES).toHaveLength(13);
    for (const theme of GREXA_THEMES) {
      const strip = within(appearancePanel).getByTestId(`theme-palette-${theme.id}`);
      expect(strip.querySelectorAll(".theme-palette-dot")).toHaveLength(4);
    }

    const densityPreview = within(appearancePanel).getByTestId("settings-density-preview");
    expect(densityPreview).toHaveAttribute("data-density-preview", "normal");
    await user.click(within(appearancePanel).getByTestId("settings-density-option-compact"));
    expect(densityPreview).toHaveAttribute("data-density-preview", "compact");
    expect(document.documentElement.dataset.density).toBe("compact");

    await user.click(within(appearancePanel).getByTestId("settings-density-option-spacious"));
    expect(densityPreview).toHaveAttribute("data-density-preview", "spacious");
    expect(document.documentElement.dataset.density).toBe("spacious");
  });

  it("Journey 4: synchronously clears drawer, context menu, and toasts on Ctrl+Shift+L and blocks ?, Ctrl+J, and Ctrl+Shift+M while locked", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-lock-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "150000",
          converted_balance_minor: "150000",
          last_checked: "2026-10-01",
          staleness: "stale",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Open RowDetailDrawer and trigger a real toast by confirming balance unchanged
    const reviewCard = await screen.findByTestId("review-row-1");
    await user.click(within(reviewCard).getByRole("button", { name: "Details" }));
    const drawer = await screen.findByTestId("row-detail-drawer");

    await user.click(within(drawer).getByTestId("drawer-quick-confirm-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("toast-stack").children.length).toBeGreaterThan(0);
    });

    // Open ContextMenu while drawer and toast are both visible
    fireEvent.contextMenu(document.body, { clientX: 120, clientY: 120 });
    expect(await screen.findByRole("menu")).toBeInTheDocument();

    // Press Ctrl+Shift+L -> LockCurtain renders and all overlays/toasts/menus/drawers clear synchronously
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
      expect(screen.getByTestId("toast-stack").children.length).toBe(0);
    });

    // Verify ?, Ctrl+J, and Ctrl+Shift+M do nothing while LockCurtain is active
    const maskBefore = backend.getSettings().mask_amounts ?? false;
    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });

    expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(backend.getSettings().mask_amounts ?? false).toBe(maskBefore);

    // Click through to UnlockScreen and verify ?, Ctrl+J, and Ctrl+Shift+M remain blocked
    await user.click(screen.getByRole("button", { name: /Enter passphrase to unlock/i }));
    await screen.findByLabelText("Passphrase");

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });

    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(backend.getSettings().mask_amounts ?? false).toBe(maskBefore);
  });
});
