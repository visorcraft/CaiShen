// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  InsuranceKpiStrip,
  annualizePremiumMinor,
  computeInsuranceKpis,
  type InsurancePolicyKpiInput,
} from "@/components/InsuranceKpiStrip";
import { InsuranceVehiclesScreen } from "@/components/InsuranceVehiclesScreen";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDto, PolicyRowDto } from "@/ipc/types";

function makePolicy(overrides: Partial<InsurancePolicyKpiInput> & { id: number }): InsurancePolicyKpiInput {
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
    owner_names: ["qa-verify-owner"],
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
    legal_name: "qa-verify-owner",
    preferred_name: "qa-verify-owner",
    kind: "adult",
    color: "#2f80ed",
    relationship: null,
    archived: false,
  },
];

function createStubClient(): CaiShenClient {
  return {} as unknown as CaiShenClient;
}

describe("InsuranceKpiStrip pure exact-BigInt calculations", () => {
  it("annualizes supported cadences in exact BigInt and returns null for one_time or unknown", () => {
    expect(annualizePremiumMinor(10000n, "monthly")).toBe(120000n);
    expect(annualizePremiumMinor(25000n, "quarterly")).toBe(100000n);
    expect(annualizePremiumMinor(50000n, "semiannual")).toBe(100000n);
    expect(annualizePremiumMinor(50000n, "semi_annual")).toBe(100000n);
    expect(annualizePremiumMinor(100000n, "annual")).toBe(100000n);
    expect(annualizePremiumMinor(100000n, "yearly")).toBe(100000n);
    expect(annualizePremiumMinor(1000n, "weekly")).toBe(52000n);
    expect(annualizePremiumMinor(2000n, "biweekly")).toBe(52000n);
    expect(annualizePremiumMinor(3000n, "semimonthly")).toBe(72000n);
    expect(annualizePremiumMinor(10000n, " MONTHLY ")).toBe(120000n);
    expect(annualizePremiumMinor(10000n, "one_time")).toBeNull();
    expect(annualizePremiumMinor(10000n, "unknown_cadence")).toBeNull();
    expect(annualizePremiumMinor(10000n, "")).toBeNull();
  });

  it("preserves exact BigInt precision above Number.MAX_SAFE_INTEGER and rounds monthly half-away-from-zero", () => {
    // 9007199254740997 * 12 + 6 = 108086391056891970 (exact half -> rounds up to 9007199254740998)
    const hugeExactHalfAnnual = 9007199254740997n * 12n + 6n;
    const hugeMonthlyBase = 9007199254740993n;
    expect(annualizePremiumMinor(hugeMonthlyBase, "monthly")).toBe(hugeMonthlyBase * 12n);

    const kpisHalfUp = computeInsuranceKpis(
      [
        makePolicy({
          id: 1,
          premium_amount_minor: hugeExactHalfAnnual.toString(),
          premium_cadence: "annual",
        }),
      ],
      "2026-11-26",
      "USD",
      2,
    );
    expect(kpisHalfUp.annualizedMinor).toBe(hugeExactHalfAnnual);
    expect(kpisHalfUp.monthlyEquivalentMinor).toBe(9007199254740998n);

    // 5n / 12n -> 0n, 6n / 12n -> 1n
    const kpisBelowHalf = computeInsuranceKpis(
      [makePolicy({ id: 2, premium_amount_minor: "5", premium_cadence: "annual" })],
      "2026-11-26",
      "USD",
      2,
    );
    expect(kpisBelowHalf.monthlyEquivalentMinor).toBe(0n);

    const kpisAtHalf = computeInsuranceKpis(
      [makePolicy({ id: 3, premium_amount_minor: "6", premium_cadence: "annual" })],
      "2026-11-26",
      "USD",
      2,
    );
    expect(kpisAtHalf.monthlyEquivalentMinor).toBe(1n);
  });

  it("skips expired policies, tracks missing-premium and other-currency exclusions, manual-pay, and UTC 30-day renewals", () => {
    const today = "2026-11-01";
    const policies: InsurancePolicyKpiInput[] = [
      // Active monthly autopay, renewing in 30 days (boundary inclusive: 2026-12-01)
      makePolicy({
        id: 1,
        premium_amount_minor: "15000", // $150/mo -> $1,800/yr
        premium_cadence: "monthly",
        autopay: true,
        renewal_date: "2026-12-01",
      }),
      // Active quarterly manual-pay, renewing today (0 days)
      makePolicy({
        id: 2,
        premium_amount_minor: "30000", // $300/qtr -> $1,200/yr
        premium_cadence: "quarterly",
        autopay: false,
        renewal_date: "2026-11-01",
      }),
      // Active semiannual manual-pay, renewing in 31 days (excluded from <=30d)
      makePolicy({
        id: 3,
        premium_amount_minor: "60000", // $600/6mo -> $1,200/yr
        premium_cadence: "semi_annual",
        autopay: false,
        renewal_date: "2026-12-02",
      }),
      // Active policy with overdue renewal (-2 days) and missing premium (excluded from sum)
      makePolicy({
        id: 4,
        premium_amount_minor: null,
        premium_cadence: null,
        autopay: true,
        renewal_date: "2026-10-30",
      }),
      // Active policy in another currency (excluded from USD sum)
      makePolicy({
        id: 5,
        premium_amount_minor: "50000",
        premium_cadence: "annual",
        currency: "EUR",
        autopay: true,
        renewal_date: "2027-06-01",
      }),
      // Expired/inactive policy (term_end < today) -> skipped completely
      makePolicy({
        id: 6,
        term_end: "2026-10-31",
        premium_amount_minor: "999900",
        premium_cadence: "annual",
        autopay: false,
        renewal_date: "2026-11-05",
      }),
    ];

    const kpis = computeInsuranceKpis(policies, today, "USD", 2);
    expect(kpis.activeCount).toBe(5);
    expect(kpis.pricedActiveCount).toBe(3);
    expect(kpis.excludedMissingPremiumCount).toBe(1);
    expect(kpis.excludedOtherCurrencyCount).toBe(1);
    expect(kpis.excludedCount).toBe(2);
    // $1,800 + $1,200 + $1,200 = $4,200.00 -> 420000 minor units
    expect(kpis.annualizedMinor).toBe(420000n);
    // $4,200 / 12 = $350.00 -> 35000 minor units
    expect(kpis.monthlyEquivalentMinor).toBe(35000n);
    expect(kpis.manualPayCount).toBe(2);
    expect(kpis.autopayCount).toBe(3);
    expect(kpis.renewingSoonCount).toBe(2); // 0d and 30d
    expect(kpis.overdueRenewalCount).toBe(1); // -2d
  });
});

