// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import {
  BudgetSpreadsheet,
  TaxPaymentsSpreadsheet,
} from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { BudgetLineDto, ServiceDto, TaxPaymentDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const dummyClient = {} as unknown as CaiShenClient;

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
    has_eft_number: false,
    notes: "Q1 estimated payment",
    version: 1,
    ...overrides,
  };
}

describe("BudgetSpreadsheet pinned tfoot summary row", () => {
  it("keeps one search across layouts and exposes full editors from Budget row menus", async () => {
    const backend = createMockBackend({
      unlocked: true,
      accounts: [makeQaRow({ kind: "education", name: "qa-verify-education" })],
    });
    await backend.client.createProperty({
      nickname: "qa-verify-home", kind: "residential", primary_owner_id: 1,
      hoa_amount_minor: "76543", hoa_cadence: "monthly",
    });
    const bill = await backend.client.createBudgetLine({
      name: "qa-verify-bill", amount_minor: "8500", amount_kind: "fixed",
      cadence: "monthly", category: "Utilities",
    });
    const service = await backend.client.createService({
      name: "qa-verify-service", provider_name: "qa-verify-provider",
    });
    const income = await backend.client.createIncomeLine({
      name: "qa-verify-income", amount_minor: "10000", cadence: "monthly",
    });
    const user = userEvent.setup();
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Budget/ }));
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    const billsSearch = screen.getByTestId("budget-bills-search");
    expect(within(screen.getByTestId("budget-spreadsheet")).queryByRole("searchbox")).toBeNull();
    fireEvent.change(billsSearch, { target: { value: bill.name } });
    expect(screen.queryByTestId(`bgt-sheet-svc-${service.id}`)).toBeNull();
    await user.click(screen.getByTestId("budget-view-mode-boxes"));
    expect(screen.getByTestId("budget-bills-search")).toHaveValue(bill.name);
    expect(screen.queryByText(service.name)).toBeNull();
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    expect(screen.queryByTestId(`bgt-sheet-svc-${service.id}`)).toBeNull();

    async function openEditor(row: string, name: string, field: string) {
      await user.click(within(screen.getByTestId(row)).getByRole("button", { name: /more actions/i }));
      await user.click(screen.getByTestId("ctx-item-edit"));
      expect(document.getElementById(field)).toHaveValue(name);
    }
    await openEditor(`bgt-sheet-bill-${bill.id}`, bill.name, "bgt-line-name");
    fireEvent.change(billsSearch, { target: { value: service.name } });
    await openEditor(`bgt-sheet-svc-${service.id}`, service.name, "bgt-svc-name");
    await user.click(screen.getByTestId("budget-tab-income"));
    expect(within(screen.getByTestId("budget-income-spreadsheet")).queryByRole("searchbox")).toBeNull();
    fireEvent.change(screen.getByTestId("budget-income-search-input"), { target: { value: income.name } });
    await user.click(screen.getByTestId("budget-view-mode-boxes"));
    expect(screen.getByTestId("budget-income-search-input")).toHaveValue(income.name);
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    await openEditor(`bgt-sheet-inc-${income.id}`, income.name, "bgt-inc-name");

    await user.click(screen.getByTestId("budget-facts-details").querySelector("summary")!);
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    for (const layout of ["spreadsheet", "boxes"]) {
      await user.click(screen.getByTestId(`budget-view-mode-${layout}`));
      const housingFacts = screen.getByTestId("budget-housing-facts");
      expect(housingFacts.textContent).not.toContain("$765.43");
      expect(housingFacts.querySelector(".amount-masked")).toHaveTextContent("••••");
      const contribFacts = screen.getByTestId("budget-contribution-facts");
      expect(contribFacts.textContent).not.toContain("$0.00");
      expect(contribFacts.querySelector(".amount-masked")).toHaveTextContent("••••");
    }
  });

  it("edits bill, service, and income names and amounts without leaving Spreadsheet", async () => {
    const backend = createMockBackend({ unlocked: true });
    const bill = await backend.client.createBudgetLine({
      name: "qa-verify-bill", amount_minor: "8500", amount_kind: "fixed",
      cadence: "monthly", category: "Utilities",
    });
    const service = await backend.client.createService({
      name: "qa-verify-service", provider_name: "qa-verify-provider", rate_text: "0.14/kWh",
    });
    const income = await backend.client.createIncomeLine({
      name: "qa-verify-income", amount_minor: "10000", cadence: "monthly",
    });
    const user = userEvent.setup();
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Budget/ }));
    await user.click(await screen.findByTestId("budget-view-mode-spreadsheet"));

    async function editCell(id: string, draft: string, displayed: string, fullCell = false) {
      const trigger = await screen.findByTestId(id);
      await user.dblClick(fullCell ? trigger.closest("td")! : trigger);
      const input = screen.getByTestId(`${id}-input`);
      await user.clear(input);
      await user.type(input, draft);
      await user.click(screen.getByRole("heading", { name: "Budget" }));
      await waitFor(() => expect(screen.getByTestId(id)).toHaveTextContent(displayed));
    }

    await editCell(`bgt-sheet-name-${bill.id}`, "qa-verify-renamed-bill", "qa-verify-renamed-bill");
    await editCell(`bgt-sheet-amount-${bill.id}`, "90.50", "$90.50", true);
    await editCell(`bgt-sheet-svc-name-${service.id}`, "qa-verify-renamed-service", "qa-verify-renamed-service");
    await editCell(`bgt-sheet-svc-amount-${service.id}`, "0.20/kWh", "0.20/kWh", true);
    expect(screen.getByTestId("budget-spreadsheet")).toBeInTheDocument();

    await user.click(screen.getByTestId("budget-tab-income"));
    await editCell(`bgt-sheet-inc-name-${income.id}`, "qa-verify-renamed-income", "qa-verify-renamed-income");
    await editCell(`bgt-sheet-inc-amount-${income.id}`, "125.50", "$125.50", true);
    expect(screen.getByTestId("budget-income-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("budget-view-mode-spreadsheet")).toHaveAttribute("aria-pressed", "true");
  });

  it("masks service rates and keeps the same person-scoped income and employment in both layouts", async () => {
    const backend = createMockBackend({ unlocked: true });
    const person = await backend.client.createPerson({
      legal_name: "qa-verify-beta", preferred_name: "qa-verify-beta", kind: "adult", color: "#775399",
    });
    const service = await backend.client.createService({
      name: "qa-verify-utility", provider_name: "qa-verify-provider", rate_text: "$49.99/month",
    });
    const income = await backend.client.createIncomeLine({
      person_id: 1, name: "qa-verify-alpha-income", amount_minor: "10000", cadence: "monthly",
    });
    await backend.client.createEmployment({
      person_id: person.id, employer_name: "qa-verify-beta-employer", hired_on: "2025-01-01",
      pay_amount_minor: "25000", pay_cadence: "monthly", pay_basis: "gross",
    });
    const user = userEvent.setup();
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Budget/ }));
    await user.click(screen.getByTestId("budget-view-mode-spreadsheet"));
    const rate = await screen.findByTestId(`bgt-sheet-svc-amount-${service.id}`);
    expect(rate).toHaveTextContent("$49.99/month");
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(rate).toHaveTextContent("••••");
    expect(rate.closest("td")?.querySelector("[title]")).toBeNull();
    await user.click(screen.getByTestId("budget-tab-income"));
    expect(await screen.findByTestId(`bgt-sheet-inc-${income.id}`)).toBeInTheDocument();
    expect(screen.getByText("qa-verify-beta-employer")).toBeInTheDocument();

    await user.click(screen.getByTestId("global-person-filter-trigger"));
    await user.click(screen.getByTestId(`global-person-option-${person.id}`));
    expect(within(screen.getByTestId("budget-income-spreadsheet")).getByText("No income lines for this person.")).toBeInTheDocument();
    expect(screen.queryByTestId(`bgt-sheet-inc-${income.id}`)).not.toBeInTheDocument();
    expect(screen.getByText("qa-verify-beta-employer")).toBeInTheDocument();
    await user.click(screen.getByTestId("budget-view-mode-boxes"));
    expect(screen.getByText("qa-verify-beta-employer")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-alpha-income")).not.toBeInTheDocument();
  });

  it("totals exact BigInt monthly amounts as the visible included rows change", () => {
    const lines: BudgetLineDto[] = [
      makeBudgetLine({
        id: 1,
        name: "qa-verify-fiber-internet",
        category: "Utilities",
        effective_monthly_minor: "9007199254740993",
        included: true,
      }),
      makeBudgetLine({
        id: 2,
        name: "qa-verify-water-bill",
        category: "Utilities",
        effective_monthly_minor: "4",
        included: true,
      }),
      makeBudgetLine({
        id: 3,
        name: "qa-verify-excluded-utility",
        category: "Utilities",
        effective_monthly_minor: "999999",
        included: false,
      }),
      makeBudgetLine({
        id: 4,
        name: "qa-verify-streaming",
        category: "Entertainment",
        effective_monthly_minor: "1599",
        included: true,
      }),
    ];
    const services: ServiceDto[] = [
      makeService({
        id: 10,
        name: "qa-verify-electric-plan",
        provider_name: "Example Power",
      }),
    ];

    const sheet = (visibleLines: BudgetLineDto[], visibleServices: ServiceDto[]) => (
      <I18nProvider>
        <ToastProvider>
          <BudgetSpreadsheet
            client={dummyClient}
            lines={visibleLines}
            services={visibleServices}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(sheet(lines, services));

    const tfoot = screen.getByTestId("budget-sheet-tfoot");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot.textContent).toContain("Total (5 rows)");

    // Exact BigInt sum: 9007199254740993 + 4 + 1599 = 9007199254742596 ($90,071,992,547,425.96)
    // Excluded bill (999999) and service row are excluded from the monthly total.
    const monthlyCell = screen.getByTestId("budget-sheet-total-monthly");
    expect(monthlyCell.className).toContain("spreadsheet-td--num");
    expect(monthlyCell.className).toContain("mono-num");
    expect(monthlyCell.textContent).toBe("$90,071,992,547,425.96");

    // Filter to "Utilities" -> 3 visible rows (2 included + 1 excluded)
    rerender(sheet(lines.filter((line) => line.category === "Utilities"), []));
    expect(tfoot.textContent).toContain("Total (3 rows)");
    // Exact BigInt sum: 9007199254740993 + 4 = 9007199254740997 ($90,071,992,547,409.97)
    expect(screen.getByTestId("budget-sheet-total-monthly").textContent).toBe(
      "$90,071,992,547,409.97",
    );

    // Filter to a single bill -> singular "Total (1 row)"
    rerender(sheet(lines.filter((line) => line.id === 4), []));
    expect(screen.getByTestId("budget-sheet-tfoot").textContent).toContain("Total (1 row)");
    expect(screen.getByTestId("budget-sheet-total-monthly").textContent).toBe("$15.99");

    // Filter to zero matching rows -> tfoot is hidden
    rerender(sheet([], []));
    expect(screen.queryByTestId("budget-sheet-tfoot")).toBeNull();
  });

  it("masks BudgetSpreadsheet tfoot totals cleanly when maskAmounts is true", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <BudgetSpreadsheet
            client={dummyClient}
            lines={[makeBudgetLine({ id: 1, effective_monthly_minor: "12345" })]}
            services={[]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const monthlyCell = screen.getByTestId("budget-sheet-total-monthly");
    const maskedSpan = monthlyCell.querySelector(".amount-masked");
    expect(maskedSpan).not.toBeNull();
    expect(maskedSpan?.getAttribute("data-masked")).toBe("true");
    expect(monthlyCell.textContent).not.toContain("$123.45");
  });
});

