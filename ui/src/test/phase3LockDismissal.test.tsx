// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { AgendaScreen } from "@/components/AgendaScreen";
import { BudgetScreen } from "@/components/BudgetScreen";
import { CardsCashExtrasScreen } from "@/components/CardsCashExtrasScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { LoansPropertyScreen } from "@/components/LoansPropertyScreen";
import { RetirementEducationScreen } from "@/components/RetirementEducationScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

it("purges Phase 3 drafts, the subtypes dialog, and the reminder info on a lock epoch change", async () => {
  const user = userEvent.setup();
  const accounts = [
    makeQaRow({ id: 1, kind: "credit_card", name: "qa-verify-card" }),
    makeQaRow({ id: 2, kind: "retirement", name: "qa-verify-retirement" }),
  ];
  const today = "2026-11-26";
  const { client } = createMockBackend({ unlocked: true, today, accounts });
  await client.createProperty({ nickname: "qa-verify-home", primary_owner_id: 1, kind: "primary_residence" });
  await client.createVehicle({ nickname: "qa-verify-vehicle", owner_person_id: 1 });
  await client.setStatedAnnualAfterTaxIncome({ amount_minor: "8000000", expected_version: 1 });

  const [people, cardsView, cashView, retirement, loansView, propertiesView, vehicles, budget, agenda] =
    await Promise.all([
      client.listPeople(),
      client.listCards(),
      client.listCashAccounts(),
      client.listRetirementAndEducation(),
      client.listLoans(),
      client.listProperties(),
      client.listVehicles(),
      client.getBudgetView(2026, 11),
      client.getAgenda(),
    ]);

  const common = {
    client,
    people,
    reportingCurrency: "USD",
    reportingScale: 2,
    onDataUpdated: async () => {},
    onLockedError: () => {},
  };
  const renderScreens = (lockEpoch: number) => (
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ContextMenuProvider>
          <CardsCashExtrasScreen
            {...common}
            mode="cards"
            cardsView={cardsView}
            cashView={cashView}
            allAccounts={accounts}
            today={today}
            lockEpoch={lockEpoch}
            onSelectRow={() => {}}
          />
          <RetirementEducationScreen
            {...common}
            view={retirement}
            subtypes={[]}
            today={today}
            lockEpoch={lockEpoch}
            onSelectRow={() => {}}
          />
          <LoansPropertyScreen
            {...common}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            today={today}
            lockEpoch={lockEpoch}
            onSelectRow={() => {}}
          />
          <BudgetScreen
            {...common}
            view={budget}
            year={2026}
            month={11}
            onChangeMonth={() => {}}
            today={today}
            lockEpoch={lockEpoch}
            accounts={accounts}
            properties={propertiesView.rows}
            policies={[]}
            maskAmounts
          />
          <AgendaScreen
            {...common}
            view={agenda}
            lockEpoch={lockEpoch}
            lastNotificationSync={null}
            onNotificationSynced={() => {}}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );

  const { rerender } = render(renderScreens(1));
  const card = within(screen.getByTestId("card-row-1"));
  const ret = within(screen.getByTestId("ret-row-2"));
  const property = within(screen.getByTestId("property-row-1"));
  const stated = within(screen.getByTestId("budget-stated-income"));
  const info = screen.getByRole("button", { name: "About reminder exclusions" });
  const manage = screen.getByRole("button", { name: "Manage subtypes" });

  expect(stated.getByText("$80,000.00")).toHaveClass("amount-masked");
  await user.click(card.getByRole("button", { name: "Edit notes" }));
  await user.type(card.getByRole("textbox", { name: /Account notes/i }), "qa-verify-unsaved-note");
  await user.click(ret.getByRole("button", { name: "Edit" }));
  await user.type(ret.getByLabelText(/Set or update account number/i), "qa-verify-unsaved-secret");
  await user.click(property.getByRole("button", { name: "Update value" }));
  await user.type(property.getByRole("textbox", { name: /Property value/i }), "999");
  await user.click(stated.getByRole("button", { name: "Edit stated annual after-tax income" }));
  await user.type(stated.getByRole("textbox"), "999");
  await user.click(info);
  expect(info).toHaveAttribute("aria-expanded", "true");

  rerender(renderScreens(2));

  expect(card.queryByRole("textbox", { name: /Account notes/i })).not.toBeInTheDocument();
  expect(ret.queryByLabelText(/Set or update account number/i)).not.toBeInTheDocument();
  expect(property.queryByRole("textbox", { name: /Property value/i })).not.toBeInTheDocument();
  expect(stated.queryByRole("textbox")).not.toBeInTheDocument();
  expect(stated.getByText("$80,000.00")).toHaveClass("amount-masked");
  expect(info).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByTestId("ag-exclusion-note")).not.toBeInTheDocument();

  await user.click(ret.getByRole("button", { name: "Edit" }));
  expect(ret.getByLabelText(/Set or update account number/i)).toHaveValue("");
  await user.keyboard("{Escape}");
  await user.click(within(screen.getByTestId("assets-property-screen")).getByRole("tab", { name: /Vehicles/i }));
  const vehicle = within(screen.getByTestId("vehicle-row-1"));
  await user.click(vehicle.getByRole("button", { name: "Update value" }));
  await user.click(manage);
  const dialog = screen.getByRole("dialog", { name: "Custom subtypes" });
  await user.type(within(dialog).getByLabelText("Subtype label"), "qa-verify-unsaved-subtype");

  rerender(renderScreens(3));

  expect(vehicle.queryByRole("textbox", { name: /Vehicle value/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Custom subtypes" })).not.toBeInTheDocument();
  await user.click(manage);
  expect(screen.getByLabelText("Subtype label")).toHaveValue("");
});
