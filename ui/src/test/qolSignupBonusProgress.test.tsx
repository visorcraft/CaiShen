// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { SignupBonusPanel, computeSubMetrics } from "@/components/SignupBonusPanel";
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
    version: 1,
    requirements: [makeRequirement()],
    all_requirements_met: false,
    earliest_open_deadline: "2026-12-26",
    ...overrides,
  };
}

describe("Iteration 034: SignupBonusPanel visual spend progress, countdown & pace", () => {
  describe("computeSubMetrics (exact BigInt + strict UTC)", () => {
    it("computes exact progress %, remaining spend, and ceiling daily/weekly pace", () => {
      // $2,750 / $4,000 -> $1,250.00 left over 14 days
      // daily = ceil(125000 / 14) = 8929 ($89.29/day; 8929 * 14 = 125006 >= 125000)
      // weekly = ceil(125000 * 7 / 14) = 62500 ($625.00/wk)
      const bonus = makeBonus({
        deadline_on: "2026-12-10",
        effective_deadline_on: "2026-12-10",
        requirements: [
          makeRequirement({
            target_amount_minor: "400000",
            current_amount_minor: "275000",
            deadline_on: "2026-12-10",
            effective_deadline_on: "2026-12-10",
          }),
        ],
      });

      const metrics = computeSubMetrics(bonus, "2026-11-26");
      expect(metrics).not.toBeNull();
      expect(metrics!.targetMinor).toBe(400000n);
      expect(metrics!.currentMinor).toBe(275000n);
      expect(metrics!.remainingMinor).toBe(125000n);
      expect(metrics!.progressBps).toBe(6875n);
      expect(metrics!.progressPct).toBe(68);
      expect(metrics!.progressLabel).toBe("68.8%");
      expect(metrics!.daysRemaining).toBe(14);
      expect(metrics!.requiredDailyMinor).toBe(8929n);
      expect(metrics!.requiredWeeklyMinor).toBe(62500n);
      expect(metrics!.tone).toBe("aging");
      expect(metrics!.isComplete).toBe(false);
    });

    it("caps weekly pace at remaining spend when fewer than 7 days remain", () => {
      const bonus = makeBonus({
        deadline_on: "2026-11-29",
        effective_deadline_on: "2026-11-29",
        requirements: [
          makeRequirement({
            target_amount_minor: "100000",
            current_amount_minor: "90000",
          }),
        ],
      });

      const metrics = computeSubMetrics(bonus, "2026-11-26");
      expect(metrics).not.toBeNull();
      expect(metrics!.daysRemaining).toBe(3);
      expect(metrics!.remainingMinor).toBe(10000n);
      expect(metrics!.requiredDailyMinor).toBe(3334n);
      expect(metrics!.requiredWeeklyMinor).toBe(10000n);
      expect(metrics!.tone).toBe("aging");
    });

    it("handles target met (0n remaining), due today (0 days), and overdue (< 0 days)", () => {
      const metBonus = makeBonus({
        status: "met",
        all_requirements_met: true,
        requirements: [
          makeRequirement({
            target_amount_minor: "400000",
            current_amount_minor: "450000",
            satisfied: true,
          }),
        ],
      });
      const metMetrics = computeSubMetrics(metBonus, "2026-11-26");
      expect(metMetrics!.remainingMinor).toBe(0n);
      expect(metMetrics!.progressBps).toBe(10000n);
      expect(metMetrics!.progressPct).toBe(100);
      expect(metMetrics!.progressLabel).toBe("100%");
      expect(metMetrics!.isComplete).toBe(true);
      expect(metMetrics!.tone).toBe("fresh");
      expect(metMetrics!.requiredDailyMinor).toBeNull();
      expect(metMetrics!.requiredWeeklyMinor).toBeNull();

      const dueTodayBonus = makeBonus({
        deadline_on: "2026-11-26",
        effective_deadline_on: "2026-11-26",
      });
      const dueTodayMetrics = computeSubMetrics(dueTodayBonus, "2026-11-26");
      expect(dueTodayMetrics!.daysRemaining).toBe(0);
      expect(dueTodayMetrics!.tone).toBe("aging");
      expect(dueTodayMetrics!.requiredDailyMinor).toBeNull();
      expect(dueTodayMetrics!.requiredWeeklyMinor).toBeNull();

      const overdueBonus = makeBonus({
        deadline_on: "2026-11-23",
        effective_deadline_on: "2026-11-23",
      });
      const overdueMetrics = computeSubMetrics(overdueBonus, "2026-11-26");
      expect(overdueMetrics!.daysRemaining).toBe(-3);
      expect(overdueMetrics!.tone).toBe("stale");
      expect(overdueMetrics!.requiredDailyMinor).toBeNull();
      expect(overdueMetrics!.requiredWeeklyMinor).toBeNull();
    });

    it("returns null for count-only bonuses with no monetary target", () => {
      const countOnly = makeBonus({
        requirements: [
          makeRequirement({
            kind: "debit_transactions",
            target_amount_minor: null,
            current_amount_minor: "0",
            target_count: 20,
            current_count: 5,
          }),
        ],
      });
      expect(computeSubMetrics(countOnly, "2026-11-26")).toBeNull();
    });
  });

  describe("SignupBonusPanel UI rendering", () => {
    const account = makeQaRow({
      id: 2,
      name: "qa-verify-travel-card",
      kind: "credit_card",
      bucket: "liability",
      currency: "USD",
      currency_scale: 2,
    });

    it("renders progressbar, remaining spend, days-left pill, pace readout, overdue badge, and target-met state", () => {
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

      const activeBonus = makeBonus({
        id: 1,
        title: "QA Active Card SUB",
        deadline_on: "2026-12-10",
        effective_deadline_on: "2026-12-10",
        requirements: [
          makeRequirement({
            id: 101,
            bonus_id: 1,
            target_amount_minor: "400000",
            current_amount_minor: "275000",
          }),
        ],
      });

      const overdueBonus = makeBonus({
        id: 2,
        title: "QA Overdue Card SUB",
        deadline_on: "2026-11-23",
        effective_deadline_on: "2026-11-23",
        requirements: [
          makeRequirement({
            id: 102,
            bonus_id: 2,
            target_amount_minor: "300000",
            current_amount_minor: "100000",
          }),
        ],
      });

      const metBonus = makeBonus({
        id: 3,
        title: "QA Met Card SUB",
        status: "met",
        all_requirements_met: true,
        requirements: [
          makeRequirement({
            id: 103,
            bonus_id: 3,
            target_amount_minor: "200000",
            current_amount_minor: "200000",
            satisfied: true,
            progress_bps: 10000,
          }),
        ],
      });

      render(
        <I18nProvider initialLocale="en">
          <SignupBonusPanel
            client={backend.client}
            account={account}
            bonuses={[activeBonus, overdueBonus, metBonus]}
            today="2026-11-26"
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </I18nProvider>,
      );

      // Active bonus: 14d left -> aging tone, $1,250.00 left, $89.29/day · $625.00/wk
      const activeBar = screen.getByTestId("sub-progress-bar-1");
      expect(activeBar).toHaveAttribute("role", "progressbar");
      expect(activeBar).toHaveAttribute("aria-valuenow", "68");
      expect(activeBar).toHaveAttribute("aria-valuemin", "0");
      expect(activeBar).toHaveAttribute("aria-valuemax", "100");
      expect(activeBar).toHaveAttribute("data-tone", "aging");
      expect(screen.getByTestId("sub-progress-pct-1")).toHaveTextContent("68.8%");
      expect(screen.getByTestId("sub-remaining-1")).toHaveTextContent("$1,250.00 left");
      expect(screen.getByTestId("sub-deadline-pill-1")).toHaveTextContent("14d left");
      expect(screen.getByTestId("sub-pace-1")).toHaveTextContent("$89.29/day · $625.00/wk");

      // Overdue bonus: stale tone, Overdue by 3d, no pace readout
      const overdueBar = screen.getByTestId("sub-progress-bar-2");
      expect(overdueBar).toHaveAttribute("data-tone", "stale");
      expect(screen.getByTestId("sub-remaining-2")).toHaveTextContent("$2,000.00 left");
      expect(screen.getByTestId("sub-deadline-pill-2")).toHaveTextContent("Overdue by 3d");
      expect(screen.queryByTestId("sub-pace-2")).not.toBeInTheDocument();

      // Target-met bonus: fresh tone, 100%, Target met, no deadline pill or pace
      const metBar = screen.getByTestId("sub-progress-bar-3");
      expect(metBar).toHaveAttribute("aria-valuenow", "100");
      expect(metBar).toHaveAttribute("data-tone", "fresh");
      expect(screen.getByTestId("sub-remaining-3")).toHaveTextContent("Target met");
      expect(screen.queryByTestId("sub-deadline-pill-3")).not.toBeInTheDocument();
      expect(screen.queryByTestId("sub-pace-3")).not.toBeInTheDocument();
    });

    it("masks remaining spend & pace and hides proportional fill width and aria-valuenow when maskAmounts=true", () => {
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const activeBonus = makeBonus({
        id: 5,
        title: "QA Privacy SUB",
        deadline_on: "2026-12-26",
        effective_deadline_on: "2026-12-26",
        requirements: [
          makeRequirement({
            id: 105,
            bonus_id: 5,
            target_amount_minor: "400000",
            current_amount_minor: "250000",
          }),
        ],
      });

      render(
        <I18nProvider initialLocale="en">
          <SignupBonusPanel
            client={backend.client}
            account={account}
            bonuses={[activeBonus]}
            today="2026-11-26"
            maskAmounts
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </I18nProvider>,
      );

      const bar = screen.getByTestId("sub-progress-bar-5");
      expect(bar).toHaveAttribute("data-masked", "true");
      expect(bar).not.toHaveAttribute("aria-valuenow");
      const fill = bar.firstElementChild as HTMLElement | null;
      expect(fill).not.toBeNull();
      expect(fill!.className).toContain("sub-progress-fill--masked");
      expect(fill!.style.width).toBe("");

      expect(screen.getByTestId("sub-progress-pct-5").className).toContain("amount-masked");
      expect(screen.getByTestId("sub-remaining-5").className).toContain("amount-masked");
      expect(screen.getByTestId("sub-pace-5").className).toContain("amount-masked");
    });
  });
});
