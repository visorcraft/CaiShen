// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  classifyLtvTone,
  computeAssetsPropertyKpiMetrics,
} from "@/components/AssetsPropertyKpiStrip";
import { LoansPropertyScreen } from "@/components/LoansPropertyScreen";
import type {
  LoanRowDto,
  LoansViewDto,
  PersonDto,
  PropertiesViewDto,
  PropertyRowDto,
  VehicleRowDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeProperty(overrides: Partial<PropertyRowDto> = {}): PropertyRowDto {
  return {
    id: 1,
    nickname: "qa-verify-home",
    kind: "primary_residence",
    value_minor: "50000000", // $500,000.00
    bucket: "real_estate",
    counts_toward_net_worth: true,
    business: false,
    version: 1,
    owner_ids: [1],
    owner_names: ["qa-verify-person"],
    is_joint: false,
    ...overrides,
  };
}

function makeVehicle(overrides: Partial<VehicleRowDto> = {}): VehicleRowDto {
  return {
    id: 10,
    nickname: "qa-verify-sedan",
    year: 2023,
    make: "Example",
    model: "Sedan",
    has_vin: false,
    owner_person_id: 1,
    owner_name: "qa-verify-person",
    value_minor: "2500000", // $25,000.00
    bucket: "other_asset",
    counts_toward_net_worth: false,
    business: false,
    version: 1,
    linked_policy_ids: [],
    warranties: [],
    ...overrides,
  };
}

function makeLoan(overrides: Partial<Parameters<typeof makeQaRow>[0]> = {}): LoanRowDto {
  return {
    account: makeQaRow({
      id: 100,
      name: "qa-verify-mortgage",
      kind: "loan",
      subtype: "mortgage",
      bucket: "liability",
      currency: "USD",
      currency_scale: 2,
      balance_minor: "30000000", // $300,000.00
      converted_balance_minor: "30000000",
      ...overrides,
    }),
  };
}

const QA_PERSON: PersonDto = {
  id: 1,
  legal_name: "qa-verify-person",
  preferred_name: "qa-verify-person",
  kind: "adult",
  archived: false,
  color: "#2a7fff",
};

describe("computeAssetsPropertyKpiMetrics (exact BigInt math)", () => {
  it("computes exact BigInt sums, net equity, and aggregate LTV % while excluding unknown and missing-FX items", () => {
    const properties: PropertyRowDto[] = [
      makeProperty({ id: 1, value_minor: "50000000" }), // $500,000.00
      makeProperty({ id: 2, value_minor: "20000000" }), // $200,000.00
      makeProperty({ id: 3, value_minor: null }), // unknown -> excluded
    ];
    const vehicles: VehicleRowDto[] = [
      makeVehicle({ id: 10, value_minor: "5000000" }), // $50,000.00
      makeVehicle({ id: 11, value_minor: null }), // unknown -> excluded
    ];
    const loans: LoanRowDto[] = [
      makeLoan({ id: 100, balance_minor: "40000000", converted_balance_minor: "40000000" }), // $400,000.00
      makeLoan({ id: 101, balance_minor: "5000000", converted_balance_minor: "5000000" }), // $50,000.00
      // Unknown balance loan -> excluded
      makeLoan({ id: 102, balance_minor: null, converted_balance_minor: null }),
      // Foreign currency loan with missing FX quote -> excluded
      makeLoan({
        id: 103,
        currency: "EUR",
        balance_minor: "1000000",
        converted_balance_minor: null,
      }),
    ];

    const metrics = computeAssetsPropertyKpiMetrics(properties, vehicles, loans, "USD", 2);

    // Properties = $700,000.00 (2 valued, 1 excluded)
    expect(metrics.propertiesValueMinor).toBe("70000000");
    expect(metrics.propertiesCount).toBe(2);
    expect(metrics.propertiesExcludedCount).toBe(1);

    // Vehicles = $50,000.00 (1 valued, 1 excluded)
    expect(metrics.vehiclesValueMinor).toBe("5000000");
    expect(metrics.vehiclesCount).toBe(1);
    expect(metrics.vehiclesExcludedCount).toBe(1);

    // Total assets = $750,000.00, Total loans = $450,000.00 (2 loans, 2 excluded)
    expect(metrics.totalAssetValueMinor).toBe("75000000");
    expect(metrics.totalLoansMinor).toBe("45000000");
    expect(metrics.loansCount).toBe(2);
    expect(metrics.loansExcludedCount).toBe(2);

    // Net equity = $750,000.00 - $450,000.00 = $300,000.00
    expect(metrics.netEquityMinor).toBe("30000000");
    expect(metrics.equityExcludedCount).toBe(4);

    // LTV = 450,000 / 750,000 = 60.00% = 6000 bps -> fresh (<= 60%)
    expect(metrics.ltvBps).toBe(6000);
    expect(metrics.ltvTone).toBe("fresh");
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const hugeAsset = "900719925474099300"; // > 2^53
    const hugeDebt = "450359962737049650"; // exactly 50%
    const metrics = computeAssetsPropertyKpiMetrics(
      [makeProperty({ id: 1, value_minor: hugeAsset })],
      [],
      [makeLoan({ id: 100, balance_minor: hugeDebt, converted_balance_minor: hugeDebt })],
      "USD",
      2,
    );

    expect(metrics.propertiesValueMinor).toBe("900719925474099300");
    expect(metrics.totalLoansMinor).toBe("450359962737049650");
    expect(metrics.netEquityMinor).toBe("450359962737049650");
    expect(metrics.ltvBps).toBe(5000);
    expect(metrics.ltvTone).toBe("fresh");
  });

  it("never treats unknown values as zero and classifies LTV tone boundaries accurately", () => {
    // All unknown -> null values everywhere
    const allUnknown = computeAssetsPropertyKpiMetrics(
      [makeProperty({ id: 1, value_minor: null })],
      [makeVehicle({ id: 10, value_minor: null })],
      [makeLoan({ id: 100, balance_minor: null, converted_balance_minor: null })],
      "USD",
      2,
    );
    expect(allUnknown.propertiesValueMinor).toBeNull();
    expect(allUnknown.vehiclesValueMinor).toBeNull();
    expect(allUnknown.totalLoansMinor).toBeNull();
    expect(allUnknown.netEquityMinor).toBeNull();
    expect(allUnknown.ltvBps).toBeNull();
    expect(allUnknown.ltvTone).toBe("unknown");

    // Debt-free positive asset -> 0 bps (fresh)
    const debtFree = computeAssetsPropertyKpiMetrics(
      [makeProperty({ id: 1, value_minor: "10000000" })],
      [],
      [],
      "USD",
      2,
    );
    expect(debtFree.ltvBps).toBe(0);
    expect(debtFree.ltvTone).toBe("fresh");

    // Positive asset with only unknown loan -> ltvBps is null (not falsely 0%)
    const unknownLoanOnly = computeAssetsPropertyKpiMetrics(
      [makeProperty({ id: 1, value_minor: "10000000" })],
      [],
      [makeLoan({ id: 100, balance_minor: null, converted_balance_minor: null })],
      "USD",
      2,
    );
    expect(unknownLoanOnly.ltvBps).toBeNull();
    expect(unknownLoanOnly.ltvTone).toBe("unknown");

    // LTV tone thresholds: <= 60% fresh, 60-80% aging, > 80% stale
    expect(classifyLtvTone(null)).toBe("unknown");
    expect(classifyLtvTone(0)).toBe("fresh");
    expect(classifyLtvTone(6000)).toBe("fresh");
    expect(classifyLtvTone(6001)).toBe("aging");
    expect(classifyLtvTone(8000)).toBe("aging");
    expect(classifyLtvTone(8001)).toBe("stale");
  });
});

describe("AssetsPropertyKpiStrip on LoansPropertyScreen", () => {
  function buildViews() {
    const propertiesView: PropertiesViewDto = {
      rows: [
        makeProperty({ id: 1, nickname: "qa-verify-home", value_minor: "50000000" }),
        makeProperty({ id: 2, nickname: "qa-verify-lot", value_minor: null }),
      ],
      footer: {
        visible_value_total_minor: "50000000",
        visible_linked_loan_total_minor: "35000000",
        visible_equity_total_minor: "15000000",
        household_value_total_minor: "50000000",
        visible_excluded_count: 1,
        household_excluded_count: 1,
      },
      snapshot: null,
    };
    const vehicles: VehicleRowDto[] = [
      makeVehicle({ id: 10, nickname: "qa-verify-car", value_minor: "2500000" }),
    ];
    const loansView: LoansViewDto = {
      rows: [
        makeLoan({
          id: 100,
          name: "qa-verify-mortgage",
          balance_minor: "35000000",
          converted_balance_minor: "35000000",
        }),
      ],
      footer: {
        visible_total_minor: "35000000",
        visible_excluded_count: 0,
        household_total_minor: "35000000",
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
      snapshot: null,
    };
    return { propertiesView, vehicles, loansView };
  }

  it("renders KPI strip in both Boxes and Spreadsheet modes with exact values and LTV pill", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { propertiesView, vehicles, loansView } = buildViews();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={[QA_PERSON]}
            viewMode="boxes"
            onChangeViewMode={() => {}}
            maskAmounts={false}
            today="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    // Boxes view: Assets = $525,000.00, Loans = $350,000.00, Equity = $175,000.00, LTV = 66.7% (aging)
    const strip = screen.getByTestId("assets-kpi-strip");
    expect(within(strip).getByTestId("assets-kpi-properties-value")).toHaveTextContent("$500,000.00");
    expect(within(strip).getByTestId("assets-kpi-properties-excluded")).toHaveTextContent("1 excluded");
    expect(within(strip).getByTestId("assets-kpi-vehicles-value")).toHaveTextContent("$25,000.00");
    expect(within(strip).getByTestId("assets-kpi-loans-value")).toHaveTextContent("$350,000.00");
    expect(within(strip).getByTestId("assets-kpi-equity-value")).toHaveTextContent("$175,000.00");
    const ltvPill = within(strip).getByTestId("assets-kpi-ltv");
    expect(ltvPill).toHaveTextContent("66.7% LTV");
    expect(ltvPill).toHaveClass("kpi-tone-badge--aging");
    expect(ltvPill).not.toHaveClass("amount-masked");

    // Switch to Spreadsheet view -> KPI strip remains mounted with identical metrics
    rerender(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={[QA_PERSON]}
            viewMode="spreadsheet"
            onChangeViewMode={() => {}}
            maskAmounts={false}
            today="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("assets-property-spreadsheet-wrap")).toBeInTheDocument();
    const sheetStrip = screen.getByTestId("assets-kpi-strip");
    expect(within(sheetStrip).getByTestId("assets-kpi-equity-value")).toHaveTextContent("$175,000.00");
    expect(within(sheetStrip).getByTestId("assets-kpi-ltv")).toHaveTextContent("66.7% LTV");

    // Switch tabs in spreadsheet mode -> KPI strip stays visible
    await user.click(screen.getByTestId("lp-tab-loans"));
    expect(screen.getByTestId("assets-kpi-strip")).toBeInTheDocument();
  });

  it("masks all monetary KPI values and LTV % cleanly when maskAmounts=true", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { propertiesView, vehicles, loansView } = buildViews();

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={[QA_PERSON]}
            viewMode="boxes"
            maskAmounts={true}
            today="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("assets-kpi-properties-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("assets-kpi-vehicles-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("assets-kpi-loans-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("assets-kpi-equity-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("assets-kpi-ltv")).toHaveClass("amount-masked");
  });
});
