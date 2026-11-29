// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { SetupWizard } from "@/components/SetupWizard";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { LoyaltyProgramDto, PersonDto, SignupBonusViewDto } from "@/ipc/types";
import { LoyaltySpreadsheet } from "@/components/spreadsheet";
import { summarizeActiveSignupBonus } from "@/components/spreadsheet/sheetActions";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("QoL: Quick Hide $0 toggle chip synced with show_zero_balances", () => {
  it("toggles show_zero_balances on RegisterGrid, persists via save_device_settings, shows exact hidden count, and never hides null (Unknown) balances", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-active-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "250000",
          converted_balance_minor: "250000",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-zero-gift-card",
          kind: "gift_card",
          bucket: "cash",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-zero-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-unknown-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Register screen
    await user.click(await screen.findByRole("button", { name: /^Register/i }));

    // Initially show_zero_balances is true: all 4 accounts are visible
    expect(await screen.findByText("qa-verify-active-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-zero-gift-card")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-zero-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const chip = screen.getByTestId("register-hide-zero-chip");
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(chip).not.toHaveClass("hide-zero-chip--active");
    expect(screen.queryByTestId("register-hide-zero-chip-count")).not.toBeInTheDocument();

    // Click Hide $0 -> hides the 2 known-"0" rows, keeps the active row AND null (Unknown) row
    await user.click(chip);

    await waitFor(() => {
      expect(chip).toHaveAttribute("aria-pressed", "true");
    });
    expect(chip).toHaveClass("hide-zero-chip--active");
    expect(chip).toHaveTextContent("Hide zero (2)");
    expect(screen.getByTestId("register-hide-zero-chip-count")).toHaveTextContent("(2)");

    expect(screen.getByText("qa-verify-active-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-zero-gift-card")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-zero-checking")).not.toBeInTheDocument();

    // Persisted via save_device_settings
    await waitFor(() => {
      const saveCalls = backend.calls.filter((c) => c.command === "save_device_settings");
      expect(saveCalls.length).toBeGreaterThan(0);
      const lastPayload = saveCalls[saveCalls.length - 1]?.args?.settings as
        | { show_zero_balances?: boolean }
        | undefined;
      expect(lastPayload?.show_zero_balances).toBe(false);
    });

    // Clicking again restores the zero-balance rows and persists show_zero_balances: true
    await user.click(chip);

    await waitFor(() => {
      expect(chip).toHaveAttribute("aria-pressed", "false");
    });
    expect(screen.getByText("qa-verify-zero-gift-card")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-zero-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();

    await waitFor(() => {
      const saveCalls = backend.calls.filter((c) => c.command === "save_device_settings");
      const lastPayload = saveCalls[saveCalls.length - 1]?.args?.settings as
        | { show_zero_balances?: boolean }
        | undefined;
      expect(lastPayload?.show_zero_balances).toBe(true);
    });
  });

  it("works cleanly on CardsCashExtrasScreen in both Boxes and Spreadsheet modes while preserving Unknown balances", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 10,
          name: "qa-verify-card-balance",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "45000",
          converted_balance_minor: "45000",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 11,
          name: "qa-verify-card-zero-a",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 12,
          name: "qa-verify-card-zero-b",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 13,
          name: "qa-verify-card-unknown",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Credit cards screen (default Boxes mode)
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));

    expect(await screen.findByTestId("card-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-12")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-13")).toBeInTheDocument();

    // Toggle Hide $0 ON in Boxes mode
    const cardsChip = screen.getByTestId("cards-hide-zero-chip");
    expect(cardsChip).toHaveAttribute("aria-pressed", "false");
    await user.click(cardsChip);

    await waitFor(() => {
      expect(cardsChip).toHaveAttribute("aria-pressed", "true");
    });
    expect(cardsChip).toHaveTextContent("Hide zero (2)");
    expect(screen.getByTestId("card-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-13")).toBeInTheDocument();
    expect(screen.queryByTestId("card-row-11")).not.toBeInTheDocument();
    expect(screen.queryByTestId("card-row-12")).not.toBeInTheDocument();

    // Switch to Spreadsheet mode -> chip stays active with count (2), zero cards stay hidden, unknown stays visible
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    expect(await screen.findByTestId("cards-spreadsheet-wrap")).toBeInTheDocument();

    const sheetChip = screen.getByTestId("cards-hide-zero-chip");
    expect(sheetChip).toHaveAttribute("aria-pressed", "true");
    expect(sheetChip).toHaveTextContent("Hide zero (2)");
    expect(screen.getByText("qa-verify-card-balance")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-card-unknown")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-card-zero-a")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-card-zero-b")).not.toBeInTheDocument();

    // Toggle Hide $0 OFF in Spreadsheet mode -> zero cards reappear
    await user.click(sheetChip);

    await waitFor(() => {
      expect(sheetChip).toHaveAttribute("aria-pressed", "false");
    });
    expect(screen.getByText("qa-verify-card-zero-a")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-card-zero-b")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-card-unknown")).toBeInTheDocument();
  });

  it("hides known zero loyalty points and non-USD balances while keeping unknown balances and real money amounts", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 21,
          name: "qa-verify-jpy-cash",
          kind: "checking",
          bucket: "cash",
          currency: "JPY",
          currency_scale: 0,
          balance_minor: "500",
          converted_balance_minor: "500",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 22,
          name: "qa-verify-jpy-zero",
          kind: "checking",
          bucket: "cash",
          currency: "JPY",
          currency_scale: 0,
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 23,
          name: "qa-verify-usd-zero",
          kind: "checking",
          bucket: "cash",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 24,
          name: "qa-verify-jpy-unknown",
          kind: "savings",
          bucket: "cash",
          currency: "JPY",
          currency_scale: 0,
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    const appView = render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));

    expect(await screen.findByText("qa-verify-jpy-cash")).toBeInTheDocument();
    expect(screen.getByTestId("balance-cell-21")).toHaveTextContent("¥500");
    expect(screen.getByTestId("balance-cell-23")).toHaveTextContent("$0.00");
    expect(screen.getByText("qa-verify-jpy-zero")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-jpy-unknown")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const chip = screen.getByTestId("register-hide-zero-chip");
    expect(chip).toHaveTextContent("Hide zero");
    expect(chip.textContent ?? "").not.toContain("$0");
    await user.click(chip);

    await waitFor(() => {
      expect(chip).toHaveAttribute("aria-pressed", "true");
    });
    expect(chip).toHaveTextContent("Hide zero (2)");
    expect(chip.textContent ?? "").not.toContain("$0");
    expect(screen.getByText("qa-verify-jpy-cash")).toBeInTheDocument();
    expect(screen.getByTestId("balance-cell-21")).toHaveTextContent("¥500");
    expect(screen.getByText("qa-verify-jpy-unknown")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-jpy-zero")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-usd-zero")).not.toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-23")).not.toBeInTheDocument();
    appView.unmount();

    const owner = {
      person_id: 1,
      preferred_name: "qa-verify-owner",
      color: "#2D7FF9",
      position: 0,
      share_weight: 1,
    };
    const programs: LoyaltyProgramDto[] = [
      {
        id: 1,
        name: "qa-verify-points-active",
        kind: "airline",
        unit: "points",
        balance: "2500",
        staleness: "fresh",
        version: 1,
        owner_ids: [1],
        owners: [owner],
        is_joint: false,
        linked_accounts: [],
      },
      {
        id: 2,
        name: "qa-verify-points-zero",
        kind: "hotel",
        unit: "points",
        balance: "0",
        staleness: "fresh",
        version: 1,
        owner_ids: [1],
        owners: [owner],
        is_joint: false,
        linked_accounts: [],
      },
      {
        id: 3,
        name: "qa-verify-points-unknown",
        kind: "other",
        unit: "miles",
        balance: null,
        staleness: "unknown",
        version: 1,
        owner_ids: [1],
        owners: [owner],
        is_joint: false,
        linked_accounts: [],
      },
    ];

    render(
      <I18nProvider>
        <LoyaltySpreadsheet
          client={{} as CaiShenClient}
          rows={programs}
          today="2026-11-28"
          showZeroBalances={false}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </I18nProvider>,
    );

    expect(screen.getByText("qa-verify-points-active")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-points-unknown")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-points-zero")).not.toBeInTheDocument();
    const pill = screen.getByTestId("spreadsheet-hide-zero-pill");
    expect(pill).toHaveTextContent("Hiding zero balances");
    expect(pill.textContent ?? "").not.toContain("$0");
    expect(pill).toHaveTextContent("(1)");
  });
});

