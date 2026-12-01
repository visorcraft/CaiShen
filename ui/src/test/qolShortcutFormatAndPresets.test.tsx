// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AboutPages, FALLBACK_ABOUT_INFO } from "@/components/AboutPages";
import { SignupBonusPanel } from "@/components/SignupBonusPanel";
import {
  formatAriaKeyShortcuts,
  formatShortcut,
  isApplePlatform,
} from "@/components/shortcutFormat";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Wave 6: OS-aware shortcut formatting, localized presets, and Fluent plurals", () => {
  it("formats canonical chords for Linux/Windows and Apple platforms and builds aria-keyshortcuts", () => {
    expect(formatShortcut("Mod+Shift+L", false)).toBe("Ctrl+Shift+L");
    expect(formatShortcut("Mod+Shift+L", true)).toBe("Cmd+Shift+L");
    expect(formatShortcut("Alt+1..9", false)).toBe("Alt+1..9");
    expect(formatShortcut("Alt+1..9", true)).toBe("Option+1..9");
    expect(formatShortcut("Mod+Alt+K", true)).toBe("Cmd+Option+K");
    expect(formatShortcut("? / Mod+/", true)).toBe("? / Cmd+/");

    expect(formatAriaKeyShortcuts("Mod+Shift+L")).toBe("Control+Shift+L Meta+Shift+L");
    expect(formatAriaKeyShortcuts("F5")).toBe("F5");
  });

  it("detects Apple platforms via navigator.platform and renders Cmd/Option shortcuts in AboutPages", () => {
    const originalPlatform = navigator.platform;
    Object.defineProperty(navigator, "platform", {
      value: "MacIntel",
      configurable: true,
    });
    try {
      expect(isApplePlatform()).toBe(true);
      const backend = createMockBackend({ unlocked: true });
      render(
        <I18nProvider initialLocale="en">
          <AboutPages
            client={backend.client}
            info={FALLBACK_ABOUT_INFO}
            subView="about"
            onChangeSubView={vi.fn()}
            unlocked={true}
            bookMode="embedded"
          />
        </I18nProvider>,
      );

      const shortcuts = screen.getByTestId("about-shortcuts-summary");
      expect(within(shortcuts).getByText("Cmd+J")).toBeInTheDocument();
      expect(within(shortcuts).getByText("Cmd+Shift+L")).toBeInTheDocument();
      expect(within(shortcuts).getByText("Option+1..9")).toBeInTheDocument();
      expect(within(shortcuts).getByText("Lock book")).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, "platform", {
        value: originalPlatform,
        configurable: true,
      });
    }
  });

  it("renders proper Fluent singular and plural forms without mechanical (s) suffixes", () => {
    const { result } = renderHook(() => useI18n(), { wrapper: I18nProvider });
    const { t } = result.current;

    expect(t("ag-notif-sync-result", { dispatched: 1, evaluated: 1 })).toBe(
      "Mirrored 1 new notification (1 reminder evaluated).",
    );
    expect(t("ag-notif-sync-result", { dispatched: 3, evaluated: 5 })).toBe(
      "Mirrored 3 new notifications (5 reminders evaluated).",
    );
    expect(t("settings-health-issues", { count: 1 })).toBe("Found 1 issue");
    expect(t("settings-health-issues", { count: 4 })).toBe("Found 4 issues");
    expect(t("settings-health-toast-issues", { count: 1 })).toBe(
      "Health check detected 1 issue.",
    );
    expect(t("settings-health-toast-issues", { count: 2 })).toBe(
      "Health check detected 2 issues.",
    );
  });

  it("localizes Sign-up bonus quick presets cleanly in Thai without hardcoded English fallback", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const cardAccount = makeQaRow({
      id: 1,
      name: "qa-verify-card-presets",
      kind: "credit_card",
      bucket: "debt",
      currency: "USD",
      balance_minor: "0",
      converted_balance_minor: "0",
      staleness: "fresh",
      last_checked: "2026-11-28",
    });

    render(
      <I18nProvider initialLocale="th">
        <ToastProvider>
          <SignupBonusPanel
            client={backend.client}
            account={cardAccount}
            bonuses={[]}
            today="2026-11-28"
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByTestId("sub-add-btn-1"));
    const modal = await screen.findByTestId("sub-modal-1");
    await user.click(within(modal).getByTestId("sub-preset-card-points"));

    const titleInput = within(modal).getByLabelText("ชื่อโบนัส") as HTMLInputElement;
    expect(/[\u0E00-\u0E7F]/.test(titleInput.value)).toBe(true);
    expect(titleInput.value).toContain("qa-verify-card-presets");

    const reqRow = within(modal).getByTestId("sub-modal-req-0");
    const reqTextInput = reqRow.querySelector("input[type='text']") as HTMLInputElement;
    expect(/[\u0E00-\u0E7F]/.test(reqTextInput.value)).toBe(true);
  });
});
