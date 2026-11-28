// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  InsuranceKpiStrip,
  computeInsuranceCoverageSummary,
  type InsurancePolicyKpiInput,
} from "@/components/InsuranceKpiStrip";
import { InsuranceVehiclesScreen } from "@/components/InsuranceVehiclesScreen";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDto, PolicyRowDto } from "@/ipc/types";

function makePolicy(
  overrides: Partial<InsurancePolicyKpiInput> & { id: number },
): InsurancePolicyKpiInput {
  return {
    policy_type: "home",
    carrier_name: `qa-verify-carrier-${overrides.id}`,
    has_policy_number: false,
    last4: "4242",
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

function renderScreen(opts?: {
  policies?: PolicyRowDto[];
  maskAmounts?: boolean;
  lockEpoch?: number;
}) {
  return render(
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <InsuranceVehiclesScreen
          client={createStubClient()}
          policies={opts?.policies ?? []}
          people={SAMPLE_PEOPLE}
          accounts={[]}
          properties={[]}
          viewMode="boxes"
          maskAmounts={opts?.maskAmounts ?? false}
          today="2026-11-26"
          lockEpoch={opts?.lockEpoch ?? 0}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={vi.fn(async () => {})}
          onLockedError={vi.fn()}
        />
      </ContextMenuProvider>
    </I18nProvider>,
  );
}

describe("computeInsuranceCoverageSummary pure exact-BigInt helper", () => {
  it("preserves exact BigInt precision above Number.MAX_SAFE_INTEGER", () => {
    const hugeA = 9007199254740995n;
    const hugeB = 9007199254740999n;
    const hugeDedA = 9007199254740993n;
    const hugeDedB = 9007199254741001n;

    const summary = computeInsuranceCoverageSummary(
      [
        makePolicy({
          id: 1,
          coverages: [
            {
              id: 101,
              policy_id: 1,
              name: "Dwelling",
              limit_amount_minor: hugeA.toString(),
              deductible_amount_minor: hugeDedA.toString(),
            },
          ],
        }),
        makePolicy({
          id: 2,
          coverages: [
            {
              id: 102,
              policy_id: 2,
              name: "Umbrella",
              limit_amount_minor: hugeB.toString(),
              deductible_amount_minor: hugeDedB.toString(),
            },
          ],
        }),
      ],
      "USD",
    );

    expect(summary.totalCoverageMinor).toBe(hugeA + hugeB);
    expect(summary.coveragePolicyCount).toBe(2);
    expect(summary.policiesWithCoverage).toBe(2);
    expect(summary.totalDeductibleMinor).toBe(hugeDedA + hugeDedB);
    expect(summary.maxDeductibleMinor).toBe(hugeDedB);
    expect(summary.deductiblePolicyCount).toBe(2);
    expect(summary.policiesWithDeductible).toBe(2);
    expect(summary.currency).toBe("USD");
  });

  it("excludes inactive policies, handles missing coverage/deductible, and matches baseCurrency or single shared currency", () => {
    const policies: InsurancePolicyKpiInput[] = [
      // Active home policy with 2 coverage lines
      makePolicy({
        id: 1,
        policy_type: "home",
        coverages: [
          {
            id: 1,
            policy_id: 1,
            name: "Dwelling",
            limit_amount_minor: "50000000", // $500,000.00
            deductible_amount_minor: "250000", // $2,500.00
          },
          {
            id: 2,
            policy_id: 1,
            name: "Liability",
            limit_amount_minor: "30000000", // $300,000.00
            deductible_amount_minor: null,
          },
        ],
      }),
      // Active life policy using death_benefit_minor and no deductible
      makePolicy({
        id: 2,
        policy_type: "life",
        death_benefit_minor: "100000000", // $1,000,000.00
        coverages: [],
      }),
      // Active auto policy with deductible only (limit missing)
      makePolicy({
        id: 3,
        policy_type: "auto",
        coverages: [
          {
            id: 3,
            policy_id: 3,
            name: "Collision",
            limit_amount_minor: null,
            deductible_amount_minor: "100000", // $1,000.00
          },
        ],
      }),
      // Inactive by active === false -> excluded
      makePolicy({
        id: 4,
        active: false,
        coverages: [
          {
            id: 4,
            policy_id: 4,
            name: "Expired",
            limit_amount_minor: "99999900",
            deductible_amount_minor: "999900",
          },
        ],
      }),
      // Inactive by term_end < today -> excluded when todayIso passed
      makePolicy({
        id: 5,
        term_end: "2026-10-01",
        coverages: [
          {
            id: 5,
            policy_id: 5,
            name: "Ended",
            limit_amount_minor: "88888800",
            deductible_amount_minor: "888800",
          },
        ],
      }),
      // Other currency when mixed -> excluded
      makePolicy({
        id: 6,
        currency: "EUR",
        coverages: [
          {
            id: 6,
            policy_id: 6,
            name: "Euro",
            limit_amount_minor: "77777700",
            deductible_amount_minor: "50000",
          },
        ],
      }),
    ];

    const summary = computeInsuranceCoverageSummary(policies, "USD", "2026-11-26");
    // $500,000 + $300,000 + $1,000,000 = $1,800,000.00 (180000000n)
    expect(summary.totalCoverageMinor).toBe(180000000n);
    expect(summary.coveragePolicyCount).toBe(2);
    expect(summary.policiesWithCoverage).toBe(2);
    // Deductibles: $2,500 + $1,000 = $3,500.00; max = $2,500.00
    expect(summary.totalDeductibleMinor).toBe(350000n);
    expect(summary.maxDeductibleMinor).toBe(250000n);
    expect(summary.deductiblePolicyCount).toBe(2);
    expect(summary.policiesWithDeductible).toBe(2);
    expect(summary.excludedOtherCurrencyCount).toBe(1);

    // Single shared non-base currency (all EUR) -> summarizes in EUR
    const eurOnly = computeInsuranceCoverageSummary(
      [
        makePolicy({
          id: 7,
          currency: "EUR",
          coverage_limit_minor: "25000000",
          deductible_minor: "50000",
        }),
      ],
      "USD",
      "2026-11-26",
    );
    expect(eurOnly.currency).toBe("EUR");
    expect(eurOnly.totalCoverageMinor).toBe(25000000n);
    expect(eurOnly.maxDeductibleMinor).toBe(50000n);
    expect(eurOnly.excludedOtherCurrencyCount).toBe(0);
  });

  it("returns null totals when no active policies have coverage limits or deductibles", () => {
    const empty = computeInsuranceCoverageSummary([makePolicy({ id: 1 })], "USD", "2026-11-26");
    expect(empty.totalCoverageMinor).toBeNull();
    expect(empty.coveragePolicyCount).toBe(0);
    expect(empty.totalDeductibleMinor).toBeNull();
    expect(empty.maxDeductibleMinor).toBeNull();
    expect(empty.deductiblePolicyCount).toBe(0);
  });
});

describe("InsuranceKpiStrip Coverage & Deductible chips + 100% maskAmounts DOM redaction", () => {
  const samplePolicies: PolicyRowDto[] = [
    makePolicy({
      id: 10,
      carrier_name: "qa-verify-home-ins",
      policy_type: "home",
      premium_amount_minor: "180000",
      premium_cadence: "annual",
      coverages: [
        {
          id: 1,
          policy_id: 10,
          name: "Dwelling",
          limit_amount_minor: "45000000", // $450,000.00
          deductible_amount_minor: "250000", // $2,500.00
        },
      ],
    }),
    makePolicy({
      id: 11,
      carrier_name: "qa-verify-auto-ins",
      policy_type: "auto",
      premium_amount_minor: "120000",
      premium_cadence: "annual",
      coverages: [
        {
          id: 2,
          policy_id: 11,
          name: "Collision",
          limit_amount_minor: "10000000", // $100,000.00
          deductible_amount_minor: "100000", // $1,000.00
        },
      ],
    }),
  ];

  it("renders Total coverage and Max/Total deductible KPI chips with tabular-nums", () => {
    render(
      <I18nProvider initialLocale="en">
        <InsuranceKpiStrip
          policies={samplePolicies}
          today="2026-11-26"
          reportingCurrency="USD"
          reportingScale={2}
          maskAmounts={false}
        />
      </I18nProvider>,
    );

    const covVal = screen.getByTestId("ins-kpi-coverage-value");
    expect(covVal).toHaveTextContent("$550,000.00");
    expect(covVal).toHaveClass("mono-num");
    expect(screen.getByTestId("ins-kpi-coverage-count")).toHaveTextContent("2 with coverage");

    const dedVal = screen.getByTestId("ins-kpi-deductible-value");
    expect(dedVal).toHaveTextContent("$2,500.00");
    expect(dedVal).toHaveClass("mono-num");
    expect(screen.getByTestId("ins-kpi-deductible-total")).toHaveTextContent("Total: $3,500.00");
    expect(screen.getByTestId("ins-kpi-deductible-count")).toHaveTextContent("2 with deductible");
  });

  it("redacts 100% of raw monetary figures from KPI strip and policy card DOM when maskAmounts is true", () => {
    const { container } = renderScreen({
      policies: samplePolicies,
      maskAmounts: true,
    });

    const strip = screen.getByTestId("ins-kpi-strip");
    expect(within(strip).getByTestId("ins-kpi-coverage-value")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ins-kpi-coverage-value")).toHaveTextContent("••••");
    expect(within(strip).getByTestId("ins-kpi-deductible-value")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ins-kpi-deductible-value")).toHaveTextContent("••••");
    expect(within(strip).getByTestId("ins-kpi-deductible-total")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ins-kpi-deductible-total")).toHaveTextContent("••••");

    // Zero raw dollar amounts in the KPI strip DOM
    expect(strip.textContent).not.toContain("550,000");
    expect(strip.textContent).not.toContain("2,500");
    expect(strip.textContent).not.toContain("3,500");
    expect(strip.textContent).not.toContain("3,000");

    // Policy card coverage/deductible highlight badges are also redacted
    const cardCov = screen.getByTestId("policy-coverage-limit-10");
    const cardDed = screen.getByTestId("policy-deductible-10");
    expect(cardCov.textContent).not.toContain("450,000");
    expect(cardDed.textContent).not.toContain("2,500");
    expect(container.textContent).not.toContain("$450,000.00");
  });
});

describe("Collapsible Add/Edit Policy form in InsuranceVehiclesScreen", () => {
  const existingPolicy: PolicyRowDto = makePolicy({
    id: 21,
    carrier_name: "qa-verify-existing-carrier",
    policy_type: "home",
  });

  it("starts expanded when 0 policies exist and collapsed when >= 1 policy exists", async () => {
    const user = userEvent.setup();

    // 0 policies -> expanded
    const { unmount } = renderScreen({ policies: [] });
    expect(screen.getByTestId("policy-form-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Carrier")).toBeInTheDocument();
    unmount();

    // >= 1 policy -> collapsed by default
    renderScreen({ policies: [existingPolicy] });
    const toggle = screen.getByTestId("policy-form-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Carrier")).not.toBeInTheDocument();

    // Click toggle to expand -> Escape collapses and restores focus to toggle
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const carrierInput = screen.getByLabelText("Carrier");
    expect(carrierInput).toBeInTheDocument();
    await user.type(carrierInput, "qa-verify-draft");
    await user.keyboard("{Escape}");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Carrier")).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });

  it("auto-expands when editing an existing policy and synchronously collapses and clears drafts on lockEpoch increment", async () => {
    const user = userEvent.setup();
    const { rerender } = renderScreen({ policies: [existingPolicy], lockEpoch: 0 });

    const toggle = screen.getByTestId("policy-form-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    // Click Edit on the policy card -> form auto-expands with carrier prefilled
    const row = screen.getByTestId("policy-row-21");
    await user.click(within(row).getByRole("button", { name: "Edit" }));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Carrier")).toHaveValue("qa-verify-existing-carrier");

    // Type sensitive policy number draft, then bump lockEpoch
    await user.type(screen.getByLabelText("Set or update policy number"), "QA-SECRET-9999");

    rerender(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <InsuranceVehiclesScreen
            client={createStubClient()}
            policies={[existingPolicy]}
            people={SAMPLE_PEOPLE}
            accounts={[]}
            properties={[]}
            viewMode="boxes"
            maskAmounts={false}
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

    // Synchronously collapsed on lockEpoch bump
    expect(screen.getByTestId("policy-form-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Carrier")).not.toBeInTheDocument();

    // Re-opening after lock shows clean empty form (no stale carrier or secret draft)
    await user.click(screen.getByTestId("policy-form-toggle"));
    expect(screen.getByLabelText("Carrier")).toHaveValue("");
    expect(screen.getByLabelText("Set or update policy number")).toHaveValue("");
  });
});
