// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import {
  InsuranceSpreadsheet,
  LoyaltySpreadsheet,
} from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { LoyaltyProgramDto, PolicyRowDto } from "@/ipc/types";

const dummyClient = {} as unknown as CaiShenClient;

function makePolicy(overrides: Partial<PolicyRowDto> = {}): PolicyRowDto {
  return {
    id: 1,
    policy_type: "auto",
    carrier_name: "qa-verify-carrier-alpha",
    has_policy_number: true,
    last4: "9876",
    term_start: "2026-01-01",
    term_end: "2026-12-31",
    renewal_date: "2026-12-31",
    premium_amount_minor: "120000",
    premium_cadence: "annual",
    next_premium_on: "2026-12-31",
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
    cash_value_bucket: "none",
    cash_value_counts_toward_net_worth: false,
    no_autopay_warning: false,
    business: false,
    notes: null,
    version: 1,
    owner_ids: [1],
    owner_names: ["qa-verify-owner"],
    primary_owner_color: "#2563eb",
    is_joint: false,
    coverages: [],
    beneficiaries: [],
    ...overrides,
  };
}

function makeLoyaltyProgram(overrides: Partial<LoyaltyProgramDto> = {}): LoyaltyProgramDto {
  return {
    id: 11,
    name: "qa-verify-air-miles",
    kind: "airline",
    unit: "miles",
    balance: "125400",
    balance_as_of: "2026-04-01",
    last_checked: "2026-04-01",
    staleness: "fresh",
    expiration_policy: "No expiration with activity",
    next_expiration_on: "2027-06-30",
    next_expiration_amount: "10000",
    login_id: null,
    login_username: null,
    login_url: null,
    notes: "Transfer partner",
    version: 1,
    owner_ids: [1],
    owners: [
      {
        person_id: 1,
        preferred_name: "qa-verify-owner",
        color: "#2563eb",
        position: 0,
        share_weight: 100,
      },
    ],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

describe("InsuranceSpreadsheet pinned tfoot summary row", () => {
  it("displays exact BigInt annualized and monthly totals for active visible policies, skips inactive/null, and updates live on filter", () => {
    const rows: PolicyRowDto[] = [
      // Active monthly: 10000 * 12 = 120000 ($1,200.00/yr)
      makePolicy({
        id: 1,
        carrier_name: "qa-verify-carrier-alpha",
        policy_type: "auto",
        term_end: "2026-12-31",
        premium_amount_minor: "10000",
        premium_cadence: "monthly",
      }),
      // Active semi_annual: 60005 * 2 = 120010 ($1,200.10/yr)
      makePolicy({
        id: 2,
        carrier_name: "qa-verify-carrier-beta",
        policy_type: "home",
        term_end: "2026-12-31",
        premium_amount_minor: "60005",
        premium_cadence: "semi_annual",
      }),
      // Inactive (expired before today 2026-04-15): MUST be excluded from totals
      makePolicy({
        id: 3,
        carrier_name: "qa-verify-carrier-expired",
        policy_type: "auto",
        term_end: "2025-12-31",
        premium_amount_minor: "999999",
        premium_cadence: "annual",
      }),
      // Active with missing premium: MUST be excluded from totals without error
      makePolicy({
        id: 4,
        carrier_name: "qa-verify-carrier-unpriced",
        policy_type: "umbrella",
        term_end: "2026-12-31",
        premium_amount_minor: null,
        premium_cadence: "annual",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <InsuranceSpreadsheet
            rows={rows}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const tfoot = screen.getByTestId("ins-sheet-tfoot");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot.textContent).toContain("Total (4 rows)");

    const annualCell = screen.getByTestId("ins-sheet-total-annual");
    const monthlyCell = screen.getByTestId("ins-sheet-total-monthly");
    expect(annualCell.className).toContain("spreadsheet-td--num");
    expect(annualCell.className).toContain("mono-num");
    expect(monthlyCell.className).toContain("mono-num");

    // Annual = 120000 + 120010 = 240010 ($2,400.10/yr)
    // Monthly = (240010 + 6) / 12 = 240016 / 12 = 20001 ($200.01/mo)
    expect(annualCell.textContent).toBe("$2,400.10/yr");
    expect(monthlyCell.textContent).toBe("$200.01/mo");

    // Filter to "beta" -> 1 row, annual = $1,200.10/yr, monthly = (120010 + 6) / 12 = 10001 ($100.01/mo)
    const searchInput = screen.getByTestId("insurance-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "beta" } });
    expect(screen.getByTestId("ins-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("ins-sheet-total-annual").textContent).toBe("$1,200.10/yr");
    expect(screen.getByTestId("ins-sheet-total-monthly").textContent).toBe("$100.01/mo");

    // Filter to "expired" -> 1 inactive row -> dash (no active priced policies)
    fireEvent.change(searchInput, { target: { value: "expired" } });
    expect(screen.getByTestId("ins-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("ins-sheet-total-annual").textContent).toBe("-");
    expect(screen.getByTestId("ins-sheet-total-monthly").textContent).toBe("-");

    // Filter to zero matching rows -> tfoot is hidden
    fireEvent.change(searchInput, { target: { value: "no-such-carrier" } });
    expect(screen.queryByTestId("ins-sheet-tfoot")).toBeNull();
  });

  it("masks InsuranceSpreadsheet tfoot totals cleanly when maskAmounts is true", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <InsuranceSpreadsheet
            rows={[
              makePolicy({
                id: 1,
                premium_amount_minor: "145000",
                premium_cadence: "annual",
              }),
            ]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const annualCell = screen.getByTestId("ins-sheet-total-annual");
    const monthlyCell = screen.getByTestId("ins-sheet-total-monthly");

    for (const cell of [annualCell, monthlyCell]) {
      const maskedSpan = cell.querySelector(".amount-masked");
      expect(maskedSpan).not.toBeNull();
      expect(maskedSpan?.getAttribute("data-masked")).toBe("true");
    }
    expect(annualCell.textContent).not.toContain("$1,450.00");
    expect(monthlyCell.textContent).not.toContain("$120.83");
  });
});

describe("LoyaltySpreadsheet pinned tfoot summary row", () => {
  it("displays exact BigInt total points (> MAX_SAFE_INTEGER), skips null balances, and updates live on filter", () => {
    const rows: LoyaltyProgramDto[] = [
      makeLoyaltyProgram({
        id: 11,
        name: "qa-verify-air-miles",
        kind: "airline",
        balance: "9007199254740993",
      }),
      makeLoyaltyProgram({
        id: 12,
        name: "qa-verify-hotel-points",
        kind: "hotel",
        balance: "4",
      }),
      makeLoyaltyProgram({
        id: 13,
        name: "qa-verify-unknown-program",
        kind: "other",
        balance: null,
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <LoyaltySpreadsheet
            client={dummyClient}
            rows={rows}
            today="2026-04-15"
            maskAmounts={false}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const tfoot = screen.getByTestId("loy-sheet-tfoot");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot.textContent).toContain("Total (3 rows)");

    const pointsCell = screen.getByTestId("loy-sheet-total-points");
    expect(pointsCell.className).toContain("spreadsheet-td--num");
    expect(pointsCell.className).toContain("mono-num");
    // Exact BigInt sum: 9007199254740993 + 4 = 9007199254740997 (null skipped)
    expect(pointsCell.textContent).toBe("9,007,199,254,740,997");

    // Filter to "hotel" -> 1 row, points = 4
    const searchInput = screen.getByTestId("loyalty-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "hotel" } });
    expect(screen.getByTestId("loy-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("loy-sheet-total-points").textContent).toBe("4");

    // Filter to "unknown-program" -> only null balance -> dash (never treated as 0)
    fireEvent.change(searchInput, { target: { value: "unknown-program" } });
    expect(screen.getByTestId("loy-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("loy-sheet-total-points").textContent).toBe("-");

    // Filter to zero matching rows -> tfoot is hidden
    fireEvent.change(searchInput, { target: { value: "no-such-program" } });
    expect(screen.queryByTestId("loy-sheet-tfoot")).toBeNull();
  });

  it("masks LoyaltySpreadsheet tfoot total points cleanly when maskAmounts is true", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <LoyaltySpreadsheet
            client={dummyClient}
            rows={[makeLoyaltyProgram({ id: 11, balance: "125400" })]}
            today="2026-04-15"
            maskAmounts={true}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const pointsCell = screen.getByTestId("loy-sheet-total-points");
    const maskedSpan = pointsCell.querySelector(".amount-masked");
    expect(maskedSpan).not.toBeNull();
    expect(maskedSpan?.getAttribute("data-masked")).toBe("true");
    expect(pointsCell.textContent).not.toContain("125,400");
  });
});
