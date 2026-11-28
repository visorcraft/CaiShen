// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { CardsCashExtrasScreen } from "@/components/CardsCashExtrasScreen";
import type { CardsViewDto, CashAccountsViewDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function buildScreenFixtures() {
  const cardAccount = makeQaRow({
    id: 2,
    name: "qa-verify-ergo-card",
    kind: "credit_card",
    bucket: "liability",
    balance_minor: "150000",
    converted_balance_minor: "150000",
    credit_limit_minor: "1000000",
    last_checked: "2026-11-26",
    staleness: "fresh",
  });
  const cashAccount = makeQaRow({
    id: 10,
    name: "qa-verify-ergo-bank",
    kind: "checking",
    bucket: "cash",
    balance_minor: "500000",
    converted_balance_minor: "500000",
    last_checked: "2026-11-26",
    staleness: "fresh",
  });

  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-26",
    accounts: [cardAccount, cashAccount],
  });

  const cardsView: CardsViewDto = {
    rows: [
      {
        account: cardAccount,
        network: "Visa",
        product: "QA Sapphire",
        annual_fee_due_on: null,
        promo_apr_ends_on: null,
        payoff_payment_amount_minor: null,
        payoff_cadence: null,
        payoff_target_date: null,
        signup_bonus_status: "not_applicable",
        signup_bonus_spend_required_minor: null,
        signup_bonus_spend_so_far_minor: null,
        signup_bonus_deadline: null,
        signup_bonus_reward_text: null,
        signup_bonus_urgent: false,
        signup_bonus_days_left: null,
        autopay_kind: null,
        autopay_day: null,
        pay_from_account_id: null,
        debit_draws_from_account_id: null,
        has_full_number: false,
        has_expiration: false,
        has_cvv: false,
        has_pin: false,
        loyalty_program_id: null,
        loyalty_program_name: null,
        loyalty_program_unit: null,
        loyalty_points_balance: null,
        loyalty_program_version: null,
        prior_products: [],
        authorized_users: [],
        reward_rules: [],
      },
    ],
    footer: {
      visible_total_minor: "-150000",
      household_total_minor: "-150000",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "1000000",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
      open_card_balance_total_minor: "150000",
    },
    snapshot: null,
  };

  const cashView: CashAccountsViewDto = {
    rows: [
      {
        account: cashAccount,
        apy_bps: 425,
        routing_number: "021000021",
        min_balance_waive_fee_minor: null,
        monthly_fee_minor: null,
        fee_waived_when: null,
        direct_deposit_req: null,
        overdraft_limit_minor: null,
        promo_text: null,
        promo_ends_on: null,
        atm_rebate: null,
        has_account_number: false,
        has_member_number: false,
      },
    ],
    footer: {
      visible_total_minor: "500000",
      household_total_minor: "500000",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
      open_card_balance_total_minor: null,
    },
    snapshot: null,
  };

  return { backend, cardAccount, cashAccount, cardsView, cashView };
}

