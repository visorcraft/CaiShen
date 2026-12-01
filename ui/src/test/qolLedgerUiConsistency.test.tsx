// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "@/App";
import type { SearchHitDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Ledger UI consistency", () => {
  it("keeps a household tax year's balance intact when payment totals are filtered to a person", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const person = await backend.client.createPerson({
      legal_name: "qa-verify-filter-person", preferred_name: "qa-verify-filter-person",
      kind: "adult", color: "#663399",
    });
    const year = await backend.client.createTaxYear({ year: 2026, seed_us_quarterly: false });
    const installment = await backend.client.addTaxInstallment({
      tax_year_id: year.id, period_label: "qa-verify-tax-due", due_date: "2026-12-31",
      amount_due_minor: "600000",
    });
    await backend.client.addTaxPayment({
      tax_year_id: year.id, installment_id: installment.id, paid_on: "2026-11-01",
      amount_minor: "543210", method_account_id: 1,
    });
    const user = userEvent.setup();
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
    expect(await screen.findByTestId("tax-summary-remaining")).toHaveTextContent("$567.90");
    await user.click(screen.getByTestId("global-person-filter-trigger"));
    await user.click(screen.getByTestId(`global-person-option-${person.id}`));
    expect(screen.getByTestId("tax-summary-net-paid")).toHaveTextContent("Tax paid in this filter");
    expect(screen.getByTestId("tax-summary-net-paid")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("tax-summary-remaining")).toHaveTextContent("Tax year remaining due");
    expect(screen.getByTestId("tax-summary-remaining")).toHaveTextContent("$567.90");
    expect(screen.getByTestId(`tax-inst-rem-${installment.id}`)).toHaveTextContent("$567.90");
  });

  it("masks pay and fixed-dollar payroll splits in both Budget layouts", async () => {
    const backend = createMockBackend({
      unlocked: true, accounts: [makeQaRow({ id: 1, kind: "checking", name: "qa-verify-cash" })],
    });
    const employment = await backend.client.createEmployment({
      person_id: 1, employer_name: "qa-verify-employer", hired_on: "2025-01-01",
      pay_amount_minor: "987654", pay_basis: "gross", pay_cadence: "monthly",
    });
    await backend.client.setPayrollSplits({
      employment_id: employment.id,
      splits: [
        { account_id: 1, split_kind: "fixed", amount_or_bps: "123456" },
        { account_id: 1, split_kind: "remainder" },
      ],
    });
    const user = userEvent.setup();
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Budget/ }));
    await user.click(screen.getByTestId("budget-tab-income"));
    const card = await screen.findByTestId(`budget-emp-row-${employment.id}`);
    expect(within(card).getAllByText("$9,876.54")).toHaveLength(2);
    expect(screen.getByTestId(`budget-emp-splits-summary-${employment.id}`)).toHaveTextContent("$1,234.56");
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    for (const layout of ["boxes", "spreadsheet"]) {
      await user.click(screen.getByTestId(`budget-view-mode-${layout}`));
      const currentCardEl = screen.getByTestId(`budget-emp-row-${employment.id}`);
      const currentCard = within(currentCardEl);
      expect(currentCardEl.textContent).not.toContain("$9,876.54");
      expect(currentCardEl.querySelectorAll(".amount-masked[data-mask-dots='true']").length).toBeGreaterThanOrEqual(2);
      expect(screen.getByTestId(`budget-emp-splits-summary-${employment.id}`)).toHaveTextContent("••••");
      expect(currentCard.getByDisplayValue("1234.56")).toHaveClass("amount-masked");
    }
  });

  it("opens the result's tab and tax year when selecting a result from global search", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const income = await backend.client.createIncomeLine({
      name: "qa-verify-income", amount_minor: "10000", cadence: "monthly",
    });
    const vehicle = await backend.client.createVehicle({ nickname: "qa-verify-vehicle", owner_person_id: 1 });
    await backend.client.createTaxYear({ year: 2026 });
    const year = await backend.client.createTaxYear({ year: 2025, label: "qa-verify-prior-year" });
    const payment = await backend.client.addTaxPayment({
      tax_year_id: year.id, paid_on: "2025-05-01", amount_minor: "543210",
      processor_name: "qa-verify-tax-payment",
    });
    const hits: SearchHitDto[] = [
      { table: "income_line", record_id: income.id, field: "name", label: income.name },
      { table: "vehicle", record_id: vehicle.id, field: "nickname", label: vehicle.nickname },
      { table: "tax_payment", record_id: payment.id, field: "processor_name", label: "qa-verify-tax-payment" },
    ];
    backend.client.searchBook = async (query) => hits.filter((hit) => hit.label.includes(query));
    const user = userEvent.setup();
    render(<App client={backend.client} />);
    const search = await screen.findByRole("combobox");
    async function choose(index: number) {
      await user.clear(search);
      await user.type(search, hits[index]!.label);
      const results = await screen.findByTestId("search-results");
      await user.click(await within(results).findByText(hits[index]!.label));
    }

    await choose(0);
    expect(await screen.findByTestId(`budget-inc-row-${income.id}`))
      .toHaveAttribute("data-search-record", `income_line:${income.id}`);
    await choose(1);
    expect(await screen.findByTestId(`vehicle-row-${vehicle.id}`)).toBeVisible();
    await choose(2);
    expect(await screen.findByTestId(`tax-pay-row-${payment.id}`)).toBeVisible();
    expect(screen.getByTestId("tax-year-selector")).toHaveValue(String(year.id));
  });

  it("keeps browsing available and disables inline edits, form entry, and write menu actions during a schema mismatch", async () => {
    const backend = createMockBackend({
      unlocked: true, mode: "hosted",
      schemaMismatch: { client_version: 19, book_version: 20, upgrade_side: "client" },
      accounts: [
        makeQaRow({ id: 1, kind: "checking", name: "qa-verify-cash" }),
        makeQaRow({ id: 2, kind: "retirement", name: "qa-verify-retirement" }),
      ],
    });
    const bill = await backend.client.createBudgetLine({
      name: "qa-verify-utility", amount_minor: "8500", amount_kind: "fixed",
      cadence: "monthly", category: "Utilities",
    });
    const user = userEvent.setup();
    render(<App client={backend.client} />);
    expect(await screen.findByTestId("schema-mismatch-banner")).toHaveTextContent("Editing is disabled");
    await user.click(screen.getByRole("button", { name: /^Budget/ }));
    await user.click(await screen.findByTestId("budget-view-mode-spreadsheet"));
    expect(screen.getByTestId("budget-bills-search")).toBeEnabled();
    expect(screen.getByTestId("bgt-add-bill-btn")).toBeDisabled();
    expect(screen.getByTestId(`bgt-sheet-amount-${bill.id}`)).toBeDisabled();
    await user.click(within(screen.getByTestId(`bgt-sheet-bill-${bill.id}`))
      .getByRole("button", { name: /more actions/i }));
    expect(await screen.findByTestId("ctx-item-edit")).toBeDisabled();
    expect(screen.getByTestId("ctx-item-delete")).toBeDisabled();
    expect(screen.getByTestId("ctx-item-copy")).toBeEnabled();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));
    expect(await screen.findByRole("button", { name: "qa-verify-cash Balance" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /^Retirement/i }));
    expect(await screen.findByRole("button", { name: "qa-verify-retirement Balance" })).toBeDisabled();
  });
});
