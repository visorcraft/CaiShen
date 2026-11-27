import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Power-User Overhaul: 10-Item UI, Navigation, Tax Math, Settings & Spreadsheet Mode", () => {
  it("#1-#5: splits sidebar navigation cleanly with independent live counts across unlock and lock -> re-unlock", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "Alpha Visa",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "-120000",
          converted_balance_minor: "-120000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "Beta Mastercard",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "-45000",
          converted_balance_minor: "-45000",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          last_checked: "2026-10-01",
          staleness: "stale",
        }),
        makeQaRow({
          id: 3,
          name: "Main Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "850000",
          converted_balance_minor: "850000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 4,
          name: "Index Brokerage",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "4200000",
          converted_balance_minor: "4200000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 5,
          name: "Work 401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "9000000",
          converted_balance_minor: "9000000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 6,
          name: "College 529",
          kind: "education",
          subtype: "529",
          bucket: "retirement",
          balance_minor: "1500000",
          converted_balance_minor: "1500000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 7,
          name: "Primary Mortgage",
          kind: "loan",
          subtype: "mortgage",
          bucket: "liability",
          balance_minor: "22000000",
          converted_balance_minor: "22000000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
      ],
      properties: [
        {
          id: 1,
          nickname: "Oak Home",
          kind: "primary_residence",
          street: null,
          locality: null,
          region: null,
          postal_code: null,
          country: null,
          acquired_on: "2022-05-01",
          closed_on: null,
          value_minor: "50000000",
          value_as_of: "2026-11-01",
          value_basis: null,
          hoa_amount_minor: null,
          hoa_cadence: null,
          property_tax_amount_minor: null,
          property_tax_cadence: null,
          linked_loan_id: 7,
          linked_loan_name: "Primary Mortgage",
          linked_loan_balance_minor: "22000000",
          linked_policy_id: null,
          equity_minor: "28000000",
          bucket: "real_estate",
          counts_toward_net_worth: true,
          business: false,
          notes: null,
          version: 1,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        },
      ],
      vehicles: [
        {
          id: 1,
          nickname: "Family Sedan",
          owner_person_id: 1,
          owner_name: "qa-verify-adult-1",
          owner_color: "#2D7FF9",
          year: 2024,
          make: "Honda",
          model: "Accord",
          has_vin: false,
          plate: null,
          plate_region: null,
          current_odometer_miles: 18500,
          current_odometer_as_of: "2026-11-01",
          value_minor: "2400000",
          value_as_of: "2026-11-01",
          bucket: "other_asset",
          counts_toward_net_worth: false,
          business: false,
          notes: null,
          version: 1,
          linked_policy_ids: [1],
          warranties: [],
        },
      ],
      policies: [
        {
          id: 1,
          policy_type: "auto",
          carrier_name: "SafeRoad Mutual",
          has_policy_number: false,
          premium_amount_minor: "140000",
          premium_cadence: "annual",
          autopay: true,
          pay_from_account_id: null,
          pay_from_account_name: null,
          renewal_date: "2027-04-01",
          next_premium_on: null,
          linked_property_id: null,
          linked_property_nickname: null,
          cash_value_minor: null,
          cash_value_as_of: null,
          cash_value_bucket: "other_asset",
          cash_value_counts_toward_net_worth: false,
          no_autopay_warning: false,
          business: false,
          login_id: null,
          login_url: null,
          login_username: null,
          notes: null,
          version: 1,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
          linked_vehicle_ids: [1],
          coverages: [],
          beneficiaries: [],
        },
      ],
      benefits: [
        {
          id: 1,
          person_id: 1,
          person_name: "qa-verify-adult-1",
          program_name: "Social Security",
          login_id: null,
          login_url: "https://ssa.example.test",
          login_username: "adult1",
          notes: "Annual statement reviewed",
          version: 1,
        },
      ],
    });

    render(<App client={backend.client} />);

    await waitFor(() => {
      expect(screen.getByTestId("nav-count-credit-cards")).toHaveTextContent("2");
      expect(screen.getByTestId("nav-count-bank-accounts")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-investments")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-retirement")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-education")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-benefits")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-assets-property")).toHaveTextContent("3");
      expect(screen.getByTestId("nav-count-insurance")).toHaveTextContent("1");
    });

    // Dedicated Credit cards screen has NO inner Cash tab
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");
    expect(screen.queryByRole("tab", { name: /Cash/i })).not.toBeInTheDocument();
    expect(screen.getByTestId("card-row-1")).toBeInTheDocument();

    // Dedicated Bank accounts screen has NO inner Cards tab
    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");
    expect(screen.queryByRole("tab", { name: /Credit cards/i })).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-3")).toBeInTheDocument();

    // Renamed Investments screen keeps Accounts | FX quotes & currencies cleanly inside
    await user.click(screen.getByRole("button", { name: /^Investments/i }));
    expect(await screen.findByRole("heading", { name: "Investments" })).toBeInTheDocument();
    expect(screen.getByTestId("inv-tab-accounts")).toBeInTheDocument();
    expect(screen.getByTestId("inv-tab-quotes")).toBeInTheDocument();

    // Split Retirement, Education, and Benefits screens
    await user.click(screen.getByRole("button", { name: /^Retirement/i }));
    expect(await screen.findByTestId("ret-row-5")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-row-6")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Education/i }));
    expect(await screen.findByTestId("education-screen")).toBeInTheDocument();
    expect(await screen.findByTestId("edu-acct-row-6")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-row-5")).not.toBeInTheDocument();
    expect(screen.getByTestId("edu-tab-accounts")).toBeInTheDocument();
    expect(screen.getByTestId("edu-tab-school")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Benefits/i }));
    expect(await screen.findByTestId("benefits-screen")).toBeInTheDocument();
    expect(await screen.findByTestId("benefit-row-1")).toHaveTextContent("Social Security");

    // Assets & property has Properties | Vehicles | Loans tabs; Insurance has Policies only
    await user.click(screen.getByRole("button", { name: /^Assets & property/i }));
    expect(await screen.findByRole("heading", { name: "Assets & property" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Properties/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Vehicles/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Loans/i })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Vehicles/i }));
    expect(await screen.findByTestId("vehicle-row-1")).toHaveTextContent("Family Sedan");

    await user.click(screen.getByRole("button", { name: /^Insurance/i }));
    expect(await screen.findByRole("heading", { name: "Insurance" })).toBeInTheDocument();
    expect(await screen.findByTestId("policy-row-1")).toHaveTextContent("SafeRoad Mutual");
    expect(screen.queryByRole("tab", { name: /Vehicles/i })).not.toBeInTheDocument();

    // Lock and re-unlock -> sidebar counts reload fresh with zero stale bleed
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByTestId("lock-privacy-curtain");
    await user.click(screen.getByRole("button", { name: "Enter passphrase to unlock" }));
    await user.type(await screen.findByLabelText("Passphrase"), "validpass123");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));

    await waitFor(() => {
      expect(screen.getByTestId("nav-count-credit-cards")).toHaveTextContent("2");
      expect(screen.getByTestId("nav-count-bank-accounts")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-assets-property")).toHaveTextContent("3");
      expect(screen.getByTestId("nav-count-insurance")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-benefits")).toHaveTextContent("1");
    });
  });

  it("#6: unifies Budget recurring bills and utility providers under a single Bills tab with filter chips and matching count", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    await backend.client.createBudgetLine({
      name: "Fiber Bill",
      amount_minor: "7000",
      amount_kind: "fixed",
      cadence: "monthly",
      category: "utilities",
      autopay: true,
      included: true,
    });
    await backend.client.createService({
      name: "City Water",
      provider_name: "Metro Water Co",
      rate_text: "$45/mo tiered",
      autopay: true,
    });

    render(<App client={backend.client} />);

    // Unified budget count = 1 bill + 1 unlinked service = 2
    await waitFor(() => {
      expect(screen.getByTestId("nav-count-budget")).toHaveTextContent("2");
    });

    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    await screen.findByTestId("budget-screen");

    // No separate "Services & utilities" top-level tab
    expect(screen.queryByRole("tab", { name: /Services & utilities/i })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Bills/i })).toHaveTextContent("2");
    expect(screen.getByRole("tab", { name: /Income & employment/i })).toBeInTheDocument();

    // Both the recurring bill and unlinked utility provider render together under All
    expect(await screen.findByTestId("budget-line-row-1")).toHaveTextContent("Fiber Bill");
    expect(await screen.findByTestId("budget-svc-row-1")).toHaveTextContent("City Water");

    // Filter chips narrow cleanly between Recurring bills and Utilities & providers
    await user.click(screen.getByTestId("bgt-filter-bills"));
    expect(screen.getByTestId("budget-line-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-svc-row-1")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("bgt-filter-services"));
    expect(screen.queryByTestId("budget-line-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-svc-row-1")).toBeInTheDocument();

    await user.click(screen.getByTestId("bgt-filter-all"));
    expect(screen.getByTestId("budget-line-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("budget-svc-row-1")).toBeInTheDocument();
  });

  it("#7: opens Contributions directly on the per-person Household Dashboard with progress bars, status pills, and 1-click actions", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 10,
          name: "Adult1 Roth IRA",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "1500000",
          converted_balance_minor: "1500000",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 11,
          name: "Adult2 401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "4000000",
          converted_balance_minor: "4000000",
          owner_ids: [2],
          owner_names: ["qa-verify-adult-2"],
          primary_owner_color: "#00A878",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 12,
          name: "Adult1 Unlimited 529",
          kind: "education",
          subtype: "529",
          bucket: "retirement",
          balance_minor: "1200000",
          converted_balance_minor: "1200000",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 13,
          name: "Adult2 Unlimited 529",
          kind: "education",
          subtype: "529",
          bucket: "retirement",
          balance_minor: "600000",
          converted_balance_minor: "600000",
          owner_ids: [2],
          owner_names: ["qa-verify-adult-2"],
          primary_owner_color: "#00A878",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });

    await backend.client.upsertContributionLimit({
      person_id: 1,
      subtype_id: 2,
      tax_year: 2026,
      limit_amount_minor: "700000",
    });
    await backend.client.upsertContributionLimit({
      person_id: 2,
      subtype_id: 3,
      tax_year: 2026,
      limit_amount_minor: "2350000",
    });
    await backend.client.addContributionEntry({
      account_id: 10,
      contributed_on: "2026-06-01",
      tax_year: 2026,
      amount_minor: "700000",
      source: "employee",
    });
    // Unlimited 529 contribution MUST NOT falsely push Adult 1 into "Over limit" or skew 100%
    await backend.client.addContributionEntry({
      account_id: 12,
      contributed_on: "2026-06-15",
      tax_year: 2026,
      amount_minor: "500000",
      source: "employee",
    });
    await backend.client.addContributionEntry({
      account_id: 11,
      contributed_on: "2026-06-01",
      tax_year: 2026,
      amount_minor: "1175000",
      source: "employee",
    });
    // Unlimited 529 contribution MUST NOT subtract from Adult 2's 401(k) remaining room ($11,750)
    await backend.client.addContributionEntry({
      account_id: 13,
      contributed_on: "2026-06-15",
      tax_year: 2026,
      amount_minor: "300000",
      source: "employee",
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Contributions/i }));

    // Dashboard tab is selected by default
    expect(screen.getByRole("tab", { name: /^Dashboard/i })).toHaveAttribute("aria-selected", "true");
    const grid = await screen.findByTestId("ctr-dashboard-grid");

    // Adult 1: $7k/$7k Roth IRA + $5k unlimited 529 -> $12k total YTD, $7k limit, $0 remaining, "At limit" (NEVER "Over limit"!)
    const card1 = within(grid).getByTestId("ctr-person-card-1");
    expect(card1).toHaveTextContent("qa-verify-adult-1");
    expect(within(card1).getByTestId("ctr-person-ytd-1")).toHaveTextContent("$12,000.00");
    expect(within(card1).getByTestId("ctr-person-limit-1")).toHaveTextContent("$7,000.00");
    expect(within(card1).getByTestId("ctr-person-rem-1")).toHaveTextContent("$0.00");
    expect(within(card1).getByTestId("ctr-person-status-1")).toHaveTextContent("At limit");
    expect(within(card1).getByTestId("ctr-person-pct-1")).toHaveTextContent("100% used");

    // Adult 2: $11,750/$23,500 401(k) + $3k unlimited 529 -> $14,750 total YTD, $11,750 remaining (unreduced by 529!), 50% used
    const card2 = within(grid).getByTestId("ctr-person-card-2");
    expect(card2).toHaveTextContent("qa-verify-adult-2");
    expect(within(card2).getByTestId("ctr-person-ytd-2")).toHaveTextContent("$14,750.00");
    expect(within(card2).getByTestId("ctr-person-limit-2")).toHaveTextContent("$23,500.00");
    expect(within(card2).getByTestId("ctr-person-rem-2")).toHaveTextContent("$11,750.00");
    expect(within(card2).getByTestId("ctr-person-status-2")).toHaveTextContent("Room left");
    expect(within(card2).getByTestId("ctr-person-pct-2")).toHaveTextContent("50% used");

    // 1-click + Log contribution jumps to Entries with person's account pre-selected
    await user.click(within(card2).getByTestId("ctr-dash-log-2"));
    const entryForm = await screen.findByTestId("ctr-entry-form");
    expect(
      (within(entryForm).getByLabelText("Retirement / education account") as HTMLSelectElement)
        .value,
    ).toBe("11");

    // Return to Dashboard and click Edit limit -> jumps to Limits tab pre-filled
    await user.click(screen.getByRole("tab", { name: /^Dashboard/i }));
    await user.click(screen.getByTestId("ctr-room-edit-limit-2-3"));
    const limitForm = await screen.findByTestId("ctr-limit-form");
    expect(within(limitForm).getByLabelText("Annual limit amount")).toHaveValue("23500.00");
  });

  it("#8: computes Tax Payments with processor fees ON TOP of tax paid (IRS credit never reduced by fee)", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
    await screen.findByTestId("tax-screen");

    // Create 2026 tax year without quarterly seed, add one $10,000 installment
    await user.click(
      within(screen.getByTestId("tax-create-year-form")).getByLabelText(
        /Seed US quarterly installments/i,
      ),
    );
    await user.click(
      within(screen.getByTestId("tax-create-year-form")).getByRole("button", {
        name: "Create tax year",
      }),
    );

    const instForm = await screen.findByTestId("tax-inst-form");
    await user.type(within(instForm).getByLabelText("Period label"), "Q1 Estimated");
    await user.type(within(instForm).getByLabelText("Due date (YYYY-MM-DD)"), "2026-04-15");
    await user.type(within(instForm).getByLabelText("Amount due (leave blank if unknown)"), "10000.00");
    await user.click(within(instForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("tax-inst-row-1");

    // Record $6,000.00 Tax paid (IRS) + $105.00 Processor fee
    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    const payForm = await screen.findByTestId("tax-pay-form");
    expect(screen.getByTestId("tax-pay-fee-help")).toHaveTextContent(
      /do not reduce the tax credited to the IRS/i,
    );

    await user.type(within(payForm).getByLabelText("Tax paid (IRS)"), "6000.00");
    await user.type(
      within(payForm).getByLabelText("Processor fee (added on top, does not reduce IRS credit)"),
      "105.00",
    );
    await user.click(within(payForm).getByRole("button", { name: "Save" }));

    // Row displays: Tax paid $6,000, Fee $105, Total charged $6,105, Tax credited (IRS) $6,000
    const payRow = await screen.findByTestId("tax-pay-row-1");
    expect(within(payRow).getByTestId("tax-pay-amount-1")).toHaveTextContent("$6,000.00");
    expect(within(payRow).getByTestId("tax-pay-fee-1")).toHaveTextContent("$105.00");
    expect(within(payRow).getByTestId("tax-pay-total-1")).toHaveTextContent("$6,105.00");
    expect(within(payRow).getByTestId("tax-pay-net-1")).toHaveTextContent("$6,000.00");

    // Year summary: IRS paid $6,000, Fees $105, Out-of-pocket $6,105, Remaining due $4,000 (NOT $4,105!)
    expect(screen.getByTestId("tax-summary-net-paid")).toHaveTextContent("$6,000.00");
    expect(screen.getByTestId("tax-summary-fees")).toHaveTextContent("$105.00");
    expect(screen.getByTestId("tax-summary-out-of-pocket")).toHaveTextContent("$6,105.00");
    expect(screen.getByTestId("tax-summary-remaining")).toHaveTextContent("$4,000.00");
  });

  it("#9: saves live Ledger & Security settings, runs Health Check & Audit Log, saves Reminders, and enforces Workflow & Appearance preferences", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: {
        default_start_screen: "bank-accounts",
        default_account_status: "all",
        date_format: "eu",
        clipboard_clear_seconds: 15,
      },
      accounts: [
        makeQaRow({
          id: 1,
          name: "Active Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "Zero Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 3,
          name: "Closed Savings",
          kind: "savings",
          bucket: "cash",
          closed_on: "2026-08-01",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          last_checked: "2026-08-01",
          staleness: "stale",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // 1. Default start screen ("bank-accounts") honored on unlock + default_account_status ("all") shows closed row!
    await screen.findByTestId("bank-accounts-screen");
    expect(await screen.findByTestId("cash-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("cash-status-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("cash-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("cash-row-3")).toBeInTheDocument();

    // Open Settings
    await user.click(screen.getByTestId("topbar-settings-btn"));
    await screen.findByTestId("settings-page");

    // 2. Appearance blade: toggle Show Sidebar Counts off & Privacy Mask Amounts on
    await user.click(screen.getByTestId("settings-show-sidebar-counts"));
    await user.click(screen.getByTestId("settings-mask-amounts"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "save_device_settings" &&
            (c.args?.settings as { show_sidebar_counts?: boolean; mask_amounts?: boolean })
              ?.show_sidebar_counts === false &&
            (c.args?.settings as { mask_amounts?: boolean })?.mask_amounts === true,
        ),
      ).toBe(true);
    });

    // 3. Workflow & Defaults blade: enable Hide $0.00 balances + switch Date Format to ISO
    await user.click(screen.getByTestId("settings-blade-workflow"));
    await screen.findByTestId("settings-panel-workflow");
    expect(screen.getByTestId("settings-date-format")).toHaveValue("eu");
    await user.selectOptions(screen.getByTestId("settings-date-format"), "iso");
    await user.click(screen.getByTestId("settings-hide-zero-balances"));

    // 4. Ledger & Security blade: live edit currency, timezone, auto-lock preset, fresh/aging days, include_entities
    await user.click(screen.getByTestId("settings-blade-ledger-security"));
    await screen.findByTestId("settings-panel-ledger-security");

    // Date format ISO formats today as 2026-11-26
    expect(screen.getByTestId("settings-book-today")).toHaveTextContent("2026-11-26");

    await user.selectOptions(screen.getByTestId("settings-book-currency"), "THB");
    await user.selectOptions(screen.getByTestId("settings-book-timezone"), "America/Chicago");
    await user.click(screen.getByTestId("settings-idle-preset-30"));
    const freshInput = screen.getByTestId("settings-book-fresh-days");
    await user.clear(freshInput);
    await user.type(freshInput, "10");
    const agingInput = screen.getByTestId("settings-book-aging-days");
    await user.clear(agingInput);
    await user.type(agingInput, "21");
    await user.click(screen.getByTestId("settings-book-include-entities"));
    await user.click(screen.getByTestId("settings-book-save-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("settings-default-currency-value")).toHaveTextContent("Currency: THB");
      expect(screen.getByTestId("settings-autolock-value")).toHaveTextContent("Auto-lock: 30 min");
      expect(screen.getByTestId("settings-book-today")).toHaveTextContent("America/Chicago");
    });

    // Book Health Check & Audit Log viewer
    await user.click(screen.getByTestId("settings-health-check-btn"));
    expect(await screen.findByTestId("settings-health-result")).toBeInTheDocument();
    const auditTable = await screen.findByTestId("settings-audit-table");
    expect(auditTable).toHaveTextContent("book_settings");
    expect(auditTable).toHaveTextContent("Updated currency=THB");

    // 5. Reminders & Alerts blade: edit lead days & save
    await user.click(screen.getByTestId("settings-blade-reminders"));
    await screen.findByTestId("settings-panel-reminders");
    const policyDays = screen.getByTestId("settings-rem-policy-days");
    await user.clear(policyDays);
    await user.type(policyDays, "45");
    await user.click(screen.getByTestId("settings-reminders-save-btn"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "update_agenda_settings" &&
            (c.args?.req as { policy_renewal_days?: number })?.policy_renewal_days === 45,
        ),
      ).toBe(true);
    });

    // 6. Back to Ledger -> sidebar counts hidden, Zero Checking hidden by show_zero_balances=false, masked amounts active
    await user.click(screen.getByTestId("settings-back-btn"));
    await screen.findByTestId("bank-accounts-screen");
    expect(screen.queryByTestId("nav-count-bank-accounts")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cash-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-1")).toBeInTheDocument();
    expect(document.querySelector(".amount-masked")).not.toBeNull();
  });

  it("#10: switches cleanly between Boxes and Spreadsheet mode with inline balance editing, Enter-to-advance, and 1-click Confirm Unchanged", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 10,
          name: "Alpha Card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "-100000",
          converted_balance_minor: "-100000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
          last_checked: "2026-10-01",
          staleness: "stale",
        }),
        makeQaRow({
          id: 11,
          name: "Beta Card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "-25000",
          converted_balance_minor: "-25000",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          last_checked: "2026-10-01",
          staleness: "stale",
        }),
        makeQaRow({
          id: 12,
          name: "Daily Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "400000",
          converted_balance_minor: "400000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 13,
          name: "Growth Brokerage",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 14,
          name: "Roth IRA",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "1800000",
          converted_balance_minor: "1800000",
          credit_limit_minor: null,
          annual_fee_minor: null,
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Credit cards (defaults to Boxes mode)
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("cards-list");

    // Flip to Spreadsheet mode via quick ViewModeToggle
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    await screen.findByTestId("credit-cards-spreadsheet");

    // Inline edit Alpha Card balance -> press Enter -> saves via save_balance AND advances focus to Beta Card!
    await user.click(screen.getByTestId("cc-sheet-balance-10"));
    const balInput = await screen.findByTestId("cc-sheet-balance-10-input");
    await user.clear(balInput);
    await user.type(balInput, "-1850.00{Enter}");

    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-balance-10")).toHaveTextContent("-$1,850.00");
      expect(document.activeElement).toBe(screen.getByTestId("cc-sheet-balance-11-input"));
    });

    // 1-click Confirm Unchanged on Beta Card -> stamps today and turns fresh
    await user.click(screen.getByTestId("cc-sheet-confirm-11"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "save_balance" &&
            (c.args?.req as { account_id?: number; edit?: { kind?: string } })?.account_id === 11 &&
            (c.args?.req as { edit?: { kind?: string } })?.edit?.kind === "confirm_unchanged",
        ),
      ).toBe(true);
    });

    // Global Spreadsheet mode persists across Bank Accounts, Investments, Retirement, Assets & Property, Insurance, Budget, Loyalty, and Register!
    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));
    expect(await screen.findByTestId("bank-accounts-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Investments/i }));
    expect(await screen.findByTestId("investments-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Retirement/i }));
    expect(await screen.findByTestId("retirement-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Assets & property/i }));
    expect(await screen.findByTestId("properties-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Insurance/i }));
    expect(await screen.findByTestId("insurance-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    expect(await screen.findByTestId("budget-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Loyalty programs/i }));
    expect(await screen.findByTestId("loyalty-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Register/i }));
    const regGrid = await screen.findByTestId("register-grid");
    expect(regGrid).toHaveClass("grid-shell--spreadsheet");
  });
});
