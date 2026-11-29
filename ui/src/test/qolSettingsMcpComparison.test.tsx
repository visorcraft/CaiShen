// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SettingsPage } from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { BookStatusDto, DeviceSettingsDto } from "@/ipc/types";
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

function renderMcpSettings(
  client: ReturnType<typeof createMockBackend>["client"],
  lockEpoch = 1,
) {
  return (
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <SettingsPage
          client={client}
          settings={BASE_SETTINGS}
          onUpdateSettings={vi.fn()}
          unlocked={true}
          onBack={vi.fn()}
          initialBlade="ai-mcp"
          lockEpoch={lockEpoch}
        />
      </ToastProvider>
    </I18nProvider>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Settings AI & MCP Toolset Comparison Table, 5-Scope Matrix & Copy Feedback", () => {
  it("renders mcp-toolset-table with core (38), daily (16), readonly (14) and mcp-scopes-summary with all 5 scopes", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    render(renderMcpSettings(backend.client));

    const panel = await screen.findByTestId("settings-panel-ai-mcp");

    // Toolset comparison table
    const table = within(panel).getByTestId("mcp-toolset-table");
    const coreRow = within(table).getByTestId("mcp-toolset-row-core");
    const dailyRow = within(table).getByTestId("mcp-toolset-row-daily");
    const readonlyRow = within(table).getByTestId("mcp-toolset-row-readonly");

    expect(coreRow).toHaveTextContent("core");
    expect(coreRow).toHaveTextContent("38 tools");
    expect(coreRow).toHaveTextContent("Full ledger management");

    expect(dailyRow).toHaveTextContent("daily");
    expect(dailyRow).toHaveTextContent("16 tools");
    expect(dailyRow).toHaveTextContent("Everyday balance checks");

    expect(readonlyRow).toHaveTextContent("readonly");
    expect(readonlyRow).toHaveTextContent("14 tools");
    expect(readonlyRow).toHaveTextContent("Strictly read-only inspection");

    const note = within(panel).getByTestId("mcp-toolset-note");
    expect(note).toHaveTextContent("enable_toolset");
    expect(note).toHaveTextContent("ledger:read");
    expect(note).toHaveTextContent("ledger:secrets");

    // 5-Scope permission matrix
    const scopesSummary = within(panel).getByTestId("mcp-scopes-summary");
    for (const scope of ["ledger:read", "ledger:write"]) {
      const row = within(scopesSummary).getByTestId(`mcp-scope-row-${scope}`);
      const badge = within(row).getByTestId(`mcp-scope-badge-${scope}`);
      expect(row).toHaveTextContent(scope);
      expect(badge).toHaveTextContent("Default ON");
      expect(badge.className).toContain("badge--fresh");
    }
    for (const scope of ["ledger:secrets", "ledger:delete", "ledger:admin"]) {
      const row = within(scopesSummary).getByTestId(`mcp-scope-row-${scope}`);
      const badge = within(row).getByTestId(`mcp-scope-badge-${scope}`);
      expect(row).toHaveTextContent(scope);
      expect(badge).toHaveTextContent("Opt-in OFF");
      expect(badge.className).toContain("badge--aging");
    }
  });

  it("copies exact snippets, shows inline checkmark feedback + toast, and clears cleanly after 1600ms", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    render(renderMcpSettings(backend.client));

    const panel = await screen.findByTestId("settings-panel-ai-mcp");
    await waitFor(() => {
      expect(backend.calls.some((c) => c.command === "get_mcp_info")).toBe(true);
    });

    const expectedClientJson = within(panel).getByTestId("mcp-client-snippet-json").textContent ?? "";
    const expectedRemoteUrl = within(panel).getByTestId("mcp-remote-endpoint").textContent ?? "";
    const expectedStdioCmd = within(panel).getByTestId("mcp-stdio-command").textContent ?? "";

    vi.useFakeTimers();

    // 1. Copy client JSON config
    const clientCopyBtn = within(panel).getByTestId("mcp-copy-client-snippet-btn");
    await act(async () => {
      fireEvent.click(clientCopyBtn);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(expectedClientJson);
    expect(clientCopyBtn).toHaveTextContent("✓ Copied");
    expect(clientCopyBtn.className).toContain("mcp-copy-btn--copied");
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(/Copied .* to clipboard\./);

    // Still showing before 1600ms
    await act(async () => {
      vi.advanceTimersByTime(1599);
    });
    expect(clientCopyBtn).toHaveTextContent("✓ Copied");

    // Clears cleanly at 1600ms
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(clientCopyBtn).not.toHaveTextContent("✓ Copied");
    expect(clientCopyBtn.className).not.toContain("mcp-copy-btn--copied");

    // 2. Copy hosted MCP URL
    const remoteUrlBtn = within(panel).getByTestId("mcp-copy-remote-url-btn");
    await act(async () => {
      fireEvent.click(remoteUrlBtn);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(expectedRemoteUrl);
    expect(remoteUrlBtn).toHaveTextContent("✓ Copied");
    expect(remoteUrlBtn.className).toContain("mcp-copy-btn--copied");

    // 3. Copy CLI command
    const stdioCmdBtn = within(panel).getByTestId("mcp-copy-stdio-cmd-btn");
    await act(async () => {
      fireEvent.click(stdioCmdBtn);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(expectedStdioCmd);
    expect(stdioCmdBtn).toHaveTextContent("✓ Copied");
    expect(stdioCmdBtn.className).toContain("mcp-copy-btn--copied");
  });

  it("clears inline copy feedback immediately when lockEpoch increments", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const { rerender } = render(renderMcpSettings(backend.client, 1));

    const panel = await screen.findByTestId("settings-panel-ai-mcp");
    await waitFor(() => {
      expect(backend.calls.some((c) => c.command === "get_mcp_info")).toBe(true);
    });

    vi.useFakeTimers();

    const oauthCopyBtn = within(panel).getByTestId("mcp-copy-oauth-btn");
    await act(async () => {
      fireEvent.click(oauthCopyBtn);
      await Promise.resolve();
    });
    expect(oauthCopyBtn).toHaveTextContent("✓ Copied");
    expect(oauthCopyBtn.className).toContain("mcp-copy-btn--copied");

    // Increment lockEpoch before timer fires -> feedback clears immediately
    rerender(renderMcpSettings(backend.client, 2));
    expect(screen.getByTestId("mcp-copy-oauth-btn")).not.toHaveTextContent("✓ Copied");
    expect(screen.getByTestId("mcp-copy-oauth-btn").className).not.toContain(
      "mcp-copy-btn--copied",
    );

    // Advancing timer past 1600ms stays clean with no warnings or leaks
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("mcp-copy-oauth-btn")).not.toHaveTextContent("✓ Copied");
  });

  it("pushes an error toast when clipboard copy fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const execCommandSpy = vi.fn().mockReturnValue(false);
    Object.defineProperty(document, "execCommand", {
      value: execCommandSpy,
      configurable: true,
    });

    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    render(renderMcpSettings(backend.client));

    const panel = await screen.findByTestId("settings-panel-ai-mcp");
    const remoteConfigBtn = within(panel).getByTestId("mcp-copy-remote-config-btn");

    await act(async () => {
      fireEvent.click(remoteConfigBtn);
      await Promise.resolve();
    });

    expect(remoteConfigBtn).not.toHaveTextContent("✓ Copied");
    expect(remoteConfigBtn.className).not.toContain("mcp-copy-btn--copied");
    expect(screen.getByTestId("toast-stack")).toHaveTextContent("Could not copy to clipboard.");
  });

  it("labels the stdio command as POSIX shell syntax and keeps a local book whose path contains --url", async () => {
    const bookPath = "/tmp/qa-verify --url/book.caishen";
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      bookPath,
      mode: "embedded",
    });

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            onBack={vi.fn()}
            initialBlade="ai-mcp"
            bookMode="embedded"
            bookStatus={makeBookStatus({ path: bookPath, mode: "embedded", host_url: null })}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const panel = await screen.findByTestId("settings-panel-ai-mcp");
    await waitFor(() => {
      expect(within(panel).getByTestId("mcp-stdio-command").textContent ?? "").toContain("--url");
    });

    const commandRow = within(panel).getByTestId("mcp-stdio-command").closest(".secret-row");
    expect(commandRow).not.toBeNull();
    expect(commandRow).toHaveTextContent("Command (POSIX shell)");

    const parsed = JSON.parse(within(panel).getByTestId("mcp-stdio-config-json").textContent ?? "");
    expect(parsed.mcpServers.caishen.command).toBe("caishen");
    expect(parsed.mcpServers.caishen.args).toEqual(["mcp", "--book", bookPath]);
  });

  it("derives remote stdio JSON from structured hosted mode and hosted_url", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      bookPath: "/tmp/qa-verify-book",
      mode: "embedded",
    });
    const hostUrl = "https://qa-verify.example.com:8443";

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            onBack={vi.fn()}
            initialBlade="ai-mcp"
            bookMode="hosted"
            bookStatus={makeBookStatus({
              mode: "hosted",
              path: null,
              host_url: hostUrl,
            })}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const panel = await screen.findByTestId("settings-panel-ai-mcp");
    await waitFor(() => {
      expect(within(panel).getByTestId("mcp-stdio-command").textContent ?? "").toContain("--book");
    });

    const parsed = JSON.parse(within(panel).getByTestId("mcp-stdio-config-json").textContent ?? "");
    expect(parsed.mcpServers.caishen.args).toEqual(["mcp", "--url", hostUrl]);
    expect(parsed.mcpServers.caishen.args).not.toContain("--book");
  });
});

function makeBookStatus(overrides: Partial<BookStatusDto> = {}): BookStatusDto {
  return {
    unlocked: true,
    path: "/tmp/qa-verify-book",
    time_zone: "UTC",
    idle_minutes: 5,
    reporting_currency: "USD",
    reporting_scale: 2,
    fresh_days: 14,
    aging_days: 30,
    include_entities: true,
    today: "2026-11-28",
    mode: "embedded",
    ...overrides,
  };
}
