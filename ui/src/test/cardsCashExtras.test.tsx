import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 6: Cards & Cash Account Extras screen", () => {
  it("highlights 45-day urgent signup bonuses with text (never color alone), reveals and locks card secrets, and saves prior products, authorized users, reward rules, and cash extras", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          primary_owner_color: "#2D7FF9",
          is_joint: true,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-travel-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "-120000",
          converted_balance_minor: "-120000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
          utilization: 0.12,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-long-bonus-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          owner_ids: [2],
          owner_names: ["qa-verify-adult-2"],
          primary_owner_color: "#00A878",
          is_joint: false,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Credit cards screen
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));

    const travelCard = await screen.findByTestId("card-row-2");
    const longBonusCard = await screen.findByTestId("card-row-3");

    // Neither card is urgent initially
    expect(travelCard).toHaveAttribute("data-signup-bonus-urgent", "false");
    expect(within(travelCard).queryByTestId("card-bonus-urgent-2")).not.toBeInTheDocument();

    // Update travel card with urgent signup bonus (deadline 2026-12-26 = 30 days from 2026-11-26),
    // card secrets, promo APR, annual fee due date, payoff plan, and autopay
    await user.click(within(travelCard).getByTestId("card-edit-extras-btn-2"));
    const travelForm = within(travelCard).getByTestId("card-extras-form-2");
    await user.type(within(travelForm).getByLabelText("Network"), "Visa");
    await user.type(within(travelForm).getByLabelText("Product"), "QA Reserve");
    await user.type(within(travelForm).getByLabelText("Annual fee due (YYYY-MM-DD)"), "2027-01-15");
    await user.type(within(travelForm).getByLabelText("Promo APR ends (YYYY-MM-DD)"), "2027-06-01");
    await user.type(within(travelForm).getByLabelText("Payoff payment amount"), "300.00");
    await user.selectOptions(within(travelForm).getByLabelText("Payoff cadence"), "monthly");
    await user.type(within(travelForm).getByLabelText("Payoff target date (YYYY-MM-DD)"), "2027-03-01");
    await user.selectOptions(within(travelForm).getByLabelText("Sign-up bonus status"), "in_progress");
    await user.type(within(travelForm).getByLabelText("Required spend"), "4000.00");
    await user.type(within(travelForm).getByLabelText("Spend so far"), "2500.00");
    await user.type(within(travelForm).getByLabelText("Bonus deadline (YYYY-MM-DD)"), "2026-12-26");
    await user.type(within(travelForm).getByLabelText("Bonus reward"), "60000 pts");
    await user.selectOptions(within(travelForm).getByLabelText("Autopay mode"), "statement");
    await user.type(within(travelForm).getByLabelText("Autopay day (1-31)"), "15");
    await user.selectOptions(within(travelForm).getByLabelText("Pay-from account"), "1");
    await user.type(
      within(travelForm).getByLabelText("Set or update full card number"),
      "4000111122223333",
    );
    await user.type(within(travelForm).getByLabelText("Set or update expiration (MM/YY)"), "12/29");
    await user.type(within(travelForm).getByLabelText("Set or update CVV"), "999");
    await user.type(within(travelForm).getByLabelText("Set or update PIN"), "4321");
    await user.click(within(travelForm).getByRole("button", { name: "Save card extras" }));

    // Urgent highlight (30 days <= 45) appears with explicit localized text
    await waitFor(() => {
      expect(screen.getByTestId("card-row-2")).toHaveAttribute(
        "data-signup-bonus-urgent",
        "true",
      );
    });
    expect(screen.getByTestId("card-bonus-urgent-2")).toHaveTextContent("Sign-up bonus due in 30d");
    expect(screen.getByTestId("card-bonus-urgent-banner-2")).toHaveTextContent("$2,500.00 / $4,000.00");
    expect(screen.getByTestId("card-bonus-urgent-banner-2")).toHaveTextContent("60000 pts");

    // Secrets are masked by default; reveal shows plaintext and copy reports auto-clear
    expect(screen.getByTestId("card-secret-2-full_number")).toHaveTextContent("••••••••");
    expect(screen.getByTestId("card-secret-2-cvv")).toHaveTextContent("••••••••");
    await user.click(screen.getByTestId("reveal-card-secret-2-full_number"));
    await waitFor(() => {
      expect(screen.getByTestId("card-secret-2-full_number")).toHaveTextContent("4000111122223333");
    });
    await user.click(screen.getByTestId("copy-card-secret-2-cvv"));
    await waitFor(() => {
      expect(screen.getByTestId("cc-banner")).toHaveTextContent(/30/);
    });

    // Long-horizon bonus (> 45 days away: 2027-02-01 = 67 days) must NOT be flagged urgent
    await user.click(within(longBonusCard).getByTestId("card-edit-extras-btn-3"));
    const longForm = within(longBonusCard).getByTestId("card-extras-form-3");
    await user.selectOptions(within(longForm).getByLabelText("Sign-up bonus status"), "in_progress");
    await user.type(within(longForm).getByLabelText("Bonus deadline (YYYY-MM-DD)"), "2027-02-01");
    await user.click(within(longForm).getByRole("button", { name: "Save card extras" }));
    await waitFor(() => {
      expect(screen.getByTestId("card-bonus-status-3")).toHaveTextContent("In progress");
    });
    expect(screen.getByTestId("card-row-3")).toHaveAttribute("data-signup-bonus-urgent", "false");
    expect(screen.queryByTestId("card-bonus-urgent-3")).not.toBeInTheDocument();

    // Save prior product history, authorized users, and reward rules on card 2
    const priorsSection = within(screen.getByTestId("card-row-2")).getByTestId("card-priors-2");
    await user.click(within(priorsSection).getByRole("button", { name: "Add prior product" }));
    await user.clear(within(priorsSection).getByLabelText("Changed on (YYYY-MM-DD) 1"));
    await user.type(within(priorsSection).getByLabelText("Changed on (YYYY-MM-DD) 1"), "2025-05-01");
    await user.type(within(priorsSection).getByLabelText("Prior product name 1"), "QA Classic");
    await user.click(within(priorsSection).getByRole("button", { name: "Save prior products" }));
    await waitFor(() => {
      expect(screen.getByTestId("cc-banner")).toHaveTextContent(
        "Updated prior product history for qa-verify-travel-card.",
      );
    });

    const authSection = within(screen.getByTestId("card-row-2")).getByTestId("card-auth-users-2");
    await user.click(within(authSection).getByLabelText("qa-verify-adult-2"));
    await user.click(within(authSection).getByRole("button", { name: "Save authorized users" }));
    await waitFor(() => {
      expect(screen.getByTestId("card-auth-users-summary-2")).toHaveTextContent("qa-verify-adult-2");
    });

    const rewardsSection = within(screen.getByTestId("card-row-2")).getByTestId("card-rewards-2");
    await user.click(within(rewardsSection).getByRole("button", { name: "Add reward rule" }));
    await user.type(within(rewardsSection).getByLabelText("Reward category 1"), "Dining");
    await user.type(within(rewardsSection).getByLabelText("Rate (%) 1"), "3.5");
    await user.type(within(rewardsSection).getByLabelText("Spend cap 1"), "1500.00");
    await user.type(within(rewardsSection).getByLabelText("Ends on (YYYY-MM-DD) 1"), "2026-12-31");
    await user.click(within(rewardsSection).getByRole("button", { name: "Save reward rules" }));
    await waitFor(() => {
      expect(screen.getByTestId("card-rewards-summary-2")).toHaveTextContent("Dining: 3.5%");
      expect(screen.getByTestId("card-rewards-summary-2")).toHaveTextContent("$1,500.00");
    });

    // Switch to Bank accounts screen: save APY, non-secret routing number, secret account & member numbers, promo_ends_on
    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));
    const cashRow = await screen.findByTestId("cash-row-1");
    await user.click(within(cashRow).getByTestId("cash-edit-extras-btn-1"));
    const cashForm = within(cashRow).getByTestId("cash-extras-form-1");
    await user.type(within(cashForm).getByLabelText("APY (%)"), "4.25");
    await user.type(within(cashForm).getByLabelText("Routing number"), "021000021");
    await user.type(within(cashForm).getByLabelText("Minimum balance to waive fee"), "1500.00");
    await user.type(within(cashForm).getByLabelText("Monthly fee"), "12.00");
    await user.type(within(cashForm).getByLabelText("Promo details"), "QA $200 bonus");
    await user.type(within(cashForm).getByLabelText("Promo ends (YYYY-MM-DD)"), "2027-01-31");
    await user.type(within(cashForm).getByLabelText("Set or update account number"), "998877665544");
    await user.type(within(cashForm).getByLabelText("Set or update member number"), "MEM-5500");
    await user.click(within(cashForm).getByRole("button", { name: "Save cash extras" }));

    await waitFor(() => {
      expect(screen.getByTestId("cash-apy-1")).toHaveTextContent("4.25%");
    });
    expect(screen.getByTestId("cash-routing-1")).toHaveTextContent("021000021");
    expect(screen.getByTestId("cash-secret-1-account_number")).toHaveTextContent("••••••••");
    expect(screen.getByTestId("cash-secret-1-member_number")).toHaveTextContent("••••••••");

    // Reveal cash account number
    await user.click(screen.getByTestId("reveal-cash-secret-1-account_number"));
    await waitFor(() => {
      expect(screen.getByTestId("cash-secret-1-account_number")).toHaveTextContent("998877665544");
    });

    // Lock book -> revealed secrets must be cleared from memory
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByText("Book locked");
    expect(screen.queryByText("998877665544")).not.toBeInTheDocument();
    expect(screen.queryByText("4000111122223333")).not.toBeInTheDocument();
  });
});
