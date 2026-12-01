// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { RegisterGrid } from "@/components/RegisterGrid";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { CustomColumnValueDto, FooterDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Global Topbar Privacy Mask Toggle", () => {
  it("toggles mask_amounts via topbar button and Ctrl+Shift+M, updates amount-masked on balances, ignores plain M in inputs, and persists via save_device_settings", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "QA Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "123456",
          staleness: "stale",
        }),
      ],
    });

    const { container } = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    await screen.findByText("QA Checking");

    const toggleBtn = screen.getByTestId("topbar-mask-amounts-btn");
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    expect(toggleBtn).toHaveAttribute("aria-label", "Enable privacy mode (Ctrl+Shift+M)");
    expect(toggleBtn).toHaveAttribute("title", "Enable privacy mode (Ctrl+Shift+M)");
    expect(toggleBtn).not.toHaveClass("utility-icon-btn--active");
    expect(container.querySelectorAll(".amount-masked").length).toBe(0);

    // 1. Clicking topbar button masks amounts and persists save_device_settings.
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
      expect(toggleBtn).toHaveAttribute("aria-label", "Disable privacy mode (Ctrl+Shift+M)");
      expect(toggleBtn).toHaveAttribute("title", "Disable privacy mode (Ctrl+Shift+M)");
      expect(toggleBtn).toHaveClass("utility-icon-btn--active");
      expect(document.documentElement.dataset.maskAmounts).toBe("true");
      expect(container.querySelectorAll(".amount-masked").length).toBeGreaterThan(0);
    });

    const saveCallsAfterEnable = backend.calls.filter(
      (call) => call.command === "save_device_settings",
    );
    expect(saveCallsAfterEnable.length).toBeGreaterThan(0);
    const lastEnableArgs = saveCallsAfterEnable[saveCallsAfterEnable.length - 1]
      ?.args as { settings?: { mask_amounts?: boolean } } | undefined;
    expect(lastEnableArgs?.settings?.mask_amounts).toBe(true);

    // 2. Typing plain 'm' or 'M' in an input must NOT toggle privacy masking.
    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "m" });
    fireEvent.keyDown(searchInput, { key: "M", shiftKey: true });
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    searchInput.blur();

    // 3. Pressing Ctrl+Shift+M toggles masking back off and persists.
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });

    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
      expect(toggleBtn).toHaveAttribute("aria-label", "Enable privacy mode (Ctrl+Shift+M)");
      expect(toggleBtn).not.toHaveClass("utility-icon-btn--active");
      expect(document.documentElement.dataset.maskAmounts).toBe("false");
      expect(container.querySelectorAll(".amount-masked").length).toBe(0);
    });

    const saveCallsAfterDisable = backend.calls.filter(
      (call) => call.command === "save_device_settings",
    );
    const lastDisableArgs = saveCallsAfterDisable[saveCallsAfterDisable.length - 1]
      ?.args as { settings?: { mask_amounts?: boolean } } | undefined;
    expect(lastDisableArgs?.settings?.mask_amounts).toBe(false);

    // 4. Cmd+Shift+M also toggles masking on.
    fireEvent.keyDown(window, { key: "M", metaKey: true, shiftKey: true });
    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
      expect(container.querySelectorAll(".amount-masked").length).toBeGreaterThan(0);
    });
  });

  it("toggles privacy mask from the page right-click context menu and hides the topbar toggle while locked", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "QA Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          staleness: "stale",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Toggle on via page right-click context menu.
    fireEvent.contextMenu(document.body, { clientX: 120, clientY: 120 });
    const menu = await screen.findByRole("menu");
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Enable privacy mode" }),
    );

    await waitFor(() => {
      expect(screen.getByTestId("topbar-mask-amounts-btn")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    // Lock the book via Ctrl+Shift+L: topbar privacy mask button is not rendered while locked.
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
      expect(screen.queryByTestId("topbar-mask-amounts-btn")).not.toBeInTheDocument();
    });
  });
});

