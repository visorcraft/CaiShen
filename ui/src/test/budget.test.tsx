import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 7: Budget screen", () => {
  it("computes headlines (Income/Bills/After bills/Spending/After spending), keeps Annualized and Stated annual income separate, handles prepaid/excluded/source_differs copy-from-source + live payoff_target_date, payroll splits, services secret reveal/lock, housing facts, and external links", async () => {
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
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "-100000",
          converted_balance_minor: "-100000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "800000",
          converted_balance_minor: "800000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
      ],
      properties: [
        {
          id: 1,
          nickname: "qa-verify-home",
          kind: "primary_residence",
          value_minor: "40000000",
          value_as_of: "2026-11-26",
          hoa_amount_minor: "30000",
          hoa_cadence: "monthly",
          property_tax_amount_minor: "600000",
          property_tax_cadence: "annual",
          linked_loan_id: null,
          linked_policy_id: null,
          equity_minor: "40000000",
          bucket: "real_estate",
          counts_toward_net_worth: true,
          business: false,
          version: 1,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        },
      ],
    });

    // Seed card payoff plan ($400/mo, target 2027-06-01) so source_differs & live payoff_target_date work
    await backend.client.setCardExtras({
      account_id: 2,
      signup_bonus_status: "not_applicable",
      payoff_payment_amount_minor: "40000",
      payoff_cadence: "monthly",
      payoff_target_date: "2027-06-01",
    });

    render(<App client={backend.client} />);

    // Navigate to Budget
    await user.click(await screen.findByRole("button", { name: /^Budget/i }));
    await screen.findByTestId("budget-screen");

    // 1. Add Employment ($6,000/mo net) + Payroll Deposit Splits ("Deposit the rest")
    await user.click(screen.getByRole("tab", { name: /Income & employment/i }));
    const empForm = await screen.findByTestId("budget-employment-form");
    await user.type(within(empForm).getByLabelText("Employer"), "qa-verify-employer");
    await user.clear(within(empForm).getByLabelText("Hired on (YYYY-MM-DD)"));
    await user.type(within(empForm).getByLabelText("Hired on (YYYY-MM-DD)"), "2024-01-01");
    await user.type(within(empForm).getByLabelText("Pay amount"), "6000.00");
    await user.selectOptions(within(empForm).getByLabelText("Pay cadence"), "monthly");
    await user.type(
      within(empForm).getByLabelText("Payroll portal URL"),
      "https://qa-verify-payroll.example.com",
    );
    await user.click(within(empForm).getByRole("button", { name: "Save" }));

    const empRow = await screen.findByTestId("budget-emp-row-1");
    // Add 2 payroll splits: 20% to checking, remainder ("Deposit the rest") to savings;
    // verify payroll split dropdown ONLY exposes cash accounts (never credit_card or retirement)
    const splitsBox = within(empRow).getByTestId("budget-emp-splits-1");
    await user.click(within(splitsBox).getByRole("button", { name: "Add deposit split" }));
    const splitAcctSelect1 = within(splitsBox).getByLabelText("Deposit account 1");
    expect(within(splitAcctSelect1).queryByRole("option", { name: "qa-verify-card" })).not.toBeInTheDocument();
    expect(within(splitAcctSelect1).queryByRole("option", { name: "qa-verify-401k" })).not.toBeInTheDocument();
    expect(within(splitAcctSelect1).getByRole("option", { name: "qa-verify-checking" })).toBeInTheDocument();
    expect(within(splitAcctSelect1).getByRole("option", { name: "qa-verify-savings" })).toBeInTheDocument();
    await user.selectOptions(within(splitsBox).getByLabelText("Split type 1"), "percent");
    await user.type(within(splitsBox).getByLabelText("Amount or % 1"), "20");
    await user.click(within(splitsBox).getByRole("button", { name: "Add deposit split" }));
    await user.selectOptions(within(splitsBox).getByLabelText("Deposit account 2"), "4");
    await user.selectOptions(within(splitsBox).getByLabelText("Split type 2"), "remainder");
    await user.click(within(splitsBox).getByRole("button", { name: "Save splits" }));
    await waitFor(() => {
      expect(screen.getByTestId("budget-emp-splits-summary-1")).toHaveTextContent("20%");
      expect(screen.getByTestId("budget-emp-splits-summary-1")).toHaveTextContent(
        "Deposit the rest",
      );
    });

    // Save separate Stated annual after-tax income ($80,000) and verify Annualized stays $72,000 ($6k * 12)
    const stated = within(screen.getByTestId("budget-stated-income"));
    const editIncome = stated.getByRole("button", { name: "Edit stated annual after-tax income" });
    expect(stated.getByText("Not set")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-stated-income-form")).not.toBeInTheDocument();
    await user.click(editIncome);
    await user.type(stated.getByLabelText("Stated annual after-tax income"), "90000");
    await user.keyboard("{Escape}");
    expect(editIncome).toHaveFocus();
    expect(screen.queryByTestId("budget-stated-income-form")).not.toBeInTheDocument();
    await user.click(editIncome);
    expect(stated.getByLabelText("Stated annual after-tax income")).toHaveValue("");
    await user.click(stated.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("budget-stated-income-form")).not.toBeInTheDocument();
    await user.click(editIncome);
    await user.type(stated.getByLabelText("Stated annual after-tax income"), "80000.00");
    await user.click(stated.getByRole("button", { name: "Save stated income" }));
    await waitFor(() => {
      expect(screen.getByTestId("budget-annualized-income")).toHaveTextContent("$72,000.00");
      expect(stated.getByText("$80,000.00")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("budget-stated-income-form")).not.toBeInTheDocument();

    // 2. Switch to unified Bills tab: add a regular bill ($1,000), a debt_paydown card payoff line ($250 != $400 source), and a prepaid-through line ($200)
    await user.click(screen.getByRole("tab", { name: /^Bills/i }));
    const lineForm = await screen.findByTestId("budget-line-form");

    // Regular housing bill ($1,000/mo)
    await user.type(within(lineForm).getByLabelText("Line name"), "qa-verify-rent");
    await user.type(within(lineForm).getByLabelText("Amount"), "1000.00");
    await user.click(within(lineForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("budget-line-row-1");

    // Debt paydown linked to card payoff ($250/mo vs $400/mo source -> source_differs + live payoff target 2027-06-01)
    await user.type(within(lineForm).getByLabelText("Line name"), "qa-verify-card-payoff");
    await user.type(within(lineForm).getByLabelText("Amount"), "250.00");
    await user.selectOptions(within(lineForm).getByLabelText("Tag"), "debt_paydown");
    await user.selectOptions(within(lineForm).getByLabelText("Linked source type"), "card_payoff");
    const linkedAcctSelect = within(lineForm).getByLabelText("Linked account");
    expect(within(linkedAcctSelect).getByRole("option", { name: "qa-verify-card" })).toBeInTheDocument();
    expect(within(linkedAcctSelect).queryByRole("option", { name: "qa-verify-checking" })).not.toBeInTheDocument();
    expect(within(linkedAcctSelect).queryByRole("option", { name: "qa-verify-401k" })).not.toBeInTheDocument();
    await user.selectOptions(linkedAcctSelect, "2");
    await user.click(within(lineForm).getByRole("button", { name: "Save" }));

    const cardLineRow = await screen.findByTestId("budget-line-row-2");
    // Live payoff_target_date from linked card
    expect(within(cardLineRow).getByTestId("budget-line-payoff-target-2")).toHaveTextContent(
      /2027/,
    );
    // Source differs alert shows BOTH $400.00/mo and $250.00/mo
    expect(within(cardLineRow).getByTestId("budget-line-source-differs-2")).toHaveTextContent(
      "$400.00/mo",
    );
    expect(within(cardLineRow).getByTestId("budget-line-source-differs-2")).toHaveTextContent(
      "$250.00/mo",
    );

    // Headlines before Copy from source:
    // Income = $6,000, Bills = $1,250, After bills = $4,750, Spending = $1,000 (excludes debt_paydown!), After spending = $5,000
    expect(screen.getByTestId("budget-income-monthly")).toHaveTextContent("$6,000.00");
    expect(screen.getByTestId("budget-bills-monthly")).toHaveTextContent("$1,250.00");
    expect(screen.getByTestId("budget-after-bills-monthly")).toHaveTextContent("$4,750.00");
    expect(screen.getByTestId("budget-spending-monthly")).toHaveTextContent("$1,000.00");
    expect(screen.getByTestId("budget-after-spending-monthly")).toHaveTextContent("$5,000.00");

    // Click "Copy from source" -> updates card payoff line from $250 to $400, Bills becomes $1,400, Spending stays $1,000
    await user.click(within(cardLineRow).getByRole("button", { name: "Copy from source" }));
    await waitFor(() => {
      expect(screen.getByTestId("budget-bills-monthly")).toHaveTextContent("$1,400.00");
      expect(screen.getByTestId("budget-spending-monthly")).toHaveTextContent("$1,000.00");
    });
    expect(screen.queryByTestId("budget-line-source-differs-2")).not.toBeInTheDocument();

    // Prepaid-through line ($200/mo prepaid through 2026-12-31 -> $0 this month in Nov 2026!)
    await user.type(within(lineForm).getByLabelText("Line name"), "qa-verify-prepaid-trash");
    await user.type(within(lineForm).getByLabelText("Amount"), "200.00");
    await user.type(within(lineForm).getByLabelText("Prepaid through (YYYY-MM-DD)"), "2026-12-31");
    await user.click(within(lineForm).getByRole("button", { name: "Save" }));
    const prepaidRow = await screen.findByTestId("budget-line-row-3");
    expect(within(prepaidRow).getByTestId("budget-line-prepaid-3")).toHaveTextContent(
      /0 this month/,
    );
    expect(within(prepaidRow).getByTestId("budget-line-effective-3")).toHaveTextContent("$0.00");
    // Bills remains $1,400 because prepaid line contributes $0 this month
    expect(screen.getByTestId("budget-bills-monthly")).toHaveTextContent("$1,400.00");

    // 3. Utilities & providers inside unified Bills tab: secret account_number masked -> revealed -> wiped on lock
    await user.click(screen.getByTestId("bgt-add-service-btn"));
    const svcForm = await screen.findByTestId("budget-service-form");
    await user.type(within(svcForm).getByLabelText("Service name"), "qa-verify-fiber");
    await user.type(within(svcForm).getByLabelText("Provider"), "QA Telecom");
    await user.type(within(svcForm).getByLabelText("Set or update account number"), "SVC-SECRET-7777");
    await user.type(within(svcForm).getByLabelText("Rate summary"), "$70/mo 1Gbps");
    await user.type(within(svcForm).getByLabelText("Rate lock ends (YYYY-MM-DD)"), "2027-09-01");
    await user.type(within(svcForm).getByLabelText("Service URL"), "https://qa-verify-fiber.example.com");
    await user.click(within(svcForm).getByRole("button", { name: "Save" }));

    const svcRow = await screen.findByTestId("budget-svc-row-1");
    expect(within(svcRow).getByTestId("svc-secret-1")).toHaveTextContent("••••••••");
    await user.click(within(svcRow).getByTestId("reveal-svc-secret-1"));
    await waitFor(() => {
      expect(within(svcRow).getByTestId("svc-secret-1")).toHaveTextContent("SVC-SECRET-7777");
    });

    // 4. Collapsible Housing facts & Quick links drawer: read-only Housing facts + Links opening via open_login_url
    await user.click(screen.getByText(/Housing facts, contributions & quick links/i));
    const housingFact = await screen.findByTestId("housing-fact-1");
    expect(housingFact).toHaveTextContent("qa-verify-home");
    expect(housingFact).toHaveTextContent("$300.00/mo");
    expect(housingFact).toHaveTextContent("$500.00/mo");

    const linksPanel = screen.getByTestId("budget-links-panel");
    const openLinkButtons = within(linksPanel).getAllByRole("button", { name: "Open link" });
    await user.click(openLinkButtons[0]!);
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "open_login_url" &&
            c.args?.url === "https://qa-verify-payroll.example.com",
        ),
      ).toBe(true);
    });

    // 5. Lock book -> revealed service secret must be cleared
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByText("Book locked");
    expect(screen.queryByText("SVC-SECRET-7777")).not.toBeInTheDocument();
  });
});
