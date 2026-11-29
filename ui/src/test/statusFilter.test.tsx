import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { StatusFilterBar } from "@/components/StatusFilterBar";
import type { PolicyRowDto, PropertyRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function buildFullOpenClosedBackend() {
  const today = "2026-11-26";
  const properties: PropertyRowDto[] = [
    {
      id: 1,
      nickname: "qa-open-home",
      kind: "primary_residence",
      acquired_on: "2020-01-15",
      closed_on: null,
      value_minor: "50000000", // $500,000
      value_as_of: today,
      linked_loan_id: null,
      linked_loan_name: null,
      linked_loan_balance_minor: null,
      linked_policy_id: null,
      equity_minor: "50000000",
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
    {
      id: 2,
      nickname: "qa-closed-condo",
      kind: "rental",
      acquired_on: "2018-05-01",
      closed_on: "2025-09-15",
      value_minor: "35000000", // $350,000 sold/closed -> MUST NOT pollute active totals
      value_as_of: "2025-09-15",
      linked_loan_id: null,
      linked_loan_name: null,
      linked_loan_balance_minor: null,
      linked_policy_id: null,
      equity_minor: "35000000",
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
  ];

  const policies: PolicyRowDto[] = [
    {
      id: 1,
      policy_type: "home",
      carrier_name: "qa-active-carrier",
      has_policy_number: false,
      term_start: "2026-01-01",
      term_end: "2027-01-01",
      renewal_date: "2027-01-01",
      premium_amount_minor: "150000",
      premium_cadence: "annual",
      next_premium_on: "2027-01-01",
      autopay: true,
      linked_vehicle_ids: [],
      cash_value_bucket: "retirement",
      cash_value_counts_toward_net_worth: false,
      no_autopay_warning: false,
      business: false,
      notes: null,
      version: 1,
      owner_ids: [1],
      owner_names: ["qa-verify-adult-1"],
      primary_owner_color: "#2D7FF9",
      is_joint: false,
      coverages: [],
      beneficiaries: [],
    },
    {
      id: 2,
      policy_type: "auto",
      carrier_name: "qa-expired-carrier",
      has_policy_number: false,
      term_start: "2024-01-01",
      term_end: "2025-12-31",
      renewal_date: null,
      premium_amount_minor: "90000",
      premium_cadence: "annual",
      next_premium_on: null,
      autopay: false,
      linked_vehicle_ids: [],
      cash_value_bucket: "retirement",
      cash_value_counts_toward_net_worth: false,
      no_autopay_warning: false,
      business: false,
      notes: null,
      version: 1,
      owner_ids: [1],
      owner_names: ["qa-verify-adult-1"],
      primary_owner_color: "#2D7FF9",
      is_joint: false,
      coverages: [],
      beneficiaries: [],
    },
  ];

  return createMockBackend({
    unlocked: true,
    today,
    properties,
    policies,
    accounts: [
      // Open + Closed Credit Cards
      makeQaRow({
        id: 101,
        name: "qa-open-card",
        kind: "credit_card",
        bucket: "liability",
        balance_minor: "100000", // $1,000
        converted_balance_minor: "100000",
        credit_limit_minor: "1000000", // $10,000 -> 10% util
        annual_fee_minor: "9500",
        utilization: 0.1,
        closed_on: null,
        staleness: "fresh",
        last_checked: today,
      }),
      makeQaRow({
        id: 102,
        name: "qa-closed-card",
        kind: "credit_card",
        bucket: "liability",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: "2500000", // $25,000 -> MUST NOT inflate open card limit/util
        annual_fee_minor: "55000",
        utilization: 0,
        closed_on: "2026-04-15",
        staleness: "fresh",
        last_checked: "2026-04-15",
      }),
      // Open + Closed Cash Accounts
      makeQaRow({
        id: 201,
        name: "qa-open-checking",
        kind: "checking",
        bucket: "cash",
        balance_minor: "400000", // $4,000
        converted_balance_minor: "400000",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: null,
        staleness: "fresh",
        last_checked: today,
      }),
      makeQaRow({
        id: 202,
        name: "qa-closed-savings",
        kind: "savings",
        bucket: "cash",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: "2026-03-01",
        staleness: "fresh",
        last_checked: "2026-03-01",
      }),
      // Open + Closed Investments
      makeQaRow({
        id: 301,
        name: "qa-open-brokerage",
        kind: "brokerage",
        bucket: "invested",
        balance_minor: "2500000", // $25,000
        converted_balance_minor: "2500000",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: null,
        staleness: "fresh",
        last_checked: today,
      }),
      makeQaRow({
        id: 302,
        name: "qa-closed-brokerage",
        kind: "brokerage",
        bucket: "invested",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: "2025-11-10",
        staleness: "fresh",
        last_checked: "2025-11-10",
      }),
      // Open + Closed Retirement
      makeQaRow({
        id: 401,
        name: "qa-open-ira",
        kind: "retirement",
        subtype: "roth_ira",
        bucket: "retirement",
        balance_minor: "5000000", // $50,000
        converted_balance_minor: "5000000",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: null,
        staleness: "fresh",
        last_checked: today,
      }),
      makeQaRow({
        id: 402,
        name: "qa-closed-401k",
        kind: "retirement",
        subtype: "401k",
        bucket: "retirement",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: "2026-01-20",
        staleness: "fresh",
        last_checked: "2026-01-20",
      }),
      // Open + Closed Loans
      makeQaRow({
        id: 501,
        name: "qa-open-mortgage",
        kind: "loan",
        subtype: "mortgage",
        bucket: "liability",
        balance_minor: "20000000", // $200,000
        converted_balance_minor: "20000000",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: null,
        staleness: "fresh",
        last_checked: today,
      }),
      makeQaRow({
        id: 502,
        name: "qa-closed-auto-loan",
        kind: "loan",
        subtype: "auto",
        bucket: "liability",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: null,
        annual_fee_minor: null,
        closed_on: "2026-02-28",
        staleness: "fresh",
        last_checked: "2026-02-28",
      }),
    ],
  });
}

describe("Open / Closed / All status filtering across every account & asset screen", () => {
  it("Register defaults to Open, switches cleanly to Closed (only closed) and All, and Clear filters resets to Open", async () => {
    const user = userEvent.setup();
    const backend = buildFullOpenClosedBackend();

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));

    // Default Open: 5 open accounts, 0 closed accounts
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("5 rows");
    });
    expect(screen.getByTestId("register-status-filter-open")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("register-status-filter-closed")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("register-status-filter-all")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("balance-cell-101")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-102")).not.toBeInTheDocument();

    // Switch to Closed -> requests include_closed: true and shows ONLY the 5 closed accounts
    await user.click(screen.getByTestId("register-status-filter-closed"));
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("5 rows");
      expect(screen.getByTestId("balance-cell-102")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("balance-cell-101")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-closed-badge-102")).toHaveTextContent("Closed");
    expect(
      backend.calls.some(
        (c) =>
          c.command === "list_accounts" &&
          (c.args?.filter as { include_closed?: boolean } | undefined)?.include_closed === true,
      ),
    ).toBe(true);

    // Closed-only credit card footer MUST NOT include closed card's $25,000 limit
    await user.click(screen.getByRole("button", { name: "Expand register summary" }));
    expect(screen.getByTestId("footer-card-limit")).toHaveTextContent("$0.00");

    // Switch to All -> shows all 10 accounts (5 open + 5 closed), open card limit stays $10,000
    await user.click(screen.getByTestId("register-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("10 rows");
    });
    expect(screen.getByTestId("balance-cell-101")).toBeInTheDocument();
    expect(screen.getByTestId("balance-cell-102")).toBeInTheDocument();
    expect(screen.getByTestId("footer-card-limit")).toHaveTextContent("$10,000.00");

    // Clear filters resets back to Open (include_closed: false)
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => {
      expect(screen.getByTestId("register-status-filter-open")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("5 rows");
      expect(screen.queryByTestId("balance-cell-102")).not.toBeInTheDocument();
    });
  });

  it("Cards & Cash filters both Credit Cards and Cash tabs independently (Open default, Closed only, All) while keeping card utilization invariant", async () => {
    const user = userEvent.setup();
    const backend = buildFullOpenClosedBackend();

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));

    // Credit Cards tab: defaults to Open (only qa-open-card)
    await screen.findByTestId("card-row-101");
    expect(screen.queryByTestId("card-row-102")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-status-filter-open")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("footer-card-limit")).toHaveTextContent("$10,000.00");
    expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent("10.0%");

    // Switch Credit Cards to Closed -> fetches list_cards with include_closed: true, shows ONLY closed card + Closed badge
    await user.click(screen.getByTestId("cards-status-filter-closed"));
    await screen.findByTestId("card-row-102");
    expect(screen.queryByTestId("card-row-101")).not.toBeInTheDocument();
    expect(screen.getByTestId("card-closed-badge-102")).toHaveTextContent(/Closed/i);
    expect(screen.getByTestId("footer-card-limit")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent("-");
    expect(
      backend.calls.some(
        (c) =>
          c.command === "list_cards" &&
          (c.args?.filter as { include_closed?: boolean } | undefined)?.include_closed === true,
      ),
    ).toBe(true);

    // Switch Credit Cards to All -> shows both cards; limit & utilization remain $10,000 / 10.0% (closed card excluded!)
    await user.click(screen.getByTestId("cards-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("card-row-101")).toBeInTheDocument();
      expect(screen.getByTestId("card-row-102")).toBeInTheDocument();
    });
    expect(screen.getByTestId("footer-card-limit")).toHaveTextContent("$10,000.00");
    expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent("10.0%");

    // Bank Accounts screen: still defaults to Open independently!
    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("cash-row-201");
    expect(screen.queryByTestId("cash-row-202")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-status-filter-open")).toHaveAttribute("aria-pressed", "true");

    // Switch Cash to Closed -> fetches list_cash_accounts with include_closed: true, shows ONLY closed cash account + Closed badge
    await user.click(screen.getByTestId("cash-status-filter-closed"));
    await screen.findByTestId("cash-row-202");
    expect(screen.queryByTestId("cash-row-201")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-closed-badge-202")).toHaveTextContent(/Closed/i);
    expect(
      backend.calls.some(
        (c) =>
          c.command === "list_cash_accounts" &&
          (c.args?.filter as { include_closed?: boolean } | undefined)?.include_closed === true,
      ),
    ).toBe(true);

    // Switch Cash to All -> shows both open and closed cash accounts
    await user.click(screen.getByTestId("cash-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("cash-row-201")).toBeInTheDocument();
      expect(screen.getByTestId("cash-row-202")).toBeInTheDocument();
    });
  });

  it("Investments and Retirement screens default to Open, fetch include_closed: true for Closed/All, and show Closed badges", async () => {
    const user = userEvent.setup();
    const backend = buildFullOpenClosedBackend();

    render(<App client={backend.client} />);

    // Investments screen
    await user.click(await screen.findByRole("button", { name: /Investments/i }));
    await screen.findByTestId("inv-row-301");
    expect(screen.queryByTestId("inv-row-302")).not.toBeInTheDocument();
    expect(screen.getByTestId("investments-status-filter-open")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("investments-status-filter-closed"));
    await screen.findByTestId("inv-row-302");
    expect(screen.queryByTestId("inv-row-301")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-closed-badge-302")).toHaveTextContent(/Closed/i);
    expect(
      backend.calls.some(
        (c) =>
          c.command === "list_investments" &&
          (c.args?.filter as { include_closed?: boolean } | undefined)?.include_closed === true,
      ),
    ).toBe(true);

    await user.click(screen.getByTestId("investments-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("inv-row-301")).toBeInTheDocument();
      expect(screen.getByTestId("inv-row-302")).toBeInTheDocument();
    });

    // Retirement & Education screen
    await user.click(await screen.findByRole("button", { name: /Retirement/i }));
    await screen.findByTestId("ret-row-401");
    expect(screen.queryByTestId("ret-row-402")).not.toBeInTheDocument();
    expect(screen.getByTestId("retirement-status-filter-open")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("retirement-status-filter-closed"));
    await screen.findByTestId("ret-row-402");
    expect(screen.queryByTestId("ret-row-401")).not.toBeInTheDocument();
    expect(screen.getByTestId("ret-closed-badge-402")).toHaveTextContent(/Closed/i);
    expect(
      backend.calls.some(
        (c) =>
          c.command === "list_retirement_and_education" &&
          (c.args?.filter as { include_closed?: boolean } | undefined)?.include_closed === true,
      ),
    ).toBe(true);

    await user.click(screen.getByTestId("retirement-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("ret-row-401")).toBeInTheDocument();
      expect(screen.getByTestId("ret-row-402")).toBeInTheDocument();
    });
  });

  it("Loans & Property and Insurance Policies filter Open/Active default, Closed/Inactive only, and All while keeping Property totals invariant", async () => {
    const user = userEvent.setup();
    const backend = buildFullOpenClosedBackend();

    render(<App client={backend.client} />);

    // Assets & Property -> defaults to Properties tab, Open only
    await user.click(await screen.findByRole("button", { name: /^Assets & property/i }));
    await screen.findByTestId("property-row-1");
    expect(screen.queryByTestId("property-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("properties-status-filter-open")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("prop-footer-value")).toHaveTextContent("$500,000.00");

    // Switch Properties to Closed -> fetches list_properties with include_closed: true, shows ONLY closed property
    await user.click(screen.getByTestId("properties-status-filter-closed"));
    await screen.findByTestId("property-row-2");
    expect(screen.queryByTestId("property-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("property-closed-badge-2")).toHaveTextContent(/Closed/i);
    expect(screen.getByTestId("prop-footer-value")).toHaveTextContent("$0.00");
    expect(
      backend.calls.some(
        (c) =>
          c.command === "list_properties" &&
          (c.args?.filter as { include_closed?: boolean } | undefined)?.include_closed === true,
      ),
    ).toBe(true);

    // Switch Properties to All -> shows both, active total stays $500,000 (closed $350,000 property excluded!)
    await user.click(screen.getByTestId("properties-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("property-row-1")).toBeInTheDocument();
      expect(screen.getByTestId("property-row-2")).toBeInTheDocument();
    });
    expect(screen.getByTestId("prop-footer-value")).toHaveTextContent("$500,000.00");

    // Switch to Loans tab -> defaults to Open only
    await user.click(screen.getByRole("tab", { name: /Loans/i }));
    await screen.findByTestId("loan-row-501");
    expect(screen.queryByTestId("loan-row-502")).not.toBeInTheDocument();
    expect(screen.getByTestId("loans-status-filter-open")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("loans-status-filter-closed"));
    await screen.findByTestId("loan-row-502");
    expect(screen.queryByTestId("loan-row-501")).not.toBeInTheDocument();
    expect(screen.getByTestId("loan-closed-badge-502")).toHaveTextContent(/Closed/i);
    expect(
      backend.calls.some(
        (c) =>
          c.command === "list_loans" &&
          (c.args?.filter as { include_closed?: boolean } | undefined)?.include_closed === true,
      ),
    ).toBe(true);

    await user.click(screen.getByTestId("loans-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("loan-row-501")).toBeInTheDocument();
      expect(screen.getByTestId("loan-row-502")).toBeInTheDocument();
    });

    // Insurance -> Policies defaults to Active (hides expired policy with term_end < today)
    await user.click(await screen.findByRole("button", { name: /^Insurance/i }));
    await screen.findByTestId("policy-row-1");
    expect(screen.queryByTestId("policy-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("policies-status-filter-open")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("policies-status-filter-closed"));
    await screen.findByTestId("policy-row-2");
    expect(screen.queryByTestId("policy-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("policy-inactive-badge-2")).toHaveTextContent(/Inactive/i);

    await user.click(screen.getByTestId("policies-status-filter-all"));
    await waitFor(() => {
      expect(screen.getByTestId("policy-row-1")).toBeInTheDocument();
      expect(screen.getByTestId("policy-row-2")).toBeInTheDocument();
    });
  });

  it("renders accessible role=group and localized Thai labels in StatusFilterBar", () => {
    render(
      <I18nProvider initialLocale="th">
        <StatusFilterBar value="open" onChange={() => {}} testId="th-status-filter" />
      </I18nProvider>,
    );

    const group = screen.getByRole("group", { name: "กรองตามสถานะบัญชี" });
    expect(within(group).getByRole("button", { name: "เปิดใช้งาน" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(group).getByRole("button", { name: "ปิดแล้ว" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(group).getByRole("button", { name: "ทั้งหมด" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});
