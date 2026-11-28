// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { RetirementEducationScreen } from "@/components/RetirementEducationScreen";
import {
  classifyRetirementTaxTreatment,
  computeRetirementFilterCounts,
  computeRetirementTaxMix,
  filterRetirementAccounts,
} from "@/components/RetirementTaxMixBar";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { RetirementEducationRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeRetRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  extrasOverrides: Partial<Omit<RetirementEducationRowDto, "account">> = {},
): RetirementEducationRowDto {
  return {
    account: makeQaRow({
      kind: "retirement",
      bucket: "retirement",
      currency: "USD",
      currency_scale: 2,
      ...accountOverrides,
    }),
    subtype_id: null,
    subtype_label: null,
    has_account_number: false,
    custodian_person_id: null,
    custodian_name: null,
    accepts_employer_contributions: false,
    beneficiaries: [],
    ytd_employee_contributions_minor: "0",
    shared_owner_room_minor: null,
    ...extrasOverrides,
  };
}

describe("classifyRetirementTaxTreatment & filter helpers", () => {
  it("classifies Roth, Traditional/Pre-tax, Pension, HSA, and fallback names deterministically", () => {
    // Tax-Free (Roth)
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "roth_ira" }))).toBe("tax_free");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "roth_401k" }))).toBe("tax_free");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "roth_403b" }))).toBe("tax_free");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "roth_tsp" }))).toBe("tax_free");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "custom_roth_plan" }))).toBe(
      "tax_free",
    );

    // Tax-Deferred (Traditional / Pre-tax / Pension)
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "401k" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "k401" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "traditional_ira" }))).toBe(
      "tax_deferred",
    );
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "403b" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "457b" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "sep_ira" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "simple_ira" }))).toBe(
      "tax_deferred",
    );
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "tsp" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "pension" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "ira" }))).toBe("tax_deferred");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "traditional" }))).toBe(
      "tax_deferred",
    );

    // HSA & Other
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "hsa" }))).toBe("hsa_other");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "family_hsa" }))).toBe("hsa_other");
    expect(classifyRetirementTaxTreatment(makeRetRow({ subtype: "other" }))).toBe("hsa_other");

    // Fallback to subtype_label or normalized account name when subtype is blank
    expect(
      classifyRetirementTaxTreatment(
        makeRetRow({ subtype: null, name: "qa-verify-roth-account" }),
      ),
    ).toBe("tax_free");
    expect(
      classifyRetirementTaxTreatment(
        makeRetRow({ subtype: "", name: "qa-verify-employer 401(k)" }),
      ),
    ).toBe("tax_deferred");
    expect(
      classifyRetirementTaxTreatment(
        makeRetRow({ subtype: null, name: "qa-verify-pension-fund" }),
      ),
    ).toBe("tax_deferred");
    expect(
      classifyRetirementTaxTreatment(
        makeRetRow({ subtype: null, name: "qa-verify-health-hsa" }),
      ),
    ).toBe("hsa_other");
    expect(
      classifyRetirementTaxTreatment(
        makeRetRow({ subtype: null, name: "qa-verify-generic-retirement" }),
      ),
    ).toBe("hsa_other");
  });

  it("computes live filter counts and filters rows with zero IPCs", () => {
    const rows = [
      makeRetRow({ id: 1, subtype: "401k" }),
      makeRetRow({ id: 2, subtype: "pension" }),
      makeRetRow({ id: 3, subtype: "roth_ira" }),
      makeRetRow({ id: 4, subtype: "hsa" }),
    ];

    expect(computeRetirementFilterCounts(rows)).toEqual({
      all: 4,
      tax_deferred: 2,
      tax_free: 1,
      hsa_other: 1,
    });
    expect(filterRetirementAccounts(rows, "all")).toHaveLength(4);
    expect(filterRetirementAccounts(rows, "tax_deferred").map((r) => r.account.id)).toEqual([1, 2]);
    expect(filterRetirementAccounts(rows, "tax_free").map((r) => r.account.id)).toEqual([3]);
    expect(filterRetirementAccounts(rows, "hsa_other").map((r) => r.account.id)).toEqual([4]);
  });
});