describe("TaxPaymentsSpreadsheet pinned tfoot summary row", () => {
  it("totals exact BigInt Credited, Processor Fee, and Total Outlay (> MAX_SAFE_INTEGER) and updates live on filter", () => {
    const rows: TaxPaymentDto[] = [
      makeTaxPayment({
        id: 101,
        installment_label: "2026 Q1 Federal",
        paid_on: "2026-04-10",
        amount_minor: "9007199254740993",
        processor_fee_minor: "4675",
        total_charged_minor: "9007199254745668",
      }),
      makeTaxPayment({
        id: 102,
        installment_label: "2026 Q2 Federal",
        paid_on: "2026-06-10",
        amount_minor: "1000000000000004",
        processor_fee_minor: "125",
        total_charged_minor: "1000000000000129",
        notes: "Q2 estimated payment",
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
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const tfoot = screen.getByTestId("tax-sheet-tfoot");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot.textContent).toContain("Total (2 payments)");

    const creditedCell = screen.getByTestId("tax-sheet-total-credited");
    const feesCell = screen.getByTestId("tax-sheet-total-fees");
    const outlayCell = screen.getByTestId("tax-sheet-total-outlay");

    for (const cell of [creditedCell, feesCell, outlayCell]) {
      expect(cell.className).toContain("spreadsheet-td--num");
      expect(cell.className).toContain("mono-num");
    }

    // Exact BigInt sums:
    // credited = 9007199254740993 + 1000000000000004 = 10007199254740997 ($100,071,992,547,409.97)
    // fees     = 4675 + 125 = 4800 ($48.00)
    // outlay   = credited + fees = 10007199254745797 ($100,071,992,547,457.97)
    expect(creditedCell.textContent).toBe("$100,071,992,547,409.97");
    expect(feesCell.textContent).toBe("$48.00");
    expect(outlayCell.textContent).toBe("$100,071,992,547,457.97");

    // Filter to "Q1" -> singular "Total (1 payment)" and updated exact BigInt sums
    const searchInput = screen.getByTestId("tax-payments-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "Q1" } });

    expect(screen.getByTestId("tax-sheet-tfoot").textContent).toContain("Total (1 payment)");
    expect(screen.getByTestId("tax-sheet-total-credited").textContent).toBe(
      "$90,071,992,547,409.93",
    );
    expect(screen.getByTestId("tax-sheet-total-fees").textContent).toBe("$46.75");
    expect(screen.getByTestId("tax-sheet-total-outlay").textContent).toBe(
      "$90,071,992,547,456.68",
    );

    // Filter to zero matching rows -> tfoot is hidden
    fireEvent.change(searchInput, { target: { value: "no-such-tax-row" } });
    expect(screen.queryByTestId("tax-sheet-tfoot")).toBeNull();
  });

  it("masks TaxPaymentsSpreadsheet tfoot totals cleanly when maskAmounts is true", () => {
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

    for (const id of [
      "tax-sheet-total-credited",
      "tax-sheet-total-fees",
      "tax-sheet-total-outlay",
    ]) {
      const cell = screen.getByTestId(id);
      const maskedSpan = cell.querySelector(".amount-masked");
      expect(maskedSpan).not.toBeNull();
      expect(maskedSpan?.getAttribute("data-masked")).toBe("true");
    }
    expect(screen.getByTestId("tax-sheet-total-credited").textContent).not.toContain("$2,500.00");
    expect(screen.getByTestId("tax-sheet-total-fees").textContent).not.toContain("$46.75");
    expect(screen.getByTestId("tax-sheet-total-outlay").textContent).not.toContain("$2,546.75");
  });
});
