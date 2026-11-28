// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import {
  InsuranceRenewalCountdownPill,
  classifyInsuranceRenewalCountdown,
  daysUntilPolicyRenewal,
} from "@/components/InsuranceRenewalCountdownPill";
import { InsuranceVehiclesScreen } from "@/components/InsuranceVehiclesScreen";
import { InsuranceSpreadsheet } from "@/components/spreadsheet/InsuranceSpreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDto, PolicyRowDto } from "@/ipc/types";

function makePolicy(overrides: Partial<PolicyRowDto> & { id: number }): PolicyRowDto {
  return {
    policy_type: "auto",
    carrier_name: `qa-verify-carrier-${overrides.id}`,
    has_policy_number: false,
    last4: "4242",
    term_start: "2026-01-01",
    term_end: "2026-12-31",
    renewal_date: "2026-05-01",
    premium_amount_minor: "120000",
    premium_cadence: "annual",
    next_premium_on: "2026-05-01",
    autopay: true,
    pay_from_account_id: null,
    pay_from_account_name: null,
    agent_name: null,
    agent_email: null,
    agent_phone: null,
    agent_company: null,
    login_id: null,
    login_username: null,
    login_url: null,
    linked_property_id: null,
    linked_property_nickname: null,
    linked_vehicle_ids: [],
    death_benefit_minor: null,
    cash_value_minor: null,
    cash_value_as_of: null,
    cash_value_bucket: "retirement",
    cash_value_counts_toward_net_worth: false,
    no_autopay_warning: false,
    business: false,
    notes: null,
    version: 1,
    owner_ids: [1],
    owner_names: ["qa-verify-person"],
    primary_owner_color: "#2f74c0",
    is_joint: false,
    coverages: [],
    beneficiaries: [],
    ...overrides,
  };
}

const PEOPLE: PersonDto[] = [
  {
    id: 1,
    preferred_name: "qa-verify-person",
    legal_name: "qa-verify-person",
    kind: "adult",
    color: "#2f74c0",
    archived: false,
  },
];

const MOCK_CLIENT = {} as unknown as CaiShenClient;

describe("InsuranceRenewalCountdownPill strict UTC helpers", () => {
  it("computes exact UTC civil day deltas including leap-year Feb 29 and rejects invalid dates", () => {
    expect(daysUntilPolicyRenewal("2026-04-10", "2026-04-15")).toBe(-5);
    expect(daysUntilPolicyRenewal("2026-04-15", "2026-04-15")).toBe(0);
    expect(daysUntilPolicyRenewal("2026-05-15", "2026-04-15")).toBe(30);
    expect(daysUntilPolicyRenewal("2026-06-14", "2026-04-15")).toBe(60);
    expect(daysUntilPolicyRenewal("2026-06-15", "2026-04-15")).toBe(61);

    // Leap year 2024 Feb 29 transitions
    expect(daysUntilPolicyRenewal("2024-02-29", "2024-02-28")).toBe(1);
    expect(daysUntilPolicyRenewal("2024-03-01", "2024-02-29")).toBe(1);
    expect(daysUntilPolicyRenewal("2024-03-01", "2024-02-28")).toBe(2);
    // Non-leap year 2025 Feb 29 is invalid
    expect(daysUntilPolicyRenewal("2025-02-29", "2025-02-28")).toBeNull();

    // Blank / invalid inputs
    expect(daysUntilPolicyRenewal(null, "2026-04-15")).toBeNull();
    expect(daysUntilPolicyRenewal("", "2026-04-15")).toBeNull();
    expect(daysUntilPolicyRenewal("2026-04-15", "")).toBeNull();
    expect(daysUntilPolicyRenewal("not-a-date", "2026-04-15")).toBeNull();
  });

  it("classifies overdue, today, <=30d soon, 31..=60d upcoming, >60d scheduled, and inactive", () => {
    const today = "2026-04-15";

    expect(classifyInsuranceRenewalCountdown("2026-04-10", today)).toEqual({
      status: "overdue",
      tone: "urgent",
      daysUntilRenewal: -5,
    });
    expect(classifyInsuranceRenewalCountdown("2026-04-15", today)).toEqual({
      status: "today",
      tone: "warning",
      daysUntilRenewal: 0,
    });
    expect(classifyInsuranceRenewalCountdown("2026-04-16", today)).toEqual({
      status: "soon",
      tone: "warning",
      daysUntilRenewal: 1,
    });
    expect(classifyInsuranceRenewalCountdown("2026-05-15", today)).toEqual({
      status: "soon",
      tone: "warning",
      daysUntilRenewal: 30,
    });
    expect(classifyInsuranceRenewalCountdown("2026-05-16", today)).toEqual({
      status: "upcoming",
      tone: "info",
      daysUntilRenewal: 31,
    });
    expect(classifyInsuranceRenewalCountdown("2026-06-14", today)).toEqual({
      status: "upcoming",
      tone: "info",
      daysUntilRenewal: 60,
    });
    expect(classifyInsuranceRenewalCountdown("2026-06-15", today)).toEqual({
      status: "scheduled",
      tone: "neutral",
      daysUntilRenewal: 61,
    });

    // Inactive/closed or missing renewal date returns null
    expect(classifyInsuranceRenewalCountdown("2026-04-10", today, true)).toBeNull();
    expect(classifyInsuranceRenewalCountdown(null, today, false)).toBeNull();
  });

  it("omits rendering pills for >60d renewals and inactive policies", () => {
    const { container } = render(
      <I18nProvider>
        <InsuranceRenewalCountdownPill
          renewalDate="2026-08-01"
          today="2026-04-15"
          testId="distant-pill"
        />
        <InsuranceRenewalCountdownPill
          renewalDate="2026-04-20"
          today="2026-04-15"
          inactive
          testId="inactive-pill"
        />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("distant-pill")).not.toBeInTheDocument();
    expect(screen.queryByTestId("inactive-pill")).not.toBeInTheDocument();
    expect(container.textContent).toBe("");
  });
});

