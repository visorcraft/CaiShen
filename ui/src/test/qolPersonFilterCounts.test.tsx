// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openGlobalPersonFilter } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { InsuranceVehiclesScreen } from "@/components/InsuranceVehiclesScreen";
import { LoyaltyScreen } from "@/components/LoyaltyScreen";
import { PersonFilterBar } from "@/components/PersonFilterBar";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { LoyaltyProgramDto, PersonDto, PolicyRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-alice",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-bob",
    kind: "adult",
    color: "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-entity-1",
    preferred_name: "qa-verify-trust",
    kind: "entity",
    color: "#8B5CF6",
    relationship: "trust",
    archived: false,
  },
];

function makeProgram(
  overrides: Partial<LoyaltyProgramDto> & { id: number; name: string },
): LoyaltyProgramDto {
  return {
    kind: "card_program",
    unit: "points",
    balance: "50000",
    balance_as_of: "2026-11-26",
    last_checked: "2026-11-26",
    staleness: "fresh",
    expiration_policy: null,
    next_expiration_on: null,
    next_expiration_amount: null,
    login_id: null,
    login_username: null,
    login_url: null,
    notes: null,
    version: 1,
    owner_ids: [1],
    owners: [
      {
        person_id: 1,
        preferred_name: "qa-verify-alice",
        color: "#2D7FF9",
        position: 0,
        share_weight: 1,
      },
    ],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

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
    primary_owner_color: "#2D7FF9",
    is_joint: false,
    coverages: [],
    beneficiaries: [],
    ...overrides,
  };
}

