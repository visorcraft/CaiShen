// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import type { PersonDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-alice",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-bob",
    kind: "adult",
    color: "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-entity-1",
    preferred_name: "qa-verify-trust",
    kind: "entity",
    color: "#8B5CF6",
    relationship: "trust",
    archived: false,
  },
];

async function setupHouseholdBackend() {
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-26",
    people: QA_PEOPLE,
    accounts: [
      // Credit Card 1: Alice only ($1,000 debt / $10,000 limit)
      makeQaRow({
        id: 1,
        name: "qa-verify-alice-visa",
        kind: "credit_card",
        bucket: "liability",
        balance_minor: "100000",
        converted_balance_minor: "100000",
        credit_limit_minor: "1000000",
        owner_ids: [1],
        owner_names: ["qa-verify-alice"],
        primary_owner_color: "#2D7FF9",
        is_joint: false,
      }),
      // Credit Card 2: Joint Alice + Bob ($2,000 debt / $10,000 limit)
      makeQaRow({
        id: 2,
        name: "qa-verify-joint-mc",
        kind: "credit_card",
        bucket: "liability",
        balance_minor: "200000",
        converted_balance_minor: "200000",
        credit_limit_minor: "1000000",
        owner_ids: [1, 2],
        owner_names: ["qa-verify-alice", "qa-verify-bob"],
        primary_owner_color: "#2D7FF9",
        is_joint: true,
      }),
      // Credit Card 3: Bob only ($500 debt / $5,000 limit)
      makeQaRow({
        id: 3,
        name: "qa-verify-bob-amex",
        kind: "credit_card",
        bucket: "liability",
        balance_minor: "50000",
        converted_balance_minor: "50000",
        credit_limit_minor: "500000",
        owner_ids: [2],
        owner_names: ["qa-verify-bob"],
        primary_owner_color: "#00A878",
        is_joint: false,
      }),
      // Bank Account 10: Alice Checking ($4,000)
      makeQaRow({
        id: 10,
        name: "qa-verify-alice-checking",
        kind: "checking",
        bucket: "cash",
        balance_minor: "400000",
        converted_balance_minor: "400000",
        owner_ids: [1],
        owner_names: ["qa-verify-alice"],
        primary_owner_color: "#2D7FF9",
        is_joint: false,
      }),
      // Bank Account 11: Joint Savings ($10,000)
      makeQaRow({
        id: 11,
        name: "qa-verify-joint-savings",
        kind: "savings",
        bucket: "cash",
        balance_minor: "1000000",
        converted_balance_minor: "1000000",
        owner_ids: [1, 2],
        owner_names: ["qa-verify-alice", "qa-verify-bob"],
        primary_owner_color: "#2D7FF9",
        is_joint: true,
      }),
      // Bank Account 12: Bob Checking ($1,500)
      makeQaRow({
        id: 12,
        name: "qa-verify-bob-checking",
        kind: "checking",
        bucket: "cash",
        balance_minor: "150000",
        converted_balance_minor: "150000",
        owner_ids: [2],
        owner_names: ["qa-verify-bob"],
        primary_owner_color: "#00A878",
        is_joint: false,
      }),
    ],
  });

  await backend.client.createSignupBonus({
    account_id: 1,
    title: "qa-verify-alice-sub",
    status: "active",
    started_on: "2026-10-01",
    window_days: 90,
    reward_kind: "points",
    reward_points: "60000",
    reward_unit: "points",
    requirements: [],
  });

  await backend.client.createSignupBonus({
    account_id: 3,
    title: "qa-verify-bob-sub",
    status: "active",
    started_on: "2026-10-15",
    window_days: 90,
    reward_kind: "cash",
    reward_cash_minor: "20000",
    reward_currency: "USD",
    requirements: [],
  });

  return backend;
}