describe("Account screen privacy mask", () => {
  function expectLedgerFooterMasked(root: HTMLElement, masked: boolean) {
    const footer = within(root).getByTestId("ledger-footer");
    const visible = within(footer).getByTestId("footer-visible-total");
    const snapshot = within(footer).getByTestId("snapshot-total");
    if (masked) {
      expect(visible.querySelector(".metric-value")).toHaveClass("amount-masked");
      expect(snapshot.matches(".amount-masked") || snapshot.querySelector(".amount-masked") !== null).toBe(true);
    } else {
      expect(footer.querySelectorAll(".amount-masked")).toHaveLength(0);
    }
  }

  function expectSignupCashMasked(
    row: HTMLElement,
    bonusId: number,
    reqId: number,
    masked: boolean,
  ) {
    const reward = within(row).getByTestId(`sub-bonus-reward-${bonusId}`);
    const spend = within(row).getByTestId(`sub-req-amount-summary-${reqId}`);
    const remaining = within(row).getByTestId(`sub-remaining-${bonusId}`);
    const deadline = within(row).getByTestId(`sub-bonus-deadline-${bonusId}`);
    expect(deadline).toHaveTextContent("Deadline");
    expect(deadline).not.toHaveClass("amount-masked");
    if (masked) {
      expect(reward).toHaveClass("amount-masked");
      expect(reward).toHaveTextContent("••••");
      expect(spend).toHaveClass("amount-masked");
      expect(spend).toHaveTextContent("••••");
      expect(remaining).toHaveClass("amount-masked");
    } else {
      expect(reward).toHaveTextContent("$");
      expect(spend).toHaveTextContent("$");
      expect(reward).not.toHaveClass("amount-masked");
      expect(spend).not.toHaveClass("amount-masked");
      expect(remaining).not.toHaveClass("amount-masked");
    }
  }

  async function openScreen(name: RegExp, testId: string) {
    fireEvent.click(screen.getByRole("button", { name }));
    return screen.findByTestId(testId);
  }

  it("masks account footers, card bonus amounts, signup cash, and education funding, then clears them when privacy mask is turned off", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { mask_amounts: true },
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "25000",
          converted_balance_minor: "25000",
          credit_limit_minor: "500000",
          annual_fee_minor: "9500",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "180000",
          converted_balance_minor: "180000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-brokerage",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "640000",
          converted_balance_minor: "640000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "900000",
          converted_balance_minor: "900000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 5,
          name: "qa-verify-529",
          kind: "education",
          subtype: "529",
          bucket: "retirement",
          balance_minor: "320000",
          converted_balance_minor: "320000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
      ],
    });

    await backend.client.setCardExtras({
      account_id: 1,
      network: "qa-verify-network",
      signup_bonus_status: "in_progress",
      signup_bonus_spend_required_minor: "20000",
      signup_bonus_spend_so_far_minor: "5000",
      signup_bonus_deadline: "2026-12-10",
      signup_bonus_reward_text: "qa-verify-reward",
    });
    await backend.client.setCardRewardRules({
      account_id: 1,
      rules: [
        {
          category: "qa-verify-food",
          rate_bps: 250,
          cap_amount_minor: "10000",
          ends_on: "2026-12-31",
        },
        { category: "qa-verify-travel", rate_bps: 100 },
      ],
    });

    const bonusAccounts = [
      { accountId: 3, title: "qa-verify-invest-bonus" },
      { accountId: 4, title: "qa-verify-retire-bonus" },
      { accountId: 5, title: "qa-verify-edu-bonus" },
    ];
    for (const bonus of bonusAccounts) {
      await backend.client.createSignupBonus({
        account_id: bonus.accountId,
        title: bonus.title,
        status: "active",
        started_on: "2026-11-01",
        deadline_on: "2026-12-31",
        reward_kind: "cash",
        reward_cash_minor: "15000",
        reward_currency: "USD",
        requirements: [
          {
            kind: "spend",
            label: "qa-verify-spend",
            target_amount_minor: "400000",
            current_amount_minor: "100000",
            currency_code: "USD",
          },
        ],
      });
    }

    await backend.client.createEducationCourse({
      person_id: 1,
      course_name: "qa-verify-completed-course",
      status: "completed",
      credits_bps: 30000,
      grade_or_term: "qa-verify-term",
    });
    await backend.client.createEducationCourse({
      person_id: 1,
      course_name: "qa-verify-active-course",
      status: "in_progress",
      credits_bps: 10000,
    });
    await backend.client.createEducationCourse({
      person_id: 1,
      course_name: "qa-verify-planned-course",
      status: "planned",
    });
    await backend.client.createEducationFunding({
      person_id: 1,
      recorded_on: "2026-11-01",
      kind: "scholarship",
      title: "qa-verify-scholarship",
      amount_minor: "250000",
      currency_code: "USD",
    });
    await backend.client.createEducationFunding({
      person_id: 1,
      recorded_on: "2026-11-02",
      kind: "withdrawal_529",
      title: "qa-verify-529-withdrawal",
      amount_minor: "80000",
      currency_code: "USD",
    });
    await backend.client.createEducationFunding({
      person_id: 1,
      recorded_on: "2026-11-03",
      kind: "out_of_pocket",
      title: "qa-verify-out-of-pocket",
      amount_minor: "45000",
      currency_code: "USD",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const toggleBtn = screen.getByTestId("topbar-mask-amounts-btn");
    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    });

    const assertSurfaces = async (masked: boolean) => {
      const cards = await openScreen(/^Credit cards/i, "credit-cards-screen");
      expectLedgerFooterMasked(cards, masked);
      const banner = within(cards).getByTestId("card-bonus-urgent-banner-1");
      const progress = within(banner).getByTestId("card-bonus-urgent-progress-1");
      const summary = within(cards).getByTestId("card-rewards-summary-1");
      const cap = within(summary).getByTestId("card-reward-cap-1-0");
      const deadlineLabel = Array.from(banner.querySelectorAll("span")).find((el) =>
        (el.textContent ?? "").includes("Deadline"),
      );
      expect(deadlineLabel).toBeInstanceOf(HTMLElement);
      expect(deadlineLabel).not.toHaveClass("amount-masked");
      expect(within(cards).getByTestId("card-bonus-urgent-1")).not.toHaveClass("amount-masked");
      expect(summary.textContent ?? "").toMatch(/qa-verify-food: 2\.5%/);
      expect(summary.textContent ?? "").toMatch(/qa-verify-travel: 1%/);
      if (masked) {
        expect(progress).toHaveClass("amount-masked");
        expect(progress).toHaveTextContent("••••");
        expect(banner.textContent ?? "").not.toContain("qa-verify-reward");
        expect(banner.querySelectorAll(".amount-masked")).toHaveLength(2);
        expect(cap).toHaveClass("amount-masked");
        expect(cap).toHaveTextContent("••••");
        expect(summary.querySelectorAll(".amount-masked")).toHaveLength(1);
      } else {
        expect(progress).not.toHaveClass("amount-masked");
        expect(progress).toHaveTextContent("$50.00");
        expect(banner.textContent ?? "").toContain("qa-verify-reward");
        expect(banner.querySelectorAll(".amount-masked")).toHaveLength(0);
        expect(cap).not.toHaveClass("amount-masked");
        expect(cap).toHaveTextContent("$100.00");
        expect(summary.querySelectorAll(".amount-masked")).toHaveLength(0);
      }

      const bank = await openScreen(/^Bank accounts/i, "bank-accounts-screen");
      await within(bank).findByTestId("cash-row-2");
      expectLedgerFooterMasked(bank, masked);

      const investments = await openScreen(/^Investments/i, "investments-screen");
      const invRow = await within(investments).findByTestId("inv-row-3");
      expectLedgerFooterMasked(investments, masked);
      expectSignupCashMasked(invRow, 1, 1, masked);

      const retirement = await openScreen(/^Retirement/i, "retirement-screen");
      const retRow = await within(retirement).findByTestId("ret-row-4");
      expectLedgerFooterMasked(retirement, masked);
      expectSignupCashMasked(retRow, 2, 2, masked);

      const education = await openScreen(/^Education/i, "education-screen");
      const eduRow = await within(education).findByTestId("edu-acct-row-5");
      expectLedgerFooterMasked(education, masked);
      expectSignupCashMasked(eduRow, 3, 3, masked);

      fireEvent.click(within(education).getByTestId("edu-tab-school"));
      await within(education).findByTestId("edu-funding-row-1");
      const schoolFooter = within(education).queryByTestId("ledger-footer");
      if (schoolFooter) {
        expectLedgerFooterMasked(education, masked);
      }

      for (const id of ["edu-metric-completed", "edu-metric-in-progress", "edu-metric-planned"]) {
        const metric = within(education).getByTestId(id);
        expect(metric).not.toHaveClass("amount-masked");
        expect(metric.textContent ?? "").toMatch(/[1-9]/);
      }
      for (const id of ["edu-metric-scholarships", "edu-metric-529", "edu-metric-out-of-pocket"]) {
        const metric = within(education).getByTestId(id);
        if (masked) {
          expect(metric).toHaveClass("amount-masked");
          expect(metric).toHaveTextContent("••••");
        } else {
          expect(metric).not.toHaveClass("amount-masked");
          expect(metric.textContent ?? "").toMatch(/\$/);
        }
      }
      for (const courseId of [1, 2, 3]) {
        const course = within(education).getByTestId(`edu-course-row-${courseId}`);
        expect(course.querySelectorAll(".amount-masked")).toHaveLength(0);
      }
      expect(within(education).getByTestId("edu-course-credits-1")).not.toHaveClass("amount-masked");
      expect(within(education).getByTestId("edu-course-credits-1")).toHaveTextContent("Credits");
      for (const fundingId of [1, 2, 3]) {
        const funding = within(education).getByTestId(`edu-funding-row-${fundingId}`);
        expect(funding.querySelector("strong")).not.toHaveClass("amount-masked");
        if (masked) {
          expect(funding.querySelectorAll(".amount-masked")).toHaveLength(1);
          expect(funding.querySelector(".amount-masked")).toHaveTextContent("••••");
        } else {
          expect(funding.querySelectorAll(".amount-masked")).toHaveLength(0);
        }
      }
    };

    await assertSurfaces(true);

    fireEvent.click(toggleBtn);
    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
      expect(document.documentElement.dataset.maskAmounts).toBe("false");
    });

    await assertSurfaces(false);
  }, 30_000);
});

