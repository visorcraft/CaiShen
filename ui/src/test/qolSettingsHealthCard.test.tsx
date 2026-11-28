// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsPage } from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { BookHealthReportDto, DeviceSettingsDto } from "@/ipc/types";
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

const HEALTHY_REPORT: BookHealthReportDto = {
  healthy: true,
  schema_version: 18,
  expected_schema_version: 18,
  applied_migrations: Array.from({ length: 18 }, (_, i) => i + 1),
  internal_tables_ok: true,
  check_issues: [],
  dropped_corrupt_runs: [],
  table_row_counts: [
    ["person", 2],
    ["account", 14],
    ["balance_observation", 120],
    ["policy", 0],
    ["vehicle", 0],
  ],
  total_rows: 136,
};

const UNHEALTHY_REPORT: BookHealthReportDto = {
  healthy: false,
  schema_version: 17,
  expected_schema_version: 18,
  applied_migrations: Array.from({ length: 17 }, (_, i) => i + 1),
  internal_tables_ok: false,
  check_issues: [
    "Orphaned balance_observation row detected",
    "Checksum mismatch on migration v17",
  ],
  dropped_corrupt_runs: [42, 43],
  table_row_counts: [
    ["account", 5],
    ["person", 1],
  ],
  total_rows: 6,
};

function renderLedgerSettings(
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
          initialBlade="ledger-security"
          lockEpoch={lockEpoch}
        />
      </ToastProvider>
    </I18nProvider>
  );
}

