// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { BudgetScreen } from "@/components/BudgetScreen";
import { EducationCoursesSection } from "@/components/EducationCoursesSection";
import { EducationScreen } from "@/components/EducationScreen";
import { IdentityScoresScreen } from "@/components/IdentityScoresScreen";
import { InsuranceVehiclesScreen } from "@/components/InsuranceVehiclesScreen";
import { LoansPropertyScreen } from "@/components/LoansPropertyScreen";
import { RetirementEducationScreen } from "@/components/RetirementEducationScreen";
import { TaxScreen } from "@/components/TaxScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  EducationOverviewDto,
  LoansViewDto,
  PropertiesViewDto,
  TaxYearDto,
  VehicleRowDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function Shell({ children }: { children: ReactNode }) {
  return (
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ContextMenuProvider>{children}</ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

const EMPTY_PROPERTIES: PropertiesViewDto = {
  rows: [],
  footer: {
    visible_value_total_minor: "0",
    visible_linked_loan_total_minor: "0",
    visible_equity_total_minor: "0",
    household_value_total_minor: "0",
    visible_excluded_count: 0,
    household_excluded_count: 0,
  },
  snapshot: null,
};

const EMPTY_LOANS: LoansViewDto = {
  rows: [],
  footer: {
    visible_total_minor: "0",
    household_total_minor: "0",
    visible_excluded_count: 0,
    household_excluded_count: 0,
    credit_limit_total_minor: "0",
    pending_total_minor: "0",
    annual_fee_total_minor: "0",
  },
  snapshot: null,
};

describe("stored secrets reload when an editor opens again", () => {
  it("reloads a vehicle VIN after save and reopen", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const created = await backend.client.createVehicle({
      nickname: "qa-verify-sedan",
      owner_person_id: 1,
      vin: "1HGCM82633A004352",
    });
    const people = await backend.client.listPeople();

    function LiveVehicles() {
      const [vehicles, setVehicles] = useState<VehicleRowDto[]>([created]);
      return (
        <LoansPropertyScreen
          client={backend.client}
          loansView={EMPTY_LOANS}
          propertiesView={EMPTY_PROPERTIES}
          vehicles={vehicles}
          people={people}
          today="2026-11-26"
          lockEpoch={1}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {
            setVehicles(await backend.client.listVehicles());
          }}
          onLockedError={() => {}}
          onSelectRow={() => {}}
        />
      );
    }

    render(
      <Shell>
        <LiveVehicles />
      </Shell>,
    );

    await user.click(screen.getByTestId("lp-tab-vehicles"));
    await user.click(within(screen.getByTestId(`vehicle-row-${created.id}`)).getByRole("button", { name: "Edit" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Set or update VIN")).toHaveValue("1HGCM82633A004352");
    });

    await user.click(within(screen.getByTestId("vehicle-form-panel")).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByLabelText("Set or update VIN")).not.toBeInTheDocument();
    });

    await user.click(within(screen.getByTestId(`vehicle-row-${created.id}`)).getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update VIN")).toHaveValue("1HGCM82633A004352");
    });
  });

  it("reloads a tax payment confirmation number and EFT number", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const year = await backend.client.createTaxYear({ year: 2026 });
    const payment = await backend.client.addTaxPayment({
      tax_year_id: year.id,
      paid_on: "2026-04-15",
      amount_minor: "250000",
      confirmation_number: "CONF-88421",
      eft_number: "EFT-55219",
    });
    const people = await backend.client.listPeople();
    const initialYears = await backend.client.listTaxYears();

    function LiveTax() {
      const [taxYears, setTaxYears] = useState<TaxYearDto[]>(initialYears);
      return (
        <TaxScreen
          client={backend.client}
          taxYears={taxYears}
          pinnedLinks={[]}
          people={people}
          accounts={[]}
          today="2026-11-26"
          lockEpoch={1}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {
            setTaxYears(await backend.client.listTaxYears());
          }}
          onLockedError={() => {}}
        />
      );
    }

    render(
      <Shell>
        <LiveTax />
      </Shell>,
    );

    await user.click(screen.getByRole("tab", { name: /Payments/ }));
    await user.click(within(screen.getByTestId(`tax-pay-row-${payment.id}`)).getByRole("button", { name: "Edit" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Set or update confirmation number")).toHaveValue("CONF-88421");
      expect(screen.getByLabelText("Set or update EFT number")).toHaveValue("EFT-55219");
    });

    await user.click(within(screen.getByTestId("tax-pay-form")).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update confirmation number")).toHaveValue("");
    });

    await user.click(within(screen.getByTestId(`tax-pay-row-${payment.id}`)).getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update confirmation number")).toHaveValue("CONF-88421");
      expect(screen.getByLabelText("Set or update EFT number")).toHaveValue("EFT-55219");
    });
  });

  it("reloads an education portal password", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const profile = await backend.client.createEducationProfile({
      person_id: 1,
      school_name: "qa-verify-academy",
      portal_password: "portal-secret-88",
    });
    const people = await backend.client.listPeople();
    const initial = await backend.client.getEducationOverview();

    function LiveSchool() {
      const [overview, setOverview] = useState<EducationOverviewDto>(initial);
      return (
        <EducationCoursesSection
          client={backend.client}
          overview={overview}
          people={people}
          accounts={[]}
          today="2026-11-26"
          lockEpoch={1}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {
            setOverview(await backend.client.getEducationOverview());
          }}
          onLockedError={() => {}}
          onBanner={() => {}}
        />
      );
    }

    render(
      <Shell>
        <LiveSchool />
      </Shell>,
    );

    await user.click(within(screen.getByTestId(`edu-profile-row-${profile.id}`)).getByRole("button", { name: "Edit profile" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update portal password")).toHaveValue("portal-secret-88");
    });

    await user.click(screen.getByTestId("edu-profile-submit-btn"));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update portal password")).toHaveValue("");
    });

    await user.click(within(screen.getByTestId(`edu-profile-row-${profile.id}`)).getByRole("button", { name: "Edit profile" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update portal password")).toHaveValue("portal-secret-88");
    });
  });

  it("reloads a policy number that the list left off", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    await backend.client.createPolicy({
      policy_type: "auto",
      carrier_name: "qa-verify-carrier",
      primary_owner_id: 1,
      policy_number: "POL-778899",
    });
    const [policies, people] = await Promise.all([
      backend.client.listPolicies(),
      backend.client.listPeople(),
    ]);
    expect(policies[0]?.has_policy_number).toBe(true);
    expect(policies[0]?.policy_number ?? "").toBe("");

    render(
      <Shell>
        <InsuranceVehiclesScreen
          client={backend.client}
          policies={policies}
          people={people}
          accounts={[]}
          properties={[]}
          today="2026-11-26"
          lockEpoch={1}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </Shell>,
    );

    await user.click(within(screen.getByTestId(`policy-row-${policies[0]!.id}`)).getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update policy number")).toHaveValue("POL-778899");
    });
  });

  it("reloads an identity document number that the list left off", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    await backend.client.createIdentityDocument({
      person_id: 1,
      doc_type: "passport",
      document_number: "P12345678",
    });
    const [documents, people] = await Promise.all([
      backend.client.listIdentityDocuments(),
      backend.client.listPeople(),
    ]);
    expect(documents[0]?.has_document_number).toBe(true);
    expect(documents[0]?.document_number ?? "").toBe("");

    render(
      <Shell>
        <IdentityScoresScreen
          client={backend.client}
          documents={documents}
          creditScores={[]}
          latestCreditScores={[]}
          people={people}
          today="2026-11-26"
          lockEpoch={1}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </Shell>,
    );

    await user.click(within(screen.getByTestId(`id-doc-row-${documents[0]!.id}`)).getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update document number")).toHaveValue("P12345678");
    });
  });

  it("reloads a service account number that the list left off", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const service = await backend.client.createService({
      name: "qa-verify-electric",
      provider_name: "qa-verify-utility",
      account_number: "SVC-445566",
    });
    const [view, people] = await Promise.all([
      backend.client.getBudgetView(2026, 11),
      backend.client.listPeople(),
    ]);
    expect(view.services.find((row) => row.id === service.id)?.account_number ?? "").toBe("");

    render(
      <Shell>
        <BudgetScreen
          client={backend.client}
          view={view}
          year={2026}
          month={11}
          onChangeMonth={() => {}}
          people={people}
          accounts={[]}
          properties={[]}
          policies={[]}
          today="2026-11-26"
          lockEpoch={1}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </Shell>,
    );

    await user.click(within(screen.getByTestId(`budget-svc-row-${service.id}`)).getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Set or update account number")).toHaveValue("SVC-445566");
    });
  });

  it("reloads a retirement account number that the list left off", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 7,
          kind: "retirement",
          name: "qa-verify-401k",
          bucket: "retirement",
          balance_minor: "100000",
          converted_balance_minor: "100000",
        }),
      ],
      secrets: { "retirement_education_detail:7:account_number": "RET-100200" },
    });
    const [view, people] = await Promise.all([
      backend.client.listRetirementAndEducation(),
      backend.client.listPeople(),
    ]);
    expect(view.rows[0]?.has_account_number).toBe(true);
    expect(view.rows[0]?.account_number ?? "").toBe("");

    render(
      <Shell>
        <RetirementEducationScreen
          client={backend.client}
          view={view}
          people={people}
          subtypes={[]}
          today="2026-11-26"
          lockEpoch={1}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
          onSelectRow={() => {}}
        />
      </Shell>,
    );

    await user.click(within(screen.getByTestId("ret-row-7")).getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("qa-verify-401k Set or update account number")).toHaveValue("RET-100200");
    });
  });

  it("reloads an education account number that the list left off", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 8,
          kind: "education",
          name: "qa-verify-529",
          bucket: "retirement",
          balance_minor: "100000",
          converted_balance_minor: "100000",
        }),
      ],
      secrets: { "retirement_education_detail:8:account_number": "EDU-300400" },
    });
    const [view, people] = await Promise.all([
      backend.client.listRetirementAndEducation(),
      backend.client.listPeople(),
    ]);

    render(
      <Shell>
        <EducationScreen
          client={backend.client}
          view={view}
          people={people}
          today="2026-11-26"
          lockEpoch={1}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
          onSelectRow={() => {}}
        />
      </Shell>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("qa-verify-529 Set or update account number")).toHaveValue("EDU-300400");
    });
  });
});