const MASK_FOOTER: FooterDto = {
  visible_total_minor: "0",
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
};

function CustomMoneyHarness({ maskAmounts }: { maskAmounts: boolean }) {
  const rows = [
    makeQaRow({ id: 1, name: "qa-verify-populated", balance_minor: "100", converted_balance_minor: "100" }),
    makeQaRow({ id: 2, name: "qa-verify-blank", balance_minor: "100", converted_balance_minor: "100" }),
    makeQaRow({ id: 3, name: "qa-verify-zero-cell", balance_minor: "100", converted_balance_minor: "100" }),
    makeQaRow({ id: 4, name: "qa-verify-spaces", balance_minor: "100", converted_balance_minor: "100" }),
  ];
  const values: CustomColumnValueDto[] = [
    { id: 1, column_def_id: 9, record_id: 1, value_text: "150000", version: 1 },
    { id: 2, column_def_id: 9, record_id: 3, value_text: "0", version: 1 },
    { id: 3, column_def_id: 9, record_id: 4, value_text: "   ", version: 1 },
  ];
  return (
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <RegisterGrid
          client={{ saveBalance: vi.fn() } as unknown as CaiShenClient}
          view={{
            rows,
            footer: MASK_FOOTER,
            snapshot: null,
            filterable_fields: ["name"],
          }}
          people={[]}
          filter={{ include_entities: true, include_closed: false, sort_by: "name", sort_desc: false }}
          registerTab="all"
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-11-28"
          density="normal"
          savedLayout={{ order: ["name", "custom:9"], hidden: [], widths: {} }}
          maskAmounts={maskAmounts}
          customColumnDefs={[
            {
              id: 9,
              register: "account",
              name: "qa-verify-bonus",
              col_type: "money",
              sort_order: 1,
              version: 1,
            },
          ]}
          customColumnValues={values}
          onFilterChange={() => {}}
          onRegisterTabChange={() => {}}
          onSaveLayout={() => {}}
          onSelectRow={() => {}}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </ContextMenuProvider>
    </I18nProvider>
  );
}