describe("PersonFilterBar count badges & zero-count styling", () => {
  it("renders Everyone and per-person count badges from a Map, dims 0-count chips, and keeps them clickable with exact accessible names", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const counts = new Map<number, number>([
      [1, 3],
      [2, 1],
    ]);

    render(
      <PersonFilterBar
        people={QA_PEOPLE}
        selectedPersonId={null}
        allLabel="Everyone"
        ariaLabel="People"
        testId="unit-person-filter"
        totalCount={4}
        countsByPersonId={counts}
        onSelectPerson={onSelect}
      />,
    );

    const bar = screen.getByTestId("unit-person-filter");
    const allBtn = within(bar).getByRole("button", { name: "Everyone" });
    const aliceBtn = within(bar).getByRole("button", { name: "qa-verify-alice" });
    const bobBtn = within(bar).getByRole("button", { name: "qa-verify-bob" });
    const trustBtn = within(bar).getByRole("button", { name: "qa-verify-trust" });

    expect(allBtn).toHaveClass("person-chip--active");
    expect(within(bar).getByTestId("person-chip-count-all")).toHaveTextContent("4");
    expect(within(bar).getByTestId("person-chip-count-1")).toHaveTextContent("3");
    expect(within(bar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(within(bar).getByTestId("person-chip-count-3")).toHaveTextContent("0");

    expect(aliceBtn).not.toHaveClass("person-chip--zero");
    expect(bobBtn).not.toHaveClass("person-chip--zero");
    expect(trustBtn).toHaveClass("person-chip--zero");
    expect(trustBtn).not.toBeDisabled();

    await user.click(trustBtn);
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it("supports Record<number, number> counts and omits badges cleanly when optional props are omitted", () => {
    const { rerender } = render(
      <PersonFilterBar
        people={QA_PEOPLE}
        selectedPersonId={2}
        allLabel="Everyone"
        ariaLabel="People"
        testId="record-person-filter"
        totalCount={2}
        countsByPersonId={{ 1: 0, 2: 2 }}
        onSelectPerson={() => {}}
      />,
    );

    const bar = screen.getByTestId("record-person-filter");
    expect(within(bar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(bar).getByTestId("person-chip-count-1")).toHaveTextContent("0");
    expect(within(bar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(within(bar).getByTestId("person-chip-count-3")).toHaveTextContent("0");
    expect(within(bar).getByRole("button", { name: "qa-verify-bob" })).toHaveClass(
      "person-chip--active",
    );

    rerender(
      <PersonFilterBar
        people={QA_PEOPLE}
        selectedPersonId={null}
        allLabel="Everyone"
        ariaLabel="People"
        testId="record-person-filter"
        onSelectPerson={() => {}}
      />,
    );

    expect(within(bar).queryByTestId("person-chip-count-all")).toBeNull();
    expect(within(bar).queryByTestId("person-chip-count-1")).toBeNull();
    expect(within(bar).getByRole("button", { name: "qa-verify-alice" })).not.toHaveClass(
      "person-chip--zero",
    );
  });
});

describe("Screen integration: live zero-IPC person counts (including joint ownership)", () => {
  it("shows accurate counts on Credit Cards including joint ownership and 0-count dimming", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-alice-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          credit_limit_minor: "1000000",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-joint-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "200000",
          converted_balance_minor: "200000",
          credit_limit_minor: "1000000",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-alice", "qa-verify-bob"],
          primary_owner_color: "#2D7FF9",
          is_joint: true,
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    const filterBar = await openGlobalPersonFilter(user);
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");
    expect(within(filterBar).getByRole("option", { name: "qa-verify-trust" })).toHaveClass(
      "person-chip--zero",
    );
  });

  it("shows accurate counts on LoyaltyScreen including joint programs", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26", people: QA_PEOPLE });
    const programs: LoyaltyProgramDto[] = [
      makeProgram({
        id: 1,
        name: "qa-verify-alice-miles",
        kind: "airline",
        owner_ids: [1],
      }),
      makeProgram({
        id: 2,
        name: "qa-verify-joint-points",
        kind: "card_program",
        owner_ids: [1, 2],
        is_joint: true,
      }),
    ];

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoyaltyScreen
            client={backend.client}
            programs={programs}
            activities={[]}
            people={QA_PEOPLE}
            accounts={[]}
            today="2026-11-26"
            lockEpoch={1}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const filterBar = screen.getByTestId("loy-person-filter");
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");
    expect(within(filterBar).getByRole("button", { name: "qa-verify-trust" })).toHaveClass(
      "person-chip--zero",
    );
  });

  it("shows accurate counts on InsuranceVehiclesScreen and updates when switching status filter", async () => {
    const user = userEvent.setup();
    const fakeClient = {} as unknown as CaiShenClient;
    const policies: PolicyRowDto[] = [
      makePolicy({
        id: 1,
        policy_type: "auto",
        term_end: "2026-12-31",
        owner_ids: [1],
        owner_names: ["qa-verify-alice"],
      }),
      makePolicy({
        id: 2,
        policy_type: "home",
        term_end: "2026-12-31",
        owner_ids: [1, 2],
        owner_names: ["qa-verify-alice", "qa-verify-bob"],
        is_joint: true,
      }),
      makePolicy({
        id: 3,
        policy_type: "umbrella",
        term_end: "2025-12-31", // inactive as of 2026-11-26
        owner_ids: [3],
        owner_names: ["qa-verify-trust"],
      }),
    ];

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <InsuranceVehiclesScreen
            client={fakeClient}
            policies={policies}
            properties={[]}
            vehicles={[]}
            people={QA_PEOPLE}
            accounts={[]}
            today="2026-11-26"
            lockEpoch={1}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const filterBar = screen.getByTestId("ins-person-filter");
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");
    expect(within(filterBar).getByRole("button", { name: "qa-verify-trust" })).toHaveClass(
      "person-chip--zero",
    );

    // Switch status filter to All so inactive Trust policy is included
    const statusBar = screen.getByTestId("policies-status-filter");
    await user.click(within(statusBar).getByRole("button", { name: "All" }));

    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("3");
    expect(within(filterBar).getByTestId("person-chip-count-3")).toHaveTextContent("1");
    expect(within(filterBar).getByRole("button", { name: "qa-verify-trust" })).not.toHaveClass(
      "person-chip--zero",
    );
  });
});
