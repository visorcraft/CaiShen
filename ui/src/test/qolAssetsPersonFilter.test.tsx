// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeAssetsPersonCounts,
  computeLoanPersonCounts,
  computePropertyPersonCounts,
  computeVehiclePersonCounts,
  filterAssetsByPerson,
  filterLoansByPerson,
  filterPropertiesByPerson,
  filterVehiclesByPerson,
} from "@/components/assetsPropertyFilters";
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

function makeProperty(overrides: Partial<PropertyRowDto> = {}): PropertyRowDto {
  return {
    id: 1,
    nickname: "qa-verify-home",
    kind: "primary_residence",
    value_minor: "50000000",
    bucket: "real_estate",
    counts_toward_net_worth: true,
    business: false,
    version: 1,
    owner_ids: [1],
    owner_names: ["qa-verify-alice"],
    primary_owner_color: "#2D7FF9",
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
    owner_name: "qa-verify-alice",
    owner_color: "#2D7FF9",
    value_minor: "2500000",
    bucket: "other_asset",
    counts_toward_net_worth: true,
    business: false,
    version: 1,
    linked_policy_ids: [],
    warranties: [],
    ...overrides,
  };
}

function makeLoan(overrides: {
  id: number;
  name: string;
  balance_minor: string | null;
  owner_ids: number[];
  owner_names: string[];
  is_joint?: boolean;
  linked_property_id?: number | null;
}): LoanRowDto {
  return {
    account: makeQaRow({
      id: overrides.id,
      name: overrides.name,
      kind: "loan",
      subtype: "mortgage",
      bucket: "liability",
      currency: "USD",
      currency_scale: 2,
      balance_minor: overrides.balance_minor,
      converted_balance_minor: overrides.balance_minor,
      owner_ids: overrides.owner_ids,
      owner_names: overrides.owner_names,
      is_joint: overrides.is_joint ?? overrides.owner_ids.length > 1,
    }),
    linked_property_id: overrides.linked_property_id ?? null,
  };
}

function buildHouseholdFixtures() {
  const properties: PropertyRowDto[] = [
    // Alice solo: $400,000
    makeProperty({
      id: 1,
      nickname: "qa-verify-alice-condo",
      value_minor: "40000000",
      owner_ids: [1],
      owner_names: ["qa-verify-alice"],
      is_joint: false,
    }),
    // Joint Alice + Bob: $600,000
    makeProperty({
      id: 2,
      nickname: "qa-verify-joint-home",
      value_minor: "60000000",
      owner_ids: [1, 2],
      owner_names: ["qa-verify-alice", "qa-verify-bob"],
      is_joint: true,
    }),
    // Bob solo: $200,000
    makeProperty({
      id: 3,
      nickname: "qa-verify-bob-lot",
      value_minor: "20000000",
      owner_ids: [2],
      owner_names: ["qa-verify-bob"],
      is_joint: false,
    }),
  ];

  const vehicles: VehicleRowDto[] = [
    // Alice: $30,000
    makeVehicle({
      id: 10,
      nickname: "qa-verify-alice-ev",
      owner_person_id: 1,
      owner_name: "qa-verify-alice",
      value_minor: "3000000",
    }),
    // Bob: $20,000
    makeVehicle({
      id: 11,
      nickname: "qa-verify-bob-truck",
      owner_person_id: 2,
      owner_name: "qa-verify-bob",
      owner_color: "#00A878",
      value_minor: "2000000",
    }),
  ];

  const loans: LoanRowDto[] = [
    // Joint Alice + Bob mortgage: $300,000
    makeLoan({
      id: 100,
      name: "qa-verify-joint-mortgage",
      balance_minor: "30000000",
      owner_ids: [1, 2],
      owner_names: ["qa-verify-alice", "qa-verify-bob"],
      linked_property_id: 2,
    }),
    // Bob solo auto loan: $10,000
    makeLoan({
      id: 101,
      name: "qa-verify-bob-auto-loan",
      balance_minor: "1000000",
      owner_ids: [2],
      owner_names: ["qa-verify-bob"],
    }),
  ];

  const propertiesView: PropertiesViewDto = {
    rows: properties,
    footer: {
      visible_value_total_minor: "120000000",
      visible_linked_loan_total_minor: "30000000",
      visible_equity_total_minor: "90000000",
      household_value_total_minor: "120000000",
      visible_excluded_count: 0,
      household_excluded_count: 0,
    },
    snapshot: null,
  };

  const loansView: LoansViewDto = {
    rows: loans,
    footer: {
      visible_total_minor: "31000000",
      visible_excluded_count: 0,
      household_total_minor: "31000000",
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    },
    snapshot: null,
  };

  return { properties, vehicles, loans, propertiesView, loansView };
}

