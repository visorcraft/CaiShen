// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { App } from "@/App";
import { openGlobalPersonFilter, selectGlobalPerson } from "./globalPersonFilterHelpers";
import { createMockBackend, makeQaRow } from "./mockTransport";

const today = "2026-11-26";
const trigger = () => screen.getByTestId("global-person-filter-trigger");

async function goTo(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  const sidebar = within(await screen.findByTestId("main-sidebar"));
  await user.click(sidebar.getByRole("button", { name }));
}

it("carries the Loyalty selection into the content and counts of the next screens", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({
    unlocked: true,
    today,
    accounts: [1, 2].flatMap((owner) => [
      makeQaRow({ id: owner, name: `qa-verify-card-${owner}`, kind: "credit_card", bucket: "liability",
        owner_ids: [owner], balance_minor: "1000" }),
      makeQaRow({ id: owner + 2, name: `qa-verify-investment-${owner}`, kind: "brokerage", bucket: "investments",
        owner_ids: [owner], balance_minor: "10000" }),
      makeQaRow({ id: owner + 4, name: `qa-verify-retirement-${owner}`, kind: "retirement", bucket: "retirement",
        subtype: "roth_ira", owner_ids: [owner], balance_minor: "20000" }),
    ]),
  });
  const { client } = backend;
  const taxYear = await client.createTaxYear({ year: 2026, seed_us_quarterly: false });
  for (const owner of [1, 2]) {
    await client.createLoyaltyProgram({
      name: `qa-verify-loyalty-${owner}`, kind: "airline", unit: "miles", primary_owner_id: owner,
    });
    await client.createPolicy({
      policy_type: "auto", carrier_name: `qa-verify-insurer-${owner}`, primary_owner_id: owner,
      premium_amount_minor: "1000", premium_cadence: "monthly",
    });
    await client.upsertContributionLimit({
      person_id: owner, subtype_id: 2, tax_year: 2026, limit_amount_minor: "50000",
    });
    await client.addTaxPayment({
      tax_year_id: taxYear.id, paid_on: today, amount_minor: "1000", method_account_id: owner,
    });
    await client.createIdentityDocument({
      person_id: owner, doc_type: "passport", expires_on: "2026-12-01",
    });
  }

  render(<App client={client} />);
  await goTo(user, /^Loyalty programs/i);
  expect(await screen.findByTestId("loy-prog-row-2")).toBeInTheDocument();
  expect(screen.queryByTestId("loy-person-filter")).toBeNull();
  expect(screen.getByTestId("global-person-filter").previousElementSibling).toHaveClass("search-box");
  await selectGlobalPerson(user, 1);
  expect(trigger()).toHaveClass("global-person-filter-trigger--active");
  expect(trigger()).toHaveAccessibleName("qa-verify-adult-1");
  expect(screen.queryByTestId("loy-prog-row-2")).toBeNull();

  await goTo(user, /^Credit cards/i);
  expect(await screen.findByTestId("card-row-1")).toBeInTheDocument();
  expect(screen.queryByTestId("card-row-2")).toBeNull();
  expect(screen.queryByTestId("cards-person-filter")).toBeNull();
  let options = within(await openGlobalPersonFilter(user));
  expect(options.getByTestId("person-chip-count-all")).toHaveTextContent("2");
  expect(options.getByTestId("person-chip-count-2")).toHaveTextContent("1");
  expect(options.getByTestId("global-person-option-1")).toHaveAttribute("aria-selected", "true");

  await goTo(user, /^Investments/i);
  expect(screen.queryByTestId("global-person-filter-popover")).toBeNull();
  expect(await screen.findByTestId("inv-row-3")).toBeInTheDocument();
  expect(screen.queryByTestId("inv-row-4")).toBeNull();

  await goTo(user, /^Insurance/i);
  expect(await screen.findByText("qa-verify-insurer-1")).toBeInTheDocument();
  expect(screen.queryByText("qa-verify-insurer-2")).toBeNull();

  await goTo(user, /^Tax payments/i);
  await user.click(await screen.findByRole("tab", { name: /^Payments/ }));
  expect(await screen.findByTestId("tax-pay-row-1")).toBeInTheDocument();
  expect(screen.queryByTestId("tax-pay-row-2")).toBeNull();

  await goTo(user, /^Contributions/i);
  expect(await screen.findByTestId("ctr-room-1-2")).toBeInTheDocument();
  expect(screen.queryByTestId("ctr-room-2-2")).toBeNull();
  expect(screen.queryByTestId("contrib-person-filter-bar")).toBeNull();

  await goTo(user, /^Net worth/i);
  expect(await screen.findByTestId("nw-live-scope")).toHaveTextContent("qa-verify-adult-1");
  await waitFor(() => expect(backend.calls).toContainEqual(expect.objectContaining({
    command: "net_worth_overview", args: expect.objectContaining({
      filter: expect.objectContaining({ person_id: 1 }),
    }),
  })));

  await goTo(user, /^Register/i);
  await waitFor(() => expect(screen.getByTestId("register-row-count")).toHaveTextContent("3 rows"));
  expect(screen.queryByText("qa-verify-card-2")).toBeNull();
  options = within(await openGlobalPersonFilter(user));
  expect(await options.findByTestId("person-chip-count-all")).toHaveTextContent("6");
  expect(options.getByTestId("person-chip-count-2")).toHaveTextContent("3");

  await goTo(user, /^Reminders/i);
  expect(await screen.findByTestId("ag-item-document_expiration:1")).toBeInTheDocument();
  expect(screen.queryByTestId("ag-item-document_expiration:2")).toBeNull();
  expect(screen.queryByTestId("ag-person-chips")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Clear global person filter" }));
  expect(trigger()).toHaveAccessibleName("Everyone");
  expect(screen.queryByTestId("global-person-filter-clear")).toBeNull();
  expect(screen.getByTestId("ag-item-document_expiration:2")).toBeInTheDocument();
  await goTo(user, /^Register/i);
  await waitFor(() => expect(screen.getByTestId("register-row-count")).toHaveTextContent("6 rows"));
  await goTo(user, /^Credit cards/i);
  expect(await screen.findByTestId("card-row-2")).toBeInTheDocument();
});