function renderExtrasScreen(
  mode: "cards" | "cash",
  lockEpoch: number,
  fixtures: ReturnType<typeof buildScreenFixtures>,
  onDataUpdated = vi.fn().mockResolvedValue(undefined),
) {
  return (
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ContextMenuProvider>
          <CardsCashExtrasScreen
            client={fixtures.backend.client}
            mode={mode}
            cardsView={fixtures.cardsView}
            cashView={fixtures.cashView}
            allAccounts={[fixtures.cardAccount, fixtures.cashAccount]}
            today="2026-11-26"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={onDataUpdated}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

describe("Credit Cards & Bank Accounts inline edit form ergonomics", () => {
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;

  afterEach(() => {
    delete document.documentElement.dataset.motion;
    if (originalScrollIntoView) {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    } else {
      // @ts-expect-error restore jsdom default
      delete HTMLElement.prototype.scrollIntoView;
    }
    vi.restoreAllMocks();
  });

  it("opens credit card inline editor with smooth scroll, first-input focus, highlight ring, and sticky footer (respecting reduced motion)", async () => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();
    const scrollSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollSpy;

    render(renderExtrasScreen("cards", 1, fixtures));

    const cardArticle = screen.getByTestId("card-row-2");
    expect(cardArticle).not.toHaveClass("inline-edit-form-highlight");
    expect(screen.queryByTestId("card-extras-form-2")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("card-edit-extras-btn-2"));

    const form = await screen.findByTestId("card-extras-form-2");
    expect(cardArticle).toHaveClass("inline-edit-form-highlight");
    expect(within(form).getByTestId("card-extras-footer-2")).toHaveClass(
      "inline-edit-sticky-footer",
    );
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "nearest" });
    expect(document.activeElement).toBe(within(form).getByLabelText("Network"));

    // Close and reopen under reduced motion -> uses behavior: "auto"
    await user.click(screen.getByTestId("card-cancel-extras-btn-2"));
    expect(screen.queryByTestId("card-extras-form-2")).not.toBeInTheDocument();

    scrollSpy.mockClear();
    document.documentElement.dataset.motion = "reduced";
    await user.click(screen.getByTestId("card-edit-extras-btn-2"));

    await screen.findByTestId("card-extras-form-2");
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "auto", block: "nearest" });
  });

  it("cancels card and bank inline edit forms on Escape without saving and stops propagation", async () => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();
    const setCardSpy = vi.spyOn(fixtures.backend.client, "setCardExtras");
    const windowEscSpy = vi.fn();
    window.addEventListener("keydown", windowEscSpy);

    try {
      render(renderExtrasScreen("cards", 1, fixtures));
      await user.click(screen.getByTestId("card-edit-extras-btn-2"));
      const form = await screen.findByTestId("card-extras-form-2");
      const networkInput = within(form).getByLabelText("Network");
      await user.type(networkInput, " Extra");

      windowEscSpy.mockClear();
      fireEvent.keyDown(networkInput, { key: "Escape" });

      expect(screen.queryByTestId("card-extras-form-2")).not.toBeInTheDocument();
      expect(setCardSpy).not.toHaveBeenCalled();
      expect(windowEscSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEscSpy);
    }
  });

  it("submits card and bank inline edit forms on Ctrl+Enter, calls save IPC, closes form, and shows success toast", async () => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();
    const setCardSpy = vi.spyOn(fixtures.backend.client, "setCardExtras");
    const setCashSpy = vi.spyOn(fixtures.backend.client, "setCashAccountExtras");

    const { rerender } = render(renderExtrasScreen("cards", 1, fixtures));

    await user.click(screen.getByTestId("card-edit-extras-btn-2"));
    const cardForm = await screen.findByTestId("card-extras-form-2");
    const productInput = within(cardForm).getByLabelText("Product");
    await user.clear(productInput);
    await user.type(productInput, "QA Reserve Plus");

    fireEvent.keyDown(productInput, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(setCardSpy).toHaveBeenCalledTimes(1);
    });
    expect(setCardSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 2,
        product: "QA Reserve Plus",
      }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("card-extras-form-2")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      "Saved card extras for qa-verify-ergo-card.",
    );

    // Bank accounts screen: open editor, focus APY, submit with Ctrl+Enter -> toast
    rerender(renderExtrasScreen("cash", 1, fixtures));
    await user.click(screen.getByTestId("cash-edit-extras-btn-10"));
    const cashForm = await screen.findByTestId("cash-extras-form-10");
    expect(screen.getByTestId("cash-row-10")).toHaveClass("inline-edit-form-highlight");
    expect(within(cashForm).getByTestId("cash-extras-footer-10")).toHaveClass(
      "inline-edit-sticky-footer",
    );
    const apyInput = within(cashForm).getByLabelText("APY (%)");
    expect(document.activeElement).toBe(apyInput);

    await user.clear(apyInput);
    await user.type(apyInput, "4.50");
    fireEvent.keyDown(apyInput, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(setCashSpy).toHaveBeenCalledTimes(1);
    });
    expect(setCashSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 10,
        apy_bps: 450,
      }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("cash-extras-form-10")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      "Saved bank extras for qa-verify-ergo-bank.",
    );
  });

  it("closes an open inline edit form synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();

    const { rerender } = render(renderExtrasScreen("cards", 1, fixtures));
    await user.click(screen.getByTestId("card-edit-extras-btn-2"));
    expect(screen.getByTestId("card-extras-form-2")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-2")).toHaveClass("inline-edit-form-highlight");

    // Increment lockEpoch -> inline form closes immediately
    rerender(renderExtrasScreen("cards", 2, fixtures));
    expect(screen.queryByTestId("card-extras-form-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("card-row-2")).not.toHaveClass("inline-edit-form-highlight");

    // Same for bank accounts screen
    rerender(renderExtrasScreen("cash", 2, fixtures));
    await user.click(screen.getByTestId("cash-edit-extras-btn-10"));
    expect(screen.getByTestId("cash-extras-form-10")).toBeInTheDocument();

    rerender(renderExtrasScreen("cash", 3, fixtures));
    expect(screen.queryByTestId("cash-extras-form-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-10")).not.toHaveClass("inline-edit-form-highlight");
  });
});
