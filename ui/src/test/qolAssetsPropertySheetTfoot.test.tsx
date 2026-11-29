// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  LoansSpreadsheet,
  PropertiesSpreadsheet,
  VehiclesSpreadsheet,
} from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { LoanRowDto, PropertyRowDto, VehicleRowDto } from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

const dummyClient = {} as unknown as CaiShenClient;

function makeProperty(overrides: Partial<PropertyRowDto> = {}): PropertyRowDto {
  return {
    id: 1,
    nickname: "qa-verify-home",
    kind: "primary_residence",
    street: "100 Example Ave",
    locality: "Exampleville",
    region: "CA",
    postal_code: "90001",
    country: "US",
    acquired_on: "2020-06-01",
    closed_on: null,
    value_minor: "50000000",
    value_as_of: "2026-11-01",
    value_basis: "estimate",
    hoa_amount_minor: null,
    hoa_cadence: null,
    property_tax_amount_minor: null,
    property_tax_cadence: null,
    linked_loan_id: null,
    linked_loan_name: null,
    linked_loan_balance_minor: null,
    linked_policy_id: null,
    equity_minor: "50000000",
    bucket: "real_estate",
    counts_toward_net_worth: true,
    business: false,
    notes: null,
    version: 1,
    owner_ids: [1],
    owner_names: ["qa-owner-1"],
    primary_owner_color: "#2D7FF9",
    is_joint: false,
    ...overrides,
  };
}

function makeVehicle(overrides: Partial<VehicleRowDto> = {}): VehicleRowDto {
  return {
    id: 1,
    nickname: "qa-verify-sedan",
    year: 2023,
    make: "Example",
    model: "Touring",
    has_vin: false,
    vin_last: "4321",
    plate: "QA-1234",
    plate_region: "CA",
    owner_person_id: 1,
    owner_name: "qa-owner-1",
    owner_color: "#2D7FF9",
    current_odometer_miles: 18500,
    current_odometer_as_of: "2026-11-10",
    value_minor: "2400000",
    value_as_of: "2026-11-10",
    bucket: "other_asset",
    counts_toward_net_worth: true,
    business: false,
    notes: null,
    version: 1,
    linked_policy_ids: [],
    warranties: [],
    ...overrides,
  };
}

function makeLoan(overrides: Partial<LoanRowDto> = {}): LoanRowDto {
  const account =
    overrides.account ??
    makeQaRow({
      id: 301,
      name: "qa-verify-mortgage",
      kind: "loan",
      bucket: "liability",
      balance_minor: "30000000",
      converted_balance_minor: "30000000",
      last_checked: "2026-11-01",
      staleness: "aging",
      login_url: null,
      closed_on: null,
    });
  return {
    account,
    interest_rate_bps: 600,
    payment_amount_minor: "200000",
    payment_cadence: "monthly",
    next_due_on: "2026-12-01",
    original_amount_minor: "35000000",
    payoff_payment_amount_minor: null,
    payoff_cadence: null,
    payoff_target_date: null,
    linked_property_id: null,
    linked_property_nickname: null,
    linked_vehicle_id: null,
    ...overrides,
  };
}