function makeBonus(days: number): SignupBonusViewDto {
  return {
    id: 1,
    account_id: 7,
    account_name: "qa-verify-card",
    account_kind: "credit_card",
    account_currency: "THB",
    title: "qa-verify-bonus",
    status: "active",
    started_on: "2026-01-01",
    days_remaining: days,
    reward_kind: "points",
    version: 1,
    requirements: [],
    all_requirements_met: false,
  };
}

function DaysProbe() {
  const { t } = useI18n();
  return (
    <>
      <span data-testid="bonus-days-pos">
        {summarizeActiveSignupBonus(7, [makeBonus(12)], t).text}
      </span>
      <span data-testid="bonus-days-zero">
        {summarizeActiveSignupBonus(7, [makeBonus(0)], t).text}
      </span>
      <span data-testid="bonus-days-neg">
        {summarizeActiveSignupBonus(7, [makeBonus(-3)], t).text}
      </span>
    </>
  );
}

describe("QoL #099 localized compact days and loyalty unit", () => {
  it("formats signup-bonus days with the active locale for positive, zero, and negative values", () => {
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <DaysProbe />
      </I18nProvider>,
    );

    expect(screen.getByTestId("bonus-days-pos")).toHaveTextContent("qa-verify-bonus · 12d");
    expect(screen.getByTestId("bonus-days-zero")).toHaveTextContent("qa-verify-bonus · 0d");
    expect(screen.getByTestId("bonus-days-neg")).toHaveTextContent("qa-verify-bonus · -3d");

    rerender(
      <I18nProvider initialLocale="th">
        <DaysProbe />
      </I18nProvider>,
    );

    expect(screen.getByTestId("bonus-days-pos").textContent).toContain("12");
    expect(screen.getByTestId("bonus-days-pos").textContent).toContain("วัน");
    expect(screen.getByTestId("bonus-days-pos").textContent).not.toContain("12d");
    expect(screen.getByTestId("bonus-days-zero").textContent).toContain("วัน");
    expect(screen.getByTestId("bonus-days-zero").textContent).not.toContain("0d");
    expect(screen.getByTestId("bonus-days-neg").textContent).toMatch(/-3|−3/);
    expect(screen.getByTestId("bonus-days-neg").textContent).toContain("วัน");
    expect(screen.getByTestId("bonus-days-neg").textContent).not.toContain("-3d");
  });

  it("uses the Thai default loyalty unit until the user types a custom unit", async () => {
    const user = userEvent.setup();
    const person: PersonDto = {
      id: 1,
      legal_name: "qa-verify-owner",
      preferred_name: "qa-verify-owner",
      kind: "adult",
      color: "#2D7FF9",
      archived: false,
    };
    const created: LoyaltyProgramDto[] = [];
    const createLoyaltyProgram = vi.fn(async (req: { name: string; kind: string; unit: string }) => {
      const row: LoyaltyProgramDto = {
        id: created.length + 1,
        name: req.name,
        kind: req.kind,
        unit: req.unit,
        balance: null,
        staleness: "unknown",
        version: 1,
        owner_ids: [person.id],
        owners: [],
        is_joint: false,
        linked_accounts: [],
      };
      created.push(row);
      return row;
    });
    const client = {
      createLoyaltyProgram,
    } as unknown as CaiShenClient;

    const wizard = (locale: string) => (
      <I18nProvider initialLocale={locale}>
        <SetupWizard
          client={client}
          people={[person]}
          subtypes={[]}
          currencies={[{ code: "THB", scale: 2 }]}
          defaultCurrency="THB"
          today="2026-11-28"
          onEntityAdded={async () => {}}
          onFinish={() => {}}
          onLockedError={() => {}}
        />
      </I18nProvider>
    );

    const view = render(wizard("th"));
    const unitInput = () => document.getElementById("wiz-loy-unit") as HTMLInputElement;

    for (let step = 0; step < 3; step += 1) {
      await user.click(screen.getByTestId("wizard-next-btn"));
    }
    expect(await screen.findByTestId("wizard-loyalty-form")).toBeInTheDocument();
    expect(unitInput().value).toBe("คะแนน");

    view.rerender(wizard("en"));
    expect(unitInput().value).toBe("points");
    view.rerender(wizard("th"));
    expect(unitInput().value).toBe("คะแนน");

    const nameInput = () => document.getElementById("wiz-loy-name") as HTMLInputElement;
    await user.type(nameInput(), "qa-verify-loy-bad");
    await user.type(document.getElementById("wiz-loy-balance") as HTMLInputElement, "12.5");
    await user.click(screen.getByTestId("wizard-add-loyalty-btn"));
    expect(await screen.findByText("กรุณากรอกจำนวนเต็มที่ถูกต้อง")).toBeInTheDocument();
    expect(screen.queryByText("จำนวนเงินไม่ถูกต้อง คงค่าไว้ในช่องโดยยังไม่บันทึก")).not.toBeInTheDocument();
    expect(createLoyaltyProgram).not.toHaveBeenCalled();

    await user.clear(document.getElementById("wiz-loy-balance") as HTMLInputElement);
    await user.clear(nameInput());
    await user.type(nameInput(), "qa-verify-loy-default");
    await user.click(screen.getByTestId("wizard-add-loyalty-btn"));
    await waitFor(() => {
      expect(createLoyaltyProgram).toHaveBeenCalledTimes(1);
    });
    expect(createLoyaltyProgram.mock.calls[0]?.[0]).toMatchObject({ unit: "คะแนน" });

    await user.clear(unitInput());
    await user.type(unitInput(), "ไมล์");
    expect(unitInput().value).toBe("ไมล์");
    view.rerender(wizard("en"));
    expect(unitInput().value).toBe("ไมล์");
    view.rerender(wizard("th"));
    expect(unitInput().value).toBe("ไมล์");

    await user.clear(nameInput());
    await user.type(nameInput(), "qa-verify-loy-custom");
    await user.click(screen.getByTestId("wizard-add-loyalty-btn"));
    await waitFor(() => {
      expect(createLoyaltyProgram).toHaveBeenCalledTimes(2);
    });
    expect(createLoyaltyProgram.mock.calls[1]?.[0]).toMatchObject({ unit: "ไมล์" });
  });
});
