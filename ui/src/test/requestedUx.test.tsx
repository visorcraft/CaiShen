// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { openGlobalPersonFilter, selectGlobalPerson } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import { RowDetailDrawer } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

const today = "2026-11-26";
const loginUrl = "https://example.com/qa-verify-login";
const nextUrl = "https://example.com/qa-verify-updated";

it("ignores a selected person across Contributions views and restores them after a reload", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({
    unlocked: true,
    today,
    accounts: [1, 2].map((id) => makeQaRow({
      id,
      name: `qa-verify-roth-${id}`,
      kind: "retirement",
      subtype: "roth_ira",
      owner_ids: [id],
      owner_names: [`qa-verify-adult-${id}`],
    })),
  });
  for (const id of [1, 2]) {
    await backend.client.upsertContributionLimit({
      person_id: id,
      subtype_id: 2,
      tax_year: 2026,
      limit_amount_minor: "50000",
    });
    await backend.client.addContributionEntry({
      account_id: id,
      contributed_on: today,
      tax_year: 2026,
      amount_minor: id === 1 ? "12000" : "34000",
      source: "employee",
    });
  }

  const openContributions = async () => {
    await user.click(await screen.findByRole("button", { name: /^Contributions/i }));
    await screen.findByTestId("contributions-screen");
  };
  const { unmount } = render(<App client={backend.client} />);
  await openContributions();
  await openGlobalPersonFilter(user);
  expect(screen.getByTestId("person-chip-count-all")).toHaveTextContent("2");
  expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$460.00");

  await selectGlobalPerson(user, 2);
  await openGlobalPersonFilter(user);
  fireEvent.contextMenu(screen.getByTestId("global-person-option-2"));
  await user.click(await screen.findByRole("menuitem", { name: "Ignore qa-verify-adult-2" }));
  const personFilter = within(await openGlobalPersonFilter(user));
  expect(personFilter.queryByRole("option", { name: "qa-verify-adult-2" })).toBeNull();
  expect(personFilter.getByRole("option", { name: "Everyone" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByTestId("person-chip-count-all")).toHaveTextContent("1");
  await user.keyboard("{Escape}");
  expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$120.00");
  expect(screen.queryByTestId("ctr-room-2-2")).toBeNull();

  async function checkFilteredTabs() {
    await user.click(screen.getByRole("tab", { name: /^Limits/ }));
    expect(screen.getByTestId("ctr-limit-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("ctr-limit-row-2")).toBeNull();
    await user.click(screen.getByRole("tab", { name: /^Entries/ }));
    expect(screen.getByTestId("ctr-entry-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("ctr-entry-row-2")).toBeNull();
  }
  await checkFilteredTabs();
  await user.click(screen.getByTestId("contributions-view-mode-spreadsheet"));
  await user.click(screen.getByRole("tab", { name: /^Dashboard/ }));
  const sheet = screen.getByTestId("contributions-rooms-spreadsheet");
  expect(within(sheet).getByTestId("ctr-room-1-2")).toBeInTheDocument();
  expect(within(sheet).queryByTestId("ctr-room-2-2")).toBeNull();
  await checkFilteredTabs();

  await waitFor(async () => {
    expect((await backend.client.getDeviceSettings()).contributions_ignored_person_ids).toEqual([2]);
  });
  unmount();
  render(<App client={backend.client} />);
  await openContributions();
  expect(within(await openGlobalPersonFilter(user)).queryByRole("option", { name: "qa-verify-adult-2" })).toBeNull();
  await user.keyboard("{Escape}");
  await user.click(screen.getByTestId("contrib-ignored-people-toggle"));
  await user.click(screen.getByTestId("contrib-ignored-chip-2"));
  await user.click(await screen.findByRole("menuitem", { name: "Stop ignoring qa-verify-adult-2" }));
  expect(within(await openGlobalPersonFilter(user)).getByRole("option", { name: "qa-verify-adult-2" })).toBeInTheDocument();
  expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$460.00");
  expect(screen.queryByTestId("contrib-ignored-people-toggle")).toBeNull();
  await waitFor(async () => {
    expect((await backend.client.getDeviceSettings()).contributions_ignored_person_ids).toEqual([]);
  });
});

it("adds, edits, opens and clears an existing account's login in the drawer", async () => {
  const user = userEvent.setup();
  const row = makeQaRow({ id: 1, login_id: null, login_url: null, login_username: null });
  const backend = createMockBackend({ unlocked: true, today, accounts: [row] });
  const onDataUpdated = vi.fn(async () => {});
  const onRowUpdated = vi.fn();
  render(
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <RowDetailDrawer
          client={backend.client}
          row={row}
          today={today}
          lockEpoch={1}
          onClose={() => {}}
          onLockedError={() => {}}
          onRowUpdated={onRowUpdated}
          onDataUpdated={onDataUpdated}
        />
      </ToastProvider>
    </I18nProvider>,
  );

  const loginSection = within(screen.getByText("Login & credentials").closest("section")!);
  const urlInput = () => loginSection.getByTestId("drawer-login-url-input");
  const usernameInput = () => loginSection.getByTestId("drawer-login-username-input");
  const save = () => user.click(loginSection.getByRole("button", { name: "Save" }));

  await user.click(loginSection.getByRole("button", { name: "Add login URL" }));
  await user.type(urlInput(), loginUrl);
  await user.type(usernameInput(), "qa-verify-user");
  await save();
  expect(await loginSection.findByText(loginUrl)).toBeInTheDocument();
  expect(loginSection.getByTestId("drawer-copy-url-btn")).toBeInTheDocument();
  await user.click(loginSection.getByRole("button", { name: "Open login" }));
  expect(backend.calls).toContainEqual({ command: "open_login_url", args: { url: loginUrl } });

  await user.click(loginSection.getByRole("button", { name: "Edit" }));
  await user.clear(urlInput());
  await user.type(urlInput(), nextUrl);
  await save();
  expect(await loginSection.findByText(nextUrl)).toBeInTheDocument();

  await user.click(loginSection.getByRole("button", { name: "Edit" }));
  await user.clear(urlInput());
  await user.clear(usernameInput());
  await save();
  expect(await loginSection.findByRole("button", { name: "Add login URL" })).toBeInTheDocument();
  expect(loginSection.queryByRole("button", { name: "Open login" })).toBeNull();
  expect(onRowUpdated).toHaveBeenLastCalledWith(expect.objectContaining({
    version: row.version + 3, login_url: null, login_username: null,
  }));
  expect(onDataUpdated).toHaveBeenCalledTimes(3);
});

it("creates a loan with a URL and opens it from the loan card", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({ unlocked: true, today, accounts: [] });
  render(<App client={backend.client} />);
  await user.click(await screen.findByRole("button", { name: /^Assets & property/i }));
  await user.click(await screen.findByTestId("lp-tab-loans"));
  const form = within(await screen.findByTestId("loan-form-panel"));
  await user.type(form.getByLabelText("Loan name"), "qa-verify-loan");
  await user.type(form.getByTestId("loan-login-url-input"), loginUrl);
  await user.click(form.getByRole("button", { name: "Save" }));
  const loan = within(await screen.findByTestId("loan-row-1"));
  await user.click(loan.getByRole("button", { name: "Open login" }));
  expect(backend.calls).toContainEqual({ command: "open_login_url", args: { url: loginUrl } });
  expect(backend.calls.find((call) => call.command === "create_account")?.args?.req)
    .toMatchObject({ login_url: loginUrl });
});

it("updates policy login and cadence inline and opens the login from the cell and row menu", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({ unlocked: true, today });
  render(<App client={backend.client} />);
  await user.click(await screen.findByRole("button", { name: /^Insurance/i }));
  const form = within(await screen.findByTestId("policy-form-panel"));
  await user.type(form.getByLabelText("Carrier"), "qa-verify-carrier");
  await user.type(form.getByLabelText("Premium amount"), "120.00");
  await user.click(form.getByRole("button", { name: "Save" }));
  await screen.findByTestId("policy-row-1");
  await user.click(screen.getByTestId("insurance-view-mode-spreadsheet"));

  const row = await screen.findByTestId("ins-sheet-row-1");
  const login = within(row).getByTestId("ins-sheet-login-1");
  await user.click(login);
  await user.type(within(row).getByTestId("ins-sheet-login-1-input"), loginUrl);
  await user.keyboard("{Enter}");
  await user.click(await within(row).findByRole("button", { name: "Open login" }));

  fireEvent.contextMenu(row);
  await user.click(await screen.findByRole("menuitem", { name: "Open login" }));
  expect(backend.calls.filter((call) => call.command === "open_login_url")).toEqual([
    { command: "open_login_url", args: { url: loginUrl } },
    { command: "open_login_url", args: { url: loginUrl } },
  ]);

  await user.click(within(row).getByTestId("ins-sheet-cadence-1"));
  await user.selectOptions(within(row).getByTestId("ins-sheet-cadence-1-input"), "monthly");
  expect(await within(row).findByTestId("ins-sheet-cadence-1")).toHaveTextContent("Monthly");
  expect(backend.calls.findLast((call) => call.command === "update_policy")?.args?.req)
    .toMatchObject({ expected_version: 2, login_url: loginUrl, premium_cadence: "monthly" });

  await user.click(within(row).getByTestId("ins-sheet-login-1"));
  await user.clear(within(row).getByTestId("ins-sheet-login-1-input"));
  await user.tab();
  await waitFor(() => {
    expect(within(row).queryByRole("button", { name: "Open login" })).toBeNull();
  });
  expect(backend.calls.findLast((call) => call.command === "update_policy")?.args?.req)
    .toMatchObject({ login_url: null, premium_cadence: "monthly" });
});

it("validates and saves a pasted login URL from the bank account spreadsheet", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({
    unlocked: true,
    today,
    accounts: [makeQaRow({ id: 1, kind: "checking", login_url: null })],
  });
  render(<App client={backend.client} />);
  await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
  await user.click(await screen.findByTestId("bank-accounts-view-mode-spreadsheet"));
  const row = within(await screen.findByTestId("bank-sheet-row-1"));
  await user.click(row.getByTestId("sheet-account-login-1"));
  await user.type(row.getByTestId("sheet-account-login-1-input"), "ftp://example.com");
  await user.keyboard("{Enter}");
  expect(row.getByRole("alert")).toBeInTheDocument();
  expect(backend.calls.some((call) => call.command === "update_account")).toBe(false);
  await user.clear(row.getByTestId("sheet-account-login-1-input"));
  await user.paste(nextUrl);
  await user.keyboard("{Enter}");
  await user.click(await row.findByRole("button", { name: "Open login" }));
  expect(backend.calls.find((call) => call.command === "update_account")?.args)
    .toMatchObject({ account_id: 1, patch: { expected_version: 1, login_url: nextUrl } });
  expect(backend.calls).toContainEqual({ command: "open_login_url", args: { url: nextUrl } });
});

it("changes and clears the installment and payment method without leaving the tax spreadsheet", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({
    unlocked: true,
    today,
    accounts: [makeQaRow({ id: 1, name: "qa-verify-checking", kind: "checking" })],
  });
  const year = await backend.client.createTaxYear({ year: 2026, seed_us_quarterly: true });
  const installment = year.installments[0]!;
  const payment = await backend.client.addTaxPayment({
    tax_year_id: year.id,
    paid_on: today,
    amount_minor: "12000",
    processor_name: "qa-verify-processor",
  });
  render(<App client={backend.client} />);
  await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
  await user.click(await screen.findByRole("tab", { name: /Payments/i }));
  await user.click(screen.getByTestId("tax-view-mode-spreadsheet"));

  const row = within(await screen.findByTestId(`tax-pay-sheet-row-${payment.id}`));
  const installmentCell = `tax-sheet-installment-${payment.id}`;
  await user.click(row.getByTestId(installmentCell));
  await user.keyboard("{Escape}");
  expect(row.queryByTestId(`${installmentCell}-input`)).toBeNull();
  expect(row.getByTestId(installmentCell)).toHaveFocus();
  await user.click(row.getByTestId(installmentCell));
  await user.selectOptions(row.getByTestId(`${installmentCell}-input`), String(installment.id));
  expect(await row.findByTestId(installmentCell)).toHaveTextContent(installment.period_label);
  expect(row.getByText("✓")).toBeInTheDocument();
  expect(backend.calls.findLast((call) => call.command === "update_tax_payment")?.args?.req)
    .toMatchObject({ installment_id: installment.id });

  const methodCell = `tax-sheet-method-${payment.id}`;
  await user.click(row.getByTestId(methodCell));
  await user.selectOptions(row.getByTestId(`${methodCell}-input`), "1");
  expect(await row.findByTestId(methodCell)).toHaveTextContent("qa-verify-checking");
  expect(row.getByText("qa-verify-processor")).toBeInTheDocument();

  await user.click(row.getByTestId(installmentCell));
  await user.selectOptions(row.getByTestId(`${installmentCell}-input`), "");
  await row.findByTestId(installmentCell);
  await user.click(row.getByTestId(methodCell));
  await user.selectOptions(row.getByTestId(`${methodCell}-input`), "");
  await row.findByTestId(methodCell);
  const updated = (await backend.client.getTaxYear(year.id)).payments[0];
  expect(updated).toMatchObject({
    installment_id: null, method_account_id: null, processor_name: "qa-verify-processor",
  });

  await user.click(row.getByRole("button", { name: "Edit details" }));
  expect(await screen.findByTestId("tax-pay-form")).toBeInTheDocument();
  expect(screen.getByTestId("tax-view-mode-spreadsheet")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByTestId("tax-payments-spreadsheet-wrap")).toBeInTheDocument();
});