it("opens Manage People and saves a dragged person order in the selector", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({ unlocked: true, today });
  render(<App client={backend.client} />);
  await openGlobalPersonFilter(user);
  await user.click(screen.getByRole("button", { name: "Manage" }));
  const first = await screen.findByTestId("settings-person-card-1");
  const second = screen.getByTestId("settings-person-card-2");
  const grip = second.querySelector('[draggable="true"]')!;
  fireEvent.dragStart(grip, { dataTransfer: { setData() {} } });
  fireEvent.drop(first, { clientY: -1 });
  await waitFor(() => expect(second.nextElementSibling).toBe(first));

  await user.click(screen.getByTestId("settings-back-btn"));
  const popover = within(await openGlobalPersonFilter(user));
  expect(popover.getAllByRole("option").map((option) => option.getAttribute("data-testid"))).toEqual([
    "global-person-option-all",
    "global-person-option-2",
    "global-person-option-1",
  ]);
});

it("closes the popover with Escape and purges the person filter on lock", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({ unlocked: true, today });
  render(<App client={backend.client} />);
  await openGlobalPersonFilter(user);
  expect(screen.getByTestId("global-person-option-all")).toHaveFocus();
  await user.keyboard("{ArrowDown}{Enter}");
  expect(trigger()).toHaveAccessibleName("qa-verify-adult-1");
  await openGlobalPersonFilter(user);
  await user.keyboard("{Escape}");
  expect(trigger()).toHaveFocus();
  expect(screen.queryByRole("listbox", { name: "Global person filter" })).toBeNull();

  await openGlobalPersonFilter(user);
  await user.tab();
  expect(screen.getByRole("button", { name: "Manage" })).toHaveFocus();
  await user.tab();
  expect(screen.queryByRole("listbox", { name: "Global person filter" })).toBeNull();

  await openGlobalPersonFilter(user);
  fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
  expect(await screen.findByTestId("lock-privacy-curtain")).toBeInTheDocument();
  expect(screen.queryByTestId("global-person-filter")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Enter passphrase to unlock" }));
  await user.type(await screen.findByLabelText("Passphrase"), "qa-verify-passphrase");
  await user.click(screen.getByRole("button", { name: "Unlock book" }));
  await screen.findByTestId("global-person-filter-trigger");
  expect(trigger()).toHaveAccessibleName("Everyone");
  expect(trigger()).toHaveAttribute("aria-expanded", "false");
});

