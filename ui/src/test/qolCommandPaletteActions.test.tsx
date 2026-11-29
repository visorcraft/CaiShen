// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { CommandPalette } from "@/components/CommandPalette";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function renderStandalonePalette(
  overrides: Partial<React.ComponentProps<typeof CommandPalette>> = {},
) {
  const onClose = overrides.onClose ?? vi.fn();
  render(
    <I18nProvider initialLocale="en">
      <CommandPalette
        open={true}
        lockEpoch={0}
        activeScreen="needs-review"
        readOnly={false}
        onClose={onClose}
        onNavigateScreen={vi.fn()}
        onToggleMaskAmounts={vi.fn()}
        onAddAccount={vi.fn()}
        onAddPerson={vi.fn()}
        onOpenSettingsBlade={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onLockLedger={vi.fn()}
        {...overrides}
      />
    </I18nProvider>,
  );
  return { onClose };
}

describe("CommandPalette Power-User Quick Actions", () => {
  it("omits optional quick actions when their callback props are not provided", () => {
    renderStandalonePalette();

    expect(
      screen.queryByTestId("command-palette-item-action-toggle-view-mode"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-item-action-hide-zero")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("command-palette-item-action-toggle-sidebar"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-item-action-contrast")).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-item-action-density")).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-item-action-locale")).not.toBeInTheDocument();
    expect(screen.queryByTestId("palette-item-action-refresh")).not.toBeInTheDocument();
  });

  it("renders all wired quick actions, filters by keywords, closes palette, and invokes exact callbacks", () => {
    const onClose = vi.fn();
    const onToggleViewMode = vi.fn();
    const onToggleShowZeroBalances = vi.fn();
    const onToggleSidebar = vi.fn();
    const onToggleHighContrast = vi.fn();
    const onCycleDensity = vi.fn();
    const onToggleLocale = vi.fn();
    const onRefresh = vi.fn();

    renderStandalonePalette({
      viewMode: "boxes",
      showZeroBalances: true,
      sidebarCollapsed: false,
      highContrast: false,
      density: "normal",
      locale: "en",
      onClose,
      onToggleViewMode,
      onToggleShowZeroBalances,
      onToggleSidebar,
      onToggleHighContrast,
      onCycleDensity,
      onToggleLocale,
      onRefresh,
    });

    const input = screen.getByTestId("command-palette-input");

    // 1. View mode
    fireEvent.change(input, { target: { value: "spreadsheet" } });
    const viewItem = screen.getByTestId("command-palette-item-action-toggle-view-mode");
    expect(viewItem).toHaveTextContent("Switch to Spreadsheet view");
    fireEvent.click(viewItem);
    expect(onToggleViewMode).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 2. Hide zero balances
    onClose.mockClear();
    fireEvent.change(input, { target: { value: "Hide zero" } });
    const zeroItem = screen.getByTestId("palette-item-action-hide-zero");
    expect(zeroItem).toHaveTextContent("Hide zero balances");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onToggleShowZeroBalances).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 3. Sidebar rail with Ctrl+B shortcut badge
    onClose.mockClear();
    fireEvent.change(input, { target: { value: "sidebar" } });
    const sidebarItem = screen.getByTestId("command-palette-item-action-toggle-sidebar");
    expect(sidebarItem).toHaveTextContent("Ctrl+B");
    fireEvent.click(sidebarItem);
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 4. High contrast
    onClose.mockClear();
    fireEvent.change(input, { target: { value: "contrast" } });
    const contrastItem = screen.getByTestId("palette-item-action-contrast");
    expect(contrastItem).toHaveTextContent("Enable high contrast");
    fireEvent.click(contrastItem);
    expect(onToggleHighContrast).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 5. Cycle row density with current -> next subtitle
    onClose.mockClear();
    fireEvent.change(input, { target: { value: "density" } });
    const densityItem = screen.getByTestId("palette-item-action-density");
    expect(densityItem).toHaveTextContent("Cycle row density");
    expect(densityItem).toHaveTextContent("Current: Normal -> Next: Spacious");
    fireEvent.click(densityItem);
    expect(onCycleDensity).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 6. Switch language to Thai
    onClose.mockClear();
    fireEvent.change(input, { target: { value: "thai" } });
    const localeItem = screen.getByTestId("palette-item-action-locale");
    expect(localeItem).toHaveTextContent("Switch language to Thai (ไทย)");
    fireEvent.click(localeItem);
    expect(onToggleLocale).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 7. Refresh ledger data
    onClose.mockClear();
    fireEvent.change(input, { target: { value: "refresh" } });
    const refreshItem = screen.getByTestId("palette-item-action-refresh");
    expect(refreshItem).toHaveTextContent("Refresh ledger data");
    fireEvent.click(refreshItem);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reflects toggled state labels (Boxes, Show $0, Disable high contrast, Switch to English)", () => {
    renderStandalonePalette({
      viewMode: "spreadsheet",
      showZeroBalances: false,
      sidebarCollapsed: true,
      highContrast: true,
      density: "spacious",
      locale: "th",
      onToggleViewMode: vi.fn(),
      onToggleShowZeroBalances: vi.fn(),
      onToggleSidebar: vi.fn(),
      onToggleHighContrast: vi.fn(),
      onCycleDensity: vi.fn(),
      onToggleLocale: vi.fn(),
      onRefresh: vi.fn(),
    });

    expect(
      screen.getByTestId("command-palette-item-action-toggle-view-mode"),
    ).toHaveTextContent("Switch to Boxes view");
    expect(screen.getByTestId("palette-item-action-hide-zero")).toHaveTextContent(
      "Show zero balances",
    );
    expect(screen.getByTestId("palette-item-action-contrast")).toHaveTextContent(
      "Disable high contrast",
    );
    expect(screen.getByTestId("palette-item-action-density")).toHaveTextContent(
      "Current: Spacious -> Next: Compact",
    );
    expect(screen.getByTestId("palette-item-action-locale")).toHaveTextContent(
      "Switch language to English",
    );
  });

  it("lists People and Language blades, dynamic header and focus labels, and shortcut hints", () => {
    const onOpenSettingsBlade = vi.fn();
    const view = render(
      <I18nProvider initialLocale="en">
        <CommandPalette
          open={true}
          lockEpoch={0}
          activeScreen="needs-review"
          readOnly={false}
          headerCollapsed={false}
          fullSheetFocus={false}
          hiddenScreens={["education", "benefits"]}
          onClose={vi.fn()}
          onNavigateScreen={vi.fn()}
          onToggleMaskAmounts={vi.fn()}
          onToggleHeader={vi.fn()}
          onToggleFullSheetFocus={vi.fn()}
          onRefresh={vi.fn()}
          onAddAccount={vi.fn()}
          onAddPerson={vi.fn()}
          onOpenSettingsBlade={onOpenSettingsBlade}
          onOpenShortcuts={vi.fn()}
          onLockLedger={vi.fn()}
        />
      </I18nProvider>,
    );

    const people = screen.getByTestId("command-palette-item-settings-people");
    expect(people).toHaveTextContent("Open Settings: People");
    fireEvent.click(people);
    expect(onOpenSettingsBlade).toHaveBeenCalledWith("people");

    const language = screen.getByTestId("command-palette-item-settings-language");
    expect(language).toHaveTextContent("Open Settings: Language");
    fireEvent.click(language);
    expect(onOpenSettingsBlade).toHaveBeenCalledWith("language");

    expect(screen.getByTestId("command-palette-item-action-toggle-header")).toHaveTextContent(
      "Collapse header",
    );
    expect(screen.getByTestId("command-palette-item-action-toggle-header")).toHaveTextContent(
      "Ctrl+Shift+H",
    );
    expect(
      screen.getByTestId("command-palette-item-action-toggle-full-sheet-focus"),
    ).toHaveTextContent("Enter full-sheet focus mode");
    expect(
      screen.getByTestId("command-palette-item-action-toggle-full-sheet-focus"),
    ).toHaveTextContent("Ctrl+Shift+Z");
    expect(screen.getByTestId("command-palette-item-action-toggle-mask-amounts")).toHaveTextContent(
      "Ctrl+Shift+M",
    );
    expect(screen.getByTestId("palette-item-action-refresh")).toHaveTextContent("F5");

    expect(screen.getByTestId("command-palette-item-nav-needs-review").querySelector("kbd")).toHaveTextContent(
      "Alt+1",
    );
    expect(screen.getByTestId("command-palette-item-nav-retirement").querySelector("kbd")).toHaveTextContent(
      "Alt+7",
    );
    expect(screen.getByTestId("command-palette-item-nav-investments").querySelector("kbd")).toHaveTextContent(
      "Alt+6",
    );
    expect(screen.getByTestId("command-palette-item-nav-education").querySelector("kbd")).toBeNull();
    expect(screen.getByTestId("command-palette-item-nav-benefits").querySelector("kbd")).toBeNull();
    expect(screen.getByTestId("command-palette-item-nav-agenda").querySelector("kbd")).toBeNull();

    view.rerender(
      <I18nProvider initialLocale="en">
        <CommandPalette
          open={true}
          lockEpoch={0}
          activeScreen="needs-review"
          readOnly={false}
          headerCollapsed={true}
          fullSheetFocus={true}
          hiddenScreens={[]}
          onClose={vi.fn()}
          onNavigateScreen={vi.fn()}
          onToggleMaskAmounts={vi.fn()}
          onToggleHeader={vi.fn()}
          onToggleFullSheetFocus={vi.fn()}
          onRefresh={vi.fn()}
          onAddAccount={vi.fn()}
          onAddPerson={vi.fn()}
          onOpenSettingsBlade={onOpenSettingsBlade}
          onOpenShortcuts={vi.fn()}
          onLockLedger={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("command-palette-item-action-toggle-header")).toHaveTextContent(
      "Expand header",
    );
    expect(
      screen.getByTestId("command-palette-item-action-toggle-full-sheet-focus"),
    ).toHaveTextContent("Exit full-sheet focus mode");
    expect(screen.getByTestId("command-palette-item-nav-education").querySelector("kbd")).toHaveTextContent(
      "Alt+8",
    );
    expect(screen.getByTestId("command-palette-item-nav-benefits").querySelector("kbd")).toHaveTextContent(
      "Alt+9",
    );
    expect(screen.getByTestId("command-palette-item-nav-needs-review").querySelector("kbd")).toHaveTextContent(
      "Alt+1",
    );
  });

  it("persists Hide $0, High contrast, and Spreadsheet via save_device_settings from full App Ctrl+J", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash", balance_minor: "150000" }),
        makeQaRow({ id: 2, name: "QA Zero Savings", kind: "savings", bucket: "cash", balance_minor: "0" }),
      ],
    });

    const lastSavedSettings = (): DeviceSettingsDto | undefined => {
      const saveCalls = backend.calls.filter((c) => c.command === "save_device_settings");
      const last = saveCalls[saveCalls.length - 1];
      return (last?.args as { settings?: DeviceSettingsDto } | undefined)?.settings;
    };

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // 1. Ctrl+J -> "Hide zero" -> Enter persists show_zero_balances: false
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    let palette = await screen.findByTestId("command-palette");
    let input = within(palette).getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "Hide zero" } });
    expect(within(palette).getByTestId("palette-item-action-hide-zero")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
      expect(lastSavedSettings()?.show_zero_balances).toBe(false);
    });
    expect(await screen.findByText("Hiding zero balances")).toBeInTheDocument();

    // 2. Ctrl+J -> "High contrast" -> Enter persists high_contrast: true and updates live DOM
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    palette = await screen.findByTestId("command-palette");
    input = within(palette).getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "High contrast" } });
    expect(within(palette).getByTestId("palette-item-action-contrast")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
      expect(lastSavedSettings()?.high_contrast).toBe(true);
      expect(document.documentElement.dataset.contrast).toBe("high");
    });
    expect((await screen.findAllByText("High contrast enabled")).length).toBeGreaterThan(0);

    // 3. Ctrl+J -> "Spreadsheet" -> Enter persists view_mode: "spreadsheet" and updates live UI
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    palette = await screen.findByTestId("command-palette");
    input = within(palette).getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "Spreadsheet" } });
    expect(
      within(palette).getByTestId("command-palette-item-action-toggle-view-mode"),
    ).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
      expect(lastSavedSettings()?.view_mode).toBe("spreadsheet");
      expect(document.documentElement.dataset.viewMode).toBe("spreadsheet");
    });
    expect(screen.getByRole("button", { name: "Spreadsheet" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect((await screen.findAllByText("Switched to Spreadsheet view")).length).toBeGreaterThan(0);
  });
});
