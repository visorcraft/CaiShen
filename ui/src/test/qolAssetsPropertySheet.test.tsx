// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  computePropertyEquityAndLtv,
  formatSharePercent,
} from "@/components/spreadsheet";
import type { LoanRowDto, PropertyRowDto, VehicleRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeQaProperty(overrides: Partial<PropertyRowDto> = {}): PropertyRowDto {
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

function makeQaVehicle(overrides: Partial<VehicleRowDto> = {}): VehicleRowDto {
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

function makeQaLoan(overrides: Partial<LoanRowDto> = {}): LoanRowDto {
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
      login_url: "https://lender.example.com/login",
      closed_on: null,
    });
  return {
    account,
    interest_rate_bps: 625,
    payment_amount_minor: "210000",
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

describe("Exact BigInt property Net Equity and LTV helpers", () => {
  it("computes Net Equity and LTV % for mortgaged, unencumbered, multi-loan, and edge-case properties", () => {
    const home = makeQaProperty({
      id: 10,
      value_minor: "50000000",
      linked_loan_id: 301,
      linked_loan_name: "qa-verify-mortgage",
      linked_loan_balance_minor: "30000000",
    });
    const mortgage = makeQaLoan({
      account: makeQaRow({
        id: 301,
        name: "qa-verify-mortgage",
        kind: "loan",
        bucket: "liability",
        balance_minor: "30000000",
        converted_balance_minor: "30000000",
      }),
      linked_property_id: 10,
    });

    const homeMetrics = computePropertyEquityAndLtv(home, [mortgage], "USD");
    expect(homeMetrics.linkedDebtMinor).toBe("30000000");
    expect(homeMetrics.netEquityMinor).toBe("20000000");
    expect(homeMetrics.ltvBps).toBe(6000);
    expect(formatSharePercent(homeMetrics.ltvBps, "-")).toBe("60.0%");

    // Unencumbered property -> full value as Net Equity and 0.0% LTV
    const unencumbered = makeQaProperty({
      id: 11,
      value_minor: "50000000",
      linked_loan_id: null,
      linked_loan_name: null,
      linked_loan_balance_minor: null,
    });
    const freeMetrics = computePropertyEquityAndLtv(unencumbered, [mortgage], "USD");
    expect(freeMetrics.linkedDebtMinor).toBe("0");
    expect(freeMetrics.netEquityMinor).toBe("50000000");
    expect(freeMetrics.ltvBps).toBe(0);
    expect(formatSharePercent(freeMetrics.ltvBps, "-")).toBe("0.0%");

    // Multiple loans linked to the same property (primary mortgage + HELOC)
    const heloc = makeQaLoan({
      account: makeQaRow({
        id: 302,
        name: "qa-verify-heloc",
        kind: "loan",
        bucket: "liability",
        balance_minor: "5000000",
        converted_balance_minor: "5000000",
      }),
      linked_property_id: 10,
    });
    const multiMetrics = computePropertyEquityAndLtv(home, [mortgage, heloc], "USD");
    expect(multiMetrics.linkedDebtMinor).toBe("35000000");
    expect(multiMetrics.netEquityMinor).toBe("15000000");
    expect(multiMetrics.ltvBps).toBe(7000);
    expect(formatSharePercent(multiMetrics.ltvBps, "-")).toBe("70.0%");

    // Unknown or non-positive property value -> null LTV (dash)
    const unknownVal = makeQaProperty({ id: 12, value_minor: null });
    const unknownMetrics = computePropertyEquityAndLtv(unknownVal, [], "USD");
    expect(unknownMetrics.netEquityMinor).toBeNull();
    expect(unknownMetrics.ltvBps).toBeNull();
    expect(formatSharePercent(unknownMetrics.ltvBps, "-")).toBe("-");

    const zeroVal = makeQaProperty({ id: 13, value_minor: "0" });
    const zeroMetrics = computePropertyEquityAndLtv(zeroVal, [], "USD");
    expect(zeroMetrics.netEquityMinor).toBe("0");
    expect(zeroMetrics.ltvBps).toBeNull();
    expect(formatSharePercent(zeroMetrics.ltvBps, "-")).toBe("-");

    // Linked loan with unknown balance -> unknown equity and unknown LTV (blank != 0)
    const unknownLoan = makeQaLoan({
      account: makeQaRow({
        id: 303,
        name: "qa-verify-unknown-mortgage",
        kind: "loan",
        bucket: "liability",
        balance_minor: null,
        converted_balance_minor: null,
      }),
      linked_property_id: 14,
    });
    const propWithUnknownLoan = makeQaProperty({
      id: 14,
      value_minor: "40000000",
      linked_loan_id: 303,
    });
    const unkLoanMetrics = computePropertyEquityAndLtv(
      propWithUnknownLoan,
      [unknownLoan],
      "USD",
    );
    expect(unkLoanMetrics.linkedDebtMinor).toBeNull();
    expect(unkLoanMetrics.netEquityMinor).toBeNull();
    expect(unkLoanMetrics.ltvBps).toBeNull();

    // Values exceeding Number.MAX_SAFE_INTEGER stay exact with BigInt
    const hugeHome = makeQaProperty({
      id: 15,
      value_minor: "100000000000000000",
      linked_loan_id: null,
      linked_loan_balance_minor: "60000000000000000",
    });
    const hugeMetrics = computePropertyEquityAndLtv(hugeHome, [], "USD");
    expect(hugeMetrics.netEquityMinor).toBe("40000000000000000");
    expect(hugeMetrics.ltvBps).toBe(6000);
  });
});

describe("AssetsPropertySpreadsheet compact Actions, Net Equity, and LTV %", () => {
  function setupAssetsBackend(maskAmounts = false) {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { mask_amounts: maskAmounts },
      accounts: [
        makeQaRow({
          id: 301,
          name: "qa-verify-primary-mortgage",
          kind: "loan",
          bucket: "liability",
          balance_minor: "30000000",
          converted_balance_minor: "30000000",
          last_checked: "2026-11-01",
          staleness: "aging",
          login_url: "https://lender.example.com/login",
          closed_on: null,
        }),
        makeQaRow({
          id: 302,
          name: "qa-verify-closed-auto-loan",
          kind: "loan",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-10-01",
          staleness: "fresh",
          login_url: null,
          closed_on: "2026-10-15",
        }),
      ],
      properties: [
        makeQaProperty({
          id: 101,
          nickname: "qa-verify-primary-home",
          value_minor: "50000000",
          linked_loan_id: 301,
        }),
        makeQaProperty({
          id: 102,
          nickname: "qa-verify-rental-condo",
          kind: "rental",
          value_minor: "25000000",
          linked_loan_id: null,
        }),
        makeQaProperty({
          id: 103,
          nickname: "qa-verify-unvalued-lot",
          kind: "land",
          value_minor: null,
          linked_loan_id: null,
        }),
      ],
      vehicles: [
        makeQaVehicle({
          id: 201,
          nickname: "qa-verify-commuter",
          value_minor: "2400000",
        }),
      ],
    });
    backend.calls.length = 0;
    return backend;
  }

  it("renders Net Equity, LTV %, and compact single-line Actions across Properties, Vehicles, and Loans tabs", async () => {
    const user = userEvent.setup();
    const backend = setupAssetsBackend(false);
    render(<App client={backend.client} />);

    // Navigate to Assets & Property -> Spreadsheet mode (Properties tab default)
    await user.click(await screen.findByRole("button", { name: /^Assets & Property/i }));
    await user.click(await screen.findByTestId("assets-property-view-mode-spreadsheet"));

    // --- 1. Properties tab ---
    const propSheet = await screen.findByTestId("properties-spreadsheet");
    expect(propSheet.querySelector("td .btn-row")).toBeNull();

    const propHeaders = propSheet.querySelectorAll("thead th");
    expect(propHeaders).toHaveLength(10);
    expect(propHeaders[9]).toHaveClass("spreadsheet-th--actions");

    const propTotalsRow = screen.getByTestId("prop-sheet-totals");
    const propTotalColSpan = Array.from(propTotalsRow.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(propTotalColSpan).toBe(10);

    // $500,000 home with $300,000 linked mortgage -> $200,000.00 Net Equity & 60.0% LTV
    expect(screen.getByTestId("prop-sheet-equity-101")).toHaveTextContent("$200,000.00");
    expect(screen.getByTestId("prop-sheet-ltv-101")).toHaveTextContent("60.0%");

    // Unencumbered $250,000 rental -> $250,000.00 Net Equity & 0.0% LTV
    expect(screen.getByTestId("prop-sheet-equity-102")).toHaveTextContent("$250,000.00");
    expect(screen.getByTestId("prop-sheet-ltv-102")).toHaveTextContent("0.0%");

    // Unknown value lot -> dash for LTV (no %)
    expect(screen.getByTestId("prop-sheet-ltv-103").textContent?.trim()).not.toContain("%");

    // Totals row: $750,000 value, $300,000 loan -> $450,000 Net Equity, 40.0% LTV
    expect(screen.getByTestId("prop-sheet-total-equity")).toHaveTextContent("$450,000.00");
    expect(screen.getByTestId("prop-sheet-total-ltv")).toHaveTextContent("40.0%");

    // Compact action group + anchored context menu
    const propRow101 = screen.getByTestId("prop-sheet-row-101");
    expect(
      propRow101.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group"),
    ).not.toBeNull();
    await user.click(screen.getByTestId("prop-sheet-more-101"));
    const propMenu = await screen.findByTestId("context-menu");
    expect(within(propMenu).getByTestId("ctx-item-edit")).toBeInTheDocument();
    expect(within(propMenu).getByTestId("ctx-item-copy")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    // --- 2. Vehicles tab ---
    await user.click(screen.getByTestId("lp-tab-vehicles"));
    const vehSheet = await screen.findByTestId("vehicles-spreadsheet");
    expect(vehSheet.querySelector("td .btn-row")).toBeNull();

    const vehHeaders = vehSheet.querySelectorAll("thead th");
    expect(vehHeaders).toHaveLength(7);
    expect(vehHeaders[6]).toHaveClass("spreadsheet-th--actions");

    const vehTotalsRow = screen.getByTestId("veh-sheet-totals");
    const vehTotalColSpan = Array.from(vehTotalsRow.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(vehTotalColSpan).toBe(7);

    const vehRow201 = screen.getByTestId("veh-sheet-row-201");
    expect(
      vehRow201.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group"),
    ).not.toBeNull();
    await user.click(screen.getByTestId("veh-sheet-more-201"));
    const vehMenu = await screen.findByTestId("context-menu");
    expect(within(vehMenu).getByTestId("ctx-item-edit")).toBeInTheDocument();
    expect(within(vehMenu).getByTestId("ctx-item-delete")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    // --- 3. Loans tab ---
    await user.click(screen.getByTestId("lp-tab-loans"));
    const loanSheet = await screen.findByTestId("loans-spreadsheet");
    await user.click(screen.getByTestId("loans-status-filter-all"));
    expect(loanSheet.querySelector("td .btn-row")).toBeNull();

    const loanHeaders = loanSheet.querySelectorAll("thead th");
    expect(loanHeaders).toHaveLength(12);
    expect(loanHeaders[11]).toHaveClass("spreadsheet-th--actions");

    const loanTotalsRow = screen.getByTestId("loan-sheet-totals");
    const loanTotalColSpan = Array.from(loanTotalsRow.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(loanTotalColSpan).toBe(12);

    const loanRow301 = screen.getByTestId("loan-sheet-row-301");
    expect(
      loanRow301.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group"),
    ).not.toBeNull();
    expect(screen.queryByTestId("loan-sheet-action-confirm-301")).toBeNull();
    expect(screen.getByTestId("loan-sheet-confirm-301")).not.toBeDisabled();
    expect(screen.getByTestId("loan-sheet-confirm-302")).toBeDisabled();
    expect(screen.getByTestId("loan-sheet-more-302")).not.toBeDisabled();

    // Click inline quick-confirm button -> save_balance confirm_unchanged
    await user.click(screen.getByTestId("loan-sheet-confirm-301"));
    await waitFor(() => {
      expect(
        backend.calls.some((c) => {
          if (c.command !== "save_balance") return false;
          const req = c.args?.req as { account_id?: number; edit?: { kind?: string } } | undefined;
          return req?.account_id === 301 && req?.edit?.kind === "confirm_unchanged";
        }),
      ).toBe(true);
    });

    // Click more button -> opens anchored context menu and triggers close_account
    await user.click(screen.getByTestId("loan-sheet-more-301"));
    const loanMenu = await screen.findByTestId("context-menu");
    expect(within(loanMenu).getByTestId("ctx-item-open-login")).toBeInTheDocument();
    await user.click(within(loanMenu).getByTestId("ctx-item-close-account"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "close_account" &&
            c.args?.account_id === 301 &&
            c.args?.closed_on === "2026-11-26",
        ),
      ).toBe(true);
    });
  });

  it("respects maskAmounts on both Net Equity and LTV %", async () => {
    const user = userEvent.setup();
    const backend = setupAssetsBackend(true);
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Assets & Property/i }));
    await user.click(await screen.findByTestId("assets-property-view-mode-spreadsheet"));
    await screen.findByTestId("properties-spreadsheet");

    const equityCell = screen.getByTestId("prop-sheet-equity-101");
    expect(equityCell.querySelector(".amount-masked")).not.toBeNull();
    const ltvCell = screen.getByTestId("prop-sheet-ltv-101");
    expect(ltvCell.querySelector(".amount-masked")).not.toBeNull();
    expect(ltvCell).toHaveTextContent("••••");
    expect(ltvCell).not.toHaveTextContent("60.0%");
  });
});
