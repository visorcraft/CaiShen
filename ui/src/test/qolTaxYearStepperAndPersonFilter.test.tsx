// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import {
  MAX_TAX_YEAR,
  MIN_TAX_YEAR,
  TaxScreen,
  clampTaxYear,
  computeTaxPaymentPersonCounts,
  filterTaxPaymentsByPerson,
} from "@/components/TaxScreen";
import { YearStepperInput } from "@/components/YearStepperInput";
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
    processor_fee_minor: "1820",
    net_minor: "100000",
    total_charged_minor: "101820",
    method_account_id: 10,
    method_account_name: "qa-verify-alice-card",
    processor_name: "PayUSATax",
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
    id: 1,
    year: 2026,
    person_id: null,
    person_name: null,
    label: "Federal",
    notes: null,
    version: 1,
    known_due_minor: "400000",
    total_due_minor: "400000",
    has_unknown_installments: false,
    total_gross_paid_minor: "305460",
    total_fees_minor: "5460",
    total_net_paid_minor: "300000",
    remaining_due_minor: "100000",
    year_credit_minor: "0",
    months_left: 5,
    installments: [],
    payments: [],
    pinned_links: [],
    ...overrides,
  };
}

describe("Tax payments pure helpers: clampTaxYear, computeTaxPaymentPersonCounts, filterTaxPaymentsByPerson", () => {
  it("clamps tax years safely to [1900, 2100]", () => {
    expect(MIN_TAX_YEAR).toBe(1900);
    expect(MAX_TAX_YEAR).toBe(2100);
    expect(clampTaxYear(1899)).toBe(1900);
    expect(clampTaxYear(2026)).toBe(2026);
    expect(clampTaxYear(2101)).toBe(2100);
    expect(clampTaxYear(Number.NaN)).toBe(1900);
  });

  it("computes zero-IPC person counts and filters payments via person_id, owner_person_id, method account owners, and taxYearPersonId", () => {
    const accounts: AccountRowDto[] = [
      makeQaRow({ id: 10, name: "qa-verify-alice-card", owner_ids: [1], owner_names: ["Alice"] }),
      makeQaRow({ id: 20, name: "qa-verify-bob-card", owner_ids: [2], owner_names: ["Bob"] }),
      makeQaRow({
        id: 30,
        name: "qa-verify-joint-checking",
        owner_ids: [1, 2],
        owner_names: ["Alice", "Bob"],
        is_joint: true,
      }),
    ];

    const directPayments = [
      { ...makePayment({ id: 1, method_account_id: null }), person_id: 1 },
      { ...makePayment({ id: 2, method_account_id: null }), owner_person_id: 2 },
      { ...makePayment({ id: 3, method_account_id: null }), person_id: 1 },
    ];

    // Works with 1 argument (direct person_id / owner_person_id)
    const directCounts = computeTaxPaymentPersonCounts(directPayments);
    expect(directCounts.get(1)).toBe(2);
    expect(directCounts.get(2)).toBe(1);
    expect(directCounts.get(3)).toBeUndefined();
    expect(filterTaxPaymentsByPerson(directPayments, null)).toHaveLength(3);
    expect(filterTaxPaymentsByPerson(directPayments, 1).map((p) => p.id)).toEqual([1, 3]);
    expect(filterTaxPaymentsByPerson(directPayments, 2).map((p) => p.id)).toEqual([2]);
    expect(filterTaxPaymentsByPerson(directPayments, 3)).toEqual([]);

    // Resolves via method_account_id (including joint) and falls back to taxYearPersonId
    const linkedPayments: TaxPaymentDto[] = [
      makePayment({ id: 11, method_account_id: 10 }), // Alice
      makePayment({ id: 12, method_account_id: 20 }), // Bob
      makePayment({ id: 13, method_account_id: 30 }), // Joint (Alice + Bob)
      makePayment({ id: 14, method_account_id: null }), // Falls back to taxYearPersonId = 3
    ];
    const linkedCounts = computeTaxPaymentPersonCounts(linkedPayments, {
      accounts,
      taxYearPersonId: 3,
    });
    expect(linkedCounts.get(1)).toBe(2);
    expect(linkedCounts.get(2)).toBe(2);
    expect(linkedCounts.get(3)).toBe(1);
    expect(
      filterTaxPaymentsByPerson(linkedPayments, 1, { accounts, taxYearPersonId: 3 }).map(
        (p) => p.id,
      ),
    ).toEqual([11, 13]);
    expect(
      filterTaxPaymentsByPerson(linkedPayments, 3, { accounts, taxYearPersonId: 3 }).map(
        (p) => p.id,
      ),
    ).toEqual([14]);
  });
});