describe("InsuranceKpiStrip & Manual-Pay Warning Badge UI (Boxes & Spreadsheet)", () => {
  const samplePolicies: PolicyRowDto[] = [
    makePolicy({
      id: 10,
      carrier_name: "qa-verify-home-manual",
      policy_type: "home",
      premium_amount_minor: "120000", // $1,200/yr
      premium_cadence: "annual",
      autopay: false,
      renewal_date: "2026-12-10", // +14d from 2026-11-26
    }),
    makePolicy({
      id: 11,
      carrier_name: "qa-verify-auto-autopay",
      policy_type: "auto",
      premium_amount_minor: "10000", // $100/mo -> $1,200/yr
      premium_cadence: "monthly",
      autopay: true,
      renewal_date: "2027-04-15",
    }),
    makePolicy({
      id: 12,
      carrier_name: "qa-verify-expired-manual",
      policy_type: "umbrella",
      term_end: "2026-10-01",
      premium_amount_minor: "50000",
      premium_cadence: "annual",
      autopay: false,
      renewal_date: "2026-10-01",
    }),
  ];

  it("renders KPI strip and manual-pay warning badges in Boxes mode", () => {
    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <InsuranceVehiclesScreen
            client={createStubClient()}
            policies={samplePolicies}
            people={SAMPLE_PEOPLE}
            accounts={[]}
            properties={[]}
            viewMode="boxes"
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

    const strip = screen.getByTestId("ins-kpi-strip");
    expect(within(strip).getByTestId("ins-kpi-annual-value")).toHaveTextContent("$2,400.00");
    expect(within(strip).getByTestId("ins-kpi-monthly-value")).toHaveTextContent("$200.00");
    expect(within(strip).getByTestId("ins-kpi-active-value")).toHaveTextContent("2");
    expect(within(strip).getByTestId("ins-kpi-manual-pay-badge")).toHaveTextContent("1 manual pay");
    expect(within(strip).getByTestId("ins-kpi-manual-pay-badge")).toHaveClass(
      "kpi-tone-badge--aging",
    );
    expect(within(strip).getByTestId("ins-kpi-renewals-value")).toHaveTextContent("1");

    // Manual-pay policy shows warning badge with tooltip; autopay policy does not.
    const manualBadge = screen.getByTestId("ins-manual-pay-badge-10");
    expect(manualBadge).toHaveTextContent("Manual pay");
    expect(manualBadge).toHaveClass("badge--aging");
    expect(manualBadge).toHaveAttribute(
      "title",
      "Not on autopay - renew manually before due date",
    );
    expect(screen.queryByTestId("ins-manual-pay-badge-11")).toBeNull();
  });

  it("renders KPI strip and manual-pay warning badges in Spreadsheet mode", () => {
    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <InsuranceVehiclesScreen
            client={createStubClient()}
            policies={samplePolicies}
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

    expect(screen.getByTestId("ins-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveTextContent("$2,400.00");

    const sheetBadge = screen.getByTestId("sheet-ins-manual-pay-badge-10");
    expect(sheetBadge).toHaveTextContent("Manual pay");
    expect(sheetBadge).toHaveClass("badge--aging");
    expect(sheetBadge).toHaveAttribute(
      "title",
      "Not on autopay - renew manually before due date",
    );
    expect(screen.queryByTestId("sheet-ins-manual-pay-badge-11")).toBeNull();
  });

  it("masks monetary KPI values when maskAmounts is true and shows All on autopay when no manual-pay policies exist", () => {
    render(
      <I18nProvider initialLocale="en">
        <InsuranceKpiStrip
          policies={[
            makePolicy({
              id: 20,
              premium_amount_minor: "120000",
              premium_cadence: "annual",
              autopay: true,
              renewal_date: "2027-06-01",
            }),
          ]}
          today="2026-11-26"
          reportingCurrency="USD"
          reportingScale={2}
          maskAmounts={true}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("ins-kpi-annual-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("ins-kpi-monthly-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("ins-kpi-all-autopay-badge")).toHaveTextContent("All on autopay");
    expect(screen.getByTestId("ins-kpi-all-autopay-badge")).toHaveClass("kpi-tone-badge--fresh");
  });
});
