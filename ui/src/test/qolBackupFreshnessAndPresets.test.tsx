// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  BackupExportScreen,
  classifyBackupFreshness,
  extractCivilDate,
  filterRegistersByPreset,
} from "@/components/BackupExportScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { localTodayIsoDate } from "@/i18n/format";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

async function openBackupExportScreen(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { name: "Needs review" });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(await screen.findByTestId("settings-blade-backup-export"));
  return screen.findByTestId("backup-export-screen");
}

describe("classifyBackupFreshness (strict UTC civil date math)", () => {
  it("classifies null, undefined, blank, and invalid timestamps as never", () => {
    expect(classifyBackupFreshness(null, "2026-11-28")).toEqual({
      tier: "never",
      daysAgo: null,
      lastBackupDate: null,
    });
    expect(classifyBackupFreshness(undefined, "2026-11-28")).toEqual({
      tier: "never",
      daysAgo: null,
      lastBackupDate: null,
    });
    expect(classifyBackupFreshness("   ", "2026-11-28")).toEqual({
      tier: "never",
      daysAgo: null,
      lastBackupDate: null,
    });
    expect(classifyBackupFreshness("2026-02-30", "2026-11-28")).toEqual({
      tier: "never",
      daysAgo: null,
      lastBackupDate: null,
    });
    expect(extractCivilDate("not-a-date")).toBeNull();
  });

  it("classifies today and <= 7 days as fresh, including ISO timestamps", () => {
    expect(classifyBackupFreshness("2026-11-28T18:22:37Z", "2026-11-28")).toEqual({
      tier: "fresh",
      daysAgo: 0,
      lastBackupDate: "2026-11-28",
    });
    expect(classifyBackupFreshness("2026-11-21T00:00:00Z", "2026-11-28")).toEqual({
      tier: "fresh",
      daysAgo: 7,
      lastBackupDate: "2026-11-21",
    });
    // Future date (clock skew) clamps cleanly to 0 days fresh
    expect(classifyBackupFreshness("2026-11-30", "2026-11-28")).toEqual({
      tier: "fresh",
      daysAgo: 0,
      lastBackupDate: "2026-11-30",
    });
  });

  it("classifies 8..=30 days as aging and > 30 days as overdue", () => {
    expect(classifyBackupFreshness("2026-11-20", "2026-11-28")).toEqual({
      tier: "aging",
      daysAgo: 8,
      lastBackupDate: "2026-11-20",
    });
    expect(classifyBackupFreshness("2026-10-29T23:59:59Z", "2026-11-28")).toEqual({
      tier: "aging",
      daysAgo: 30,
      lastBackupDate: "2026-10-29",
    });
    expect(classifyBackupFreshness("2026-10-28", "2026-11-28")).toEqual({
      tier: "overdue",
      daysAgo: 31,
      lastBackupDate: "2026-10-28",
    });
  });

  it("handles leap-year Feb 29 boundaries accurately in strict UTC", () => {
    // 2024 is a leap year: Feb 29 -> Mar 7 is 7 days (fresh), Feb 29 -> Mar 8 is 8 days (aging)
    expect(classifyBackupFreshness("2024-02-29T12:00:00Z", "2024-03-07")).toEqual({
      tier: "fresh",
      daysAgo: 7,
      lastBackupDate: "2024-02-29",
    });
    expect(classifyBackupFreshness("2024-02-29", "2024-03-08")).toEqual({
      tier: "aging",
      daysAgo: 8,
      lastBackupDate: "2024-02-29",
    });
    // 2025 is not a leap year: 2025-02-29 is invalid
    expect(extractCivilDate("2025-02-29")).toBeNull();
  });

  it("filters registers accurately across all, financial, household, and safe presets", () => {
    const sample = [
      "account",
      "balance_observation",
      "budget_line",
      "snapshot",
      "person",
      "login",
      "quote",
      "credit_score",
    ];
    expect(filterRegistersByPreset(sample, "all")).toEqual(sample);
    expect(filterRegistersByPreset(sample, "financial")).toEqual([
      "account",
      "balance_observation",
      "budget_line",
      "snapshot",
      "quote",
    ]);
    expect(filterRegistersByPreset(sample, "household")).toEqual([
      "person",
      "login",
      "credit_score",
    ]);
    expect(filterRegistersByPreset(sample, "safe")).toEqual([
      "balance_observation",
      "budget_line",
      "snapshot",
      "quote",
      "credit_score",
    ]);
  });
});

