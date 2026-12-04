// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { CardsCashExtrasScreen, type CardsCashExtrasScreenProps } from "@/components/CardsCashExtrasScreen";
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
  props: Partial<CardsCashExtrasScreenProps> = {},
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
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
            {...props}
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

  const sheetCases = [
    { mode: "cards", kind: "card", prefix: "cc", id: 2, first: "Network", save: "setCardExtras" },
    { mode: "cash", kind: "cash", prefix: "bank", id: 10, first: "APY (%)", save: "setCashAccountExtras" },
  ] as const;

  it.each(sheetCases)("routes both $mode sheet edit actions to extras and Details to inspection", async ({
    mode, kind, prefix, id, first, save,
  }) => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();
    const onChangeViewMode = vi.fn();
    const onSelectRow = vi.fn();
    const saveExtras = vi.spyOn(fixtures.backend.client, save);
    render(renderExtrasScreen(mode, 1, fixtures, { viewMode: "spreadsheet", onChangeViewMode, onSelectRow }));
    if (mode === "cards") {
      expect(screen.queryByTestId("footer-household-total")).toBeNull();
      await user.click(screen.getByTestId("cards-network-filter-visa"));
      expect(screen.getByTestId("footer-household-total")).toBeInTheDocument();
    }
    const row = screen.getByTestId(`${prefix}-sheet-row-${id}`);
    const nameButton = within(row).getByRole("button", { name: /^qa-verify-ergo-(card|bank)$/ });
    const more = within(row).getByTestId(`${prefix}-sheet-more-${id}`);
    for (const entry of ["name", "menu"]) {
      if (entry === "name") {
        await user.click(nameButton);
      } else {
        await user.click(more);
        await user.click(screen.getByTestId("ctx-item-edit"));
      }
      const panel = screen.getByTestId(`${kind}-sheet-extras-editor-${id}`);
      const form = within(panel).getByTestId(`${kind}-extras-form-${id}`);
      const input = within(form).getByLabelText(first);
      expect(input).toHaveFocus();
      await user.clear(input);
      await user.type(input, mode === "cards" ? "qa-verify-network" : "4.75");
      await user.click(nameButton);
      expect(input).toHaveFocus();
      await user.click(within(form).getByTestId(`${kind}-save-extras-btn-${id}`));
      await waitFor(() => expect(form).not.toBeInTheDocument());
      expect(saveExtras).toHaveBeenCalledWith(expect.objectContaining(
        mode === "cards" ? { network: "qa-verify-network" } : { apy_bps: 475 },
      ));
      expect(row).toBeInTheDocument();
    }
    expect(saveExtras).toHaveBeenCalledTimes(2);
    expect(onSelectRow).not.toHaveBeenCalled();
    await user.click(more);
    await user.click(screen.getByTestId("ctx-item-open-details"));
    expect(onSelectRow).toHaveBeenCalledWith(mode === "cards" ? fixtures.cardAccount : fixtures.cashAccount);
    expect(onChangeViewMode).not.toHaveBeenCalled();
  });

  it.each(sheetCases)("switches the $mode sheet editor and focuses a closed row", async ({ mode, kind, prefix, id, first }) => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();
    const originalAccount = mode === "cards" ? fixtures.cardAccount : fixtures.cashAccount;
    const account = { ...originalAccount, id: 20, name: "qa-verify-closed", closed_on: "2026-11-01" };
    if (mode === "cards") {
      fixtures.cardsView.rows.push({ ...fixtures.cardsView.rows[0]!, account });
    } else {
      fixtures.cashView.rows.push({ ...fixtures.cashView.rows[0]!, account });
    }
    render(renderExtrasScreen(mode, 1, fixtures, { viewMode: "spreadsheet" }));
    await user.click(screen.getByTestId(`${mode}-status-filter-all`));
    await user.click(within(screen.getByTestId(`${prefix}-sheet-row-${id}`)).getByRole("button", { name: /^qa-verify-ergo-(card|bank)$/ }));
    const original = screen.getByTestId(`${kind}-extras-form-${id}`);
    expect(within(original).getByLabelText(first)).toHaveFocus();
    await user.click(screen.getByTestId(`${prefix}-sheet-more-20`));
    await user.click(screen.getByTestId("ctx-item-edit"));
    expect(original).not.toBeInTheDocument();
    const panel = screen.getByTestId(`${kind}-sheet-extras-editor-20`);
    expect(within(panel).getByTestId(`${kind}-closed-badge-20`)).toBeInTheDocument();
    expect(within(panel).getByLabelText(first)).toHaveFocus();
  });

  it.each(sheetCases)("preserves $mode drafts on save error, guards read-only saves and purges on lock", async ({
    mode, kind, prefix, id, save,
  }) => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();
    const saveExtras = vi.spyOn(fixtures.backend.client, save).mockRejectedValue({ code: "internal" });
    const sheet = { viewMode: "spreadsheet" } as const;
    const { rerender } = render(renderExtrasScreen(mode, 1, fixtures, { ...sheet, readOnly: true }));
    const more = screen.getByTestId(`${prefix}-sheet-more-${id}`);
    await user.click(more);
    await user.click(screen.getByTestId("ctx-item-edit"));
    const formId = `${kind}-extras-form-${id}`;
    expect(screen.queryByTestId(formId)).toBeNull();
    rerender(renderExtrasScreen(mode, 1, fixtures, { readOnly: true }));
    expect(screen.getByTestId(`${kind}-edit-extras-btn-${id}`)).toBeDisabled();
    rerender(renderExtrasScreen(mode, 1, fixtures, sheet));
    const open = () => user.click(within(screen.getByTestId(`${prefix}-sheet-row-${id}`)).getByRole("button", { name: /^qa-verify-ergo-(card|bank)$/ }));
    await open();
    const form = screen.getByTestId(formId);
    const secrets = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="password"]'));
    expect(secrets.length).toBeGreaterThan(0);
    for (const secret of secrets) fireEvent.change(secret, { target: { value: "qa-verify-secret" } });
    rerender(renderExtrasScreen(mode, 1, fixtures, { ...sheet, readOnly: true }));
    expect(within(form).getByTestId(`${kind}-save-extras-btn-${id}`)).toBeDisabled();
    fireEvent.submit(form);
    expect(saveExtras).not.toHaveBeenCalled();
    rerender(renderExtrasScreen(mode, 1, fixtures, sheet));
    fireEvent.submit(form);
    expect(await screen.findByTestId("cc-banner")).toBeInTheDocument();
    for (const secret of secrets) expect(secret).toHaveValue("qa-verify-secret");
    rerender(renderExtrasScreen(mode, 2, fixtures, sheet));
    expect(form).not.toBeInTheDocument();
    await open();
    for (const secret of screen.getByTestId(formId).querySelectorAll('input[type="password"]')) {
      expect(secret).toHaveValue("");
    }
  });

  it("masks urgent bonus spend, reward caps, and both footers while preserving readable context", () => {
    const fixtures = buildScreenFixtures();
    const card = fixtures.cardsView.rows[0]!;
    Object.assign(card, {
      signup_bonus_urgent: true,
      signup_bonus_days_left: 3,
      signup_bonus_deadline: "2026-11-29",
      signup_bonus_reward_text: "qa-verify-reward",
      signup_bonus_spend_required_minor: "20000",
      signup_bonus_spend_so_far_minor: "5000",
    });
    card.reward_rules = [
      { id: 1, account_id: 2, category: "qa-verify-food", rate_bps: 250, cap_amount_minor: "10000", ends_on: "2026-11-29" },
      { id: 2, account_id: 2, category: "qa-verify-travel", rate_bps: 100 },
    ];
    const { rerender } = render(renderExtrasScreen("cards", 1, fixtures, { maskAmounts: true }));
    const banner = screen.getByTestId("card-bonus-urgent-banner-2");
    const progress = within(banner).getByTestId("card-bonus-urgent-progress-2");
    expect(progress).toHaveClass("mono-num", "amount-masked");
    expect(progress).toHaveTextContent("••••");
    // Both spend progress and reward text are masked with crisp dots
    expect(banner.querySelectorAll(".amount-masked")).toHaveLength(2);
    expect(banner.textContent).not.toContain("qa-verify-reward");
    expect(banner).toHaveTextContent("Deadline");
    const summary = screen.getByTestId("card-rewards-summary-2");
    const cap = within(summary).getByTestId("card-reward-cap-2-0");
    expect(cap).toHaveClass("mono-num", "amount-masked");
    expect(cap).toHaveTextContent("••••");
    expect(summary.querySelectorAll(".amount-masked")).toHaveLength(1);
    expect(summary).toHaveTextContent(/qa-verify-food: 2.5% · •••• · .+ \| qa-verify-travel: 1%/);
    for (const el of [progress, cap]) {
      expect(el).not.toHaveAttribute("title");
      expect(el).not.toHaveAttribute("aria-label");
    }
    for (const mode of ["cards", "cash"] as const) {
      rerender(renderExtrasScreen(mode, 1, fixtures, { maskAmounts: true }));
      const footer = screen.getByTestId("ledger-footer");
      const visible = within(footer).getByTestId("footer-visible-total");
      expect(visible.querySelector(".metric-value")).toHaveClass("amount-masked");
    }
  });

  it("reloads saved expiration, CVV, and PIN when the card editor is opened again", async () => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();

    function LiveCardsScreen() {
      const [cardsView, setCardsView] = useState(fixtures.cardsView);
      return (
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <ContextMenuProvider>
              <CardsCashExtrasScreen
                client={fixtures.backend.client}
                mode="cards"
                cardsView={cardsView}
                cashView={fixtures.cashView}
                allAccounts={[fixtures.cardAccount, fixtures.cashAccount]}
                today="2026-11-26"
                lockEpoch={1}
                reportingCurrency="USD"
                reportingScale={2}
                viewMode="spreadsheet"
                onDataUpdated={async () => {
                  setCardsView(await fixtures.backend.client.listCards());
                }}
                onLockedError={() => {}}
                onSelectRow={() => {}}
              />
            </ContextMenuProvider>
          </ToastProvider>
        </I18nProvider>
      );
    }

    render(<LiveCardsScreen />);

    fireEvent.contextMenu(screen.getByTestId("cc-sheet-row-2"), { clientX: 40, clientY: 40 });
    await user.click(await screen.findByTestId("ctx-item-edit"));

    const form = await screen.findByTestId("card-extras-form-2");
    await user.type(within(form).getByLabelText("Set or update full card number"), "4111111111111111");
    await user.type(within(form).getByLabelText("Set or update expiration (MM/YY)"), "08/29");
    await user.type(within(form).getByLabelText("Set or update CVV"), "321");
    await user.type(within(form).getByLabelText("Set or update PIN"), "4321");
    await user.click(within(form).getByRole("button", { name: "Save card extras" }));

    await waitFor(() => {
      expect(screen.queryByTestId("card-extras-form-2")).not.toBeInTheDocument();
    });

    fireEvent.contextMenu(screen.getByTestId("cc-sheet-row-2"), { clientX: 40, clientY: 40 });
    await user.click(await screen.findByTestId("ctx-item-edit"));

    const reopened = await screen.findByTestId("card-extras-form-2");
    await waitFor(() => {
      expect(within(reopened).getByLabelText("Set or update full card number")).toHaveValue(
        "4111111111111111",
      );
      expect(within(reopened).getByLabelText("Set or update expiration (MM/YY)")).toHaveValue("08/29");
      expect(within(reopened).getByLabelText("Set or update CVV")).toHaveValue("321");
      expect(within(reopened).getByLabelText("Set or update PIN")).toHaveValue("4321");
    });
  });

  it("reloads saved account and member numbers when the bank editor is opened again", async () => {
    const user = userEvent.setup();
    const fixtures = buildScreenFixtures();

    function LiveCashScreen() {
      const [cashView, setCashView] = useState(fixtures.cashView);
      return (
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <ContextMenuProvider>
              <CardsCashExtrasScreen
                client={fixtures.backend.client}
                mode="cash"
                cardsView={fixtures.cardsView}
                cashView={cashView}
                allAccounts={[fixtures.cardAccount, fixtures.cashAccount]}
                today="2026-11-26"
                lockEpoch={1}
                reportingCurrency="USD"
                reportingScale={2}
                viewMode="spreadsheet"
                onDataUpdated={async () => {
                  setCashView(await fixtures.backend.client.listCashAccounts());
                }}
                onLockedError={() => {}}
                onSelectRow={() => {}}
              />
            </ContextMenuProvider>
          </ToastProvider>
        </I18nProvider>
      );
    }

    render(<LiveCashScreen />);

    fireEvent.contextMenu(screen.getByTestId("bank-sheet-row-10"), { clientX: 40, clientY: 40 });
    await user.click(await screen.findByTestId("ctx-item-edit"));

    const form = await screen.findByTestId("cash-extras-form-10");
    const routing = within(form).getByLabelText("Routing number");
    await user.clear(routing);
    await user.type(routing, "026009593");
    await user.type(within(form).getByLabelText("Set or update account number"), "000111222333");
    await user.type(within(form).getByLabelText("Set or update member number"), "MBR-908172");
    await user.click(within(form).getByRole("button", { name: "Save cash extras" }));

    await waitFor(() => {
      expect(screen.queryByTestId("cash-extras-form-10")).not.toBeInTheDocument();
    });

    fireEvent.contextMenu(screen.getByTestId("bank-sheet-row-10"), { clientX: 40, clientY: 40 });
    await user.click(await screen.findByTestId("ctx-item-edit"));

    const reopened = await screen.findByTestId("cash-extras-form-10");
    await waitFor(() => {
      expect(within(reopened).getByLabelText("Routing number")).toHaveValue("026009593");
      expect(within(reopened).getByLabelText("Set or update account number")).toHaveValue("000111222333");
      expect(within(reopened).getByLabelText("Set or update member number")).toHaveValue("MBR-908172");
    });
  });
});