describe("assetsPropertyFilters pure helpers", () => {
  it("computes per-person counts across Properties, Vehicles, and Loans including joint co-owners", () => {
    const { properties, vehicles, loans } = buildHouseholdFixtures();

    const propCounts = computePropertyPersonCounts(properties);
    expect(propCounts.get(1)).toBe(2); // solo + joint
    expect(propCounts.get(2)).toBe(2); // joint + solo
    expect(propCounts.get(3)).toBeUndefined();

    const vehCounts = computeVehiclePersonCounts(vehicles);
    expect(vehCounts.get(1)).toBe(1);
    expect(vehCounts.get(2)).toBe(1);
    expect(vehCounts.get(3)).toBeUndefined();

    const loanCounts = computeLoanPersonCounts(loans);
    expect(loanCounts.get(1)).toBe(1); // joint
    expect(loanCounts.get(2)).toBe(2); // joint + solo
    expect(loanCounts.get(3)).toBeUndefined();

    // Unified computeAssetsPersonCounts dispatches by tab
    expect(computeAssetsPersonCounts({ properties, vehicles, loans }, "property")).toEqual(
      propCounts,
    );
    expect(computeAssetsPersonCounts({ properties, vehicles, loans }, "vehicles")).toEqual(
      vehCounts,
    );
    expect(computeAssetsPersonCounts({ properties, vehicles, loans }, "loans")).toEqual(loanCounts);
  });

  it("filters Properties, Vehicles, and Loans by personId and returns all when personId is null", () => {
    const { properties, vehicles, loans } = buildHouseholdFixtures();

    expect(filterPropertiesByPerson(properties, null)).toHaveLength(3);
    expect(filterPropertiesByPerson(properties, 1).map((p) => p.id)).toEqual([1, 2]);
    expect(filterPropertiesByPerson(properties, 2).map((p) => p.id)).toEqual([2, 3]);
    expect(filterPropertiesByPerson(properties, 3)).toEqual([]);

    expect(filterVehiclesByPerson(vehicles, null)).toHaveLength(2);
    expect(filterVehiclesByPerson(vehicles, 1).map((v) => v.id)).toEqual([10]);
    expect(filterVehiclesByPerson(vehicles, 2).map((v) => v.id)).toEqual([11]);
    expect(filterVehiclesByPerson(vehicles, 3)).toEqual([]);

    expect(filterLoansByPerson(loans, null)).toHaveLength(2);
    expect(filterLoansByPerson(loans, 1).map((l) => l.account.id)).toEqual([100]);
    expect(filterLoansByPerson(loans, 2).map((l) => l.account.id)).toEqual([100, 101]);
    expect(filterLoansByPerson(loans, 3)).toEqual([]);

    // Generic filterAssetsByPerson handles all 3 DTO shapes
    expect(filterAssetsByPerson(properties, 1).map((p) => p.id)).toEqual([1, 2]);
    expect(filterAssetsByPerson(vehicles, 2).map((v) => v.id)).toEqual([11]);
    expect(filterAssetsByPerson(loans, 1).map((l) => l.account.id)).toEqual([100]);
    expect(filterAssetsByPerson(loans, null)).toHaveLength(2);
  });
});

