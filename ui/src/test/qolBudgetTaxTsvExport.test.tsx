// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import {
  BudgetSpreadsheet,
  TaxPaymentsSpreadsheet,
} from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { BudgetLineDto, ServiceDto, TaxPaymentDto } from "@/ipc/types";

const dummyClient = {
  revealSecret: vi.fn(async () => ({ value: "SECRET-CONF-99999" })),
} as unknown as CaiShenClient;

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function makeBudgetLine(overrides: Partial<BudgetLineDto> = {}): BudgetLineDto {
  return {
    id: 1,
    name: "qa-verify-fiber-internet",
    amount_minor: "8500",
    amount_kind: "fixed",
    cadence: "monthly",
    times_per_year: null,
    due_rule_kind: "day_of_month",
    due_day: 12,
    due_date: null,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay: true,
    url: null,
    category: "Utilities",
    tag: null,
    included: true,
    prepaid_through: null,
    effective_prepaid_through: null,
    prepaid_skips_this_month: false,
    link_kind: null,
    linked_account_id: null,
    linked_property_id: null,
    linked_service_id: null,
    linked_policy_ids: [],
    linked_tax_year: null,
    source_label: null,
    source_differs: false,
    monthly_share_minor: "8500",
    effective_monthly_minor: "8500",
    notes: "Monthly home fiber",
    version: 1,
    ...overrides,
  };
}

function makeService(overrides: Partial<ServiceDto> = {}): ServiceDto {
  return {
    id: 10,
    name: "qa-verify-electric-plan",
    provider_name: "Example Power",
    last4: "1234",
    login_url: null,
    login_username: null,
    service_address: null,
    property_id: null,
    property_nickname: null,
    started_on: "2025-01-01",
    rate_text: "$0.14/kWh",
    rate_detail: null,
    rate_numeric_bps: null,
    rate_lock_ends_on: null,
    autopay: false,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay_day: 20,
    prepaid_through: null,
    url: null,
    has_account_number: true,
    notes: "Fixed 12-month rate",
    version: 1,
    ...overrides,
  };
}

function makeTaxPayment(overrides: Partial<TaxPaymentDto> = {}): TaxPaymentDto {
  return {
    id: 101,
    tax_year_id: 2026,
    installment_id: 1,
    installment_label: "2026 Q1 Federal",
    paid_on: "2026-04-10",
    amount_minor: "250000",
    processor_fee_minor: "4675",
    net_minor: "250000",
    total_charged_minor: "254675",
    method_account_id: 5,
    method_account_name: "qa-verify-card-alpha",
    processor_name: "PayUSATax",
    site_url: "https://example.com/tax",
    has_confirmation_number: true,
    has_eft_number: true,
    notes: "Q1 estimated payment",
    version: 1,
    ...overrides,
  };
}