describe("Backup & Export Freshness Card & CSV Quick-Selection Presets", () => {
  it("renders Never backed up initially, flips immediately to Backed up today on backup, and resets on lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          staleness: "fresh",
        }),
      ],
    });

    const exportable = {
      book_name: "qa-verify-book",
      registers: [
        "account",
        "balance_observation",
        "budget_line",
        "contribution_entry",
        "credit_score",
        "login",
        "person",
        "snapshot",
        "tax_payment",
      ],
    };

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={exportable}
            today="2026-11-28"
            lastBackupAt={null}
            lockEpoch={1}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const freshnessCard = screen.getByTestId("bk-freshness-card");
    expect(freshnessCard).toHaveAttribute("data-freshness", "never");
    expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Never backed up");

    // Run an encrypted backup -> freshness updates immediately to "fresh" / "Backed up today"
    await user.type(screen.getByTestId("bk-dest-path-input"), "/tmp/qa-verify-backup-freshness");
    await user.click(screen.getByTestId("bk-run-backup-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "fresh");
      expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Backed up today");
    });

    // Switch CSV preset to Financial only
    await user.click(screen.getByTestId("bk-csv-preset-financial"));
    expect(screen.getByTestId("bk-csv-preset-financial")).toHaveAttribute("aria-pressed", "true");

    // Increment lockEpoch -> synchronously resets in-session backup freshness and CSV preset
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={exportable}
            today="2026-11-28"
            lastBackupAt={null}
            lockEpoch={2}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "never");
    expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Never backed up");
    expect(screen.getByTestId("bk-csv-preset-all")).toHaveAttribute("aria-pressed", "true");
  });

  it("renders aging and overdue freshness badges from lastBackupAt prop", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const exportable = { book_name: "qa-verify-book", registers: ["account", "snapshot"] };

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={exportable}
            today="2026-11-28"
            lastBackupAt="2026-11-13T10:00:00Z"
            lockEpoch={1}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "aging");
    expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Backed up 15d ago");
    expect(screen.getByTestId("bk-freshness-date")).toBeInTheDocument();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={exportable}
            today="2026-11-28"
            lastBackupAt="2026-10-10"
            lockEpoch={1}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "overdue");
    expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Backup overdue (49d ago)");
  });

  it("uses the device-local civil date when book today is missing or invalid, and keeps a valid book today", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const exportable = { book_name: "qa-verify-book", registers: ["account", "snapshot"] };
    const previousTz = process.env.TZ;
    // 2026-01-01T00:30:00Z is still 2025-12-31 in America/Chicago, so UTC ISO day and local civil day differ.
    process.env.TZ = "America/Chicago";
    const fixedMs = Date.parse("2026-01-01T00:30:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fixedMs);

    const renderAt = (today?: string, lastBackupAt?: string | null) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={exportable}
            today={today}
            lastBackupAt={lastBackupAt}
            lockEpoch={1}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>
    );

    try {
      expect(new Date().toISOString().slice(0, 10)).toBe("2026-01-01");
      expect(localTodayIsoDate()).toBe("2025-12-31");

      const { rerender } = render(renderAt("2026-11-28", "2026-11-13T10:00:00Z"));
      expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "aging");
      expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Backed up 15d ago");

      rerender(renderAt("not-a-date", "2025-12-31"));
      expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "fresh");
      expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Backed up today");

      rerender(renderAt(undefined, "2025-12-31"));
      expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "fresh");
      expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent("Backed up today");
    } finally {
      vi.useRealTimers();
      if (previousTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTz;
      }
    }
  });

  it("filters CSV register select with 1-click presets, updates table counter, supports popular chips, and updates safety format chip", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
    });

    render(<App client={backend.client} />);
    const backupScreen = await openBackupExportScreen(user);

    const regSelect = within(backupScreen).getByTestId("bk-register-select") as HTMLSelectElement;
    const totalCount = regSelect.options.length;
    expect(totalCount).toBeGreaterThan(5);

    const countBadge = within(backupScreen).getByTestId("bk-csv-table-count");
    expect(countBadge).toHaveTextContent(`${totalCount} / ${totalCount} tables`);

    // Default format chip shows Secrets excluded
    const formatChip = within(backupScreen).getByTestId("bk-csv-format-chip");
    expect(formatChip).toHaveTextContent(/Secrets excluded/i);

    // Click "Financial only" preset -> filters select options & updates counter
    await user.click(within(backupScreen).getByTestId("bk-csv-preset-financial"));
    const financialCount = regSelect.options.length;
    expect(financialCount).toBeLessThan(totalCount);
    expect(financialCount).toBeGreaterThan(0);
    expect(countBadge).toHaveTextContent(`${financialCount} / ${totalCount} tables`);
    expect(Array.from(regSelect.options).map((o) => o.value)).not.toContain("login");

    // Click "Safe / non-secret" preset -> excludes account/login/person
    await user.click(within(backupScreen).getByTestId("bk-csv-preset-safe"));
    const safeValues = Array.from(regSelect.options).map((o) => o.value);
    expect(safeValues).not.toContain("account");
    expect(safeValues).not.toContain("login");
    expect(safeValues).toContain("snapshot");

    // Click popular chip for "account" -> restores All tables and selects account
    await user.click(within(backupScreen).getByTestId("bk-csv-popular-account"));
    expect(regSelect.value).toBe("account");
    expect(within(backupScreen).getByTestId("bk-csv-preset-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Toggling Include secrets updates format chip to plaintext secrets included
    await user.click(within(backupScreen).getByTestId("bk-include-secrets-toggle"));
    expect(formatChip).toHaveTextContent(/Plaintext secrets included/i);
  });
});