describe("LoansPropertyScreen PersonFilterBar integration", () => {
  it("syncs PersonFilterBar counts across tabs, Boxes + Spreadsheet rows, KPI strip, and tfoot totals", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { vehicles, propertiesView, loansView } = buildHouseholdFixtures();

    const renderScreen = (viewMode: "boxes" | "spreadsheet", lockEpoch = 0) => (
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={QA_PEOPLE}
            viewMode={viewMode}
            onChangeViewMode={() => {}}
            maskAmounts={false}
            today="2026-11-26"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderScreen("boxes", 0));

    // Initial Properties tab counts: All=3, Alice=2, Bob=2, Trust=0
    const filterBar = screen.getByTestId("assets-person-filter");
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("3");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");

    // Click Alice chip -> filters Properties list & KPI strip
    const aliceChip = filterBar.querySelector<HTMLButtonElement>('[data-person-chip="1"]');
    expect(aliceChip).not.toBeNull();
    await user.click(aliceChip!);

    expect(screen.getByTestId("property-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("property-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("property-row-3")).toBeNull();

    // KPI strip reflects Alice's totals: Properties=$1,000,000, Vehicles=$30,000, Loans=$300,000, Equity=$730,000
    const kpiStrip = screen.getByTestId("assets-kpi-strip");
    expect(within(kpiStrip).getByTestId("assets-kpi-properties-value")).toHaveTextContent(
      "$1,000,000.00",
    );
    expect(within(kpiStrip).getByTestId("assets-kpi-vehicles-value")).toHaveTextContent(
      "$30,000.00",
    );
    expect(within(kpiStrip).getByTestId("assets-kpi-loans-value")).toHaveTextContent("$300,000.00");
    expect(within(kpiStrip).getByTestId("assets-kpi-equity-value")).toHaveTextContent(
      "$730,000.00",
    );

    // Switch to Vehicles tab -> person filter stays on Alice, chip counts update to Vehicles (All=2, Alice=1, Bob=1, Trust=0)
    await user.click(screen.getByTestId("lp-tab-vehicles"));
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(screen.getByTestId("vehicle-row-10")).toBeInTheDocument();
    expect(screen.queryByTestId("vehicle-row-11")).toBeNull();

    // Switch to Loans tab -> person filter stays on Alice, chip counts update to Loans (All=2, Alice=1, Bob=2, Trust=0)
    await user.click(screen.getByTestId("lp-tab-loans"));
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(screen.getByTestId("loan-row-100")).toBeInTheDocument();
    expect(screen.queryByTestId("loan-row-101")).toBeNull();

    // Switch to Spreadsheet view while Alice is selected -> LoansSpreadsheet + tfoot reflect Alice's single $300,000 loan
    rerender(renderScreen("spreadsheet", 0));
    expect(screen.getByTestId("loan-sheet-row-100")).toBeInTheDocument();
    expect(screen.queryByTestId("loan-sheet-row-101")).toBeNull();
    expect(screen.getByTestId("loans-sheet-total-balance")).toHaveTextContent("$300,000.00");

    // Switch to Vehicles tab in Spreadsheet view -> VehiclesSpreadsheet + tfoot reflect Alice's $30,000 vehicle
    await user.click(screen.getByTestId("lp-tab-vehicles"));
    expect(screen.getByTestId("veh-sheet-row-10")).toBeInTheDocument();
    expect(screen.queryByTestId("veh-sheet-row-11")).toBeNull();
    expect(screen.getByTestId("veh-sheet-total-value")).toHaveTextContent("$30,000.00");

    // Switch to Properties tab in Spreadsheet view -> PropertiesSpreadsheet + tfoot reflect Alice's $1,000,000 properties
    await user.click(screen.getByTestId("lp-tab-property"));
    expect(screen.getByTestId("prop-sheet-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("prop-sheet-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("prop-sheet-row-3")).toBeNull();
    expect(screen.getByTestId("prop-sheet-total-value")).toHaveTextContent("$1,000,000.00");
    expect(screen.getByTestId("prop-sheet-total-loan")).toHaveTextContent("$300,000.00");
    expect(screen.getByTestId("prop-sheet-total-equity")).toHaveTextContent("$700,000.00");
  });

  it("shows empty-filter state with 1-click Clear filter recovery in both Boxes and Spreadsheet views", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { vehicles, propertiesView, loansView } = buildHouseholdFixtures();

    const renderScreen = (viewMode: "boxes" | "spreadsheet") => (
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={QA_PEOPLE}
            viewMode={viewMode}
            onChangeViewMode={() => {}}
            maskAmounts={false}
            today="2026-11-26"
            lockEpoch={0}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderScreen("boxes"));

    // Select Trust (person 3, who has 0 properties, 0 vehicles, 0 loans)
    const filterBar = screen.getByTestId("assets-person-filter");
    const trustChip = filterBar.querySelector<HTMLButtonElement>('[data-person-chip="3"]');
    expect(trustChip).not.toBeNull();
    await user.click(trustChip!);

    // Boxes mode empty state on Properties tab
    expect(screen.getByTestId("assets-person-empty")).toHaveTextContent(
      "No properties for qa-verify-trust.",
    );
    const clearBtnBoxes = screen.getByTestId("assets-clear-person-filter");
    expect(clearBtnBoxes).toHaveTextContent("Clear filter");

    // Switch to Spreadsheet mode while Trust is still selected -> filtered empty state with Clear filter
    rerender(renderScreen("spreadsheet"));
    expect(screen.getByTestId("assets-person-empty")).toHaveTextContent(
      "No properties for qa-verify-trust.",
    );
    expect(screen.queryByTestId("assets-property-spreadsheet-wrap")).toBeNull();

    // Click Clear filter -> restores all 3 properties in Spreadsheet view
    await user.click(screen.getByTestId("assets-clear-person-filter"));
    expect(screen.queryByTestId("assets-person-empty")).toBeNull();
    expect(screen.getByTestId("prop-sheet-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("prop-sheet-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("prop-sheet-row-3")).toBeInTheDocument();
  });

  it("resets selectedPersonId synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { vehicles, propertiesView, loansView } = buildHouseholdFixtures();

    const renderWithEpoch = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={QA_PEOPLE}
            viewMode="boxes"
            onChangeViewMode={() => {}}
            maskAmounts={false}
            today="2026-11-26"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderWithEpoch(0));

    // Select Bob (person 2) -> hides Alice's solo condo (property-row-1)
    const filterBar = screen.getByTestId("assets-person-filter");
    const bobChip = filterBar.querySelector<HTMLButtonElement>('[data-person-chip="2"]');
    expect(bobChip).not.toBeNull();
    await user.click(bobChip!);
    expect(bobChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("property-row-1")).toBeNull();

    // Increment lockEpoch -> synchronous reset to Everyone on the same render
    rerender(renderWithEpoch(1));
    expect(bobChip).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("property-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("property-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("property-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("assets-kpi-properties-value")).toHaveTextContent("$1,200,000.00");
  });
});
