// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import {
  InlineDateCell,
  InlineIntegerCell,
  InlineMoneyCell,
  InlineNotesCell,
  SpreadsheetScrollFrame,
} from "@/components/spreadsheet";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { PolicyRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function pasteText(target: HTMLElement, text: string) {
  fireEvent.keyDown(target, { key: "v", ctrlKey: true });
  fireEvent.paste(target, { clipboardData: { getData: () => text } });
}

async function commitCell(testId: string, text: string, open = fireEvent.doubleClick) {
  const trigger = screen.getByTestId(testId);
  open(trigger);
  const input = screen.getByTestId(`${testId}-input`);
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(screen.queryByTestId(`${testId}-input`)).not.toBeInTheDocument());
}

describe("Spreadsheet cell interaction", () => {
  it("selects cells, navigates across rows, copies clean text, and blocks masked values", async () => {
    userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    const setData = vi.fn();
    render(
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table">
          <tbody>
            <tr>
              <td data-testid="plain">qa-verify value <span className="sr-only">hidden</span><span className="spreadsheet-saved-mark">✓</span></td>
              <td data-testid="masked" data-copy-value="qa-verify-should-stay-masked"><span data-masked="true">qa-verify-revealed</span></td>
            </tr>
            <tr><td className="spreadsheet-empty-cell">No results</td></tr>
            <tr>
              <td data-testid="dots">••••1234</td>
              <td data-testid="override" data-copy-value="2026-01-02">Jan 2, 2026</td>
            </tr>
          </tbody>
        </table>
      </SpreadsheetScrollFrame>,
    );

    const plain = screen.getByTestId("plain");
    fireEvent.click(plain);
    expect(plain).toHaveFocus();
    expect(plain).toHaveAttribute("data-sheet-cell-selected", "true");
    fireEvent.keyDown(plain, { key: "c", ctrlKey: true });
    expect(writeText).toHaveBeenCalledWith("qa-verify value");
    expect(plain).toHaveAttribute("data-cell-copied", "true");

    const range = document.createRange();
    range.setStart(plain.firstChild!, 0);
    range.setEnd(plain.firstChild!, 2);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.click(screen.getByTestId("dots"));
    expect(plain).toHaveFocus();
    fireEvent.copy(plain, { clipboardData: { setData } });
    expect(setData).not.toHaveBeenCalled();
    window.getSelection()?.removeAllRanges();

    fireEvent.click(plain);
    fireEvent.keyDown(plain, { key: "ArrowRight" });
    const masked = screen.getByTestId("masked");
    expect(masked).toHaveFocus();
    expect(plain).not.toHaveAttribute("data-sheet-cell-selected");
    fireEvent.keyDown(masked, { key: "c", metaKey: true });
    fireEvent.copy(masked, { clipboardData: { setData } });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(setData).not.toHaveBeenCalled();

    fireEvent.keyDown(masked, { key: "ArrowDown" });
    const override = screen.getByTestId("override");
    expect(override).toHaveFocus();
    fireEvent.copy(override, { clipboardData: { setData } });
    expect(setData).toHaveBeenCalledWith("text/plain", "2026-01-02");
    fireEvent.keyDown(override, { key: "ArrowLeft" });
    const dots = screen.getByTestId("dots");
    expect(dots).toHaveFocus();
    fireEvent.copy(dots, { clipboardData: { setData } });
    expect(setData).toHaveBeenCalledTimes(1);
    writeText.mockRestore();
  });

  it("pastes into inline editors and leaves read-only cells alone", async () => {
    const user = userEvent.setup();
    const saveMoney = vi.fn(async () => {});
    const saveInteger = vi.fn(async () => {});
    const saveDate = vi.fn(async () => {});
    const saveNotes = vi.fn(async () => {});
    const editRow = vi.fn();
    const deleteRow = vi.fn();
    render(
      <I18nProvider>
        <SpreadsheetScrollFrame>
          <table data-spreadsheet-table="true">
            <tbody>
              <tr>
                <td data-testid="money"><InlineMoneyCell valueMinor="0" currency="USD" scale={2} ariaLabel="Money" onSave={saveMoney} testId="money-trigger" /></td>
                <td data-testid="integer"><InlineIntegerCell value={0} ariaLabel="Integer" onSave={saveInteger} /></td>
                <td data-testid="date"><InlineDateCell value={null} ariaLabel="Date" onSave={saveDate} /></td>
                <td data-testid="notes"><InlineNotesCell value={null} ariaLabel="Notes" onSave={saveNotes} /></td>
                <td data-testid="read-only">qa-verify read-only</td>
                <td className="spreadsheet-td--actions">
                  <button type="button" data-sheet-row-edit="true" onClick={editRow}>Edit</button>
                  <button type="button" onClick={deleteRow}>Delete</button>
                </td>
              </tr>
            </tbody>
          </table>
        </SpreadsheetScrollFrame>
      </I18nProvider>,
    );

    const money = screen.getByTestId("money");
    fireEvent.click(money);
    pasteText(money, "12\t34");
    const amount = screen.getByRole("textbox", { name: "Money" });
    expect(amount).toHaveFocus();
    expect(amount).toHaveAttribute("aria-invalid", "true");
    fireEvent.doubleClick(amount);
    fireEvent.keyDown(amount, { key: "Enter" });
    expect(saveMoney).not.toHaveBeenCalled();
    fireEvent.keyDown(amount, { key: "Escape" });
    expect(screen.getByTestId("money-trigger")).toHaveFocus();

    for (const [cellId, label, invalid, valid, expected, save] of [
      ["money", "Money", null, "$1,234.56", "123456", saveMoney],
      ["integer", "Integer", "2.5", "42", "42", saveInteger],
      ["date", "Date", "2026-02-30", "2028-02-29", "2028-02-29", saveDate],
      ["notes", "Notes", null, "qa-verify-note", "qa-verify-note", saveNotes],
    ] as const) {
      const cell = screen.getByTestId(cellId);
      if (invalid) {
        fireEvent.click(cell);
        pasteText(cell, invalid);
        const input = screen.getByRole("textbox", { name: label });
        fireEvent.keyDown(input, { key: "Enter" });
        expect(input).toHaveAttribute("aria-invalid", "true");
        expect(save).not.toHaveBeenCalled();
        fireEvent.keyDown(input, { key: "Escape" });
      }
      fireEvent.click(cell);
      pasteText(cell, valid);
      const input = screen.getByRole("textbox", { name: label });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() => expect(input).not.toBeInTheDocument());
      expect(save).toHaveBeenCalledWith(expected);
    }

    const readOnly = screen.getByTestId("read-only");
    fireEvent.doubleClick(readOnly);
    fireEvent.click(readOnly);
    fireEvent.keyDown(readOnly, { key: "F2" });
    expect(editRow).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(editRow).toHaveBeenCalledTimes(1);
    fireEvent.doubleClick(screen.getByRole("button", { name: "Delete" }));
    expect(deleteRow).not.toHaveBeenCalled();
    await user.dblClick(screen.getByRole("button", { name: "Delete" }));
    expect(deleteRow).toHaveBeenCalledTimes(1);
    expect(editRow).toHaveBeenCalledTimes(1);

    fireEvent.click(money);
    fireEvent.keyDown(money, { key: "F2" });
    expect(screen.getByRole("textbox", { name: "Money" })).toHaveFocus();
    expect(editRow).toHaveBeenCalledTimes(1);
  });

  it("saves the Insurance inline fields through versioned IPC and preserves policy data", async () => {
    const user = userEvent.setup();
    const policy: PolicyRowDto = {
      id: 1, version: 4, policy_type: "auto", carrier_name: "qa-verify-carrier",
      has_policy_number: true, last4: "0001", owner_ids: [1, 2],
      owner_names: ["qa-verify-owner", "qa-verify-joint-owner"], is_joint: true,
      term_start: "2026-01-01", term_end: "2026-12-31", renewal_date: "2026-12-01",
      premium_amount_minor: "12300", premium_cadence: "annual", next_premium_on: "2026-12-01",
      autopay: true, pay_from_account_id: 3, agent_name: "qa-verify-agent",
      agent_email: "qa-verify@example.com", agent_phone: null, agent_company: "qa-verify-agency",
      login_url: "https://example.com", login_username: "qa-verify-login",
      linked_property_id: 4, linked_vehicle_ids: [5], death_benefit_minor: "0",
      cash_value_bucket: "retirement", cash_value_counts_toward_net_worth: false,
      no_autopay_warning: true, business: false, notes: "qa-verify-policy-note",
      coverages: [], beneficiaries: [],
    };
    const backend = createMockBackend({
      unlocked: true, today: "2026-11-15", policies: [policy],
      secrets: { "policy:1:policy_number": "qa-verify-policy-secret" },
    });
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Insurance/i }));
    await user.click(within(screen.getByTestId("insurance-view-mode")).getByRole("button", { name: /Spreadsheet/i }));
    expect(screen.getByTestId("sheet-ins-renewal-pill-1")).toBeInTheDocument();
    const updates = () => backend.calls.filter((call) => call.command === "update_policy").map((call) => call.args?.req);

    await user.dblClick(screen.getByTestId("ins-sheet-premium-1"));
    const premium = screen.getByTestId("ins-sheet-premium-1-input");
    expect(premium).toHaveFocus();
    fireEvent.change(premium, { target: { value: "170.55" } });
    fireEvent.keyDown(premium, { key: "Enter" });
    await waitFor(() => expect(premium).not.toBeInTheDocument());
    await commitCell("ins-sheet-term-start-1", "2026-02-01", fireEvent.click);
    await commitCell("ins-sheet-term-end-1", "2027-01-01");
    await commitCell("ins-sheet-notes-1", "qa-verify-revised-policy");

    expect(updates()).toHaveLength(4);
    const preserved = {
      id: 1, policy_type: "auto", carrier_name: policy.carrier_name,
      policy_number: null, clear_policy_number: false, last4: "0001",
      primary_owner_id: 1, additional_owner_ids: [2], renewal_date: policy.renewal_date,
      premium_cadence: "annual", next_premium_on: policy.next_premium_on, autopay: true,
      pay_from_account_id: 3, agent_name: policy.agent_name, agent_email: policy.agent_email,
      agent_phone: null, agent_company: policy.agent_company, login_url: policy.login_url,
      login_username: policy.login_username, linked_property_id: 4, linked_vehicle_ids: [5],
      death_benefit_minor: "0", cash_value_bucket: "retirement",
      cash_value_counts_toward_net_worth: false, no_autopay_warning: true, business: false,
    };
    expect(updates()).toEqual([
      { ...preserved, expected_version: 4, premium_amount_minor: "17055", term_start: "2026-01-01", term_end: "2026-12-31", notes: policy.notes },
      { ...preserved, expected_version: 5, premium_amount_minor: "17055", term_start: "2026-02-01", term_end: "2026-12-31", notes: policy.notes },
      { ...preserved, expected_version: 6, premium_amount_minor: "17055", term_start: "2026-02-01", term_end: "2027-01-01", notes: policy.notes },
      { ...preserved, expected_version: 7, premium_amount_minor: "17055", term_start: "2026-02-01", term_end: "2027-01-01", notes: "qa-verify-revised-policy" },
    ]);
    await expect(backend.client.revealSecret({ entity: "policy", id: 1, field: "policy_number" }))
      .resolves.toEqual({ value: "qa-verify-policy-secret" });

    fireEvent.doubleClick(within(screen.getByTestId("ins-sheet-row-1")).getByText("auto"));
    expect(screen.getByTestId("insurance-spreadsheet")).toBeInTheDocument();
    expect(screen.queryByDisplayValue(policy.carrier_name)).not.toBeInTheDocument();
    await user.click(within(screen.getByTestId("ins-sheet-row-1")).getByRole("button", { name: policy.carrier_name }));
    expect(screen.getByTestId("insurance-spreadsheet")).toBeInTheDocument();
    expect(screen.getByDisplayValue(policy.carrier_name)).toBeInTheDocument();
  });

  it("saves Tax inline fields, rejects invalid amounts, and preserves credits and references", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-07-01" });
    const year = await backend.client.createTaxYear({ year: 2026, seed_us_quarterly: true });
    const payment = await backend.client.addTaxPayment({
      tax_year_id: year.id, installment_id: year.installments[0]?.id, paid_on: "2026-04-01",
      amount_minor: "10000", processor_fee_minor: "250", method_account_id: 1,
      processor_name: "qa-verify-processor", site_url: "https://example.com",
      confirmation_number: "qa-verify-confirmation", eft_number: "qa-verify-eft", notes: "qa-verify-tax-note",
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
    await user.click(screen.getByRole("tab", { name: /Installments/i }));
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(screen.getByTestId(`tax-inst-alloc-${year.installments[0]?.id}`)).toHaveClass("amount-masked");
    expect(screen.getByTestId(`tax-inst-alloc-${year.installments[0]?.id}`)).toHaveTextContent("••••");
    expect(screen.getByTestId(`tax-inst-linked-${year.installments[0]?.id}`)).toHaveClass("amount-masked");
    expect(screen.getByTestId(`tax-inst-linked-${year.installments[0]?.id}`)).toHaveTextContent("••••");
    const knownDueHint = screen.getByTestId("tax-summary-total-due").querySelector(".field-hint");
    expect(knownDueHint).toHaveClass("amount-masked");
    expect(knownDueHint).toHaveTextContent("••••");
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    await user.click(await screen.findByRole("tab", { name: /Payments/i }));
    await user.click(within(screen.getByTestId("tax-view-mode")).getByRole("button", { name: /Spreadsheet/i }));

    const updates = () => backend.calls.filter((call) => call.command === "update_tax_payment").map((call) => call.args?.req);
    for (const [column, value] of [["amount", "0"], ["fee", "-0.01"], ["date", "2026-13-01"]] as const) {
      const trigger = `tax-sheet-${column}-${payment.id}`;
      fireEvent.doubleClick(screen.getByTestId(trigger));
      const input = screen.getByTestId(`${trigger}-input`);
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
      expect(updates()).toHaveLength(0);
      fireEvent.keyDown(input, { key: "Escape" });
    }

    await commitCell(`tax-sheet-amount-${payment.id}`, "125.50");
    await commitCell(`tax-sheet-fee-${payment.id}`, "5.25", fireEvent.click);
    expect(within(screen.getByTestId(`tax-pay-sheet-row-${payment.id}`)).getByText("$130.75")).toBeInTheDocument();
    await commitCell(`tax-sheet-fee-${payment.id}`, "");
    await commitCell(`tax-sheet-date-${payment.id}`, "2026-04-04");
    await commitCell(`tax-sheet-notes-${payment.id}`, "qa-verify-revised-tax");

    const preserved = {
      id: payment.id, installment_id: payment.installment_id, method_account_id: 1,
      processor_name: "qa-verify-processor", site_url: "https://example.com",
      confirmation_number: null, clear_confirmation_number: false, eft_number: null, clear_eft_number: false,
      amount_minor: "12550",
    };
    expect(updates()).toEqual([
      { ...preserved, expected_version: 1, processor_fee_minor: "250", paid_on: "2026-04-01", notes: "qa-verify-tax-note" },
      { ...preserved, expected_version: 2, processor_fee_minor: "525", paid_on: "2026-04-01", notes: "qa-verify-tax-note" },
      { ...preserved, expected_version: 3, processor_fee_minor: "0", paid_on: "2026-04-01", notes: "qa-verify-tax-note" },
      { ...preserved, expected_version: 4, processor_fee_minor: "0", paid_on: "2026-04-04", notes: "qa-verify-tax-note" },
      { ...preserved, expected_version: 5, processor_fee_minor: "0", paid_on: "2026-04-04", notes: "qa-verify-revised-tax" },
    ]);
    for (const [field, value] of [["confirmation_number", "qa-verify-confirmation"], ["eft_number", "qa-verify-eft"]] as const) {
      await expect(backend.client.revealSecret({ entity: "tax_payment", id: payment.id, field }))
        .resolves.toEqual({ value });
    }

    const row = within(screen.getByTestId(`tax-pay-sheet-row-${payment.id}`));
    fireEvent.doubleClick(row.getAllByText("$125.50").at(-1)!);
    expect(screen.getByTestId("tax-payments-spreadsheet")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("qa-verify-revised-tax")).not.toBeInTheDocument();
    await user.click(row.getByRole("button", { name: /more actions/i }));
    await user.click(await screen.findByTestId("ctx-item-edit"));
    expect(screen.getByDisplayValue("qa-verify-revised-tax")).toBeInTheDocument();
  });

  it("copies the selected register cell, respects masking, pastes a balance, and opens details", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    const setData = vi.fn();
    const backend = createMockBackend({
      unlocked: true,
      accounts: [makeQaRow({ name: "qa-verify-register-row", balance_minor: "10000" })],
    });
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await user.click(within(screen.getByTestId("register-view-mode")).getByRole("button", { name: /Spreadsheet/i }));

    const grid = screen.getByTestId("register-grid");
    fireEvent.click(document.getElementById("register-cell-1-name")!);
    expect(grid).toHaveFocus();
    fireEvent.keyDown(grid, { key: "c", ctrlKey: true });
    expect(writeText).toHaveBeenCalledWith("qa-verify-register-row");

    fireEvent.click(screen.getByTestId("balance-cell-1"));
    fireEvent.copy(grid, { clipboardData: { setData } });
    expect(setData).toHaveBeenCalledWith("text/plain", "$100.00");
    pasteText(grid, "$275.25");
    const editor = screen.getByTestId("balance-editor-1");
    expect(editor).toHaveFocus();
    expect(editor).toHaveValue("275.25");
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$275.25"));

    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    fireEvent.click(screen.getByTestId("balance-cell-1"));
    fireEvent.keyDown(grid, { key: "c", ctrlKey: true });
    fireEvent.copy(grid, { clipboardData: { setData } });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(setData).toHaveBeenCalledTimes(1);

    const typeCell = document.getElementById("register-cell-1-kind")!;
    fireEvent.click(typeCell);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    fireEvent.doubleClick(typeCell);
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    fireEvent.doubleClick(document.getElementById("register-cell-1-name")!);
    expect(await screen.findByTestId("row-detail-drawer")).toHaveTextContent("qa-verify-register-row");
    writeText.mockRestore();
  });
});