function wrap(ui: React.ReactNode) {
  return render(
    <I18nProvider>
      <ToastProvider>
        <ContextMenuProvider>{ui}</ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("PropertiesSpreadsheet pinned tfoot summary row", () => {
  it("totals exact BigInt Value, Net Equity, and LTV (> MAX_SAFE_INTEGER) and updates live on search filter", () => {
    const loans: LoanRowDto[] = [
      makeLoan({
        account: makeQaRow({
          id: 301,
          name: "qa-verify-jumbo-mortgage",
          kind: "loan",
          bucket: "liability",
          balance_minor: "4000000000000000",
          converted_balance_minor: "4000000000000000",
        }),
        linked_property_id: 1,
      }),
    ];
    const rows: PropertyRowDto[] = [
      makeProperty({
        id: 1,
        nickname: "qa-verify-estate-alpha",
        value_minor: "9007199254740993",
        linked_loan_id: 301,
      }),
      makeProperty({
        id: 2,
        nickname: "qa-verify-condo-beta",
        kind: "rental",
        value_minor: "992800745259007",
        linked_loan_id: null,
      }),
      makeProperty({
        id: 3,
        nickname: "qa-verify-unvalued-gamma",
        kind: "land",
        value_minor: null,
        linked_loan_id: null,
      }),
    ];

    wrap(
      <PropertiesSpreadsheet
        client={dummyClient}
        rows={rows}
        loans={loans}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={false}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    const tfoot = screen.getByTestId("prop-sheet-tfoot");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot.textContent).toContain("Total (3 rows)");

    const valCell = screen.getByTestId("prop-sheet-total-value");
    const eqCell = screen.getByTestId("prop-sheet-total-equity");
    const ltvCell = screen.getByTestId("prop-sheet-total-ltv");
    for (const cell of [valCell, eqCell, ltvCell]) {
      expect(cell.className).toContain("spreadsheet-td--num");
      expect(cell.className).toContain("mono-num");
    }

    // Exact BigInt sums:
    // value  = 9007199254740993 + 992800745259007 = 10000000000000000 ($100,000,000,000,000.00)
    // loan   = 4000000000000000 ($40,000,000,000,000.00)
    // equity = 5007199254740993 + 992800745259007 = 6000000000000000 ($60,000,000,000,000.00)
    // ltv    = 4000000000000000 / 10000000000000000 = 40.0%
    expect(valCell.textContent).toBe("$100,000,000,000,000.00");
    expect(eqCell.textContent).toBe("$60,000,000,000,000.00");
    expect(ltvCell.textContent).toBe("40.0%");
    expect(ltvCell.querySelector("span")?.hasAttribute("data-mask-dots")).toBe(false);

    // Filter to unencumbered condo -> singular "Total (1 row)" and 0.0% LTV
    const searchInput = screen.getByTestId("properties-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "condo-beta" } });
    expect(screen.getByTestId("prop-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("prop-sheet-total-value").textContent).toBe("$9,928,007,452,590.07");
    expect(screen.getByTestId("prop-sheet-total-equity").textContent).toBe("$9,928,007,452,590.07");
    expect(screen.getByTestId("prop-sheet-total-ltv").textContent).toBe("0.0%");

    // Filter to unvalued lot -> "-" for value, equity, and LTV
    fireEvent.change(searchInput, { target: { value: "unvalued-gamma" } });
    expect(screen.getByTestId("prop-sheet-total-ltv").textContent).not.toContain("%");

    // Filter to zero matching rows -> tfoot is hidden
    fireEvent.change(searchInput, { target: { value: "no-such-property" } });
    expect(screen.queryByTestId("prop-sheet-tfoot")).toBeNull();
  });

  it("masks PropertiesSpreadsheet tfoot monetary and LTV totals when maskAmounts is true", () => {
    const loans: LoanRowDto[] = [
      makeLoan({
        account: makeQaRow({
          id: 301,
          name: "qa-verify-mortgage",
          kind: "loan",
          bucket: "liability",
          balance_minor: "30000000",
          converted_balance_minor: "30000000",
        }),
        linked_property_id: 1,
      }),
    ];
    wrap(
      <PropertiesSpreadsheet
        client={dummyClient}
        rows={[makeProperty({ id: 1, value_minor: "50000000", linked_loan_id: 301 })]}
        loans={loans}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={true}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    for (const id of [
      "prop-sheet-total-value",
      "prop-sheet-total-loan",
      "prop-sheet-total-equity",
      "prop-sheet-total-ltv",
    ]) {
      const cell = screen.getByTestId(id);
      const maskedSpan = cell.querySelector(".amount-masked");
      expect(maskedSpan).not.toBeNull();
      expect(maskedSpan?.getAttribute("data-masked")).toBe("true");
    }
    expect(
      screen.getByTestId("prop-sheet-total-ltv").querySelector(".amount-masked")?.getAttribute(
        "data-mask-dots",
      ),
    ).toBe("true");
    expect(screen.getByTestId("prop-sheet-total-value").textContent).not.toContain("$500,000.00");
    expect(screen.getByTestId("prop-sheet-total-equity").textContent).not.toContain("$200,000.00");
    expect(screen.getByTestId("prop-sheet-total-ltv").textContent).not.toContain("60.0%");
  });
});

describe("VehiclesSpreadsheet pinned tfoot summary row", () => {
  it("totals exact BigInt Value (> MAX_SAFE_INTEGER) and odometer and updates live on search filter", () => {
    const rows: VehicleRowDto[] = [
      makeVehicle({
        id: 1,
        nickname: "qa-verify-fleet-alpha",
        current_odometer_miles: 12000,
        value_minor: "9007199254740993",
      }),
      makeVehicle({
        id: 2,
        nickname: "qa-verify-fleet-beta",
        current_odometer_miles: 8500,
        value_minor: "4",
      }),
      makeVehicle({
        id: 3,
        nickname: "qa-verify-unvalued-trailer",
        current_odometer_miles: null,
        value_minor: null,
      }),
    ];

    wrap(
      <VehiclesSpreadsheet
        client={dummyClient}
        rows={rows}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={false}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    const tfoot = screen.getByTestId("veh-sheet-tfoot");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot.textContent).toContain("Total (3 rows)");

    const valCell = screen.getByTestId("veh-sheet-total-value");
    const odoCell = screen.getByTestId("veh-sheet-total-odometer");
    for (const cell of [valCell, odoCell]) {
      expect(cell.className).toContain("spreadsheet-td--num");
      expect(cell.className).toContain("mono-num");
    }

    // Exact BigInt sum: 9007199254740993 + 4 = 9007199254740997 ($90,071,992,547,409.97)
    expect(valCell.textContent).toBe("$90,071,992,547,409.97");
    expect(odoCell.textContent).toBe("20,500");

    // Filter to beta -> singular "Total (1 row)"
    const searchInput = screen.getByTestId("vehicles-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "fleet-beta" } });
    expect(screen.getByTestId("veh-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("veh-sheet-total-value").textContent).toBe("$0.04");
    expect(screen.getByTestId("veh-sheet-total-odometer").textContent).toBe("8,500");

    // Filter to zero matching rows -> tfoot is hidden
    fireEvent.change(searchInput, { target: { value: "no-such-vehicle" } });
    expect(screen.queryByTestId("veh-sheet-tfoot")).toBeNull();
  });

  it("masks VehiclesSpreadsheet tfoot value total cleanly when maskAmounts is true", () => {
    wrap(
      <VehiclesSpreadsheet
        client={dummyClient}
        rows={[makeVehicle({ id: 1, value_minor: "2400000" })]}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={true}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    const valCell = screen.getByTestId("veh-sheet-total-value");
    const maskedSpan = valCell.querySelector(".amount-masked");
    expect(maskedSpan).not.toBeNull();
    expect(maskedSpan?.getAttribute("data-masked")).toBe("true");
    expect(valCell.textContent).not.toContain("$24,000.00");
  });
});

describe("LoansSpreadsheet pinned tfoot summary row", () => {
  it("totals exact BigInt Balance, Monthly Payment, and balance-weighted Avg APR (> MAX_SAFE_INTEGER) and updates live on filter", () => {
    const rows: LoanRowDto[] = [
      makeLoan({
        account: makeQaRow({
          id: 301,
          name: "qa-verify-loan-alpha",
          kind: "loan",
          bucket: "liability",
          currency: "USD",
          balance_minor: "9007199254740993",
          converted_balance_minor: "9007199254740993",
        }),
        interest_rate_bps: 425,
        payment_amount_minor: "9007199254740993",
        payment_cadence: "monthly",
      }),
      makeLoan({
        account: makeQaRow({
          id: 302,
          name: "qa-verify-loan-beta",
          kind: "loan",
          bucket: "liability",
          currency: "USD",
          balance_minor: "9007199254740993",
          converted_balance_minor: "9007199254740993",
        }),
        interest_rate_bps: 825,
        payment_amount_minor: "4",
        payment_cadence: "monthly",
      }),
      makeLoan({
        account: makeQaRow({
          id: 303,
          name: "qa-verify-loan-eur-missing-fx",
          kind: "loan",
          bucket: "liability",
          currency: "EUR",
          balance_minor: "500000",
          converted_balance_minor: null,
        }),
        interest_rate_bps: 500,
        payment_amount_minor: "10000",
        payment_cadence: "monthly",
      }),
    ];

    wrap(
      <LoansSpreadsheet
        client={dummyClient}
        rows={rows}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={false}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    const tfoot = screen.getByTestId("loans-sheet-tfoot");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot.textContent).toContain("Total (3 rows)");

    const balCell = screen.getByTestId("loans-sheet-total-balance");
    const payCell = screen.getByTestId("loans-sheet-total-monthly");
    const aprCell = screen.getByTestId("loans-sheet-avg-apr");
    for (const cell of [balCell, payCell, aprCell]) {
      expect(cell.className).toContain("spreadsheet-td--num");
      expect(cell.className).toContain("mono-num");
    }

    // Exact BigInt sums (EUR loan with missing FX excluded from reporting-currency totals):
    // balance = 9007199254740993 * 2 = 18014398509481986 ($180,143,985,094,819.86)
    // monthly = 9007199254740993 + 4 = 9007199254740997 ($90,071,992,547,409.97)
    // weighted APR = (425 + 825) / 2 = 625 bps = 6.25%
    expect(balCell.textContent).toBe("$180,143,985,094,819.86");
    expect(payCell.textContent).toBe("$90,071,992,547,409.97");
    expect(aprCell.textContent).toContain("6.25%");

    // Filter to loan-beta -> singular "Total (1 row)", 8.25% APR, $0.04 payment
    const searchInput = screen.getByTestId("loans-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "loan-beta" } });
    expect(screen.getByTestId("loans-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("loans-sheet-total-balance").textContent).toBe(
      "$90,071,992,547,409.93",
    );
    expect(screen.getByTestId("loans-sheet-total-monthly").textContent).toBe("$0.04");
    expect(screen.getByTestId("loans-sheet-avg-apr").textContent).toContain("8.25%");

    // Filter to zero matching rows -> tfoot is hidden
    fireEvent.change(searchInput, { target: { value: "no-such-loan" } });
    expect(screen.queryByTestId("loans-sheet-tfoot")).toBeNull();
  });

  it("masks LoansSpreadsheet tfoot monetary totals cleanly when maskAmounts is true", () => {
    wrap(
      <LoansSpreadsheet
        client={dummyClient}
        rows={[makeLoan()]}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={true}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    for (const id of ["loans-sheet-total-balance", "loans-sheet-total-monthly"]) {
      const cell = screen.getByTestId(id);
      const maskedSpan = cell.querySelector(".amount-masked");
      expect(maskedSpan).not.toBeNull();
      expect(maskedSpan?.getAttribute("data-masked")).toBe("true");
    }
    expect(screen.getByTestId("loans-sheet-total-balance").textContent).not.toContain(
      "$300,000.00",
    );
    expect(screen.getByTestId("loans-sheet-total-monthly").textContent).not.toContain("$2,000.00");
  });
});
