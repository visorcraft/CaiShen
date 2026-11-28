// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { LoansPropertyScreen } from "@/components/LoansPropertyScreen";
import {
  PropertyEquityBar,
  computePropertyEquityBreakdown,
} from "@/components/PropertyEquityBar";
import { PropertiesSpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type {
  LoanRowDto,
  LoansViewDto,
  PersonDto,
  PropertiesViewDto,
  PropertyRowDto,
} from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

const dummyClient = {} as unknown as CaiShenClient;

const QA_PERSON: PersonDto = {
  id: 1,
  preferred_name: "qa-owner-1",
  legal_name: "QA Owner One",
  kind: "adult",
  color: "#2D7FF9",
  archived: false,
};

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

describe("computePropertyEquityBreakdown (exact BigInt)", () => {
  it("returns null for unknown, invalid, zero, or negative estimated value", () => {
    expect(computePropertyEquityBreakdown(null, "100000")).toBeNull();
    expect(computePropertyEquityBreakdown(undefined, "0")).toBeNull();
    expect(computePropertyEquityBreakdown("", "0")).toBeNull();
    expect(computePropertyEquityBreakdown("0", "0")).toBeNull();
    expect(computePropertyEquityBreakdown("-500000", "100000")).toBeNull();
    expect(computePropertyEquityBreakdown("not-a-number", "0")).toBeNull();
  });

  it("computes paid-off 100% equity when debt is null, zero, or negative", () => {
    const paidOffNull = computePropertyEquityBreakdown("50000000", null);
    expect(paidOffNull).not.toBeNull();
    expect(paidOffNull!.equityMinor).toBe(50000000n);
    expect(paidOffNull!.debtMinor).toBe(0n);
    expect(paidOffNull!.ltvBps).toBe(0n);
    expect(paidOffNull!.equityBps).toBe(10000n);
    expect(paidOffNull!.equityBarBps).toBe(10000n);
    expect(paidOffNull!.debtBarBps).toBe(0n);
    expect(paidOffNull!.isPaidOff).toBe(true);
    expect(paidOffNull!.isUnderwater).toBe(false);
    expect(paidOffNull!.isHighLtv).toBe(false);

    const paidOffZero = computePropertyEquityBreakdown("50000000", "0");
    expect(paidOffZero!.isPaidOff).toBe(true);
    expect(paidOffZero!.equityBarBps).toBe(10000n);

    const negativeDebtClamped = computePropertyEquityBreakdown("50000000", "-1000");
    expect(negativeDebtClamped!.debtMinor).toBe(0n);
    expect(negativeDebtClamped!.isPaidOff).toBe(true);
  });

  it("computes standard mortgage and high-LTV (> 80%) thresholds accurately", () => {
    // 60.0% LTV -> normal
    const std = computePropertyEquityBreakdown("50000000", "30000000")!;
    expect(std.equityMinor).toBe(20000000n);
    expect(std.ltvBps).toBe(6000n);
    expect(std.equityBps).toBe(4000n);
    expect(std.equityBarBps).toBe(4000n);
    expect(std.debtBarBps).toBe(6000n);
    expect(std.isPaidOff).toBe(false);
    expect(std.isHighLtv).toBe(false);
    expect(std.isUnderwater).toBe(false);

    // Exactly 80.0% LTV -> NOT high LTV (> 8000n)
    const exact80 = computePropertyEquityBreakdown("50000000", "40000000")!;
    expect(exact80.ltvBps).toBe(8000n);
    expect(exact80.isHighLtv).toBe(false);

    // 85.0% LTV -> High LTV warning
    const highLtv = computePropertyEquityBreakdown("50000000", "42500000")!;
    expect(highLtv.ltvBps).toBe(8500n);
    expect(highLtv.equityBps).toBe(1500n);
    expect(highLtv.isHighLtv).toBe(true);
    expect(highLtv.isUnderwater).toBe(false);
  });

  it("detects underwater debt (debt > value) with negative equityBps and clamped visual bar", () => {
    const underwater = computePropertyEquityBreakdown("40000000", "46000000")!;
    expect(underwater.equityMinor).toBe(-6000000n);
    expect(underwater.ltvBps).toBe(11500n);
    expect(underwater.equityBps).toBe(-1500n);
    expect(underwater.equityBarBps).toBe(0n);
    expect(underwater.debtBarBps).toBe(10000n);
    expect(underwater.isUnderwater).toBe(true);
    expect(underwater.isHighLtv).toBe(true);
    expect(underwater.isPaidOff).toBe(false);
  });

  it("preserves exact BigInt precision above Number.MAX_SAFE_INTEGER", () => {
    const value = "900719925474099300";
    const debt = "225179981368524825";
    const res = computePropertyEquityBreakdown(value, debt)!;
    expect(res.estimatedValueMinor).toBe(900719925474099300n);
    expect(res.debtMinor).toBe(225179981368524825n);
    expect(res.equityMinor).toBe(675539944105574475n);
    expect(res.ltvBps).toBe(2500n);
    expect(res.equityBps).toBe(7500n);
    expect(res.equityBarBps).toBe(7500n);
    expect(res.debtBarBps).toBe(2500n);
  });
});

describe("PropertyEquityBar rendering & maskAmounts redaction", () => {
  it("renders full mode for paid-off, standard mortgage, and underwater properties with 100% maskAmounts redaction", () => {
    const { rerender } = wrap(
      <PropertyEquityBar
        estimatedValueMinor="50000000"
        debtMinor="30000000"
        currency="USD"
        scale={2}
        maskAmounts={false}
        testId="qa-prop-bar"
      />,
    );

    const bar = screen.getByTestId("qa-prop-bar");
    expect(bar.getAttribute("data-status")).toBe("normal");
    expect(screen.getByTestId("qa-prop-bar-equity-pct")).toHaveTextContent("Equity 40.0%");
    expect(screen.getByTestId("qa-prop-bar-ltv-pct")).toHaveTextContent("LTV 60.0%");
    expect(screen.getByTestId("qa-prop-bar-equity-amount")).toHaveTextContent("$200,000.00");
    expect(screen.getByTestId("qa-prop-bar-debt-amount")).toHaveTextContent("$300,000.00");
    expect(screen.getByTestId("qa-prop-bar-seg-equity")).toHaveStyle({ width: "40.00%" });
    expect(screen.getByTestId("qa-prop-bar-seg-debt")).toHaveStyle({ width: "60.00%" });

    // Re-render with maskAmounts=true -> ZERO raw currency amounts in DOM text or attributes
    rerender(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <PropertyEquityBar
              estimatedValueMinor="50000000"
              debtMinor="30000000"
              currency="USD"
              scale={2}
              maskAmounts={true}
              testId="qa-prop-bar"
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const maskedBar = screen.getByTestId("qa-prop-bar");
    expect(maskedBar.getAttribute("data-masked")).toBe("true");
    const maskedEq = screen.getByTestId("qa-prop-bar-equity-amount");
    const maskedDebt = screen.getByTestId("qa-prop-bar-debt-amount");
    expect(maskedEq.className).toContain("amount-masked");
    expect(maskedEq.getAttribute("data-masked")).toBe("true");
    expect(maskedDebt.className).toContain("amount-masked");
    expect(maskedDebt.getAttribute("data-masked")).toBe("true");
    expect(maskedBar.innerHTML).not.toContain("$200,000.00");
    expect(maskedBar.innerHTML).not.toContain("$300,000.00");
    expect(maskedBar.innerHTML).not.toContain("200,000");
    expect(maskedBar.innerHTML).not.toContain("300,000");
  });

  it("renders PropertyEquityBar across Boxes (LoansPropertyScreen) and Spreadsheet (PropertiesSpreadsheet) views", () => {
    const mortgageLoan = makeLoan({
      account: makeQaRow({
        id: 301,
        name: "qa-verify-mortgage",
        kind: "loan",
        bucket: "liability",
        balance_minor: "30000000",
        converted_balance_minor: "30000000",
      }),
      linked_property_id: 1,
    });
    const underwaterLoan = makeLoan({
      account: makeQaRow({
        id: 302,
        name: "qa-verify-underwater-loan",
        kind: "loan",
        bucket: "liability",
        balance_minor: "46000000",
        converted_balance_minor: "46000000",
      }),
      linked_property_id: 3,
    });

    const properties: PropertyRowDto[] = [
      makeProperty({
        id: 1,
        nickname: "qa-verify-mortgaged-home",
        value_minor: "50000000",
        linked_loan_id: 301,
        linked_loan_name: "qa-verify-mortgage",
        linked_loan_balance_minor: "30000000",
        equity_minor: "20000000",
      }),
      makeProperty({
        id: 2,
        nickname: "qa-verify-paid-off-cabin",
        kind: "rental",
        value_minor: "25000000",
        linked_loan_id: null,
        linked_loan_balance_minor: null,
        equity_minor: "25000000",
      }),
      makeProperty({
        id: 3,
        nickname: "qa-verify-underwater-condo",
        kind: "rental",
        value_minor: "40000000",
        linked_loan_id: 302,
        linked_loan_name: "qa-verify-underwater-loan",
        linked_loan_balance_minor: "46000000",
        equity_minor: "-6000000",
      }),
      makeProperty({
        id: 4,
        nickname: "qa-verify-unvalued-lot",
        kind: "land",
        value_minor: null,
        equity_minor: null,
      }),
    ];

    const loansView: LoansViewDto = {
      rows: [mortgageLoan, underwaterLoan],
      footer: {
        visible_total_minor: "76000000",
        visible_excluded_count: 0,
        household_total_minor: "76000000",
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
      snapshot: null,
    };

    const propertiesView: PropertiesViewDto = {
      rows: properties,
      footer: {
        visible_value_total_minor: "115000000",
        visible_linked_loan_total_minor: "76000000",
        visible_equity_total_minor: "39000000",
        household_value_total_minor: "115000000",
        visible_excluded_count: 1,
        household_excluded_count: 1,
      },
      snapshot: null,
    };

    // 1. Boxes view
    const { unmount } = wrap(
      <LoansPropertyScreen
        client={dummyClient}
        loansView={loansView}
        propertiesView={propertiesView}
        people={[QA_PERSON]}
        viewMode="boxes"
        maskAmounts={false}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
        onSelectRow={vi.fn()}
      />,
    );

    const homeBar = screen.getByTestId("property-equity-bar-1");
    expect(within(homeBar).getByTestId("property-equity-bar-1-equity-pct")).toHaveTextContent(
      "Equity 40.0%",
    );
    expect(within(homeBar).getByTestId("property-equity-bar-1-ltv-pct")).toHaveTextContent(
      "LTV 60.0%",
    );

    const paidOffBar = screen.getByTestId("property-equity-bar-2");
    expect(paidOffBar.getAttribute("data-status")).toBe("paid-off");
    expect(within(paidOffBar).getByTestId("property-equity-bar-2-badge")).toHaveTextContent(
      "Paid off (100% equity)",
    );

    const underwaterBar = screen.getByTestId("property-equity-bar-3");
    expect(underwaterBar.getAttribute("data-status")).toBe("underwater");
    expect(within(underwaterBar).getByTestId("property-equity-bar-3-badge")).toHaveTextContent(
      "Underwater",
    );
    expect(within(underwaterBar).getByTestId("property-equity-bar-3-equity-pct")).toHaveTextContent(
      "Equity -15.0%",
    );
    expect(within(underwaterBar).getByTestId("property-equity-bar-3-ltv-pct")).toHaveTextContent(
      "LTV 115.0%",
    );

    // Unknown-value property renders no bogus bar
    expect(screen.queryByTestId("property-equity-bar-4")).toBeNull();
    unmount();

    // 2. Spreadsheet view (compact mode + maskAmounts=true)
    wrap(
      <PropertiesSpreadsheet
        client={dummyClient}
        rows={properties}
        loans={[mortgageLoan, underwaterLoan]}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={true}
        onDataUpdated={vi.fn(async () => {})}
        onLockedError={vi.fn()}
      />,
    );

    const sheetHomeBar = screen.getByTestId("prop-sheet-equity-bar-1");
    expect(sheetHomeBar.getAttribute("data-status")).toBe("normal");
    expect(screen.getByTestId("prop-sheet-ltv-1")).toHaveTextContent("60.0%");
    expect(sheetHomeBar.innerHTML).not.toContain("$200,000.00");
    expect(sheetHomeBar.innerHTML).not.toContain("$300,000.00");

    const sheetPaidOffBar = screen.getByTestId("prop-sheet-equity-bar-2");
    expect(sheetPaidOffBar.getAttribute("data-status")).toBe("paid-off");
    expect(within(sheetPaidOffBar).getByTestId("prop-sheet-equity-bar-2-badge")).toHaveTextContent(
      "Paid off",
    );
    expect(screen.getByTestId("prop-sheet-ltv-2")).toHaveTextContent("0.0%");

    const sheetUnderwaterBar = screen.getByTestId("prop-sheet-equity-bar-3");
    expect(sheetUnderwaterBar.getAttribute("data-status")).toBe("underwater");
    expect(
      within(sheetUnderwaterBar).getByTestId("prop-sheet-equity-bar-3-badge"),
    ).toHaveTextContent("Underwater");
    expect(screen.getByTestId("prop-sheet-ltv-3")).toHaveTextContent("115.0%");

    // Unknown value lot -> no compact bar rendered
    expect(screen.queryByTestId("prop-sheet-equity-bar-4")).toBeNull();
  });
});