interface HarnessProps {
  taxYears: TaxYearDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
  today?: string;
  initialViewMode?: ViewMode;
  lockEpoch?: number;
}

function TaxScreenHarness({
  taxYears,
  people,
  accounts,
  today = "2026-07-15",
  initialViewMode = "boxes",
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
            today={today}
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

describe("TaxScreen Tax-Year Stepper & PersonFilterBar (Boxes + Spreadsheet + tfoot + lockEpoch)", () => {
  const people: PersonDto[] = [
    makePerson(1, "Alice", "#2563eb"),
    makePerson(2, "Bob", "#059669"),
    makePerson(3, "Carol", "#d97706"),
  ];

  const accounts: AccountRowDto[] = [
    makeQaRow({ id: 10, name: "qa-verify-alice-card", owner_ids: [1], owner_names: ["Alice"] }),
    makeQaRow({ id: 20, name: "qa-verify-bob-card", owner_ids: [2], owner_names: ["Bob"] }),
  ];

  // Include an amount > Number.MAX_SAFE_INTEGER to verify exact BigInt processor-fee-on-top math
  const taxYear2026 = makeTaxYear({
    id: 2026,
    year: 2026,
    known_due_minor: "9007199254741000",
    total_due_minor: "9007199254741000",
    total_net_paid_minor: "9007199254840993",
    total_fees_minor: "4800",
    total_gross_paid_minor: "9007199254845793",
    remaining_due_minor: "0",
    year_credit_minor: "99993",
    payments: [
      makePayment({
        id: 101,
        tax_year_id: 2026,
        installment_label: "Q1",
        paid_on: "2026-04-10",
        amount_minor: "9007199254740993", // $90,071,992,547,409.93
        processor_fee_minor: "4675", // $46.75 on top
        net_minor: "9007199254740993",
        total_charged_minor: "9007199254745668",
        method_account_id: 10,
        method_account_name: "qa-verify-alice-card",
      }),
      makePayment({
        id: 102,
        tax_year_id: 2026,
        installment_label: "Q2",
        paid_on: "2026-06-12",
        amount_minor: "100000", // $1,000.00
        processor_fee_minor: "125", // $1.25 on top
        net_minor: "100000",
        total_charged_minor: "100125",
        method_account_id: 20,
        method_account_name: "qa-verify-bob-card",
      }),
    ],
  });

  const taxYear2025 = makeTaxYear({
    id: 2025,
    year: 2025,
    known_due_minor: "200000",
    total_due_minor: "200000",
    total_net_paid_minor: "150000",
    total_fees_minor: "2500",
    total_gross_paid_minor: "152500",
    remaining_due_minor: "50000",
    year_credit_minor: "0",
    payments: [
      makePayment({
        id: 201,
        tax_year_id: 2025,
        installment_label: "Q4",
        paid_on: "2025-12-15",
        amount_minor: "150000",
        processor_fee_minor: "2500",
        net_minor: "150000",
        total_charged_minor: "152500",
        method_account_id: 10,
        method_account_name: "qa-verify-alice-card",
      }),
    ],
  });

  it("steps < Prev / Next > / Current tax year across Boxes and Spreadsheet and respects 1900..2100 bounds", async () => {
    const user = userEvent.setup();
    render(
      <TaxScreenHarness
        taxYears={[taxYear2026, taxYear2025]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
      />,
    );

    const stepper = screen.getByTestId("tax-year-stepper");
    expect(stepper).toHaveClass("month-stepper");

    const yearInput = screen.getByTestId("tax-year-input") as HTMLInputElement;
    const prevBtn = screen.getByTestId("tax-year-prev") as HTMLButtonElement;
    const nextBtn = screen.getByTestId("tax-year-next") as HTMLButtonElement;
    const currentBtn = screen.getByTestId("tax-year-current") as HTMLButtonElement;

    // Starts on 2026 (current year), so Current is disabled
    expect(yearInput.value).toBe("2026");
    expect(currentBtn.disabled).toBe(true);

    // Switch to Payments tab in Boxes mode
    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    expect(screen.getByTestId("tax-pay-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-row-102")).toBeInTheDocument();

    // Step < Prev to 2025 -> Boxes updates to 2025 payment, Current becomes enabled
    await user.click(prevBtn);
    expect(yearInput.value).toBe("2025");
    expect(currentBtn.disabled).toBe(false);
    expect(screen.getByTestId("tax-pay-row-201")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-row-101")).not.toBeInTheDocument();

    // Switch to Spreadsheet mode -> shows 2025 row & tfoot totals
    const viewToggle = screen.getByTestId("tax-view-mode");
    await user.click(within(viewToggle).getByRole("button", { name: /Spreadsheet/i }));
    expect(screen.getByTestId("tax-pay-sheet-row-201")).toBeInTheDocument();
    expect(screen.getByTestId("tax-sheet-total-credited")).toHaveTextContent("$1,500.00");
    expect(screen.getByTestId("tax-sheet-total-fees")).toHaveTextContent("$25.00");
    expect(screen.getByTestId("tax-sheet-total-outlay")).toHaveTextContent("$1,525.00");

    // Step Next > to 2026 -> Spreadsheet & tfoot update to 2026 rows
    await user.click(nextBtn);
    expect(yearInput.value).toBe("2026");
    expect(currentBtn.disabled).toBe(true);
    expect(screen.getByTestId("tax-pay-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-sheet-row-102")).toBeInTheDocument();

    // Step Next > to 2027 (no record yet) -> shows year-specific empty state, Current jumps back to 2026
    await user.click(nextBtn);
    expect(yearInput.value).toBe("2027");
    expect(currentBtn.disabled).toBe(false);
    expect(screen.getByText("No tax year recorded for 2027 yet.")).toBeInTheDocument();

    await user.click(currentBtn);
    expect(yearInput.value).toBe("2026");
    expect(currentBtn.disabled).toBe(true);
    expect(screen.getByTestId("tax-pay-sheet-row-101")).toBeInTheDocument();

    // Bounds check: 1900 disables Prev, 2100 disables Next
    fireEvent.change(yearInput, { target: { value: "1900" } });
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);

    fireEvent.change(yearInput, { target: { value: "2100" } });
    expect(nextBtn.disabled).toBe(true);
    expect(prevBtn.disabled).toBe(false);
  });

  it("wires PersonFilterBar with live counts across Boxes, Spreadsheet, KPIs, and tfoot with exact BigInt processor-fee-on-top math and Clear filter recovery", async () => {
    const user = userEvent.setup();
    render(
      <TaxScreenHarness
        taxYears={[taxYear2026]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
      />,
    );

    const filterBar = screen.getByTestId("tax-person-filter-bar");
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");

    // Open Payments tab in Boxes mode
    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    expect(screen.getByTestId("tax-pay-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-row-102")).toBeInTheDocument();

    // Filter to Alice -> exact BigInt KPIs + year summary + Boxes sync (processor fee on top!)
    await user.click(within(filterBar).getByRole("button", { name: /Alice/i }));
    expect(screen.getByTestId("tax-pay-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-row-102")).not.toBeInTheDocument();

    expect(screen.getByTestId("tax-kpi-credited-value")).toHaveTextContent(
      "$90,071,992,547,409.93",
    );
    expect(screen.getByTestId("tax-kpi-fees-value")).toHaveTextContent("$46.75");
    expect(screen.getByTestId("tax-kpi-outlay-value")).toHaveTextContent(
      "$90,071,992,547,456.68",
    );
    expect(screen.getByTestId("tax-summary-net-paid")).toHaveTextContent(
      "$90,071,992,547,409.93",
    );
    expect(screen.getByTestId("tax-summary-fees")).toHaveTextContent("$46.75");
    expect(screen.getByTestId("tax-summary-out-of-pocket")).toHaveTextContent(
      "$90,071,992,547,456.68",
    );

    // Switch to Spreadsheet mode -> only Alice's row + exact BigInt tfoot totals
    const viewToggle = screen.getByTestId("tax-view-mode");
    await user.click(within(viewToggle).getByRole("button", { name: /Spreadsheet/i }));
    expect(screen.getByTestId("tax-pay-sheet-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-sheet-row-102")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-sheet-tfoot")).toHaveTextContent("Total (1 payment)");
    expect(screen.getByTestId("tax-sheet-total-credited")).toHaveTextContent(
      "$90,071,992,547,409.93",
    );
    expect(screen.getByTestId("tax-sheet-total-fees")).toHaveTextContent("$46.75");
    expect(screen.getByTestId("tax-sheet-total-outlay")).toHaveTextContent(
      "$90,071,992,547,456.68",
    );

    // Filter to Carol (0 payments) in Spreadsheet -> tfoot hidden + Clear filter recovery button
    await user.click(within(filterBar).getByRole("button", { name: /Carol/i }));
    expect(screen.queryByTestId("tax-sheet-tfoot")).not.toBeInTheDocument();
    expect(screen.getByText("No tax payments recorded for Carol in 2026.")).toBeInTheDocument();
    await user.click(screen.getByTestId("tax-sheet-clear-filter-btn"));
    expect(screen.getByTestId("tax-pay-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-sheet-row-102")).toBeInTheDocument();

    // Filter to Carol (0 payments) in Boxes -> EmptyState with Clear filter recovery
    await user.click(within(viewToggle).getByRole("button", { name: /Boxes/i }));
    await user.click(within(filterBar).getByRole("button", { name: /Carol/i }));
    expect(screen.getByText("No tax payments recorded for Carol in 2026.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByTestId("tax-pay-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-row-102")).toBeInTheDocument();
  });

  it("synchronously resets selectedPersonId and non-default tax year when lockEpoch changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <TaxScreenHarness
        taxYears={[taxYear2026, taxYear2025]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
        lockEpoch={1}
      />,
    );

    // Select Alice and step to 2025
    const filterBar = screen.getByTestId("tax-person-filter-bar");
    const aliceBtn = within(filterBar).getByRole("button", { name: /Alice/i });
    await user.click(aliceBtn);
    expect(aliceBtn).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("tax-year-prev"));
    expect((screen.getByTestId("tax-year-input") as HTMLInputElement).value).toBe("2025");

    // Bump lockEpoch -> synchronously resets person filter to All and year back to 2026
    rerender(
      <TaxScreenHarness
        taxYears={[taxYear2026, taxYear2025]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
        lockEpoch={2}
      />,
    );

    expect((screen.getByTestId("tax-year-input") as HTMLInputElement).value).toBe("2026");
    expect(
      within(screen.getByTestId("tax-person-filter-bar")).getByRole("button", {
        name: /All people/i,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByTestId("tax-person-filter-bar")).getByRole("button", { name: /Alice/i }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("commits 1900 and 2100 once and does not commit again on blur or Enter", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();

    function Harness() {
      const [year, setYear] = useState(2026);
      return (
        <YearStepperInput
          value={year}
          min={MIN_TAX_YEAR}
          max={MAX_TAX_YEAR}
          ariaLabel="Year"
          testId="boundary-year-input"
          onCommit={(next) => {
            onCommit(next);
            setYear(next);
          }}
        />
      );
    }

    const { unmount } = render(<Harness />);
    const boundary = screen.getByTestId("boundary-year-input") as HTMLInputElement;
    expect(boundary).toHaveClass("month-stepper-year", "mono-num");

    await user.clear(boundary);
    await user.type(boundary, "1900");
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(1900);
    fireEvent.blur(boundary);
    fireEvent.keyDown(boundary, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(boundary.value).toBe("1900");

    onCommit.mockClear();
    await user.clear(boundary);
    await user.type(boundary, "2100");
    fireEvent.blur(boundary);
    fireEvent.keyDown(boundary, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(2100);
    expect(boundary.value).toBe("2100");
    unmount();

    render(
      <TaxScreenHarness
        taxYears={[taxYear2026, taxYear2025]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
      />,
    );
    const yearInput = screen.getByTestId("tax-year-input") as HTMLInputElement;
    expect(yearInput).toHaveClass("month-stepper-year", "mono-num");
    expect(yearInput).toHaveAttribute("inputmode", "numeric");

    for (const partial of ["", "19", "199"]) {
      fireEvent.change(yearInput, { target: { value: partial } });
      expect(yearInput.value).toBe(partial);
      expect(screen.getByTestId("tax-year-prev")).toBeEnabled();
      expect(screen.getByTestId("tax-year-current")).toBeDisabled();
    }

    fireEvent.change(yearInput, { target: { value: "1900" } });
    expect(yearInput.value).toBe("1900");
    expect(screen.getByTestId("tax-year-prev")).toBeDisabled();
    fireEvent.blur(yearInput);
    fireEvent.keyDown(yearInput, { key: "Enter" });
    expect(yearInput.value).toBe("1900");
    expect(screen.getByTestId("tax-year-prev")).toBeDisabled();
    expect(screen.getByTestId("tax-year-next")).toBeEnabled();

    fireEvent.change(yearInput, { target: { value: "2100" } });
    expect(yearInput.value).toBe("2100");
    expect(screen.getByTestId("tax-year-next")).toBeDisabled();
    fireEvent.blur(yearInput);
    fireEvent.keyDown(yearInput, { key: "Enter" });
    expect(yearInput.value).toBe("2100");
    expect(screen.getByTestId("tax-year-next")).toBeDisabled();
    expect(screen.getByTestId("tax-year-prev")).toBeEnabled();
  });

  it("rejects 1899, 2101, exponent, and fractional drafts and reverts on blur and Escape", () => {
    render(
      <TaxScreenHarness
        taxYears={[taxYear2026, taxYear2025]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
      />,
    );
    const yearInput = screen.getByTestId("tax-year-input") as HTMLInputElement;

    for (const raw of ["1899", "2101", "2e3", "2026.5", "+2026", "abcd"]) {
      fireEvent.change(yearInput, { target: { value: raw } });
      expect(yearInput.value).toBe(raw);
      expect(screen.getByTestId("tax-year-current")).toBeDisabled();
      fireEvent.blur(yearInput);
      expect(yearInput.value).toBe("2026");
    }

    fireEvent.change(yearInput, { target: { value: "199" } });
    fireEvent.keyDown(yearInput, { key: "Escape" });
    expect(yearInput.value).toBe("2026");

    fireEvent.change(yearInput, { target: { value: "1899" } });
    fireEvent.keyDown(yearInput, { key: "Enter" });
    expect(yearInput.value).toBe("2026");
    expect(screen.getByTestId("tax-year-prev")).toBeEnabled();
    expect(screen.getByTestId("tax-year-next")).toBeEnabled();
  });

  it("resyncs a partial draft on Prev, Next, Current, and lockEpoch", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <TaxScreenHarness
        taxYears={[taxYear2026, taxYear2025]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
        lockEpoch={1}
      />,
    );
    const yearInput = () => screen.getByTestId("tax-year-input") as HTMLInputElement;

    fireEvent.change(yearInput(), { target: { value: "199" } });
    expect(yearInput().value).toBe("199");
    await user.click(screen.getByTestId("tax-year-prev"));
    expect(yearInput().value).toBe("2025");

    fireEvent.change(yearInput(), { target: { value: "19" } });
    expect(yearInput().value).toBe("19");
    await user.click(screen.getByTestId("tax-year-next"));
    expect(yearInput().value).toBe("2026");

    await user.click(screen.getByTestId("tax-year-prev"));
    expect(yearInput().value).toBe("2025");
    fireEvent.change(yearInput(), { target: { value: "" } });
    expect(yearInput().value).toBe("");
    await user.click(screen.getByTestId("tax-year-current"));
    expect(yearInput().value).toBe("2026");

    await user.click(screen.getByTestId("tax-year-prev"));
    expect(yearInput().value).toBe("2025");
    fireEvent.change(yearInput(), { target: { value: "199" } });
    expect(yearInput().value).toBe("199");

    rerender(
      <TaxScreenHarness
        taxYears={[taxYear2026, taxYear2025]}
        people={people}
        accounts={accounts}
        today="2026-07-15"
        lockEpoch={2}
      />,
    );
    expect(yearInput().value).toBe("2026");
  });
});