describe("Insurance renewal countdown pills across Boxes and Spreadsheet views", () => {
  const TODAY = "2026-04-15";

  const POLICIES: PolicyRowDto[] = [
    makePolicy({
      id: 1,
      carrier_name: "qa-verify-overdue",
      renewal_date: "2026-04-10", // -5d -> overdue
      term_end: "2026-12-31",
    }),
    makePolicy({
      id: 2,
      carrier_name: "qa-verify-today",
      renewal_date: "2026-04-15", // 0d -> today
      term_end: "2026-12-31",
    }),
    makePolicy({
      id: 3,
      carrier_name: "qa-verify-soon",
      renewal_date: "2026-04-30", // +15d -> soon
      term_end: "2026-12-31",
    }),
    makePolicy({
      id: 4,
      carrier_name: "qa-verify-upcoming",
      renewal_date: "2026-05-30", // +45d -> upcoming
      term_end: "2026-12-31",
    }),
    makePolicy({
      id: 5,
      carrier_name: "qa-verify-distant",
      renewal_date: "2026-09-01", // +139d -> omitted
      term_end: "2026-12-31",
    }),
    makePolicy({
      id: 6,
      carrier_name: "qa-verify-expired",
      renewal_date: "2026-04-20", // inactive because term_end < today -> omitted
      term_end: "2025-12-31",
    }),
  ];

  it("renders traffic-light renewal pills in Boxes view and omits distant and inactive policies", async () => {
    const user = userEvent.setup();

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <InsuranceVehiclesScreen
              client={MOCK_CLIENT}
              policies={POLICIES}
              people={PEOPLE}
              accounts={[]}
              properties={[]}
              viewMode="boxes"
              today={TODAY}
              lockEpoch={1}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const overduePill = screen.getByTestId("policy-renewal-pill-1");
    expect(overduePill).toHaveTextContent("Renewal overdue (5d)");
    expect(overduePill).toHaveAttribute("data-renewal-status", "overdue");
    expect(overduePill).toHaveAttribute("data-renewal-tone", "urgent");

    const todayPill = screen.getByTestId("policy-renewal-pill-2");
    expect(todayPill).toHaveTextContent("Renews today");
    expect(todayPill).toHaveAttribute("data-renewal-status", "today");
    expect(todayPill).toHaveAttribute("data-renewal-tone", "warning");

    const soonPill = screen.getByTestId("policy-renewal-pill-3");
    expect(soonPill).toHaveTextContent("Renews in 15d");
    expect(soonPill).toHaveAttribute("data-renewal-status", "soon");
    expect(soonPill).toHaveAttribute("data-renewal-tone", "warning");

    const upcomingPill = screen.getByTestId("policy-renewal-pill-4");
    expect(upcomingPill).toHaveTextContent("Renews in 45d");
    expect(upcomingPill).toHaveAttribute("data-renewal-status", "upcoming");
    expect(upcomingPill).toHaveAttribute("data-renewal-tone", "info");

    // Distant (> 60d) policy omits pill
    expect(screen.queryByTestId("policy-renewal-pill-5")).not.toBeInTheDocument();

    // Show All policies to verify inactive policy omits pill too
    const statusFilter = screen.getByTestId("policies-status-filter");
    await user.click(within(statusFilter).getByRole("button", { name: /^All/i }));
    expect(screen.getByTestId("policy-row-6")).toBeInTheDocument();
    expect(screen.queryByTestId("policy-renewal-pill-6")).not.toBeInTheDocument();
  });

  it("renders compact renewal pills in InsuranceSpreadsheet while preserving tfoot totals", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <InsuranceSpreadsheet
              rows={POLICIES}
              today={TODAY}
              reportingCurrency="USD"
              reportingScale={2}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const overduePill = screen.getByTestId("sheet-ins-renewal-pill-1");
    expect(overduePill).toHaveTextContent("Renewal overdue (5d)");
    expect(overduePill.className).toContain("ins-renewal-countdown-pill--compact");
    expect(overduePill).toHaveAttribute("data-renewal-tone", "urgent");

    const todayPill = screen.getByTestId("sheet-ins-renewal-pill-2");
    expect(todayPill).toHaveTextContent("Renews today");
    expect(todayPill).toHaveAttribute("data-renewal-tone", "warning");

    const soonPill = screen.getByTestId("sheet-ins-renewal-pill-3");
    expect(soonPill).toHaveTextContent("Renews in 15d");
    expect(soonPill).toHaveAttribute("data-renewal-tone", "warning");

    const upcomingPill = screen.getByTestId("sheet-ins-renewal-pill-4");
    expect(upcomingPill).toHaveTextContent("Renews in 45d");
    expect(upcomingPill).toHaveAttribute("data-renewal-tone", "info");

    // Distant and inactive policies omit pills
    expect(screen.queryByTestId("sheet-ins-renewal-pill-5")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sheet-ins-renewal-pill-6")).not.toBeInTheDocument();

    // Pinned tfoot summary row stays intact
    expect(screen.getByTestId("ins-sheet-tfoot")).toBeInTheDocument();
    expect(screen.getByTestId("ins-sheet-total-annual")).toBeInTheDocument();
  });
});
