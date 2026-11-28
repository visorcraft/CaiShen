// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { InsuranceVehiclesScreen } from "@/components/InsuranceVehiclesScreen";
import { computeStatusCounts, StatusFilterBar } from "@/components/StatusFilterBar";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDto, PolicyRowDto } from "@/ipc/types";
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
];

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

describe("StatusFilterBar inline counts & accessibility", () => {
  it("renders inline count pills with aria-hidden and keeps exact accessible button names", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <I18nProvider initialLocale="en">
        <StatusFilterBar
          value="open"
          onChange={onChange}
          counts={{ open: 12, closed: 3, all: 15 }}
          testId="unit-status-filter"
        />
      </I18nProvider>,
    );

    const bar = screen.getByTestId("unit-status-filter");
    const openBtn = within(bar).getByRole("button", { name: "Open" });
    const closedBtn = within(bar).getByRole("button", { name: "Closed" });
    const allBtn = within(bar).getByRole("button", { name: "All" });

    expect(openBtn).toHaveClass("status-filter-btn--active");
    expect(openBtn).toHaveAttribute("aria-pressed", "true");
    expect(openBtn).toHaveAttribute("title", "Open (12)");
    expect(closedBtn).toHaveAttribute("title", "Closed (3)");
    expect(allBtn).toHaveAttribute("title", "All (15)");

    const openCount = within(bar).getByTestId("unit-status-filter-count-open");
    const closedCount = within(bar).getByTestId("unit-status-filter-count-closed");
    const allCount = within(bar).getByTestId("unit-status-filter-count-all");

    expect(openCount).toHaveTextContent("12");
    expect(openCount).toHaveAttribute("aria-hidden", "true");
    expect(openCount).toHaveClass("status-filter-count", "mono-num");
    expect(closedCount).toHaveTextContent("3");
    expect(closedCount).toHaveAttribute("aria-hidden", "true");
    expect(allCount).toHaveTextContent("15");
    expect(allCount).toHaveAttribute("aria-hidden", "true");

    await user.click(closedBtn);
    expect(onChange).toHaveBeenCalledWith("closed");
  });

  it("handles partial counts without rendering fake zeros and works unchanged when counts is omitted", () => {
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <StatusFilterBar
          value="open"
          onChange={() => {}}
          counts={{ open: 5 }}
          testId="partial-status-filter"
        />
      </I18nProvider>,
    );

    const bar = screen.getByTestId("partial-status-filter");
    expect(within(bar).getByTestId("partial-status-filter-count-open")).toHaveTextContent("5");
    expect(within(bar).queryByTestId("partial-status-filter-count-closed")).toBeNull();
    expect(within(bar).queryByTestId("partial-status-filter-count-all")).toBeNull();
    expect(within(bar).getByRole("button", { name: "Closed" })).not.toHaveAttribute("title");

    rerender(
      <I18nProvider initialLocale="en">
        <StatusFilterBar
          value="open"
          onChange={() => {}}
          testId="partial-status-filter"
        />
      </I18nProvider>,
    );

    expect(within(bar).queryByTestId("partial-status-filter-count-open")).toBeNull();
    expect(within(bar).queryByTestId("partial-status-filter-count-closed")).toBeNull();
    expect(within(bar).queryByTestId("partial-status-filter-count-all")).toBeNull();
  });

  it("computeStatusCounts omits unfetched closed/all counts when only open rows are loaded", () => {
    const openOnly = [{ closed: false }, { closed: false }];
    expect(computeStatusCounts(openOnly, (x) => x.closed, "open", false)).toEqual({
      open: 2,
    });
    expect(computeStatusCounts(openOnly, (x) => x.closed, "open", true)).toEqual({
      open: 2,
      closed: 0,
      all: 2,
    });
    const mixed = [{ closed: false }, { closed: true }];
    expect(computeStatusCounts(mixed, (x) => x.closed, "open", false)).toEqual({
      open: 1,
      closed: 1,
      all: 2,
    });
  });
});

describe("Screen integration: live zero-IPC StatusFilterBar counts", () => {
  it("shows exact Active / Inactive / All counts on InsuranceVehiclesScreen immediately", async () => {
    const user = userEvent.setup();
    const fakeClient = {} as unknown as CaiShenClient;
    const policies: PolicyRowDto[] = [
      makePolicy({ id: 1, term_end: "2026-12-31" }),
      makePolicy({ id: 2, term_end: "2027-06-30" }),
      makePolicy({ id: 3, term_end: "2025-12-31" }),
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

    const statusBar = screen.getByTestId("policies-status-filter");
    expect(within(statusBar).getByRole("button", { name: "Active" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(statusBar).getByTestId("policies-status-filter-count-open")).toHaveTextContent(
      "2",
    );
    expect(within(statusBar).getByTestId("policies-status-filter-count-closed")).toHaveTextContent(
      "1",
    );
    expect(within(statusBar).getByTestId("policies-status-filter-count-all")).toHaveTextContent(
      "3",
    );

    await user.click(within(statusBar).getByRole("button", { name: "Inactive" }));
    expect(within(statusBar).getByRole("button", { name: "Inactive" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(statusBar).getByTestId("policies-status-filter-count-open")).toHaveTextContent(
      "2",
    );
    expect(within(statusBar).getByTestId("policies-status-filter-count-closed")).toHaveTextContent(
      "1",
    );
    expect(within(statusBar).getByTestId("policies-status-filter-count-all")).toHaveTextContent(
      "3",
    );
  });

  it("shows Open count without fake Closed 0 on Credit Cards, then full Open/Closed/All counts when Closed/All is fetched", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-open-card-1",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          credit_limit_minor: "1000000",
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-open-card-2",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          credit_limit_minor: "500000",
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-closed-card-1",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          credit_limit_minor: "500000",
          closed_on: "2026-05-01",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    const statusBar = screen.getByTestId("cards-status-filter");
    // Initially only open cards are fetched: Open shows 2, Closed/All are omitted (no fake 0)
    expect(within(statusBar).getByTestId("cards-status-filter-count-open")).toHaveTextContent("2");
    expect(within(statusBar).queryByTestId("cards-status-filter-count-closed")).toBeNull();
    expect(within(statusBar).queryByTestId("cards-status-filter-count-all")).toBeNull();

    // Switching to All loads closed rows and populates all three accurate counts
    await user.click(within(statusBar).getByRole("button", { name: "All" }));
    await waitFor(() => {
      expect(within(statusBar).getByTestId("cards-status-filter-count-open")).toHaveTextContent(
        "2",
      );
      expect(within(statusBar).getByTestId("cards-status-filter-count-closed")).toHaveTextContent(
        "1",
      );
      expect(within(statusBar).getByTestId("cards-status-filter-count-all")).toHaveTextContent("3");
    });
  });
});
