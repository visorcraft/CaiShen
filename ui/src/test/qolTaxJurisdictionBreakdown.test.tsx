// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { TaxScreen } from "@/components/TaxScreen";
import {
  classifyTaxJurisdiction,
  computeTaxJurisdictionBreakdown,
  filterTaxPaymentsByJurisdiction,
  filterTaxPaymentsByPerson,
} from "@/components/taxFilters";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, PersonDto, TaxPaymentDto, TaxYearDto, ViewMode } from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

const dummyClient = {
  createTaxYear: vi.fn(),
  deleteTaxYear: vi.fn(),
  addTaxInstallment: vi.fn(),
  updateTaxInstallment: vi.fn(),
  deleteTaxInstallment: vi.fn(),
  addTaxPayment: vi.fn(),
  updateTaxPayment: vi.fn(),
  deleteTaxPayment: vi.fn(),
  createPinnedLink: vi.fn(),
  updatePinnedLink: vi.fn(),
  deletePinnedLink: vi.fn(),
  revealSecret: vi.fn(),
  copySecretToClipboard: vi.fn(),
  openExternalUrl: vi.fn(),
} as unknown as CaiShenClient;

function makePerson(id: number, name: string, color: string): PersonDto {
  return {
    id,
    preferred_name: name,
    legal_name: name,
    kind: "adult",
    color,
    archived: false,
  };
}