describe("Register custom money privacy mask", () => {
  function expectNoMoneyTooltip(cell: HTMLElement): void {
    expect(cell).not.toHaveAttribute("title");
    expect(cell).not.toHaveAttribute("aria-label");
    expect(cell).not.toHaveAttribute("aria-valuetext");
    expect(cell).not.toHaveAttribute("aria-describedby");
    const gridCell = cell.closest("[role='gridcell']");
    expect(gridCell).not.toHaveAttribute("title");
    expect(gridCell).not.toHaveAttribute("aria-label");
    expect(gridCell).not.toHaveAttribute("aria-valuetext");
    expect(cell.textContent ?? "").not.toContain("150000");
  }

  it("masks populated custom money, including zero, and leaves blank cells empty", () => {
    const { rerender } = render(<CustomMoneyHarness maskAmounts />);
    const populated = screen.getByTestId("custom-cell-9-1");
    const blank = screen.getByTestId("custom-cell-9-2");
    const zero = screen.getByTestId("custom-cell-9-3");
    const spaces = screen.getByTestId("custom-cell-9-4");

    expect(populated).toHaveClass("mono-num", "amount-masked");
    expect(populated).toHaveTextContent("••••");
    fireEvent.mouseEnter(populated);
    expect(populated).toHaveTextContent("$1,500.00");
    fireEvent.mouseLeave(populated);
    expect(populated).toHaveTextContent("••••");
    expectNoMoneyTooltip(populated);

    expect(zero).toHaveClass("mono-num", "amount-masked");
    expect(zero).toHaveTextContent("••••");
    fireEvent.mouseEnter(zero);
    expect(zero).toHaveTextContent("$0.00");
    expectNoMoneyTooltip(zero);

    expect(blank).toHaveClass("mono-num");
    expect(blank).not.toHaveClass("amount-masked");
    expect(blank).toHaveTextContent("");
    expectNoMoneyTooltip(blank);

    expect(spaces).toHaveClass("mono-num");
    expect(spaces).not.toHaveClass("amount-masked");
    expect(spaces).toHaveTextContent("");

    rerender(<CustomMoneyHarness maskAmounts={false} />);
    expect(screen.getByTestId("custom-cell-9-1")).toHaveClass("mono-num");
    expect(screen.getByTestId("custom-cell-9-1")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("custom-cell-9-1")).toHaveTextContent("$1,500.00");
    expect(screen.getByTestId("custom-cell-9-3")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("custom-cell-9-3")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("custom-cell-9-2")).toHaveClass("mono-num");
    expect(screen.getByTestId("custom-cell-9-2")).not.toHaveClass("amount-masked");
    expect(screen.getByTestId("custom-cell-9-2")).toHaveTextContent("");
    expectNoMoneyTooltip(screen.getByTestId("custom-cell-9-1"));
  });
});