describe("computeRetirementTaxMix (exact BigInt math)", () => {
  it("computes exact BigInt totals & half-away-from-zero shareBps, excludes closed accounts, unknown balances, and missing FX", () => {
    const rows: RetirementEducationRowDto[] = [
      // Open tax-deferred: $5,000.00 + EUR pension converted to $1,000.00 = $6,000.00 (60.0%)
      makeRetRow({
        id: 1,
        subtype: "401k",
        balance_minor: "500000",
        converted_balance_minor: "500000",
      }),
      makeRetRow({
        id: 2,
        subtype: "pension",
        currency: "EUR",
        balance_minor: "90000",
        converted_balance_minor: "100000",
      }),
      // Open tax-free: $3,000.00 (30.0%)
      makeRetRow({
        id: 3,
        subtype: "roth_ira",
        balance_minor: "300000",
        converted_balance_minor: "300000",
      }),
      // Open HSA: $1,000.00 (10.0%)
      makeRetRow({
        id: 4,
        subtype: "hsa",
        balance_minor: "100000",
        converted_balance_minor: "100000",
      }),
      // Closed account: MUST be excluded from mix
      makeRetRow({
        id: 5,
        subtype: "roth_401k",
        closed_on: "2025-01-01",
        balance_minor: "999900",
        converted_balance_minor: "999900",
      }),
      // Unknown balance: excluded from total, counted in unknownBalanceCount
      makeRetRow({
        id: 6,
        subtype: "traditional_ira",
        balance_minor: null,
        converted_balance_minor: null,
      }),
      // Missing FX: excluded from total, counted in missingFxCount
      makeRetRow({
        id: 7,
        subtype: "hsa",
        currency: "GBP",
        balance_minor: "50000",
        converted_balance_minor: null,
      }),
    ];

    const summary = computeRetirementTaxMix(rows, "USD", "2026-11-26");

    expect(summary.totalOpenAccounts).toBe(6);
    expect(summary.totalKnownAccounts).toBe(4);
    expect(summary.totalExcludedAccounts).toBe(2);
    expect(summary.unknownBalanceCount).toBe(1);
    expect(summary.missingFxCount).toBe(1);
    expect(summary.totalMinor).toBe(1000000n);
    expect(summary.totalPositiveMinor).toBe(1000000n);

    expect(summary.byTreatment.tax_deferred.amountMinor).toBe(600000n);
    expect(summary.byTreatment.tax_deferred.shareBps).toBe(6000n);
    expect(summary.byTreatment.tax_free.amountMinor).toBe(300000n);
    expect(summary.byTreatment.tax_free.shareBps).toBe(3000n);
    expect(summary.byTreatment.hsa_other.amountMinor).toBe(100000n);
    expect(summary.byTreatment.hsa_other.shareBps).toBe(1000n);
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const huge = "9007199254740993";
    const rows = [
      makeRetRow({ id: 1, subtype: "401k", balance_minor: huge, converted_balance_minor: huge }),
      makeRetRow({
        id: 2,
        subtype: "roth_ira",
        balance_minor: huge,
        converted_balance_minor: huge,
      }),
    ];

    const summary = computeRetirementTaxMix(rows, "USD", "2026-11-26");
    expect(summary.totalMinor).toBe(18014398509481986n);
    expect(summary.byTreatment.tax_deferred.amountMinor).toBe(9007199254740993n);
    expect(summary.byTreatment.tax_deferred.shareBps).toBe(5000n);
    expect(summary.byTreatment.tax_free.shareBps).toBe(5000n);
  });
});

