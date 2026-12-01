// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import {
  SettingsPage,
  VIEW_LAYOUT_RESET_EVENT,
  VIEW_LAYOUT_STORAGE_KEYS,
  buildResetViewLayoutSettings,
  clearViewLayoutStorage,
} from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const CUSTOM_SETTINGS: DeviceSettingsDto = {
  theme: "oled-black",
  language: "th",
  high_contrast: true,
  reduced_motion: true,
  density: "compact",
  register_layouts: {
    register: {
      order: ["name", "balance", "owner"],
      hidden: ["last4"],
      widths: { name: 280, balance: 160 },
    },
  },
  recent_books: ["/books/household.caishen", "/books/archive.caishen"],
  view_mode: "spreadsheet",
  default_start_screen: "register",
  default_account_status: "all",
  show_zero_balances: false,
  show_sidebar_counts: false,
  confirm_before_delete: false,
  inline_quick_save_on_enter: false,
  date_format: "iso",
  mask_amounts: true,
  clipboard_clear_seconds: 45,
};

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("QoL Iteration 173: Settings -> Preferences Reset view & layout defaults", () => {
  describe("buildResetViewLayoutSettings & VIEW_LAYOUT_STORAGE_KEYS (pure helpers)", () => {
    it("resets ONLY visual/view/layout fields to factory defaults while preserving language, recent books, and workflow/security settings", () => {
      const snapshot = structuredClone(CUSTOM_SETTINGS);
      const result = buildResetViewLayoutSettings(CUSTOM_SETTINGS);

      // Does not mutate input
      expect(CUSTOM_SETTINGS).toEqual(snapshot);

      // Visual & layout fields reset to exact factory defaults
      expect(result.theme).toBe(DEFAULT_SETTINGS.theme);
      expect(result.theme).toBe("system");
      expect(result.density).toBe(DEFAULT_SETTINGS.density);
      expect(result.density).toBe("normal");
      expect(result.high_contrast).toBe(false);
      expect(result.reduced_motion).toBe(false);
      expect(result.view_mode).toBe("boxes");
      expect(result.show_zero_balances).toBe(true);
      expect(result.show_sidebar_counts).toBe(true);
      expect(result.mask_amounts).toBe(false);
      expect(result.register_layouts).toEqual({});

      // Preserved non-layout fields stay completely untouched
      expect(result.language).toBe("th");
      expect(result.recent_books).toEqual(["/books/household.caishen", "/books/archive.caishen"]);
      expect(result.default_start_screen).toBe("register");
      expect(result.default_account_status).toBe("all");
      expect(result.confirm_before_delete).toBe(false);
      expect(result.inline_quick_save_on_enter).toBe(false);
      expect(result.date_format).toBe("iso");
      expect(result.clipboard_clear_seconds).toBe(45);
    });

    it("lists the UI-only sidebar, header, and footer layout keys", () => {
      expect(VIEW_LAYOUT_STORAGE_KEYS).toEqual([
        "caishen.sidebarCollapsed",
        "caishen.headerCollapsed",
        "caishen.footerCollapsed",
        "caishen.sidebar.collapsedSections",
      ]);
      expect(VIEW_LAYOUT_STORAGE_KEYS).toContain("caishen.footerCollapsed");
    });

    it("clearViewLayoutStorage removes footer collapse along with the other layout keys", () => {
      window.localStorage.setItem("caishen.sidebarCollapsed", "true");
      window.localStorage.setItem("caishen.headerCollapsed", "true");
      window.localStorage.setItem("caishen.footerCollapsed", "true");
      window.localStorage.setItem("caishen.sidebar.collapsedSections", JSON.stringify(["wealth"]));
      window.localStorage.setItem("unrelated.key", "keep-me");

      clearViewLayoutStorage();

      for (const key of VIEW_LAYOUT_STORAGE_KEYS) {
        expect(window.localStorage.getItem(key)).toBeNull();
      }
      expect(window.localStorage.getItem("caishen.footerCollapsed")).toBeNull();
      expect(window.localStorage.getItem("unrelated.key")).toBe("keep-me");
    });
  });

  it("uses themed ConfirmDialog (Cancel, Escape, Confirm) without window.confirm, clears layout storage, dispatches sync event, and shows toast", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const onUpdateSettings = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm").mockImplementation(() => true);
    const resetEventSpy = vi.fn();
    window.addEventListener(VIEW_LAYOUT_RESET_EVENT, resetEventSpy);

    try {
      window.localStorage.setItem("caishen.sidebarCollapsed", "true");
      window.localStorage.setItem("caishen.headerCollapsed", "true");
      window.localStorage.setItem("caishen.footerCollapsed", "true");
      window.localStorage.setItem("caishen.sidebar.collapsedSections", JSON.stringify(["wealth"]));
      window.localStorage.setItem("unrelated.key", "keep-me");

      render(
        <I18nProvider initialLocale="en">
          <ConfirmDialogProvider lockEpoch={1}>
            <ToastProvider>
              <SettingsPage
                client={backend.client}
                settings={CUSTOM_SETTINGS}
                onUpdateSettings={onUpdateSettings}
                unlocked={true}
                initialBlade="appearance"
                onBack={vi.fn()}
                lockEpoch={1}
              />
            </ToastProvider>
          </ConfirmDialogProvider>
        </I18nProvider>,
      );

      const card = screen.getByTestId("settings-reset-layout-card");
      expect(card).toHaveTextContent(/Reset view & layout defaults/i);
      expect(card).toHaveTextContent(/Will be reset/i);
      expect(card).toHaveTextContent(/Untouched/i);
      expect(card).toHaveTextContent(/Encrypted book data/i);

      // Step 1: trigger opens themed ConfirmDialog (no window.confirm)
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
      await user.click(within(card).getByTestId("settings-reset-layout-trigger-btn"));
      expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();
      expect(confirmSpy).not.toHaveBeenCalled();

      // Cancel dismisses without resetting
      await user.click(screen.getByTestId("confirm-dialog-cancel"));
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
      expect(onUpdateSettings).not.toHaveBeenCalled();
      expect(window.localStorage.getItem("caishen.sidebarCollapsed")).toBe("true");

      // Re-open and press Escape to cancel
      await user.click(within(card).getByTestId("settings-reset-layout-trigger-btn"));
      expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
      expect(onUpdateSettings).not.toHaveBeenCalled();

      // Re-open and Confirm reset
      await user.click(within(card).getByTestId("settings-reset-layout-trigger-btn"));
      await user.click(await screen.findByTestId("confirm-dialog-confirm"));

      expect(confirmSpy).not.toHaveBeenCalled();
      expect(onUpdateSettings).toHaveBeenCalledTimes(1);
      expect(onUpdateSettings).toHaveBeenCalledWith(buildResetViewLayoutSettings(CUSTOM_SETTINGS));

      // Cleared ONLY VIEW_LAYOUT_STORAGE_KEYS
      expect(window.localStorage.getItem("caishen.sidebarCollapsed")).toBeNull();
      expect(window.localStorage.getItem("caishen.headerCollapsed")).toBeNull();
      expect(window.localStorage.getItem("caishen.footerCollapsed")).toBeNull();
      expect(window.localStorage.getItem("caishen.sidebar.collapsedSections")).toBeNull();
      expect(window.localStorage.getItem("unrelated.key")).toBe("keep-me");

      // Dispatched live sync event, closed dialog, and showed toast
      expect(resetEventSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
      expect(await screen.findByText("View and layout defaults restored.")).toBeInTheDocument();
    } finally {
      window.removeEventListener(VIEW_LAYOUT_RESET_EVENT, resetEventSpy);
    }
  });

  it("synchronously dismisses confirmation when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });

    const renderSettings = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider lockEpoch={lockEpoch}>
          <ToastProvider>
            <SettingsPage
              client={backend.client}
              settings={CUSTOM_SETTINGS}
              onUpdateSettings={vi.fn()}
              unlocked={true}
              initialBlade="appearance"
              onBack={vi.fn()}
              lockEpoch={lockEpoch}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderSettings(1));
    await user.click(screen.getByTestId("settings-reset-layout-trigger-btn"));
    expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();

    rerender(renderSettings(2));
    expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
  });
});
