// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { SettingsPage } from "@/components/SettingsPage";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const BASE_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  density: "normal",
  high_contrast: false,
  reduced_motion: false,
  language: "en",
  recent_books: [],
  register_layouts: {},
  view_mode: "boxes",
};

async function openSettingsFromApp(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { name: "Needs review" });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  return screen.findByTestId("settings-page");
}

describe("Settings Sidebar Live Quick-Search Filter", () => {
  it("filters sidebar by setting keywords (passphrase, auto-lock, oled) and activates first match on Enter", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const settingsPage = await openSettingsFromApp(user);
    const searchInput = within(settingsPage).getByTestId("settings-blade-search");

    // 1. Typing "passphrase" narrows sidebar to Ledger & Security only
    await user.type(searchInput, "passphrase");
    expect(within(settingsPage).getByTestId("settings-blade-ledger-security")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-match-ledger-security")).toHaveTextContent(
      /passphrase/i,
    );
    expect(within(settingsPage).queryByTestId("settings-blade-appearance")).not.toBeInTheDocument();
    expect(within(settingsPage).queryByTestId("settings-blade-ai-mcp")).not.toBeInTheDocument();

    // Pressing Enter immediately activates the first matching blade
    await user.keyboard("{Enter}");
    expect(await within(settingsPage).findByTestId("settings-panel-ledger-security")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-ledger-security")).toHaveAttribute(
      "aria-current",
      "page",
    );

    // 2. Typing "auto-lock" also filters to Ledger & Security
    await user.clear(searchInput);
    await user.type(searchInput, "auto-lock");
    expect(within(settingsPage).getByTestId("settings-blade-ledger-security")).toBeInTheDocument();
    expect(within(settingsPage).queryByTestId("settings-blade-workflow")).not.toBeInTheDocument();

    // 3. Typing "oled" filters down to Appearance and Enter jumps to Appearance
    await user.clear(searchInput);
    await user.type(searchInput, "oled");
    expect(within(settingsPage).getByTestId("settings-blade-appearance")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-match-appearance")).toHaveTextContent(
      /oled/i,
    );
    expect(within(settingsPage).queryByTestId("settings-blade-ledger-security")).not.toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(await within(settingsPage).findByTestId("settings-panel-appearance")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-appearance")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("clears filter and restores all blades on Escape or clicking the inline clear button", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const settingsPage = await openSettingsFromApp(user);
    const searchInput = within(settingsPage).getByTestId("settings-blade-search") as HTMLInputElement;

    // Clear button hidden when query is empty
    expect(within(settingsPage).queryByTestId("settings-blade-search-clear")).not.toBeInTheDocument();

    await user.type(searchInput, "oauth");
    expect(within(settingsPage).getByTestId("settings-blade-ai-mcp")).toBeInTheDocument();
    expect(within(settingsPage).queryByTestId("settings-blade-appearance")).not.toBeInTheDocument();

    // Escape clears search and restores all blades
    await user.keyboard("{Escape}");
    expect(searchInput.value).toBe("");
    expect(within(settingsPage).getByTestId("settings-blade-appearance")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-workflow")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-language")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-ledger-security")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-reminders")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-backup-export")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-ai-mcp")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-about")).toBeInTheDocument();

    // Typing again and clicking inline clear button restores all blades
    await user.type(searchInput, "clipboard");
    expect(within(settingsPage).getByTestId("settings-blade-workflow")).toBeInTheDocument();
    expect(within(settingsPage).queryByTestId("settings-blade-about")).not.toBeInTheDocument();

    await user.click(within(settingsPage).getByTestId("settings-blade-search-clear"));
    expect(searchInput.value).toBe("");
    expect(within(settingsPage).getByTestId("settings-blade-about")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-appearance")).toBeInTheDocument();
  });

  it("shows empty notice on gibberish query and restores all blades via Clear search button", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const settingsPage = await openSettingsFromApp(user);
    const searchInput = within(settingsPage).getByTestId("settings-blade-search") as HTMLInputElement;

    await user.type(searchInput, "zzzz-no-such-setting-xyz");
    const emptyState = within(settingsPage).getByTestId("settings-search-empty");
    expect(emptyState).toHaveTextContent(/No matching settings/i);
    expect(within(settingsPage).queryByTestId("settings-blade-appearance")).not.toBeInTheDocument();

    await user.click(within(emptyState).getByRole("button", { name: /Clear search/i }));
    expect(searchInput.value).toBe("");
    expect(within(settingsPage).queryByTestId("settings-search-empty")).not.toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-appearance")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-ledger-security")).toBeInTheDocument();
  });

  it("resets search query cleanly when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    const renderSettings = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <SettingsPage
          client={backend.client}
          settings={BASE_SETTINGS}
          onUpdateSettings={vi.fn()}
          unlocked={true}
          onBack={vi.fn()}
          lockEpoch={lockEpoch}
        />
      </I18nProvider>
    );

    const { rerender } = render(renderSettings(1));
    const searchInput = screen.getByTestId("settings-blade-search") as HTMLInputElement;

    await user.type(searchInput, "passphrase");
    expect(searchInput.value).toBe("passphrase");
    expect(screen.queryByTestId("settings-blade-appearance")).not.toBeInTheDocument();

    rerender(renderSettings(2));
    expect(searchInput.value).toBe("");
    expect(screen.getByTestId("settings-blade-appearance")).toBeInTheDocument();
    expect(screen.getByTestId("settings-blade-ledger-security")).toBeInTheDocument();
  });

  it("moves focus across filtered blades with ArrowDown and ArrowUp, and preserves Enter and Escape", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(
      <I18nProvider initialLocale="en">
        <SettingsPage
          client={backend.client}
          settings={BASE_SETTINGS}
          onUpdateSettings={vi.fn()}
          unlocked={true}
          onBack={vi.fn()}
        />
      </I18nProvider>,
    );

    const searchInput = screen.getByTestId("settings-blade-search") as HTMLInputElement;
    searchInput.focus();

    await user.type(searchInput, "oled");
    await user.keyboard("{Enter}");
    expect(await screen.findByTestId("settings-panel-appearance")).toBeInTheDocument();
    expect(screen.getByTestId("settings-blade-appearance")).toHaveAttribute("aria-current", "page");

    await user.clear(searchInput);
    await user.type(searchInput, "zzzz-no-such-setting-xyz");
    expect(screen.getByTestId("settings-search-empty")).toBeInTheDocument();
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{ArrowUp}");
    expect(searchInput).toHaveFocus();
    expect(screen.getByTestId("settings-search-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-blade-appearance")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(searchInput.value).toBe("");
    expect(screen.getByTestId("settings-blade-appearance")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-search-empty")).not.toBeInTheDocument();

    await user.type(searchInput, "spreadsheet");
    const appearance = screen.getByTestId("settings-blade-appearance");
    const workflow = screen.getByTestId("settings-blade-workflow");
    expect(screen.queryByTestId("settings-blade-language")).not.toBeInTheDocument();

    await user.keyboard("{ArrowDown}");
    expect(appearance).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(workflow).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(appearance).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(workflow).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(await screen.findByTestId("settings-panel-workflow")).toBeInTheDocument();
    expect(workflow).toHaveAttribute("aria-current", "page");

    await user.keyboard("{ArrowUp}");
    expect(appearance).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(searchInput).toHaveFocus();
    expect(searchInput.value).toBe("");
    expect(screen.getByTestId("settings-blade-language")).toBeInTheDocument();

    await user.type(searchInput, "spreadsheet");
    await user.keyboard("{ArrowUp}");
    expect(screen.getByTestId("settings-blade-workflow")).toHaveFocus();
  });
});
