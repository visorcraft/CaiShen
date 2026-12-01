// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { InsuranceVehiclesScreen } from "@/components/InsuranceVehiclesScreen";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDto, PolicyRowDto, ViewMode } from "@/ipc/types";

function makePolicy(overrides: Partial<PolicyRowDto> & { id: number }): PolicyRowDto {
  return {
    policy_type: "auto",
    carrier_name: `qa-verify-carrier-${overrides.id}`,
    has_policy_number: false,
    last4: "1234",
    term_start: "2026-01-01",
    term_end: "2026-12-31",
    renewal_date: "2026-12-31",
    premium_amount_minor: "120000",
    premium_cadence: "annual",
    next_premium_on: "2026-12-01",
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
    owner_names: ["qa-verify-alice"],
    primary_owner_color: "#2f80ed",
    is_joint: false,
    coverages: [],
    beneficiaries: [],
    ...overrides,
  };
}

const SAMPLE_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-alice",
    preferred_name: "qa-verify-alice",
    kind: "adult",
    color: "#2f80ed",
    relationship: null,
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-bob",
    preferred_name: "qa-verify-bob",
    kind: "adult",
    color: "#27ae60",
    relationship: null,
    archived: false,
  },
];

const SAMPLE_POLICIES: PolicyRowDto[] = [
  makePolicy({
    id: 101,
    policy_type: "auto",
    carrier_name: "qa-verify-auto-alice",
    premium_amount_minor: "120000", // $1,200/yr ($100/mo)
    premium_cadence: "annual",
    owner_ids: [1],
    owner_names: ["qa-verify-alice"],
  }),
  makePolicy({
    id: 102,
    policy_type: "life",
    carrier_name: "qa-verify-life-bob",
    premium_amount_minor: "20000", // $200/mo -> $2,400/yr
    premium_cadence: "monthly",
    owner_ids: [2],
    owner_names: ["qa-verify-bob"],
    primary_owner_color: "#27ae60",
  }),
  makePolicy({
    id: 103,
    policy_type: "home",
    carrier_name: "qa-verify-home-joint",
    premium_amount_minor: "180000", // $1,800/yr ($150/mo)
    premium_cadence: "annual",
    owner_ids: [1, 2],
    owner_names: ["qa-verify-alice", "qa-verify-bob"],
    is_joint: true,
  }),
];

function createStubClient(): CaiShenClient {
  return {} as unknown as CaiShenClient;
}

function renderScreen(opts?: {
  policies?: PolicyRowDto[];
  people?: PersonDto[];
  viewMode?: ViewMode;
  lockEpoch?: number;
}) {
  const props = {
    client: createStubClient(),
    policies: opts?.policies ?? SAMPLE_POLICIES,
    people: opts?.people ?? SAMPLE_PEOPLE,
    accounts: [],
    properties: [],
    viewMode: opts?.viewMode ?? ("boxes" as ViewMode),
    today: "2026-11-26",
    lockEpoch: opts?.lockEpoch ?? 0,
    reportingCurrency: "USD",
    reportingScale: 2,
    onDataUpdated: vi.fn(async () => {}),
    onLockedError: vi.fn(),
  };

  return render(
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <InsuranceVehiclesScreen {...props} />
      </ContextMenuProvider>
    </I18nProvider>,
  );
}

