// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { SignupBonusPanel } from "@/components/SignupBonusPanel";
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
    title: "QA Active SUB",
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

describe("Iteration 035: SignupBonusPanel status filter pills with live counts", () => {
  const account = makeQaRow({
    id: 2,
    name: "qa-verify-travel-card",
    kind: "credit_card",
    bucket: "liability",
    currency: "USD",
    currency_scale: 2,
  });

  it("hides the filter bar when an account has no bonuses", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(
      <I18nProvider initialLocale="en">
        <SignupBonusPanel
          client={backend.client}
          account={account}
          bonuses={[]}
          today="2026-11-26"
          onDataUpdated={vi.fn(async () => {})}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("sub-status-filter")).not.toBeInTheDocument();
  });

  it("shows live counts for All, Active, and Completed and filters bonuses accurately", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const activeBonus = makeBonus({
      id: 1,
      title: "QA Active Welcome",
      status: "active",
      requirements: [makeRequirement({ id: 101, bonus_id: 1 })],
    });
    const metBonus = makeBonus({
      id: 2,
      title: "QA Met Bonus",
      status: "met",
      all_requirements_met: true,
      requirements: [makeRequirement({ id: 102, bonus_id: 2, satisfied: true, progress_bps: 10000 })],
    });
    const postedBonus = makeBonus({
      id: 3,
      title: "QA Posted Bonus",
      status: "posted",
      all_requirements_met: true,
      requirements: [makeRequirement({ id: 103, bonus_id: 3, satisfied: true, progress_bps: 10000 })],
    });
    const expiredBonus = makeBonus({
      id: 4,
      title: "QA Expired Bonus",
      status: "expired",
      requirements: [makeRequirement({ id: 104, bonus_id: 4 })],
    });

    render(
      <I18nProvider initialLocale="en">
        <SignupBonusPanel
          client={backend.client}
          account={account}
          bonuses={[activeBonus, metBonus, postedBonus, expiredBonus]}
          today="2026-11-26"
          onDataUpdated={vi.fn(async () => {})}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    const filterBar = screen.getByTestId("sub-status-filter");
    expect(filterBar).toHaveAttribute("role", "group");

    const allBtn = within(filterBar).getByTestId("sub-filter-all");
    const activeBtn = within(filterBar).getByTestId("sub-filter-active");
    const completedBtn = within(filterBar).getByTestId("sub-filter-completed");

    // Live counts and default All selection
    expect(allBtn).toHaveTextContent("All (4)");
    expect(activeBtn).toHaveTextContent("Active (1)");
    expect(completedBtn).toHaveTextContent("Completed (3)");
    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(activeBtn).toHaveAttribute("aria-pressed", "false");
    expect(completedBtn).toHaveAttribute("aria-pressed", "false");

    expect(screen.getByTestId("sub-bonus-card-1")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-2")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-3")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-4")).toBeInTheDocument();

    // Filter to Active -> only bonus 1 visible
    await user.click(activeBtn);
    expect(activeBtn).toHaveAttribute("aria-pressed", "true");
    expect(allBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("sub-bonus-card-1")).toBeInTheDocument();
    expect(screen.queryByTestId("sub-bonus-card-2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sub-bonus-card-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sub-bonus-card-4")).not.toBeInTheDocument();

    // Filter to Completed -> bonuses 2, 3, 4 visible
    await user.click(completedBtn);
    expect(completedBtn).toHaveAttribute("aria-pressed", "true");
    expect(activeBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("sub-bonus-card-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-2")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-3")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-4")).toBeInTheDocument();

    // Restore All -> all 4 bonuses visible
    await user.click(allBtn);
    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("sub-bonus-card-1")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-2")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-3")).toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-4")).toBeInTheDocument();
  });

  it("shows empty-filter state for an empty bucket and resets to All on 1-click Show all", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    const onlyActive = makeBonus({
      id: 1,
      title: "QA Only Active",
      status: "active",
    });

    render(
      <I18nProvider initialLocale="en">
        <SignupBonusPanel
          client={backend.client}
          account={account}
          bonuses={[onlyActive]}
          today="2026-11-26"
          onDataUpdated={vi.fn(async () => {})}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("sub-filter-completed")).toHaveTextContent("Completed (0)");
    await user.click(screen.getByTestId("sub-filter-completed"));

    expect(screen.queryByTestId("sub-bonus-card-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("sub-filter-empty")).toBeInTheDocument();

    await user.click(screen.getByTestId("sub-filter-reset-btn"));
    expect(screen.getByTestId("sub-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("sub-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("sub-bonus-card-1")).toBeInTheDocument();
  });

  it("automatically switches back to All when creating a new active bonus while filtered to Completed", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    await backend.client.createSignupBonus({
      account_id: 2,
      title: "QA Historical Posted SUB",
      status: "posted",
      started_on: "2026-01-01",
      window_days: 90,
      reward_kind: "cash",
      reward_cash_minor: "30000",
      reward_currency: "USD",
      requirements: [],
    });

    function Harness() {
      const [bonuses, setBonuses] = useState<SignupBonusViewDto[]>(() => []);
      const [loaded, setLoaded] = useState(false);

      const refresh = async () => {
        const list = await backend.client.listSignupBonuses(2);
        setBonuses(list);
        setLoaded(true);
      };

      if (!loaded) {
        void refresh();
      }

      return (
        <I18nProvider initialLocale="en">
          <SignupBonusPanel
            client={backend.client}
            account={account}
            bonuses={bonuses}
            today="2026-11-26"
            onDataUpdated={refresh}
            onLockedError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);
    await screen.findByTestId("sub-bonus-card-1");

    // Switch to Completed filter
    await user.click(screen.getByTestId("sub-filter-completed"));
    expect(screen.getByTestId("sub-filter-completed")).toHaveAttribute("aria-pressed", "true");

    // Add a new active sign-up bonus
    await user.click(screen.getByTestId("sub-add-btn-2"));
    const modal = await screen.findByTestId("sub-modal-2");
    const titleInput = within(modal).getByLabelText("Bonus title");
    await user.clear(titleInput);
    await user.type(titleInput, "QA Brand New Active SUB");
    await user.click(within(modal).getByTestId("sub-modal-submit-btn"));

    await waitFor(() => {
      expect(screen.queryByTestId("sub-modal-2")).not.toBeInTheDocument();
      expect(screen.getByTestId("sub-filter-all")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("sub-bonus-card-2")).toHaveTextContent("QA Brand New Active SUB");
    });
  });
});