describe("Retirement Tax-Treatment Filter & Mix Bar UI integration", () => {
  function setupBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: [
        {
          id: 1,
          legal_name: "qa-verify-alice",
          preferred_name: "qa-verify-alice",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
      ],
      accounts: [
        makeQaRow({
          id: 201,
          name: "qa-verify-401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "600000",
          converted_balance_minor: "600000",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 202,
          name: "qa-verify-roth-ira",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "400000",
          converted_balance_minor: "400000",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
      ],
    });
  }

  it("filters both Boxes and Spreadsheet views, updates KPI strip, and recovers via Clear filters", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Retirement/i }));
    await screen.findByTestId("retirement-screen");

    // Verify filter pills with live counts
    const filterBar = screen.getByTestId("retirement-treatment-filter");
    expect(within(filterBar).getByTestId("ret-filter-count-all")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("ret-filter-count-tax_deferred")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("ret-filter-count-tax_free")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("ret-filter-count-hsa_other")).toHaveTextContent("0");

    // Verify proportional mix bar renders exact amounts & percentages
    const mixBar = screen.getByTestId("ret-tax-mix-bar");
    expect(within(mixBar).getByTestId("ret-tax-mix-amount-tax_deferred")).toHaveTextContent(
      "$6,000.00",
    );
    expect(within(mixBar).getByTestId("ret-tax-mix-pct-tax_deferred")).toHaveTextContent("60.0%");
    expect(within(mixBar).getByTestId("ret-tax-mix-amount-tax_free")).toHaveTextContent(
      "$4,000.00",
    );
    expect(within(mixBar).getByTestId("ret-tax-mix-pct-tax_free")).toHaveTextContent("40.0%");

    // Filter to Tax-Free (Roth) in Boxes view
    await user.click(screen.getByTestId("ret-filter-pill-tax_free"));
    expect(screen.getByTestId("ret-row-202")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-row-201")).not.toBeInTheDocument();
    expect(screen.getByTestId("ret-kpi-total-value")).toHaveTextContent("$4,000.00");

    // Switch to Spreadsheet view: filter & mix bar persist and filter spreadsheet rows
    await user.click(screen.getByTestId("retirement-view-mode-spreadsheet"));
    await screen.findByTestId("retirement-spreadsheet");
    expect(screen.getByTestId("ret-tax-mix-bar")).toBeInTheDocument();
    expect(screen.getByTestId("ret-sheet-row-202")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-sheet-row-201")).not.toBeInTheDocument();

    // Click HSA & Other (0 accounts): shows empty-state with Clear filters recovery
    await user.click(screen.getByTestId("ret-filter-pill-hsa_other"));
    expect(screen.getByTestId("ret-treatment-empty")).toBeInTheDocument();
    await user.click(screen.getByTestId("ret-clear-filters"));
    expect(screen.queryByTestId("ret-treatment-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("ret-sheet-row-201")).toBeInTheDocument();
    expect(screen.getByTestId("ret-sheet-row-202")).toBeInTheDocument();
    expect(screen.getByTestId("ret-kpi-total-value")).toHaveTextContent("$10,000.00");
  });

  it("redacts 100% of monetary amounts and shares from the DOM when maskAmounts is enabled", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Retirement/i }));
    await screen.findByTestId("retirement-screen");

    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    const mixBar = screen.getByTestId("ret-tax-mix-bar");
    expect(mixBar).toHaveAttribute("data-masked", "true");
    expect(within(mixBar).getByTestId("ret-tax-mix-seg-masked")).toBeInTheDocument();
    expect(within(mixBar).queryByTestId("ret-tax-mix-seg-tax_deferred")).not.toBeInTheDocument();
    expect(within(mixBar).getByTestId("ret-tax-mix-amount-tax_deferred")).toHaveTextContent("••••");
    expect(within(mixBar).getByTestId("ret-tax-mix-amount-tax_deferred")).toHaveClass(
      "amount-masked",
    );
    expect(within(mixBar).getByTestId("ret-tax-mix-pct-tax_deferred")).toHaveTextContent("••••");
    expect(within(mixBar).getByTestId("ret-tax-mix-pct-tax_deferred")).toHaveClass("amount-masked");
    expect(mixBar.innerHTML).not.toContain("6,000");
    expect(mixBar.innerHTML).not.toContain("4,000");
    expect(mixBar.innerHTML).not.toContain("60.0%");
    expect(mixBar.innerHTML).not.toContain("40.0%");
  });

  it("resets active tax-treatment filter synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    const rows = [
      makeRetRow({
        id: 201,
        name: "qa-verify-401k",
        subtype: "401k",
        balance_minor: "600000",
        converted_balance_minor: "600000",
      }),
      makeRetRow({
        id: 202,
        name: "qa-verify-roth-ira",
        subtype: "roth_ira",
        balance_minor: "400000",
        converted_balance_minor: "400000",
      }),
    ];
    const view = {
      rows,
      footer: {
        visible_total_minor: "1000000",
        person_share_minor: null,
        household_total_minor: "1000000",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
        open_card_balance_total_minor: null,
      },
      snapshot: null,
    };

    const renderScreen = (lockEpoch: number) => (
      <I18nProvider>
        <ContextMenuProvider>
          <RetirementEducationScreen
            client={backend.client}
            view={view}
            subtypes={[]}
            today="2026-11-26"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn().mockResolvedValue(undefined)}
            onLockedError={vi.fn()}
            onSelectRow={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderScreen(0));
    await user.click(screen.getByTestId("ret-filter-pill-tax_free"));
    expect(screen.getByTestId("retirement-treatment-filter")).toHaveAttribute(
      "data-treatment-filter",
      "tax_free",
    );
    expect(screen.queryByTestId("ret-row-201")).not.toBeInTheDocument();

    // Increment lockEpoch: filter must reset synchronously on re-render
    rerender(renderScreen(1));
    expect(screen.getByTestId("retirement-treatment-filter")).toHaveAttribute(
      "data-treatment-filter",
      "all",
    );
    expect(screen.getByTestId("ret-row-201")).toBeInTheDocument();
    expect(screen.getByTestId("ret-row-202")).toBeInTheDocument();
  });
});
