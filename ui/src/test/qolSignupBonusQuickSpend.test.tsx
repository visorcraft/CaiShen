// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import {
  I64_MAX_MINOR,
  SignupBonusPanel,
  computeAddedSpendMinor,
  majorPresetToMinor,
} from "@/components/SignupBonusPanel";
import type { SignupBonusRequirementViewDto, SignupBonusViewDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeRequirement(
  overrides: Partial<SignupBonusRequirementViewDto> = {},
): SignupBonusRequirementViewDto {
  return {
    id: 10,
    bonus_id: 1,
    sort_order: 0,
    kind: "spend",
    label: "Minimum spend",
    target_amount_minor: "400000",
    current_amount_minor: "250000",
    currency_code: "USD",
    target_count: null,
    current_count: 0,
    unit_label: null,
    window_days: 90,
    deadline_on: "2026-12-26",
    effective_deadline_on: "2026-12-26",
    days_remaining: 30,
    progress_bps: 6250,
    completed: false,
    satisfied: false,
    notes: null,
    ...overrides,
  };
}

function makeBonus(overrides: Partial<SignupBonusViewDto> = {}): SignupBonusViewDto {
  return {
    id: 1,
    account_id: 2,
    account_name: "qa-verify-travel-card",
    account_kind: "credit_card",
    account_currency: "USD",
    title: "QA Reserve 75k",
    status: "active",
    started_on: "2026-09-27",
    window_days: 90,
    deadline_on: "2026-12-26",
    effective_deadline_on: "2026-12-26",
    days_remaining: 30,
    reward_kind: "points",
    reward_cash_minor: null,
    reward_currency: null,
    reward_points: "75000",
    reward_unit: "points",
    reward_text: null,
    received_on: null,
    notes: null,
    version: 3,
    requirements: [makeRequirement()],
    all_requirements_met: false,
    earliest_open_deadline: "2026-12-26",
    ...overrides,
  };
}

describe("Iteration 139: SignupBonusPanel quick additive spend & collapsible form ergonomics", () => {
  describe("computeAddedSpendMinor & majorPresetToMinor (exact BigInt)", () => {
    it("adds positive deltas onto null, undefined, blank, and large > MAX_SAFE_INTEGER values", () => {
      expect(computeAddedSpendMinor(null, 5000n)).toBe(5000n);
      expect(computeAddedSpendMinor(undefined, 10000n)).toBe(10000n);
      expect(computeAddedSpendMinor("   ", 50000n)).toBe(50000n);
      expect(computeAddedSpendMinor("250000", 5000n)).toBe(255000n);

      // Strictly above Number.MAX_SAFE_INTEGER (9007199254740991)
      expect(computeAddedSpendMinor("900719925474099300", 12345n)).toBe(900719925474111645n);

      // Exact boundary at i64::MAX succeeds
      expect(computeAddedSpendMinor("9223372036854775800", 7n)).toBe(I64_MAX_MINOR);
    });

    it("guards against i64::MAX overflow, non-positive deltas, and malformed bases", () => {
      expect(computeAddedSpendMinor("9223372036854775807", 1n)).toBeNull();
      expect(computeAddedSpendMinor("9223372036854775800", 8n)).toBeNull();
      expect(computeAddedSpendMinor("0", I64_MAX_MINOR + 1n)).toBeNull();

      // Zero and negative deltas rejected
      expect(computeAddedSpendMinor("250000", 0n)).toBeNull();
      expect(computeAddedSpendMinor("250000", -5000n)).toBeNull();

      // Invalid or negative bases rejected
      expect(computeAddedSpendMinor("-100", 500n)).toBeNull();
      expect(computeAddedSpendMinor("not-a-number", 500n)).toBeNull();
      expect(computeAddedSpendMinor("12.34", 500n)).toBeNull();
    });

    it("converts major presets cleanly across 0-decimal and 2-decimal currency scales", () => {
      expect(majorPresetToMinor(50n, 2)).toBe(5000n);
      expect(majorPresetToMinor(100n, 2)).toBe(10000n);
      expect(majorPresetToMinor(500n, 2)).toBe(50000n);
      expect(majorPresetToMinor(50n, 0)).toBe(50n);
      expect(majorPresetToMinor(100n, 3)).toBe(100000n);
    });
  });

  describe("SignupBonusPanel quick-spend & collapsible Add/Edit ergonomics", () => {
    const account = makeQaRow({
      id: 2,
      name: "qa-verify-travel-card",
      kind: "credit_card",
      bucket: "liability",
      currency: "USD",
      currency_scale: 2,
    });

    it("applies +$50 preset and custom additive spend via exact BigInt math, emits toast, and refreshes", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const onDataUpdated = vi.fn(async () => {});
      const onBanner = vi.fn();

      const updateProgressSpy = vi
        .spyOn(backend.client, "updateSignupBonusRequirementProgress")
        .mockResolvedValue(makeBonus());

      const activeBonus = makeBonus({
        id: 1,
        requirements: [
          makeRequirement({
            id: 10,
            current_amount_minor: "250000",
            target_amount_minor: "400000",
          }),
        ],
      });

      render(
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <SignupBonusPanel
              client={backend.client}
              account={account}
              bonuses={[activeBonus]}
              today="2026-11-26"
              onDataUpdated={onDataUpdated}
              onLockedError={vi.fn()}
              onBanner={onBanner}
            />
          </ToastProvider>
        </I18nProvider>,
      );

      // 1. Click +$50.00 preset -> 250000 + 5000 = 255000
      const preset50 = screen.getByTestId("sub-quick-spend-preset-10-50");
      expect(preset50).toHaveTextContent("+$50.00");
      await user.click(preset50);

      await waitFor(() => {
        expect(updateProgressSpy).toHaveBeenCalledWith(10, {
          current_amount_minor: "255000",
        });
      });
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Added $50.00 (total $2,550.00).")).toBeInTheDocument();

      // 2. Custom additive expression ("12.50 + 27.50" = $40.00 -> 250000 + 4000 = 254000)
      const customInput = screen.getByTestId("sub-quick-spend-input-10");
      await user.type(customInput, "12.50 + 27.50");
      await user.click(screen.getByTestId("sub-quick-spend-add-10"));

      await waitFor(() => {
        expect(updateProgressSpy).toHaveBeenCalledWith(10, {
          current_amount_minor: "254000",
        });
      });
      expect(onDataUpdated).toHaveBeenCalledTimes(2);
      expect(customInput).toHaveValue("");

      // 3. Rejects non-positive custom spend with inline validation error (zero IPC call)
      await user.type(customInput, "-25");
      await user.click(screen.getByTestId("sub-quick-spend-add-10"));
      expect(screen.getByTestId("sub-quick-spend-error-10")).toHaveTextContent(
        "Enter a positive amount to add.",
      );
      expect(updateProgressSpy).toHaveBeenCalledTimes(2);
    });

    it("hides quick-spend controls on non-active bonuses", () => {
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const postedBonus = makeBonus({
        id: 2,
        status: "posted",
        all_requirements_met: true,
        requirements: [
          makeRequirement({
            id: 20,
            bonus_id: 2,
            current_amount_minor: "400000",
            target_amount_minor: "400000",
            satisfied: true,
          }),
        ],
      });

      render(
        <I18nProvider initialLocale="en">
          <SignupBonusPanel
            client={backend.client}
            account={account}
            bonuses={[postedBonus]}
            today="2026-11-26"
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </I18nProvider>,
      );

      expect(screen.queryByTestId("sub-quick-spend-20")).not.toBeInTheDocument();
    });

    it("toggles collapsible Add form with aria-expanded, autofocuses title, collapses on Escape, and resets on lockEpoch", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const activeBonus = makeBonus({ id: 1, requirements: [makeRequirement({ id: 10 })] });

      const renderPanel = (lockEpoch: number) => (
        <I18nProvider initialLocale="en">
          <SignupBonusPanel
            client={backend.client}
            account={account}
            bonuses={[activeBonus]}
            today="2026-11-26"
            lockEpoch={lockEpoch}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </I18nProvider>
      );

      const { rerender } = render(renderPanel(1));
      const toggleBtn = screen.getByTestId("sub-add-btn-2");
      expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
      expect(toggleBtn).toHaveTextContent("Add sign-up bonus");

      // Expand form -> aria-expanded=true, button switches to Hide form, title input autofocused
      await user.click(toggleBtn);
      const modal = await screen.findByTestId("sub-modal-2");
      expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
      expect(toggleBtn).toHaveTextContent("Hide form");
      expect(within(modal).getByLabelText("Bonus title")).toHaveFocus();

      // Escape collapses the form
      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("sub-modal-2")).not.toBeInTheDocument();
      expect(toggleBtn).toHaveAttribute("aria-expanded", "false");

      // Re-open form + type custom spend draft, then increment lockEpoch -> both collapse & clear
      await user.type(screen.getByTestId("sub-quick-spend-input-10"), "75");
      expect(screen.getByTestId("sub-quick-spend-input-10")).toHaveValue("75");
      await user.click(toggleBtn);
      expect(screen.getByTestId("sub-modal-2")).toBeInTheDocument();

      rerender(renderPanel(2));
      expect(screen.queryByTestId("sub-modal-2")).not.toBeInTheDocument();
      expect(screen.getByTestId("sub-add-btn-2")).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByTestId("sub-quick-spend-input-10")).toHaveValue("");
    });

    it("honors maskAmounts parity on requirement amount inputs and quick-spend confirmation toasts", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      vi.spyOn(backend.client, "updateSignupBonusRequirementProgress").mockResolvedValue(
        makeBonus(),
      );

      const activeBonus = makeBonus({
        id: 1,
        requirements: [
          makeRequirement({
            id: 10,
            current_amount_minor: "250000",
            target_amount_minor: "400000",
          }),
        ],
      });

      render(
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <SignupBonusPanel
              client={backend.client}
              account={account}
              bonuses={[activeBonus]}
              today="2026-11-26"
              maskAmounts
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </I18nProvider>,
      );

      expect(screen.getByTestId("sub-req-amount-input-10").className).toContain("amount-masked");
      expect(screen.getByTestId("sub-req-amount-summary-10").className).toContain("amount-masked");

      // Quick-add spend while masked emits redacted confirmation toast without leaking $2,550.00
      await user.click(screen.getByTestId("sub-quick-spend-preset-10-50"));
      await waitFor(() => {
        expect(screen.getByText("Added spend to sign-up bonus.")).toBeInTheDocument();
      });
      expect(screen.queryByText(/2,550\.00/)).not.toBeInTheDocument();
    });
  });
});
