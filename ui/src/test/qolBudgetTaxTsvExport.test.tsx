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
    expect(copyBtn.getAttribute("title")).toBe("Disable privacy mode to copy table");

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

const DUE_ASC = [
  "bgt-sheet-svc-10",
  "bgt-sheet-bill-1",
  "bgt-sheet-bill-2",
  "bgt-sheet-bill-3",
  "bgt-sheet-bill-4",
  "bgt-sheet-bill-5",
  "bgt-sheet-bill-6",
  "bgt-sheet-svc-11",
  "bgt-sheet-bill-7",
  "bgt-sheet-bill-8",
  "bgt-sheet-bill-9",
  "bgt-sheet-bill-12",
];

const DUE_DESC = [
  "bgt-sheet-bill-5",
  "bgt-sheet-bill-4",
  "bgt-sheet-bill-2",
  "bgt-sheet-bill-3",
  "bgt-sheet-bill-1",
  "bgt-sheet-svc-10",
  "bgt-sheet-bill-7",
  "bgt-sheet-bill-8",
  "bgt-sheet-bill-6",
  "bgt-sheet-svc-11",
  "bgt-sheet-bill-9",
  "bgt-sheet-bill-12",
];

function dueSortFixture(): { lines: BudgetLineDto[]; services: ServiceDto[] } {
  return {
    lines: [
      makeBudgetLine({
        id: 1,
        name: "qa-verify-late-year",
        due_date: "2025-12-31",
        due_day: 1,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 2,
        name: "qa-verify-jan-a",
        due_date: "2026-01-15",
        due_day: null,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 3,
        name: "qa-verify-jan-b",
        due_date: "2026-01-15",
        due_day: null,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 4,
        name: "qa-verify-prepaid-wins",
        due_date: "2026-06-01",
        due_day: 2,
        prepaid_through: "2026-03-01",
        effective_prepaid_through: "2026-03-01",
      }),
      makeBudgetLine({
        id: 5,
        name: "qa-verify-jun",
        due_date: "2026-06-01",
        due_day: null,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 6,
        name: "qa-verify-day-2",
        due_date: null,
        due_day: 2,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 7,
        name: "qa-verify-day-15-a",
        due_date: null,
        due_day: 15,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 8,
        name: "qa-verify-day-15-b",
        due_date: null,
        due_day: 15,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 9,
        name: "qa-verify-unknown-alpha",
        due_date: null,
        due_day: null,
        effective_prepaid_through: null,
      }),
      makeBudgetLine({
        id: 12,
        name: "qa-verify-unknown-zeta",
        due_date: null,
        due_day: null,
        effective_prepaid_through: null,
      }),
    ],
    services: [
      makeService({
        id: 10,
        name: "qa-verify-svc-prepaid",
        prepaid_through: "2025-11-01",
        autopay_day: 28,
      }),
      makeService({
        id: 11,
        name: "qa-verify-svc-day-2",
        prepaid_through: null,
        autopay_day: 2,
      }),
    ],
  };
}

function visibleDueIds(): string[] {
  return Array.from(document.querySelectorAll("tbody tr[data-testid]")).map(
    (row) => row.getAttribute("data-testid") ?? "",
  );
}

function dueCellText(testId: string): string {
  const row = screen.getByTestId(testId);
  return row.querySelectorAll("td")[6]?.textContent?.trim() ?? "";
}

describe("BudgetSpreadsheet chronological due sort", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["en", "Due / Prepaid", "Day 2", "Prepaid through"],
    ["th", "ครบกำหนด / จ่ายล่วงหน้า", "วันที่ 2", "จ่ายล่วงหน้าถึง"],
  ] as const)(
    "sorts due dates, prepaid, recurring days, and unknowns in %s for both directions",
    async (locale, dueHeader, dayLabel, prepaidLabel) => {
      const writeText = mockClipboardWrite();
      const { lines, services } = dueSortFixture();

      render(
        <I18nProvider initialLocale={locale}>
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

      fireEvent.click(screen.getByRole("button", { name: dueHeader }));
      expect(visibleDueIds()).toEqual(DUE_ASC);
      expect(screen.getByRole("columnheader", { name: dueHeader })).toHaveAttribute(
        "aria-sort",
        "ascending",
      );

      expect(dueCellText("bgt-sheet-bill-6")).toBe(dayLabel);
      expect(dueCellText("bgt-sheet-svc-11")).toBe(dayLabel);
      expect(dueCellText("bgt-sheet-bill-7")).toBe(
        locale === "en" ? "Day 15" : "วันที่ 15",
      );
      expect(dueCellText("bgt-sheet-bill-4").startsWith(prepaidLabel)).toBe(true);
      expect(dueCellText("bgt-sheet-svc-10").startsWith(prepaidLabel)).toBe(true);
      expect(dueCellText("bgt-sheet-bill-4")).not.toBe(dueCellText("bgt-sheet-bill-5"));
      expect(dueCellText("bgt-sheet-bill-1")).not.toBe(locale === "en" ? "Day 1" : "วันที่ 1");
      expect(dueCellText("bgt-sheet-bill-1")).not.toContain(dayLabel);
      expect(dueCellText("bgt-sheet-bill-9")).toBe("-");
      expect(dueCellText("bgt-sheet-bill-12")).toBe("-");

      fireEvent.click(screen.getByTestId("sheet-copy-tsv-btn"));
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(1);
      });
      const tsvLines = String(writeText.mock.calls[0]?.[0] ?? "").split("\n").slice(1);
      expect(tsvLines).toHaveLength(DUE_ASC.length);
      DUE_ASC.forEach((testId, index) => {
        const dueColumn = (tsvLines[index] ?? "").split("\t")[6];
        expect(dueColumn).toBe(dueCellText(testId));
      });

      fireEvent.click(screen.getByRole("button", { name: dueHeader }));
      expect(visibleDueIds()).toEqual(DUE_DESC);
      expect(screen.getByRole("columnheader", { name: dueHeader })).toHaveAttribute(
        "aria-sort",
        "descending",
      );
      expect(dueCellText("bgt-sheet-bill-6")).toBe(dayLabel);
      expect(dueCellText("bgt-sheet-bill-4").startsWith(prepaidLabel)).toBe(true);
    },
  );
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
    expect(copyBtn.getAttribute("title")).toBe("Disable privacy mode to copy table");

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
