// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  SettingsPage,
  computeSecurityPostureSummary,
} from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { BookStatusDto, DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeBookStatus(overrides: Partial<BookStatusDto> = {}): BookStatusDto {
  return {
    unlocked: true,
    path: "/qa-verify/household.caishen",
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

describe("QoL Iteration 174: Settings -> Ledger & Security Encryption & Passphrase Security overview", () => {
  describe("computeSecurityPostureSummary (pure helper)", () => {
    it("strictly preserves idle_minutes === 0 as Never auto-lock (never coerces 0 to 5)", () => {
      const summary = computeSecurityPostureSummary(
        { clipboard_clear_seconds: 30 },
        { idle_minutes: 0, schema_version: 18 },
      );

      expect(summary.cipherLabel).toBe("Argon2id + AES-256-GCM");
      expect(summary.autoLockMinutes).toBe(0);
      expect(summary.autoLockDisabled).toBe(true);
      expect(summary.autoLockTone).toBe("aging");
      expect(summary.clipboardClearSeconds).toBe(30);
      expect(summary.schemaVersion).toBe(18);
      expect(summary.minPassphraseChars).toBe(8);
    });

    it("falls back to 5 minutes only when idle_minutes is null or undefined", () => {
      const fromUndefined = computeSecurityPostureSummary(
        { clipboard_clear_seconds: 20 },
        { idle_minutes: undefined, schema_version: 18 },
      );
      expect(fromUndefined.autoLockMinutes).toBe(5);
      expect(fromUndefined.autoLockDisabled).toBe(false);
      expect(fromUndefined.autoLockTone).toBe("fresh");

      const fromNull = computeSecurityPostureSummary(
        { clipboard_clear_seconds: 45 },
        { idle_minutes: null, schema_version: 18 },
      );
      expect(fromNull.autoLockMinutes).toBe(5);
      expect(fromNull.autoLockDisabled).toBe(false);
      expect(fromNull.autoLockTone).toBe("fresh");
      expect(fromNull.clipboardClearSeconds).toBe(45);
    });

    it("uses explicit positive idle_minutes and normalizes clipboard_clear_seconds", () => {
      const summary = computeSecurityPostureSummary(
        { clipboard_clear_seconds: 15 },
        { idle_minutes: 15, schema_version: 18 },
      );
      expect(summary.autoLockMinutes).toBe(15);
      expect(summary.autoLockDisabled).toBe(false);
      expect(summary.autoLockTone).toBe("fresh");
      expect(summary.clipboardClearSeconds).toBe(15);

      const fallbackDefaults = computeSecurityPostureSummary(undefined, undefined);
      expect(fallbackDefaults.autoLockMinutes).toBe(5);
      expect(fallbackDefaults.clipboardClearSeconds).toBe(20);
      expect(fallbackDefaults.schemaVersion).toBe(19);
      expect(fallbackDefaults.minPassphraseChars).toBe(8);
    });
  });

  it("renders live security posture badges for timed auto-lock and Never auto-lock (0)", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const settings: DeviceSettingsDto = {
      ...DEFAULT_SETTINGS,
      clipboard_clear_seconds: 35,
    };

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={settings}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="ledger-security"
            bookStatus={makeBookStatus({ idle_minutes: 15 })}
            onBack={vi.fn()}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const card = screen.getByTestId("settings-security-overview-card");
    expect(within(card).getByTestId("settings-security-badge-cipher")).toHaveTextContent(
      /Argon2id \+ AES-256-GCM/i,
    );
    expect(within(card).getByTestId("settings-security-badge-autolock")).toHaveTextContent(
      /Auto-lock: 15m/i,
    );
    expect(within(card).getByTestId("settings-security-badge-clipboard")).toHaveTextContent(
      /Clipboard auto-wipe: 35s/i,
    );
    expect(within(card).getByTestId("settings-security-badge-schema")).toHaveTextContent(
      /Schema v19/i,
    );
    expect(within(card).getByTestId("settings-security-badge-policy")).toHaveTextContent(
      />= 8 Unicode characters/i,
    );
    expect(
      within(card).queryByTestId("settings-security-autolock-advisory"),
    ).not.toBeInTheDocument();

    // Switch idle_minutes to 0 (Never auto-lock)
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={settings}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="ledger-security"
            bookStatus={makeBookStatus({ idle_minutes: 0 })}
            onBack={vi.fn()}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(within(card).getByTestId("settings-security-badge-autolock")).toHaveTextContent(
      /Auto-lock: Off \(manual lock Ctrl\+Shift\+L\)/i,
    );
    expect(within(card).getByTestId("settings-security-autolock-advisory")).toBeInTheDocument();
  });

  it("opens Passphrase Strength tester, evaluates candidate strength, and synchronously wipes on collapse, Escape, and lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });

    const renderPage = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={DEFAULT_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="ledger-security"
            bookStatus={makeBookStatus({ idle_minutes: 5 })}
            onBack={vi.fn()}
            lockEpoch={lockEpoch}
          />
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderPage(1));
    const card = screen.getByTestId("settings-security-overview-card");

    // Collapsed by default
    expect(
      within(card).queryByTestId("settings-passphrase-tester-panel"),
    ).not.toBeInTheDocument();

    // Open tester
    const toggle = within(card).getByTestId("settings-passphrase-tester-toggle");
    await user.click(toggle);
    expect(within(card).getByTestId("settings-passphrase-tester-panel")).toBeInTheDocument();
    expect(within(card).getByTestId("settings-security-rekey-guidance")).toHaveTextContent(
      /encrypted backup/i,
    );

    // Type candidate passphrase and verify live meter
    const input = within(card).getByTestId("settings-passphrase-tester-input") as HTMLInputElement;
    await user.type(input, "Correct-Horse-99!");
    expect(input.value).toBe("Correct-Horse-99!");
    expect(
      within(card).getByTestId("settings-passphrase-tester-meter"),
    ).toHaveAttribute("data-strength-tier", "strong");

    // Collapse via toggle -> synchronously wipes value
    await user.click(toggle);
    expect(
      within(card).queryByTestId("settings-passphrase-tester-panel"),
    ).not.toBeInTheDocument();

    // Re-open -> input is completely empty
    await user.click(toggle);
    const inputAfterCollapse = within(card).getByTestId(
      "settings-passphrase-tester-input",
    ) as HTMLInputElement;
    expect(inputAfterCollapse.value).toBe("");

    // Type again and press Escape -> collapses and wipes
    await user.type(inputAfterCollapse, "AlphaBeta123!");
    expect(inputAfterCollapse.value).toBe("AlphaBeta123!");
    await user.keyboard("{Escape}");
    expect(
      within(card).queryByTestId("settings-passphrase-tester-panel"),
    ).not.toBeInTheDocument();

    // Re-open, type again, then increment lockEpoch -> synchronously collapses and wipes
    await user.click(toggle);
    const inputBeforeLock = within(card).getByTestId(
      "settings-passphrase-tester-input",
    ) as HTMLInputElement;
    await user.type(inputBeforeLock, "SecretBeforeLock99!");
    expect(inputBeforeLock.value).toBe("SecretBeforeLock99!");

    rerender(renderPage(2));
    expect(
      screen.queryByTestId("settings-passphrase-tester-panel"),
    ).not.toBeInTheDocument();

    // Re-open after lockEpoch -> value is empty
    await user.click(screen.getByTestId("settings-passphrase-tester-toggle"));
    const inputAfterLock = screen.getByTestId(
      "settings-passphrase-tester-input",
    ) as HTMLInputElement;
    expect(inputAfterLock.value).toBe("");
  });
});
