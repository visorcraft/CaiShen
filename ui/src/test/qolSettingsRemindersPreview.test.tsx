// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  SettingsPage,
  buildRemindersHorizonPreview,
} from "@/components/SettingsPage";
import {
  MAX_PREVIEW_LEAD_DAYS,
  MIN_HORIZON_SCALE_DAYS,
  addUtcCivilDays,
} from "@/components/SettingsRemindersPreview";
import { ToastProvider } from "@/components/ToastProvider";
import { DEFAULT_AGENDA_SETTINGS } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import { IpcClientError } from "@/ipc/client";
import type { AgendaSettingsDto, DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const REMINDER_THRESHOLD_IDS = [
  "settings-rem-doc-days",
  "settings-rem-policy-days",
  "settings-rem-warranty-days",
  "settings-rem-warranty-miles",
  "settings-rem-promo-days",
  "settings-rem-sub-days",
  "settings-rem-af-days",
  "settings-rem-tax-days",
  "settings-rem-ratelock-days",
  "settings-rem-manual-prem-days",
] as const;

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

describe("QoL Iteration 172: Settings -> Reminders & Alerts lead-days horizon preview", () => {
  describe("buildRemindersHorizonPreview (pure helper)", () => {
    it("scales bars proportionally against max configured lead days and computes strict UTC sample dates", () => {
      const preview = buildRemindersHorizonPreview(
        DEFAULT_AGENDA_SETTINGS,
        "2026-11-28",
      );

      expect(preview.scaleMaxDays).toBe(180);
      expect(preview.validCount).toBe(9);
      expect(preview.invalidCount).toBe(0);
      expect(preview.warrantyMiles).toBe(1000);
      expect(preview.warrantyMilesValid).toBe(true);
      expect(preview.today).toBe("2026-11-28");

      const byId = Object.fromEntries(preview.rows.map((r) => [r.id, r]));
      // 180 / 180 -> 100%, 2026-11-28 + 180d = 2027-05-27 (UTC, crossing year boundary)
      expect(byId.document_expiry_days?.barPct).toBe(100);
      expect(byId.document_expiry_days?.sampleDueDate).toBe("2027-05-27");

      // 60 / 180 -> 33%, 2026-11-28 + 60d = 2027-01-27
      expect(byId.warranty_days?.barPct).toBe(33);
      expect(byId.warranty_days?.sampleDueDate).toBe("2027-01-27");

      // 45 / 180 -> 25%, 2026-11-28 + 45d = 2027-01-12
      expect(byId.policy_renewal_days?.barPct).toBe(25);
      expect(byId.policy_renewal_days?.sampleDueDate).toBe("2027-01-12");

      // 21 / 180 -> 12%, 2026-11-28 + 21d = 2026-12-19
      expect(byId.tax_installment_days?.barPct).toBe(12);
      expect(byId.tax_installment_days?.sampleDueDate).toBe("2026-12-19");

      // Strict UTC leap-day arithmetic check
      expect(addUtcCivilDays("2028-02-28", 1)).toBe("2028-02-29");
      expect(addUtcCivilDays("2028-02-28", 2)).toBe("2028-03-01");
    });

    it("enforces the 30-day minimum scale floor when all configured windows are small", () => {
      const preview = buildRemindersHorizonPreview(
        {
          document_expiry_days: 15,
          policy_renewal_days: 10,
          warranty_days: 5,
          promo_rate_days: 0,
          signup_bonus_days: 15,
          annual_fee_days: 6,
          tax_installment_days: 3,
          rate_lock_days: 12,
          manual_premium_days: 9,
        },
        "2026-11-28",
      );

      expect(preview.scaleMaxDays).toBe(MIN_HORIZON_SCALE_DAYS);
      const byId = Object.fromEntries(preview.rows.map((r) => [r.id, r]));
      expect(byId.document_expiry_days?.barPct).toBe(50);
      expect(byId.promo_rate_days?.barPct).toBe(0);
      expect(byId.promo_rate_days?.sampleDueDate).toBe("2026-11-28");
    });

    it("handles empty, negative, non-numeric, and oversized inputs cleanly without NaN", () => {
      const preview = buildRemindersHorizonPreview(
        {
          document_expiry_days: "",
          policy_renewal_days: "-5",
          warranty_days: "abc",
          warranty_miles: "-10",
          promo_rate_days: "12.5",
          signup_bonus_days: Number.NaN,
          annual_fee_days: 99999,
          tax_installment_days: "30",
          rate_lock_days: undefined,
          manual_premium_days: null,
        },
        "2026-02-30", // invalid calendar date must not throw
      );

      expect(preview.today).toBeNull();
      expect(preview.validCount).toBe(2);
      expect(preview.invalidCount).toBe(7);
      expect(preview.warrantyMilesValid).toBe(false);
      expect(preview.warrantyMiles).toBeNull();

      const byId = Object.fromEntries(preview.rows.map((r) => [r.id, r]));
      expect(byId.document_expiry_days?.valid).toBe(false);
      expect(byId.document_expiry_days?.barPct).toBe(0);
      expect(byId.policy_renewal_days?.valid).toBe(false);
      expect(byId.warranty_days?.valid).toBe(false);
      expect(byId.promo_rate_days?.valid).toBe(false);
      expect(byId.signup_bonus_days?.valid).toBe(false);

      // Oversized input clamped cleanly to MAX_PREVIEW_LEAD_DAYS
      expect(byId.annual_fee_days?.valid).toBe(true);
      expect(byId.annual_fee_days?.clamped).toBe(true);
      expect(byId.annual_fee_days?.days).toBe(MAX_PREVIEW_LEAD_DAYS);
      expect(byId.annual_fee_days?.barPct).toBe(100);
      expect(Number.isNaN(byId.annual_fee_days?.barPct)).toBe(false);
      expect(byId.tax_installment_days?.sampleDueDate).toBeNull();
    });
  });

  it("updates the horizon preview live as inputs change and restores canonical defaults on 1-click", async () => {
    const user = userEvent.setup();
    const customAgenda: AgendaSettingsDto = {
      ...DEFAULT_AGENDA_SETTINGS,
      tax_installment_days: 14,
      warranty_miles: 500,
      notifications_enabled: false,
      version: 1,
    };

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
    });
    vi.spyOn(backend.client, "getAgendaSettings").mockResolvedValue(customAgenda);
    const updateSpy = vi.spyOn(backend.client, "updateAgendaSettings");

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="reminders"
            onBack={vi.fn()}
            today="2026-11-28"
            agendaSettings={customAgenda}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const panel = await screen.findByTestId("settings-panel-reminders");
    const previewCard = within(panel).getByTestId("settings-reminders-preview-card");

    // Initial state reflects customAgenda (notifications paused, tax = 14d, miles = 500).
    expect(within(previewCard).getByTestId("settings-reminders-os-status")).toHaveTextContent(
      "OS notifications paused",
    );
    expect(within(previewCard).getByTestId("settings-reminders-coalesce-hint")).toHaveTextContent(
      /stale balances are never pushed/i,
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-days-tax_installment_days")).toHaveTextContent(
      "14d",
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-days-tax_installment_days").className).toContain(
      "mono-num",
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-date-tax_installment_days")).toHaveAttribute(
      "data-utc-date",
      "2026-12-12",
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-miles")).toHaveTextContent(
      "500",
    );

    // Edit tax_installment_days live from 14 -> 90 and verify live bar + UTC date update.
    const taxInput = within(panel).getByTestId("settings-rem-tax-days");
    await user.clear(taxInput);
    await user.type(taxInput, "90");

    expect(within(previewCard).getByTestId("settings-reminders-preview-days-tax_installment_days")).toHaveTextContent(
      "90d",
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-bar-tax_installment_days")).toHaveAttribute(
      "data-bar-pct",
      "50",
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-date-tax_installment_days")).toHaveAttribute(
      "data-utc-date",
      "2027-02-26",
    );

    // Toggle notifications checkbox -> OS status pill updates live.
    const notifCheckbox = within(panel).getByTestId("settings-rem-notifications");
    await user.click(notifCheckbox);
    expect(within(previewCard).getByTestId("settings-reminders-os-status")).toHaveTextContent(
      "OS notifications enabled",
    );

    // Clear an input to empty -> preview shows Invalid cleanly with 0% bar (no NaN).
    await user.clear(taxInput);
    expect(within(previewCard).getByTestId("settings-reminders-preview-days-tax_installment_days")).toHaveTextContent(
      "Invalid",
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-bar-tax_installment_days")).toHaveAttribute(
      "data-bar-pct",
      "0",
    );

    // 1-click "Restore recommended defaults" populates canonical defaults without auto-saving.
    const restoreBtn = within(previewCard).getByTestId("settings-reminders-restore-defaults-btn");
    expect(restoreBtn).not.toBeDisabled();
    await user.click(restoreBtn);

    expect(updateSpy).not.toHaveBeenCalled();
    expect(taxInput).toHaveValue(DEFAULT_AGENDA_SETTINGS.tax_installment_days);
    expect(within(panel).getByTestId("settings-rem-warranty-miles")).toHaveValue(
      DEFAULT_AGENDA_SETTINGS.warranty_miles,
    );
    expect(notifCheckbox).toBeChecked();
    expect(within(previewCard).getByTestId("settings-reminders-preview-days-tax_installment_days")).toHaveTextContent(
      "21d",
    );
    expect(within(previewCard).getByTestId("settings-reminders-preview-date-tax_installment_days")).toHaveAttribute(
      "data-utc-date",
      "2026-12-19",
    );
    expect(restoreBtn).toBeDisabled();

    // User can now review and click Save to persist canonical defaults.
    await user.click(within(panel).getByTestId("settings-reminders-save-btn"));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({
        expected_version: 1,
        document_expiry_days: DEFAULT_AGENDA_SETTINGS.document_expiry_days,
        policy_renewal_days: DEFAULT_AGENDA_SETTINGS.policy_renewal_days,
        warranty_days: DEFAULT_AGENDA_SETTINGS.warranty_days,
        warranty_miles: DEFAULT_AGENDA_SETTINGS.warranty_miles,
        promo_rate_days: DEFAULT_AGENDA_SETTINGS.promo_rate_days,
        signup_bonus_days: DEFAULT_AGENDA_SETTINGS.signup_bonus_days,
        annual_fee_days: DEFAULT_AGENDA_SETTINGS.annual_fee_days,
        tax_installment_days: DEFAULT_AGENDA_SETTINGS.tax_installment_days,
        rate_lock_days: DEFAULT_AGENDA_SETTINGS.rate_lock_days,
        manual_premium_days: DEFAULT_AGENDA_SETTINGS.manual_premium_days,
        notifications_enabled: DEFAULT_AGENDA_SETTINGS.notifications_enabled,
      });
    });
  });

  it("marks every reminder threshold with mono-num and shows one unsaved pill until save", async () => {
    const user = userEvent.setup();
    const customAgenda: AgendaSettingsDto = {
      ...DEFAULT_AGENDA_SETTINGS,
      document_expiry_days: 90,
      notifications_enabled: false,
      version: 1,
    };
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    vi.spyOn(backend.client, "getAgendaSettings").mockResolvedValue(customAgenda);
    const updateSpy = vi.spyOn(backend.client, "updateAgendaSettings");

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="reminders"
            onBack={vi.fn()}
            today="2026-11-28"
            agendaSettings={customAgenda}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const panel = await screen.findByTestId("settings-panel-reminders");
    for (const testId of REMINDER_THRESHOLD_IDS) {
      expect(within(panel).getByTestId(testId)).toHaveClass("mono-num");
    }
    expect(within(panel).queryByTestId("settings-reminders-unsaved-pill")).not.toBeInTheDocument();
    expect(within(panel).getAllByRole("button", { name: "Save" })).toHaveLength(1);

    const docInput = within(panel).getByTestId("settings-rem-doc-days");
    await user.clear(docInput);
    await user.type(docInput, "30");
    expect(within(panel).getByTestId("settings-reminders-unsaved-pill")).toHaveTextContent(
      "Unsaved changes",
    );
    expect(within(panel).getAllByRole("button", { name: "Save" })).toHaveLength(1);

    await user.click(within(panel).getByTestId("settings-rem-notifications"));
    expect(within(panel).getByTestId("settings-reminders-unsaved-pill")).toBeInTheDocument();

    await user.click(within(panel).getByTestId("settings-reminders-restore-defaults-btn"));
    expect(within(panel).getByTestId("settings-reminders-unsaved-pill")).toBeInTheDocument();
    expect(within(panel).getAllByTestId("settings-reminders-save-btn")).toHaveLength(1);

    await user.click(within(panel).getByTestId("settings-reminders-save-btn"));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(within(panel).queryByTestId("settings-reminders-unsaved-pill")).not.toBeInTheDocument();
    });
  });

  it("keeps the unsaved pill when reminder save fails", async () => {
    const user = userEvent.setup();
    const customAgenda: AgendaSettingsDto = {
      ...DEFAULT_AGENDA_SETTINGS,
      version: 1,
    };
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    vi.spyOn(backend.client, "getAgendaSettings").mockResolvedValue(customAgenda);
    vi.spyOn(backend.client, "updateAgendaSettings").mockRejectedValue(
      new IpcClientError("conflict"),
    );

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="reminders"
            onBack={vi.fn()}
            today="2026-11-28"
            agendaSettings={customAgenda}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const panel = await screen.findByTestId("settings-panel-reminders");
    const taxInput = within(panel).getByTestId("settings-rem-tax-days");
    await user.clear(taxInput);
    await user.type(taxInput, "12");
    expect(within(panel).getByTestId("settings-reminders-unsaved-pill")).toBeInTheDocument();

    await user.click(within(panel).getByTestId("settings-reminders-save-btn"));
    await waitFor(() => {
      expect(within(panel).getByTestId("settings-reminders-banner")).toBeInTheDocument();
    });
    expect(taxInput).toHaveValue(12);
    expect(within(panel).getByTestId("settings-reminders-unsaved-pill")).toBeInTheDocument();
    expect(within(panel).getAllByRole("button", { name: "Save" })).toHaveLength(1);
  });

  it("clears reminder dirty state when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const customAgenda: AgendaSettingsDto = {
      ...DEFAULT_AGENDA_SETTINGS,
      tax_installment_days: 14,
      version: 1,
    };
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    vi.spyOn(backend.client, "getAgendaSettings").mockResolvedValue(customAgenda);

    const renderReminders = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="reminders"
            onBack={vi.fn()}
            today="2026-11-28"
            agendaSettings={customAgenda}
            lockEpoch={lockEpoch}
          />
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderReminders(1));
    const panel = await screen.findByTestId("settings-panel-reminders");
    const taxInput = within(panel).getByTestId("settings-rem-tax-days");
    await user.clear(taxInput);
    await user.type(taxInput, "44");
    expect(within(panel).getByTestId("settings-reminders-unsaved-pill")).toBeInTheDocument();

    rerender(renderReminders(2));
    expect(screen.queryByTestId("settings-reminders-unsaved-pill")).not.toBeInTheDocument();
    expect(screen.getByTestId("settings-rem-tax-days")).toHaveValue(14);
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
  });
});