describe("Insurance Policy Type Filter Pills & PersonFilterBar (Boxes & Spreadsheet)", () => {
  it("shows policy type pills with accurate counts, filters Boxes cards, and live-updates InsuranceKpiStrip", async () => {
    const user = userEvent.setup();
    renderScreen({ viewMode: "boxes" });

    // Initial KPI strip sums all 3 active policies: $1,200 + $2,400 + $1,800 = $5,400/yr ($450/mo)
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$5,400.00");
    expect(screen.getByTestId("ins-kpi-monthly-value")).toHaveTextContent("$450.00");

    const typeGroup = screen.getByTestId("ins-type-filter");
    expect(typeGroup).toHaveAttribute("role", "group");
    expect(typeGroup).toHaveAttribute("aria-label", "Filter policies by type");
    expect(within(typeGroup).getByTestId("ins-type-pill-all")).toHaveAttribute("title", "All (3)");
    expect(within(typeGroup).getByTestId("ins-type-pill-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(typeGroup).getByTestId("ins-type-pill-auto")).toHaveAttribute("title", "Auto (1)");
    expect(within(typeGroup).getByTestId("ins-type-pill-home")).toHaveAttribute("title", "Home (1)");
    expect(within(typeGroup).getByTestId("ins-type-pill-life")).toHaveAttribute("title", "Life (1)");

    // Filter to Life -> only policy 102 remains, KPI strip updates to $2,400/yr ($200/mo)
    await user.click(within(typeGroup).getByTestId("ins-type-pill-life"));
    expect(within(typeGroup).getByTestId("ins-type-pill-life")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByTestId("policy-row-101")).toBeNull();
    expect(screen.getByTestId("policy-row-102")).toBeInTheDocument();
    expect(screen.queryByTestId("policy-row-103")).toBeNull();
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$2,400.00");
    expect(screen.getByTestId("ins-kpi-monthly-value")).toHaveTextContent("$200.00");
    expect(screen.getByTestId("policies-row-count")).toHaveTextContent("1 row");
  });

  it("filters Spreadsheet rows and live-updates InsuranceKpiStrip", async () => {
    const user = userEvent.setup();
    renderScreen({ viewMode: "spreadsheet" });

    expect(screen.getByTestId("ins-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("ins-sheet-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("ins-sheet-row-103")).toBeInTheDocument();

    await user.click(screen.getByTestId("ins-type-pill-auto"));
    expect(screen.getByTestId("ins-sheet-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("ins-sheet-row-102")).toBeNull();
    expect(screen.queryByTestId("ins-sheet-row-103")).toBeNull();
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$1,200.00");
    expect(screen.getByTestId("ins-kpi-monthly-value")).toHaveTextContent("$100.00");
  });

  it("filters by linked person via PersonFilterBar (including joint owners) and combines with policy type pills", async () => {
    const user = userEvent.setup();
    renderScreen({ viewMode: "boxes" });

    const personBar = screen.getByTestId("ins-person-filter");
    // Click Alice -> matches Auto (101) and Joint Home (103): $1,200 + $1,800 = $3,000/yr ($250/mo)
    await user.click(within(personBar).getByRole("button", { name: "qa-verify-alice" }));
    expect(screen.getByTestId("policy-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("policy-row-102")).toBeNull();
    expect(screen.getByTestId("policy-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$3,000.00");
    expect(screen.getByTestId("ins-kpi-monthly-value")).toHaveTextContent("$250.00");
    expect(screen.getByTestId("ins-type-pill-all")).toHaveAttribute("title", "All (2)");
    expect(screen.getByTestId("ins-type-pill-home")).toHaveAttribute("title", "Home (1)");
    expect(screen.getByTestId("ins-type-pill-life")).toHaveAttribute("title", "Life (0)");

    // Combine Alice + Home -> only Joint Home (103): $1,800/yr ($150/mo)
    await user.click(screen.getByTestId("ins-type-pill-home"));
    expect(screen.queryByTestId("policy-row-101")).toBeNull();
    expect(screen.getByTestId("policy-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$1,800.00");
    expect(screen.getByTestId("ins-kpi-monthly-value")).toHaveTextContent("$150.00");
  });

  it("shows ins-clear-filters-btn on empty-match combination in Boxes and Spreadsheet, and restores all policies on click", async () => {
    const user = userEvent.setup();
    const { rerender } = renderScreen({ viewMode: "boxes" });

    // Alice + Life -> 0 matching policies
    const personBar = screen.getByTestId("ins-person-filter");
    await user.click(within(personBar).getByRole("button", { name: "qa-verify-alice" }));
    await user.click(screen.getByTestId("ins-type-pill-life"));

    expect(screen.getByTestId("ins-filtered-empty")).toHaveTextContent(
      "No policies match the current filters.",
    );
    expect(screen.getByTestId("ins-clear-filters-btn")).toBeInTheDocument();
    expect(screen.getByTestId("ins-kpi-active-value")).toHaveTextContent("0");

    // Switch to Spreadsheet mode while still empty -> clear button also visible
    rerender(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <InsuranceVehiclesScreen
            client={createStubClient()}
            policies={SAMPLE_POLICIES}
            people={SAMPLE_PEOPLE}
            accounts={[]}
            properties={[]}
            viewMode="spreadsheet"
            today="2026-11-26"
            lockEpoch={0}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByText("No policies match the current filters.")).toBeInTheDocument();
    await user.click(screen.getByTestId("ins-clear-filters-btn"));

    // All 3 policies restored
    expect(screen.getByTestId("ins-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("ins-sheet-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("ins-sheet-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$5,400.00");
  });

  it("resets active person and policy type filters cleanly when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const { rerender } = renderScreen({ viewMode: "boxes", lockEpoch: 0 });

    const personBar = screen.getByTestId("ins-person-filter");
    await user.click(within(personBar).getByRole("button", { name: "qa-verify-bob" }));
    await user.click(screen.getByTestId("ins-type-pill-life"));
    expect(screen.queryByTestId("policy-row-101")).toBeNull();
    expect(screen.getByTestId("policy-row-102")).toBeInTheDocument();

    // Bump lockEpoch -> both filters reset
    rerender(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <InsuranceVehiclesScreen
            client={createStubClient()}
            policies={SAMPLE_POLICIES}
            people={SAMPLE_PEOPLE}
            accounts={[]}
            properties={[]}
            viewMode="boxes"
            today="2026-11-26"
            lockEpoch={1}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("policy-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("policy-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("policy-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("ins-type-pill-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$5,400.00");
  });
});