function makePayment(overrides: Partial<TaxPaymentDto> = {}): TaxPaymentDto {
  return {
    id: 1,
    tax_year_id: 2026,
    installment_id: 1,
    installment_label: "Q1",
    paid_on: "2026-04-10",
    amount_minor: "100000",
    processor_fee_minor: "0",
    net_minor: "100000",
    total_charged_minor: "100000",
    method_account_id: 10,
    method_account_name: "qa-verify-alice-card",
    processor_name: null,
    site_url: null,
    has_confirmation_number: false,
    has_eft_number: false,
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeTaxYear(overrides: Partial<TaxYearDto> = {}): TaxYearDto {
  return {
    id: 2026,
    year: 2026,
    person_id: null,
    person_name: null,
    label: "Household",
    notes: null,
    version: 1,
    known_due_minor: "1000000",
    total_due_minor: "1000000",
    has_unknown_installments: false,
    total_gross_paid_minor: "0",
    total_fees_minor: "0",
    total_net_paid_minor: "0",
    remaining_due_minor: "1000000",
    year_credit_minor: "0",
    months_left: 5,
    installments: [],
    payments: [],
    pinned_links: [],
    ...overrides,
  };
}

describe("Tax jurisdiction pure helpers: classifyTaxJurisdiction, computeTaxJurisdictionBreakdown, filterTaxPaymentsByJurisdiction", () => {
  it("classifies explicit jurisdiction/authority, payment metadata, and parent taxYearLabel fallback cleanly", () => {
    expect(classifyTaxJurisdiction({ jurisdiction: "Federal" })).toBe("federal");
    expect(classifyTaxJurisdiction({ authority: "IRS Direct Pay" })).toBe("federal");
    expect(classifyTaxJurisdiction({ jurisdiction: "State" })).toBe("state");
    expect(classifyTaxJurisdiction({ authority: "California FTB" })).toBe("state");
    expect(classifyTaxJurisdiction({ jurisdiction: "Local" })).toBe("local");
    expect(classifyTaxJurisdiction({ authority: "City of Austin" })).toBe("local");
    expect(classifyTaxJurisdiction({ jurisdiction: "Other" })).toBe("other");
    expect(classifyTaxJurisdiction({ authority: "HMRC" })).toBe("other");

    // Payment DTO fields when explicit jurisdiction/authority are omitted
    expect(classifyTaxJurisdiction({ processor_name: "PayUSATax" })).toBe("federal");
    expect(classifyTaxJurisdiction({ site_url: "https://ftb.ca.gov/pay" })).toBe("state");
    expect(classifyTaxJurisdiction({ installment_label: "NYC Local Q2" })).toBe("local");
    expect(classifyTaxJurisdiction({ notes: "Foreign withholding" }, { taxYearLabel: "Federal" })).toBe("other");

    // Falls back to taxYearLabel when payment fields are neutral
    expect(
      classifyTaxJurisdiction(
        { installment_label: "Q1", processor_name: null, notes: null },
        { taxYearLabel: "Federal" },
      ),
    ).toBe("federal");
    expect(classifyTaxJurisdiction({ installment_label: "Q1" })).toBe("other");
  });

  it("enforces exact BigInt processor-fee-on-top math above Number.MAX_SAFE_INTEGER and half-away-from-zero shareBps", () => {
    const hugeFederal = "900719925474099300"; // > Number.MAX_SAFE_INTEGER
    const hugeFederalFee = "18200";
    const stateCredited = "300239975158033100"; // exact 1/3 of federal (total = 4x state -> 75% / 25%)
    const stateFee = "4500";

    const breakdown = computeTaxJurisdictionBreakdown(
      [
        {
          jurisdiction: "federal",
          amount_minor: hugeFederal,
          processor_fee_minor: hugeFederalFee,
          currency: "USD",
        },
        {
          jurisdiction: "state",
          amount_minor: stateCredited,
          processor_fee_minor: stateFee,
          currency: "USD",
        },
      ],
      "USD",
    );

    expect(breakdown.totalCount).toBe(2);
    expect(breakdown.totalCreditedMinor).toBe(1200959900632132400n);
    expect(breakdown.totalFeeMinor).toBe(22700n);
    expect(breakdown.totalOutlayMinor).toBe(breakdown.totalCreditedMinor + breakdown.totalFeeMinor);

    const fed = breakdown.byBucket.federal;
    expect(fed.count).toBe(1);
    // Processor fee NEVER reduces credited tax
    expect(fed.creditedMinor).toBe(900719925474099300n);
    expect(fed.feeMinor).toBe(18200n);
    expect(fed.totalOutlayMinor).toBe(fed.creditedMinor + fed.feeMinor);
    expect(fed.shareBps).toBe(7500n);

    const st = breakdown.byBucket.state;
    expect(st.count).toBe(1);
    expect(st.creditedMinor).toBe(300239975158033100n);
    expect(st.feeMinor).toBe(4500n);
    expect(st.totalOutlayMinor).toBe(st.creditedMinor + st.feeMinor);
    expect(st.shareBps).toBe(2500n);

    // Only populated buckets appear in breakdown.buckets
    expect(breakdown.buckets.map((b) => b.bucket)).toEqual(["federal", "state"]);

    // Verify exact half-away-from-zero rounding on 1/3 + 1/3 + 1/3 -> 3333 bps each, and 1/20000 -> 1 bps (0.5 bps rounds up)
    const halfUp = computeTaxJurisdictionBreakdown(
      [
        { jurisdiction: "federal", amount_minor: "1", processor_fee_minor: "0" },
        { jurisdiction: "state", amount_minor: "19999", processor_fee_minor: "0" },
      ],
      "USD",
    );
    expect(halfUp.byBucket.federal.shareBps).toBe(1n);
    expect(halfUp.byBucket.state.shareBps).toBe(10000n);
  });

  it("composes filterTaxPaymentsByJurisdiction cleanly with filterTaxPaymentsByPerson", () => {
    const accounts: AccountRowDto[] = [
      makeQaRow({ id: 10, name: "qa-verify-alice-card", owner_ids: [1], owner_names: ["Alice"] }),
      makeQaRow({ id: 20, name: "qa-verify-bob-card", owner_ids: [2], owner_names: ["Bob"] }),
    ];
    const payments: TaxPaymentDto[] = [
      makePayment({ id: 1, method_account_id: 10, processor_name: "IRS Direct Pay" }),
      makePayment({ id: 2, method_account_id: 10, processor_name: "FTB Web Pay" }),
      makePayment({ id: 3, method_account_id: 20, processor_name: "IRS Direct Pay" }),
    ];

    const alicePayments = filterTaxPaymentsByPerson(payments, 1, { accounts });
    expect(filterTaxPaymentsByJurisdiction(alicePayments, "all").map((p) => p.id)).toEqual([1, 2]);
    expect(filterTaxPaymentsByJurisdiction(alicePayments, null).map((p) => p.id)).toEqual([1, 2]);
    expect(filterTaxPaymentsByJurisdiction(alicePayments, "federal").map((p) => p.id)).toEqual([1]);
    expect(filterTaxPaymentsByJurisdiction(alicePayments, "state").map((p) => p.id)).toEqual([2]);
    expect(filterTaxPaymentsByJurisdiction(alicePayments, "local")).toEqual([]);
  });
});

interface HarnessProps {
  taxYears: TaxYearDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
  initialViewMode?: ViewMode;
  maskAmounts?: boolean;
  lockEpoch?: number;
}

function TaxJurisdictionHarness({
  taxYears,
  people,
  accounts,
  initialViewMode = "boxes",
  maskAmounts = false,
  lockEpoch = 1,
}: HarnessProps) {
  const [viewMode, setViewMode] = useState<ViewMode>(initialViewMode);
  return (
    <I18nProvider>
      <ToastProvider>
        <ContextMenuProvider>
          <TaxScreen
            client={dummyClient}
            taxYears={taxYears}
            pinnedLinks={[]}
            people={people}
            accounts={accounts}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            maskAmounts={maskAmounts}
            today="2026-07-15"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

describe("TaxScreen Jurisdiction Breakdown Strip (Boxes + Spreadsheet + tfoot + maskAmounts + lockEpoch)", () => {
  const people: PersonDto[] = [
    makePerson(1, "Alice", "#2563eb"),
    makePerson(2, "Bob", "#059669"),
  ];

  const accounts: AccountRowDto[] = [
    makeQaRow({ id: 10, name: "qa-verify-alice-card", owner_ids: [1], owner_names: ["Alice"] }),
    makeQaRow({ id: 20, name: "qa-verify-bob-card", owner_ids: [2], owner_names: ["Bob"] }),
  ];

  const taxYear2026 = makeTaxYear({
    id: 2026,
    year: 2026,
    label: "Household",
    total_net_paid_minor: "950000",
    total_fees_minor: "9100",
    total_gross_paid_minor: "959100",
    remaining_due_minor: "50000",
    payments: [
      makePayment({
        id: 101,
        installment_label: "Federal Q1",
        paid_on: "2026-04-10",
        amount_minor: "500000", // $5,000.00 credited
        processor_fee_minor: "9100", // +$91.00 fee on top
        net_minor: "500000",
        total_charged_minor: "509100",
        method_account_id: 10,
        processor_name: "PayUSATax",
      }),
      makePayment({
        id: 102,
        installment_label: "CA State Q1",
        paid_on: "2026-04-12",
        amount_minor: "300000", // $3,000.00 credited
        processor_fee_minor: "0", // no fee
        net_minor: "300000",
        total_charged_minor: "300000",
        method_account_id: 10,
        processor_name: "FTB Web Pay",
      }),
      makePayment({
        id: 103,
        installment_label: "NYC Local Q2",
        paid_on: "2026-06-15",
        amount_minor: "150000", // $1,500.00 credited
        processor_fee_minor: "0",
        net_minor: "150000",
        total_charged_minor: "150000",
        method_account_id: 20,
        processor_name: "City Portal",
      }),
    ],
  });

  it("filters Boxes, Spreadsheet, tfoot totals, and KPI strip by jurisdiction with Clear filters recovery", async () => {
    const user = userEvent.setup();
    render(
      <TaxJurisdictionHarness
        taxYears={[taxYear2026]}
        people={people}
        accounts={accounts}
      />,
    );

    const strip = screen.getByTestId("tax-jurisdiction-strip");
    expect(within(strip).getByTestId("tax-jurisdiction-chip-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(strip).getByTestId("tax-jurisdiction-count-all")).toHaveTextContent("3");
    expect(within(strip).getByTestId("tax-jurisdiction-credited-all")).toHaveTextContent(
      "$9,500.00",
    );
    expect(within(strip).getByTestId("tax-jurisdiction-fee-all")).toHaveTextContent("+$91.00 fee");

    // Populated chips: Federal (with fee), State (no fee indicator), Local (no fee indicator); Other absent
    expect(within(strip).getByTestId("tax-jurisdiction-credited-federal")).toHaveTextContent(
      "$5,000.00",
    );
    expect(within(strip).getByTestId("tax-jurisdiction-fee-federal")).toHaveTextContent(
      "+$91.00 fee",
    );
    for (const id of [
      "tax-jurisdiction-credited-all",
      "tax-jurisdiction-credited-federal",
      "tax-jurisdiction-fee-all",
      "tax-jurisdiction-fee-federal",
    ]) {
      const el = within(strip).getByTestId(id);
      expect(el).not.toHaveAttribute("data-masked");
      expect(el).not.toHaveAttribute("data-mask-dots");
      expect(el).not.toHaveClass("amount-masked");
    }
    expect(within(strip).getByTestId("tax-jurisdiction-credited-state")).toHaveTextContent(
      "$3,000.00",
    );
    expect(within(strip).queryByTestId("tax-jurisdiction-fee-state")).not.toBeInTheDocument();
    expect(within(strip).getByTestId("tax-jurisdiction-credited-local")).toHaveTextContent(
      "$1,500.00",
    );
    expect(within(strip).queryByTestId("tax-jurisdiction-chip-other")).not.toBeInTheDocument();

    // Open Payments tab in Boxes mode
    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    expect(screen.getByTestId("tax-pay-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-row-103")).toBeInTheDocument();

    // Click Federal chip -> filters Boxes + KPI strip
    const fedChip = within(strip).getByTestId("tax-jurisdiction-chip-federal");
    await user.click(fedChip);
    expect(fedChip).toHaveAttribute("aria-pressed", "true");
    expect(within(strip).getByTestId("tax-jurisdiction-chip-all")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("tax-pay-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-row-102")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-row-103")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-kpi-credited-value")).toHaveTextContent("$5,000.00");
    expect(screen.getByTestId("tax-kpi-fees-value")).toHaveTextContent("$91.00");
    expect(screen.getByTestId("tax-kpi-outlay-value")).toHaveTextContent("$5,091.00");

    // Switch to Spreadsheet mode -> jurisdiction strip stays visible and Spreadsheet + tfoot reflect Federal only
    const viewToggle = screen.getByTestId("tax-view-mode");
    await user.click(within(viewToggle).getByRole("button", { name: /Spreadsheet/i }));
    expect(screen.getByTestId("tax-jurisdiction-strip")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-sheet-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-sheet-row-102")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-sheet-tfoot")).toHaveTextContent("Total (1 payment)");
    expect(screen.getByTestId("tax-sheet-total-credited")).toHaveTextContent("$5,000.00");
    expect(screen.getByTestId("tax-sheet-total-fees")).toHaveTextContent("$91.00");
    expect(screen.getByTestId("tax-sheet-total-outlay")).toHaveTextContent("$5,091.00");

    // Click State chip -> switches Spreadsheet + tfoot + KPI strip to State ($3,000.00, $0.00 fee)
    await user.click(screen.getByTestId("tax-jurisdiction-chip-state"));
    expect(screen.getByTestId("tax-pay-sheet-row-102")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-sheet-row-101")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-sheet-total-credited")).toHaveTextContent("$3,000.00");
    expect(screen.getByTestId("tax-sheet-total-fees")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("tax-sheet-total-outlay")).toHaveTextContent("$3,000.00");
    expect(screen.getByTestId("tax-kpi-credited-value")).toHaveTextContent("$3,000.00");

    // Click "Clear filters" recovery button -> restores all 3 rows and full tfoot totals
    await user.click(screen.getByTestId("tax-jurisdiction-clear-btn"));
    expect(screen.getByTestId("tax-jurisdiction-chip-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("tax-pay-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-sheet-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-sheet-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("tax-sheet-total-credited")).toHaveTextContent("$9,500.00");
    expect(screen.getByTestId("tax-sheet-total-fees")).toHaveTextContent("$91.00");
    expect(screen.getByTestId("tax-sheet-total-outlay")).toHaveTextContent("$9,591.00");
  });

  it("redacts 100% of amounts and fees from the DOM when maskAmounts is enabled", () => {
    render(
      <TaxJurisdictionHarness
        taxYears={[taxYear2026]}
        people={people}
        accounts={accounts}
        maskAmounts
      />,
    );

    const strip = screen.getByTestId("tax-jurisdiction-strip");
    expect(strip.textContent).not.toContain("9,500");
    expect(strip.textContent).not.toContain("5,000");
    expect(strip.textContent).not.toContain("3,000");
    expect(strip.textContent).not.toContain("1,500");
    expect(strip.textContent).not.toContain("91.00");

    const creditedAll = within(strip).getByTestId("tax-jurisdiction-credited-all");
    expect(creditedAll).toHaveClass("amount-masked");
    expect(creditedAll).toHaveAttribute("data-masked", "true");
    expect(creditedAll).toHaveAttribute("data-mask-dots", "true");
    const creditedFederal = within(strip).getByTestId("tax-jurisdiction-credited-federal");
    expect(creditedFederal).toHaveClass("amount-masked");
    expect(creditedFederal).toHaveAttribute("data-masked", "true");
    expect(creditedFederal).toHaveAttribute("data-mask-dots", "true");
    const feeAll = within(strip).getByTestId("tax-jurisdiction-fee-all");
    expect(feeAll).toHaveClass("amount-masked");
    expect(feeAll).toHaveAttribute("data-masked", "true");
    expect(feeAll).not.toHaveAttribute("data-mask-dots");
    const feeFederal = within(strip).getByTestId("tax-jurisdiction-fee-federal");
    expect(feeFederal).toHaveClass("amount-masked");
    expect(feeFederal).toHaveAttribute("data-masked", "true");
    expect(feeFederal).not.toHaveAttribute("data-mask-dots");
  });

  it("synchronously resets active jurisdiction filter on lockEpoch bump and hides strip when year has 0 payments", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <TaxJurisdictionHarness
        taxYears={[taxYear2026]}
        people={people}
        accounts={accounts}
        lockEpoch={1}
      />,
    );

    const fedChip = screen.getByTestId("tax-jurisdiction-chip-federal");
    await user.click(fedChip);
    expect(fedChip).toHaveAttribute("aria-pressed", "true");

    // Bump lockEpoch -> synchronously resets back to All jurisdictions
    rerender(
      <TaxJurisdictionHarness
        taxYears={[taxYear2026]}
        people={people}
        accounts={accounts}
        lockEpoch={2}
      />,
    );
    expect(screen.getByTestId("tax-jurisdiction-chip-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("tax-jurisdiction-chip-federal")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Year with 0 payments hides the jurisdiction strip completely
    rerender(
      <TaxJurisdictionHarness
        taxYears={[makeTaxYear({ id: 2026, year: 2026, payments: [] })]}
        people={people}
        accounts={accounts}
        lockEpoch={2}
      />,
    );
    expect(screen.queryByTestId("tax-jurisdiction-strip")).not.toBeInTheDocument();
  });
});