it("ignores and restores a Contributions owner through both context menus", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({ unlocked: true, today });
  await backend.client.upsertContributionLimit({
    person_id: 1, subtype_id: 2, tax_year: 2026, limit_amount_minor: "50000",
  });
  render(<App client={backend.client} />);
  await goTo(user, /^Contributions/i);
  await selectGlobalPerson(user, 1);
  await openGlobalPersonFilter(user);
  fireEvent.contextMenu(screen.getByTestId("global-person-option-1"));
  await user.click(await screen.findByRole("menuitem", { name: "Ignore qa-verify-adult-1" }));
  expect(trigger()).toHaveAccessibleName("Everyone");
  expect(screen.getByTestId("contrib-ignored-people-toggle")).toHaveTextContent("1 ignored");
  await waitFor(() => expect(backend.getSettings().contributions_ignored_person_ids).toEqual([1]));

  await goTo(user, /^Loyalty programs/i);
  await selectGlobalPerson(user, 1);
  await goTo(user, /^Contributions/i);
  expect(trigger()).toHaveAccessibleName("Everyone");
  await openGlobalPersonFilter(user);
  expect(screen.queryByTestId("global-person-option-1")).toBeNull();
  fireEvent.contextMenu(screen.getByTestId("global-person-ignored-1"));
  await user.click(await screen.findByRole("menuitem", { name: "Stop ignoring qa-verify-adult-1" }));
  expect(screen.queryByTestId("contrib-ignored-people-toggle")).toBeNull();
  await waitFor(() => expect(backend.getSettings().contributions_ignored_person_ids).toEqual([]));

  fireEvent.contextMenu(await screen.findByTestId("ctr-room-1-2"));
  expect(await screen.findByRole("menuitem", { name: "Edit limit" })).toBeInTheDocument();
  await user.click(screen.getByRole("menuitem", { name: "Ignore qa-verify-adult-1" }));
  await openGlobalPersonFilter(user);
  await user.click(screen.getByRole("button", { name: "Stop ignoring all" }));
  expect(await screen.findByTestId("ctr-room-1-2")).toBeInTheDocument();
  expect(screen.queryByTestId("contrib-ignored-people-toggle")).toBeNull();
});

it("saves independent Ignore lists, keeps jointly owned rows, and restores people after reload", async () => {
  const user = userEvent.setup();
  const backend = createMockBackend({
    unlocked: true,
    today,
    accounts: [
      makeQaRow({ id: 1, kind: "credit_card", name: "qa-verify-hidden-card", owner_ids: [1], balance_minor: "2500" }),
      makeQaRow({ id: 2, kind: "credit_card", name: "qa-verify-shared-card", owner_ids: [1, 2], balance_minor: "1000" }),
      makeQaRow({ id: 3, kind: "checking", name: "qa-verify-first-bank", owner_ids: [1], balance_minor: "10000" }),
      makeQaRow({ id: 4, kind: "checking", name: "qa-verify-second-bank", owner_ids: [2], balance_minor: "20000" }),
    ],
  });
  const first = render(<App client={backend.client} />);
  await goTo(user, /^Credit cards/i);
  expect(await screen.findByTestId("card-row-1")).toBeInTheDocument();
  await openGlobalPersonFilter(user);
  fireEvent.contextMenu(screen.getByTestId("global-person-option-1"));
  await user.click(await screen.findByRole("menuitem", { name: "Ignore qa-verify-adult-1" }));
  expect(screen.queryByTestId("card-row-1")).toBeNull();
  expect(screen.getByTestId("card-row-2")).toBeInTheDocument();
  await openGlobalPersonFilter(user);
  expect(screen.getByTestId("person-chip-count-all")).toHaveTextContent("1");
  expect(screen.getByTestId("global-person-ignored-1")).toBeInTheDocument();
  await user.keyboard("{Escape}");

  await goTo(user, /^Bank accounts/i);
  expect(await screen.findByTestId("cash-row-3")).toBeInTheDocument();
  await openGlobalPersonFilter(user);
  fireEvent.keyDown(screen.getByTestId("global-person-option-2"), { key: "F10", shiftKey: true });
  await user.click(await screen.findByRole("menuitem", { name: "Ignore qa-verify-adult-2" }));
  expect(screen.queryByTestId("cash-row-4")).toBeNull();
  expect(screen.getByTestId("cash-row-3")).toBeInTheDocument();
  await waitFor(() => expect(backend.getSettings().ignored_person_ids_by_screen)
    .toEqual({ "credit-cards": [1], "bank-accounts": [2] }));

  first.unmount();
  render(<App client={backend.client} />);
  await goTo(user, /^Credit cards/i);
  expect(await screen.findByTestId("card-row-2")).toBeInTheDocument();
  expect(screen.queryByTestId("card-row-1")).toBeNull();
  await openGlobalPersonFilter(user);
  await user.click(screen.getByRole("button", { name: "Stop ignoring qa-verify-adult-1" }));
  expect(await screen.findByTestId("card-row-1")).toBeInTheDocument();
  await goTo(user, /^Bank accounts/i);
  expect(screen.queryByTestId("cash-row-4")).toBeNull();
  expect(screen.getByTestId("cash-row-3")).toBeInTheDocument();
});