describe("Settings Ledger & Security Health Check Visual Status Card", () => {
  it("renders visual health status card with healthy badge, exact metrics, and toast on completion", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    vi.spyOn(backend.client, "bookHealthCheck").mockResolvedValue(HEALTHY_REPORT);

    render(renderLedgerSettings(backend.client));
    await screen.findByTestId("settings-panel-ledger-security");

    expect(screen.queryByTestId("health-status-card")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("settings-health-check-btn"));

    const card = await screen.findByTestId("health-status-card");
    const badge = within(card).getByTestId("health-status-badge");
    expect(badge).toHaveTextContent("Healthy");
    expect(badge.className).toContain("badge--fresh");

    expect(within(card).getByTestId("settings-health-result")).toHaveTextContent(
      /Healthy \(schema v18, 136 total rows\)/,
    );
    expect(within(card).getByTestId("health-metric-schema")).toHaveTextContent("v18");
    expect(within(card).getByTestId("health-metric-tables")).toHaveTextContent("5");
    expect(within(card).getByTestId("health-metric-rows")).toHaveTextContent("136");
    expect(within(card).getByTestId("health-metric-migrations")).toHaveTextContent("18");
    expect(within(card).getByTestId("health-metric-internal")).toHaveTextContent("OK");
    expect(within(card).getByTestId("health-metric-encryption")).toHaveTextContent(
      "Argon2id + AES-256-GCM",
    );
    expect(within(card).queryByTestId("health-issues-list")).not.toBeInTheDocument();

    // Non-blocking toast fires on completion
    const toastStack = screen.getByTestId("toast-stack");
    expect(toastStack).toHaveTextContent(/Health check passed: schema v18, 136 total rows\./);
  });

  it("expands and collapses per-table row counts, sorts rows/A-Z, and toggles empty tables", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    vi.spyOn(backend.client, "bookHealthCheck").mockResolvedValue(HEALTHY_REPORT);

    render(renderLedgerSettings(backend.client));
    await screen.findByTestId("settings-panel-ledger-security");
    await user.click(screen.getByTestId("settings-health-check-btn"));

    const card = await screen.findByTestId("health-status-card");
    const toggleBtn = within(card).getByTestId("health-table-counts-toggle");
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByTestId("health-table-counts")).not.toBeInTheDocument();

    // Expand table counts
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    const panel = within(card).getByTestId("health-table-counts");

    // Non-empty tables shown by default, sorted by rows descending
    const rowsBefore = panel.querySelectorAll("tbody tr");
    expect(rowsBefore).toHaveLength(3);
    expect(rowsBefore[0]).toHaveAttribute("data-testid", "health-table-row-balance_observation");
    expect(rowsBefore[1]).toHaveAttribute("data-testid", "health-table-row-account");
    expect(rowsBefore[2]).toHaveAttribute("data-testid", "health-table-row-person");
    expect(within(panel).queryByTestId("health-table-row-policy")).not.toBeInTheDocument();

    // Toggle "Show empty tables (2)"
    await user.click(within(panel).getByTestId("health-show-empty-tables"));
    expect(panel.querySelectorAll("tbody tr")).toHaveLength(5);
    expect(within(panel).getByTestId("health-table-row-policy")).toBeInTheDocument();
    expect(within(panel).getByTestId("health-table-row-vehicle")).toBeInTheDocument();

    // Toggle sort to A-Z
    await user.click(within(panel).getByTestId("health-table-sort-toggle"));
    const rowsAlpha = panel.querySelectorAll("tbody tr");
    expect(rowsAlpha[0]).toHaveAttribute("data-testid", "health-table-row-account");
    expect(rowsAlpha[1]).toHaveAttribute("data-testid", "health-table-row-balance_observation");
    expect(rowsAlpha[2]).toHaveAttribute("data-testid", "health-table-row-person");

    // Collapse table counts
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByTestId("health-table-counts")).not.toBeInTheDocument();
  });

  it("renders issues status and list for unhealthy report and clears card synchronously on lockEpoch increment", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    vi.spyOn(backend.client, "bookHealthCheck").mockResolvedValue(UNHEALTHY_REPORT);

    const { rerender } = render(renderLedgerSettings(backend.client, 1));
    await screen.findByTestId("settings-panel-ledger-security");
    await user.click(screen.getByTestId("settings-health-check-btn"));

    const card = await screen.findByTestId("health-status-card");
    const badge = within(card).getByTestId("health-status-badge");
    expect(badge).toHaveTextContent("Issues found");
    expect(badge.className).toContain("badge--stale");
    expect(within(card).getByTestId("health-metric-schema")).toHaveTextContent("v17 / v18");
    expect(within(card).getByTestId("health-metric-internal")).toHaveTextContent("Needs attention");

    const issuesList = within(card).getByTestId("health-issues-list");
    expect(issuesList).toHaveTextContent("Orphaned balance_observation row detected");
    expect(issuesList).toHaveTextContent("Checksum mismatch on migration v17");
    expect(issuesList).toHaveTextContent(
      /One or more internal database tables failed integrity verification/,
    );
    expect(issuesList).toHaveTextContent(/Dropped 2 corrupt run\(s\) during recovery: 42, 43/);

    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      /Health check detected 4 issue\(s\)\./,
    );

    // Incrementing lockEpoch clears health card synchronously
    rerender(renderLedgerSettings(backend.client, 2));
    expect(screen.queryByTestId("health-status-card")).not.toBeInTheDocument();
  });

  it("fences in-flight healthCheck response when lockEpoch increments before resolution", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    let resolveHealth!: (report: BookHealthReportDto) => void;
    vi.spyOn(backend.client, "bookHealthCheck").mockImplementation(
      () =>
        new Promise<BookHealthReportDto>((resolve) => {
          resolveHealth = resolve;
        }),
    );

    const { rerender } = render(renderLedgerSettings(backend.client, 1));
    await screen.findByTestId("settings-panel-ledger-security");

    await user.click(screen.getByTestId("settings-health-check-btn"));

    // Lock happens while request is in-flight
    rerender(renderLedgerSettings(backend.client, 2));

    // Stale response resolves after lock
    resolveHealth(HEALTHY_REPORT);

    await waitFor(() => {
      expect(screen.queryByTestId("health-status-card")).not.toBeInTheDocument();
    });
  });
});