describe("BudgetSpreadsheet Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized TSV for visible filtered rows and shows success toast", async () => {
    const writeText = mockClipboardWrite();
    const lines: BudgetLineDto[] = [
      makeBudgetLine({
        id: 1,
        name: "=CMD('calc')",
        category: "Utilities",
        amount_minor: "8500",
        effective_monthly_minor: "8500",
        notes: "@SUM(A1:A5)\tpromo",
      }),
      makeBudgetLine({
        id: 2,
        name: "qa-verify-water-bill",
        category: "Utilities",
        amount_minor: "4200",
        effective_monthly_minor: "4200",
        notes: "City water",
      }),
    ];
    const services: ServiceDto[] = [
      makeService({
        id: 10,
        name: "qa-verify-electric-plan",
        provider_name: "Example Power",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <BudgetSpreadsheet
            client={dummyClient}
            lines={lines}
            services={services}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const searchInput = screen.getByTestId("budget-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "CMD" } });

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);

    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const tsvLines = copied.split("\n");
    expect(tsvLines).toHaveLength(2);
    expect(tsvLines[0]).toBe(
      "Name\tKind\tCategory\tAmount\tCadence\tMonthly\tDue / Prepaid\tAutoPay\tIncluded\tNotes",
    );
    expect(tsvLines[1]).toContain("'=CMD('calc')");
    expect(tsvLines[1]).toContain("$85.00");
    expect(tsvLines[1]).toContain("'@SUM(A1:A5) promo");
    expect(copied).not.toContain("qa-verify-water-bill");
    expect(copied).not.toContain("qa-verify-electric-plan");

    await waitFor(() => {
      const toast = screen.getByTestId("toast-card");
      expect(toast.textContent).toContain("Copied 1 rows as TSV");
    });
  });

  it("disables Copy TSV and never copies when maskAmounts is true", () => {
    const writeText = mockClipboardWrite();
    render(
      <I18nProvider>
        <ToastProvider>
          <BudgetSpreadsheet
            client={dummyClient}
            lines={[makeBudgetLine()]}
            services={[]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    expect(copyBtn.getAttribute("title")).toBe("Unmask amounts to copy table");

    fireEvent.click(copyBtn);
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("toast-card")).toBeNull();
  });

  it("hides Copy TSV button when there are 0 visible rows", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <BudgetSpreadsheet
            client={dummyClient}
            lines={[]}
            services={[]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("sheet-copy-tsv-btn")).toBeNull();
  });
});

describe("TaxPaymentsSpreadsheet Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies Credited, Fee, and Total Outlay columns, neutralizes formulas, excludes secrets, and shows toast", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-CONF-99999" }));
    const taxClient = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    const rows: TaxPaymentDto[] = [
      makeTaxPayment({
        id: 101,
        installment_label: "2026 Q1 Federal",
        paid_on: "2026-04-10",
        amount_minor: "250000",
        processor_fee_minor: "4675",
        total_charged_minor: "254675",
        has_confirmation_number: true,
        has_eft_number: true,
        notes: "=HYPERLINK(\"https://example.com\")\tref",
      }),
      makeTaxPayment({
        id: 102,
        installment_label: "2026 Q2 Federal",
        paid_on: "2026-06-10",
        amount_minor: "100000",
        processor_fee_minor: "0",
        total_charged_minor: "100000",
        has_confirmation_number: false,
        has_eft_number: false,
        notes: "ACH direct debit",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <TaxPaymentsSpreadsheet
            rows={rows}
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
            client={taxClient}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const searchInput = screen.getByTestId("tax-payments-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "Q1" } });

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);

    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const tsvLines = copied.split("\n");
    expect(tsvLines).toHaveLength(2);
    expect(tsvLines[0]).toBe(
      "Date\tInstallment\tTax paid (IRS)\tProcessor fee\tTotal charged\tMethod / Processor\tNotes",
    );
    expect(tsvLines[0]).not.toContain("Conf");
    expect(tsvLines[0]).not.toContain("EFT");

    const cols = (tsvLines[1] ?? "").split("\t");
    expect(cols).toHaveLength(7);
    expect(cols[1]).toBe("2026 Q1 Federal");
    expect(cols[2]).toBe("$2,500.00");
    expect(cols[3]).toBe("$46.75");
    expect(cols[4]).toBe("$2,546.75");
    expect(cols[5]).toBe("qa-verify-card-alpha / PayUSATax");
    expect(cols[6]).toBe("'=HYPERLINK(\"https://example.com\") ref");

    expect(copied).not.toContain("2026 Q2 Federal");
    expect(copied).not.toContain("SECRET-CONF-99999");
    expect(revealSecretSpy).not.toHaveBeenCalled();

    await waitFor(() => {
      const toast = screen.getByTestId("toast-card");
      expect(toast.textContent).toContain("Copied 1 rows as TSV");
    });
  });

  it("disables Copy TSV and never copies when maskAmounts is true", () => {
    const writeText = mockClipboardWrite();
    render(
      <I18nProvider>
        <ToastProvider>
          <TaxPaymentsSpreadsheet
            rows={[makeTaxPayment()]}
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    expect(copyBtn.getAttribute("title")).toBe("Unmask amounts to copy table");

    fireEvent.click(copyBtn);
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("toast-card")).toBeNull();
  });

  it("hides Copy TSV button when there are 0 visible rows", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <TaxPaymentsSpreadsheet
            rows={[]}
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("sheet-copy-tsv-btn")).toBeNull();
  });
});