describe("PersonFilterBar chips on Credit Cards & Bank Accounts screens", () => {
  it("filters Credit Cards in both Boxes and Spreadsheet views, matches joint accounts, and updates KPI strip", async () => {
    const user = userEvent.setup();
    const backend = await setupHouseholdBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    const filterBar = screen.getByTestId("cards-person-filter");
    expect(within(filterBar).getByRole("button", { name: "Everyone" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Everyone: all 3 cards -> $3,500.00 debt, $25,000.00 limit, 2 active SUBs
    expect(screen.getByTestId("card-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$3,500.00");
    expect(screen.getByTestId("cards-kpi-limit-value")).toHaveTextContent("$25,000.00");
    expect(screen.getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("2");

    // Select Alice: matches Card 1 (Alice) + Card 2 (Joint Alice+Bob) -> $3,000.00 debt, $20,000.00 limit, 1 active SUB
    await user.click(within(filterBar).getByRole("button", { name: "qa-verify-alice" }));
    expect(screen.getByTestId("card-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("card-row-3")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$3,000.00");
    expect(screen.getByTestId("cards-kpi-limit-value")).toHaveTextContent("$20,000.00");
    expect(screen.getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("1");

    // Switch to Spreadsheet view while Alice is selected: only Alice + Joint rows appear
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    const sheet = await screen.findByTestId("credit-cards-spreadsheet");
    expect(within(sheet).getByText("qa-verify-alice-visa")).toBeInTheDocument();
    expect(within(sheet).getByText("qa-verify-joint-mc")).toBeInTheDocument();
    expect(within(sheet).queryByText("qa-verify-bob-amex")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$3,000.00");

    // Switch to Bob while in Spreadsheet view: matches Card 2 (Joint) + Card 3 (Bob) -> $2,500.00 debt, 1 active SUB
    await user.click(within(filterBar).getByRole("button", { name: "qa-verify-bob" }));
    expect(within(sheet).queryByText("qa-verify-alice-visa")).not.toBeInTheDocument();
    expect(within(sheet).getByText("qa-verify-joint-mc")).toBeInTheDocument();
    expect(within(sheet).getByText("qa-verify-bob-amex")).toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$2,500.00");
    expect(screen.getByTestId("cards-kpi-active-subs-value")).toHaveTextContent("1");
  });

  it("filters Bank Accounts in both Boxes and Spreadsheet views, matches joint accounts, and updates KPI strip", async () => {
    const user = userEvent.setup();
    const backend = await setupHouseholdBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    const filterBar = screen.getByTestId("cash-person-filter");
    expect(within(filterBar).getByRole("button", { name: "Everyone" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Everyone: all 3 bank accounts -> $15,500.00 total cash
    expect(screen.getByTestId("cash-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("cash-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("cash-row-12")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$15,500.00");

    // Select Bob: matches Bank 11 (Joint $10,000) + Bank 12 (Bob $1,500) -> $11,500.00 total cash
    await user.click(within(filterBar).getByRole("button", { name: "qa-verify-bob" }));
    expect(screen.queryByTestId("cash-row-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("cash-row-12")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$11,500.00");
    expect(screen.getByTestId("bank-kpi-checking-value")).toHaveTextContent("$1,500.00");
    expect(screen.getByTestId("bank-kpi-savings-value")).toHaveTextContent("$10,000.00");

    // Switch to Spreadsheet view while Bob is selected: only Joint + Bob rows appear
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    const sheet = await screen.findByTestId("bank-accounts-spreadsheet");
    expect(within(sheet).queryByText("qa-verify-alice-checking")).not.toBeInTheDocument();
    expect(within(sheet).getByText("qa-verify-joint-savings")).toBeInTheDocument();
    expect(within(sheet).getByText("qa-verify-bob-checking")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$11,500.00");
  });

  it("shows empty-filter state with Show everyone button when a person has 0 matching accounts and restores all on click", async () => {
    const user = userEvent.setup();
    const backend = await setupHouseholdBackend();
    render(<App client={backend.client} />);

    // 1. Credit Cards screen
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    const cardsFilter = screen.getByTestId("cards-person-filter");
    await user.click(within(cardsFilter).getByRole("button", { name: "qa-verify-trust" }));

    expect(screen.getByTestId("cards-cash-person-empty")).toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("-");
    const clearCardsBtn = screen.getByTestId("cards-cash-clear-person-filter");
    expect(clearCardsBtn).toHaveTextContent("Show everyone");

    await user.click(clearCardsBtn);
    expect(screen.queryByTestId("cards-cash-person-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("card-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("cards-kpi-debt-value")).toHaveTextContent("$3,500.00");

    // 2. Bank Accounts screen (in Spreadsheet mode too)
    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    await screen.findByTestId("bank-accounts-spreadsheet");

    const cashFilter = screen.getByTestId("cash-person-filter");
    await user.click(within(cashFilter).getByRole("button", { name: "qa-verify-trust" }));

    expect(screen.getByTestId("cards-cash-person-empty")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("-");
    await user.click(screen.getByTestId("cards-cash-clear-person-filter"));

    expect(screen.queryByTestId("cards-cash-person-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-accounts-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-total-value")).toHaveTextContent("$15,500.00");
  });
});
