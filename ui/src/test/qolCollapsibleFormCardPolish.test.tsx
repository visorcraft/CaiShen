// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BudgetScreen } from "@/components/BudgetScreen";
import { CollapsibleFormCard } from "@/components/CollapsibleFormCard";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import { IdentityScoresScreen } from "@/components/IdentityScoresScreen";
import { LoyaltyScreen } from "@/components/LoyaltyScreen";
import { TaxScreen } from "@/components/TaxScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  BudgetLineDto,
  BudgetViewDto,
  ContributionEntryDto,
  ContributionLimitDto,
  ContributionsOverviewDto,
  CreditScoreDto,
  IdentityDocumentDto,
  IncomeLineDto,
  LoyaltyProgramDto,
  PersonDto,
  TaxPaymentDto,
  TaxYearDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const QA_PERSON: PersonDto = {
  id: 1,
  legal_name: "qa-verify-adult-1",
  preferred_name: "qa-verify-adult-1",
  kind: "adult",
  color: "#2563eb",
  relationship: null,
  archived: false,
};

const QA_SUBTYPES: AccountSubtypeDto[] = [
  { id: 101, account_kind: "retirement", code: "roth_ira", label: "Roth IRA", seeded: true },
];

const QA_ACCOUNTS: AccountRowDto[] = [
  makeQaRow({
    id: 10,
    name: "qa-verify-checking",
    kind: "checking",
    bucket: "cash",
    balance_minor: "500000",
    converted_balance_minor: "500000",
    owner_ids: [1],
    owner_names: ["qa-verify-adult-1"],
  }),
  makeQaRow({
    id: 11,
    name: "qa-verify-roth-ira",
    kind: "retirement",
    subtype: "roth_ira",
    bucket: "retirement",
    balance_minor: "1500000",
    converted_balance_minor: "1500000",
    owner_ids: [1],
    owner_names: ["qa-verify-adult-1"],
  }),
];

function makeTaxPayment(overrides: Partial<TaxPaymentDto> = {}): TaxPaymentDto {
  return {
    id: 1,
    tax_year_id: 2026,
    installment_id: null,
    installment_label: null,
    paid_on: "2026-04-10",
    amount_minor: "150000",
    processor_fee_minor: "0",
    net_minor: "150000",
    total_charged_minor: "150000",
    method_account_id: 10,
    method_account_name: "qa-verify-checking",
    processor_name: "IRS Direct Pay",
    site_url: null,
    has_confirmation_number: false,
    has_eft_number: false,
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeTaxYear(payments: TaxPaymentDto[]): TaxYearDto {
  return {
    id: 2026,
    year: 2026,
    person_id: null,
    person_name: null,
    label: "Federal",
    notes: null,
    version: 1,
    known_due_minor: "400000",
    total_due_minor: "400000",
    has_unknown_installments: false,
    total_gross_paid_minor: payments.length > 0 ? "150000" : "0",
    total_fees_minor: "0",
    total_net_paid_minor: payments.length > 0 ? "150000" : "0",
    remaining_due_minor: payments.length > 0 ? "250000" : "400000",
    year_credit_minor: "0",
    months_left: 5,
    installments: [],
    payments,
    pinned_links: [],
  };
}

function makeLimit(overrides: Partial<ContributionLimitDto> = {}): ContributionLimitDto {
  return {
    id: 1,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    subtype_id: 101,
    account_kind: "retirement",
    subtype_code: "roth_ira",
    subtype_label: "Roth IRA",
    tax_year: 2026,
    limit_amount_minor: "700000",
    note: null,
    seeded: false,
    version: 1,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<ContributionEntryDto> = {}): ContributionEntryDto {
  return {
    id: 1,
    account_id: 11,
    account_name: "qa-verify-roth-ira",
    account_kind: "retirement",
    subtype_id: 101,
    subtype_label: "Roth IRA",
    primary_owner_id: 1,
    primary_owner_name: "qa-verify-adult-1",
    contributed_on: "2026-03-15",
    tax_year: 2026,
    amount_minor: "200000",
    source: "employee",
    notes: null,
    over_limit: false,
    shared_remaining_room_minor: "500000",
    version: 1,
    ...overrides,
  };
}

function makeOverview(
  limits: ContributionLimitDto[],
  entries: ContributionEntryDto[],
): ContributionsOverviewDto {
  return {
    tax_year: 2026,
    starter_notice_visible: false,
    rooms: [],
    limits,
    entries,
  };
}

function PolishCardHarness({
  initialExpanded = false,
  badgeText,
  subtitle,
  showEscapeHint = true,
  lockEpoch = 0,
  onExternalChange,
}: {
  initialExpanded?: boolean;
  badgeText?: string;
  subtitle?: string;
  showEscapeHint?: boolean;
  lockEpoch?: number;
  onExternalChange?: (next: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(initialExpanded);
  return (
    <CollapsibleFormCard
      title="Record item"
      toggleLabel={expanded ? "Hide form" : "Add item"}
      badgeText={badgeText}
      subtitle={subtitle}
      showEscapeHint={showEscapeHint}
      expanded={expanded}
      onExpandedChange={(next) => {
        setExpanded(next);
        onExternalChange?.(next);
      }}
      testId="polish-card"
      toggleTestId="polish-toggle"
      lockEpoch={lockEpoch}
      autoFocusFirstInput={true}
    >
      <form>
        <input aria-label="Sample input" type="text" />
      </form>
    </CollapsibleFormCard>
  );
}

function FocusRequestCard({
  expanded,
  focusRequestKey = 0,
  lockEpoch = 0,
  badgeText,
}: {
  expanded: boolean;
  focusRequestKey?: number;
  lockEpoch?: number;
  badgeText?: string;
}) {
  const [open, setOpen] = useState(expanded);
  const [seenExpanded, setSeenExpanded] = useState(expanded);
  if (expanded !== seenExpanded) {
    setSeenExpanded(expanded);
    setOpen(expanded);
  }
  return (
    <>
      <button type="button" data-testid="outside-control">
        Outside control
      </button>
      <CollapsibleFormCard
        title="Record item"
        toggleLabel={open ? "Hide form" : "Add item"}
        badgeText={badgeText}
        expanded={open}
        onExpandedChange={setOpen}
        testId="focus-card"
        toggleTestId="focus-toggle"
        lockEpoch={lockEpoch}
        autoFocusFirstInput={true}
        focusRequestKey={focusRequestKey}
      >
        <form>
          <input aria-label="Disabled control" type="text" disabled />
          <input aria-label="First enabled" type="text" />
          <input aria-label="Second enabled" type="text" />
        </form>
      </CollapsibleFormCard>
    </>
  );
}

function withProviders(ui: ReactElement, locale = "en") {
  return (
    <I18nProvider initialLocale={locale}>
      <ToastProvider>
        <ContextMenuProvider>{ui}</ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

function editButton(rowTestId: string) {
  return within(screen.getByTestId(rowTestId)).getByRole("button", { name: "Edit" });
}

function makeDoc(overrides: Partial<IdentityDocumentDto> & { id: number }): IdentityDocumentDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "passport",
    issuing_region: "US",
    has_document_number: false,
    last4: "4321",
    license_class: null,
    endorsements: null,
    restrictions: null,
    issued_on: "2020-01-01",
    expires_on: "2028-01-01",
    days_until_expiry: null,
    name_on_document: "qa-verify-adult-1",
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeScore(overrides: Partial<CreditScoreDto> & { id: number }): CreditScoreDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    bureau: "Experian",
    score: 740,
    recorded_on: "2026-06-01",
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeProgram(
  overrides: Partial<LoyaltyProgramDto> & { id: number; name: string },
): LoyaltyProgramDto {
  return {
    kind: "card_program",
    unit: "points",
    balance: "50000",
    balance_as_of: "2026-11-26",
    last_checked: "2026-11-26",
    staleness: "fresh",
    expiration_policy: null,
    next_expiration_on: null,
    next_expiration_amount: null,
    login_id: null,
    login_username: null,
    login_url: null,
    notes: null,
    version: 1,
    owner_ids: [1],
    owners: [
      {
        person_id: 1,
        preferred_name: "qa-verify-adult-1",
        color: "#2563eb",
        position: 0,
        share_weight: 1,
      },
    ],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

function makeBill(id: number, name: string): BudgetLineDto {
  return {
    id,
    name,
    amount_minor: "150000",
    amount_kind: "fixed",
    cadence: "monthly",
    times_per_year: null,
    monthly_share_minor: "150000",
    effective_monthly_minor: "150000",
    due_rule_kind: "day_of_month",
    due_day: 1,
    due_date: null,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay: false,
    url: null,
    category: "housing",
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
    source_amount_minor: null,
    source_cadence: null,
    source_monthly_minor: null,
    source_differs: false,
    notes: null,
    version: 1,
  };
}

function makeIncome(id: number, name: string): IncomeLineDto {
  return {
    id,
    name,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    amount_minor: "100000",
    cadence: "monthly",
    times_per_year: null,
    included: true,
    monthly_share_minor: "100000",
    effective_monthly_minor: "100000",
    notes: null,
    version: 1,
  };
}

function makeFocusBudgetView(lines: BudgetLineDto[], incomeLines: IncomeLineDto[]): BudgetViewDto {
  return {
    year: 2026,
    month: 11,
    month_start: "2026-11-01",
    month_end: "2026-11-30",
    income_monthly_minor: "200000",
    bills_monthly_minor: "300000",
    after_bills_monthly_minor: "-100000",
    spending_monthly_minor: "300000",
    after_spending_monthly_minor: "-100000",
    annualized_income_minor: "2400000",
    annualized_bills_minor: "3600000",
    annualized_after_bills_minor: "-1200000",
    annualized_spending_minor: "3600000",
    stated_annual_after_tax_income_minor: null,
    budget_settings_version: 1,
    lines,
    employments: [],
    income_lines: incomeLines,
    housing_facts: [],
    services: [],
    contribution_facts: [],
    links: [],
  };
}

describe("CollapsibleFormCard polish (badgeText, subtitle, Esc hint, Escape & lockEpoch)", () => {
  it("renders badgeText and subtitle, shows Esc hint only when expanded and enabled, and restores focus on Escape", async () => {
    const user = userEvent.setup();
    render(
      <PolishCardHarness
        initialExpanded={false}
        badgeText="Editing"
        subtitle="Press Esc anytime to collapse"
        showEscapeHint={true}
      />,
    );

    expect(screen.getByTestId("polish-card-badge")).toHaveTextContent("Editing");
    expect(screen.getByTestId("polish-card-subtitle")).toHaveTextContent(
      "Press Esc anytime to collapse",
    );
    // Collapsed -> Esc hint hidden
    expect(screen.queryByTestId("polish-card-esc-hint")).not.toBeInTheDocument();

    // Expand -> Esc hint appears as <kbd class="collapsible-esc-hint">Esc</kbd>
    const toggle = screen.getByTestId("polish-toggle");
    await user.click(toggle);
    const escHint = screen.getByTestId("polish-card-esc-hint");
    expect(escHint.tagName).toBe("KBD");
    expect(escHint).toHaveClass("collapsible-esc-hint");
    expect(escHint).toHaveTextContent("Esc");
    expect(screen.getByLabelText("Sample input")).toHaveFocus();

    // Escape collapses, hides Esc hint, and restores focus to toggle button
    await user.keyboard("{Escape}");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("polish-card-esc-hint")).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });

  it("omits Esc hint when showEscapeHint={false} and collapses synchronously on lockEpoch change", async () => {
    const onChangeSpy = vi.fn();
    const { rerender } = render(
      <PolishCardHarness
        initialExpanded={true}
        showEscapeHint={false}
        lockEpoch={0}
        onExternalChange={onChangeSpy}
      />,
    );

    expect(screen.queryByTestId("polish-card-esc-hint")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Sample input")).toBeInTheDocument();

    rerender(
      <PolishCardHarness
        initialExpanded={true}
        showEscapeHint={true}
        lockEpoch={1}
        onExternalChange={onChangeSpy}
      />,
    );

    expect(screen.getByTestId("polish-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Sample input")).not.toBeInTheDocument();
    expect(screen.queryByTestId("polish-card-esc-hint")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(onChangeSpy).toHaveBeenCalledWith(false);
    });
  });
});

describe("TaxScreen CollapsibleFormCard integration", () => {
  it("defaults Add Tax Payment form to collapsed when payments exist, expands on click, shows Editing badge on edit, and collapses on Escape and lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const populatedYear = makeTaxYear([makeTaxPayment()]);

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <TaxScreen
              client={backend.client}
              taxYears={[populatedYear]}
              pinnedLinks={[]}
              people={[QA_PERSON]}
              accounts={QA_ACCOUNTS}
              today="2026-11-28"
              lockEpoch={0}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn().mockResolvedValue(undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    const toggle = screen.getByTestId("toggle-tax-pay-form");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("tax-pay-form")).not.toBeInTheDocument();

    // Expand via toggle
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("tax-pay-form")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-form-card-esc-hint")).toHaveTextContent("Esc");

    // Escape collapses and restores focus to toggle
    await user.keyboard("{Escape}");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("tax-pay-form")).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();

    // Clicking Edit on payment row expands form and displays Editing badge
    const payRow = screen.getByTestId("tax-pay-row-1");
    await user.click(within(payRow).getByRole("button", { name: "Edit" }));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("tax-pay-form-card-badge")).toHaveTextContent("Editing");

    // Lock epoch increment collapses synchronously
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <TaxScreen
              client={backend.client}
              taxYears={[populatedYear]}
              pinnedLinks={[]}
              people={[QA_PERSON]}
              accounts={QA_ACCOUNTS}
              today="2026-11-28"
              lockEpoch={1}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn().mockResolvedValue(undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("toggle-tax-pay-form")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("tax-pay-form")).not.toBeInTheDocument();
  });

  it("defaults Add Tax Payment form to expanded when 0 payments exist for the year", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const emptyYear = makeTaxYear([]);

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <TaxScreen
              client={backend.client}
              taxYears={[emptyYear]}
              pinnedLinks={[]}
              people={[QA_PERSON]}
              accounts={QA_ACCOUNTS}
              today="2026-11-28"
              lockEpoch={0}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn().mockResolvedValue(undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    expect(screen.getByTestId("toggle-tax-pay-form")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("tax-pay-form")).toBeInTheDocument();
  });
});

describe("ContributionsScreen CollapsibleFormCard integration", () => {
  it("defaults Limits and Entries forms to collapsed when populated, expands on toggle/edit, and collapses on Escape and lockEpoch", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const overview = makeOverview([makeLimit()], [makeEntry()]);

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={backend.client}
              overview={overview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={[QA_PERSON]}
              accounts={QA_ACCOUNTS}
              subtypes={QA_SUBTYPES}
              today="2026-11-28"
              lockEpoch={0}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn().mockResolvedValue(undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    // 1. Limits tab: collapsed when >= 1 limit exists
    await user.click(screen.getByRole("tab", { name: /^Limits/i }));
    const limitToggle = screen.getByTestId("toggle-ctr-limit-form");
    expect(limitToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("ctr-limit-form")).not.toBeInTheDocument();

    await user.click(limitToggle);
    expect(limitToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("ctr-limit-form")).toBeInTheDocument();
    expect(screen.getByTestId("ctr-limit-form-card-esc-hint")).toHaveTextContent("Esc");

    await user.keyboard("{Escape}");
    expect(limitToggle).toHaveAttribute("aria-expanded", "false");
    expect(limitToggle).toHaveFocus();

    // 2. Entries tab: collapsed when >= 1 entry exists
    await user.click(screen.getByRole("tab", { name: /^Entries/i }));
    const entryToggle = screen.getByTestId("toggle-ctr-entry-form");
    expect(entryToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("ctr-entry-form")).not.toBeInTheDocument();

    // Clicking Edit on entry row expands form with Editing badge
    const entryRow = screen.getByTestId("ctr-entry-row-1");
    await user.click(within(entryRow).getByRole("button", { name: "Edit" }));
    expect(entryToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("ctr-entry-form")).toBeInTheDocument();
    expect(screen.getByTestId("ctr-entry-form-card-badge")).toHaveTextContent("Editing");

    // Lock epoch increment collapses synchronously
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={backend.client}
              overview={overview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={[QA_PERSON]}
              accounts={QA_ACCOUNTS}
              subtypes={QA_SUBTYPES}
              today="2026-11-28"
              lockEpoch={1}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn().mockResolvedValue(undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("toggle-ctr-entry-form")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("ctr-entry-form")).not.toBeInTheDocument();
  });

  it("defaults Limits and Entries forms to expanded when empty", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const emptyOverview = makeOverview([], []);

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={backend.client}
              overview={emptyOverview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={[QA_PERSON]}
              accounts={QA_ACCOUNTS}
              subtypes={QA_SUBTYPES}
              today="2026-11-28"
              lockEpoch={0}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn().mockResolvedValue(undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByRole("tab", { name: /^Limits/i }));
    expect(screen.getByTestId("toggle-ctr-limit-form")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("ctr-limit-form")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^Entries/i }));
    expect(screen.getByTestId("toggle-ctr-entry-form")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("ctr-entry-form")).toBeInTheDocument();
  });
});

describe("CollapsibleFormCard focusRequestKey", () => {
  it("focuses the first enabled control only when focusRequestKey bumps, never on mount, refresh, or lock", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <FocusRequestCard expanded={true} focusRequestKey={0} lockEpoch={0} badgeText="Add" />,
    );

    const first = screen.getByLabelText("First enabled");
    const outside = screen.getByTestId("outside-control");
    expect(first).toBeInTheDocument();
    expect(first).not.toHaveFocus();
    expect(document.activeElement).not.toBe(first);

    outside.focus();
    expect(outside).toHaveFocus();

    rerender(
      <FocusRequestCard expanded={true} focusRequestKey={0} lockEpoch={0} badgeText="Editing" />,
    );
    expect(screen.getByTestId("focus-card-badge")).toHaveTextContent("Editing");
    expect(outside).toHaveFocus();
    expect(screen.getByLabelText("First enabled")).not.toHaveFocus();

    rerender(
      <FocusRequestCard expanded={false} focusRequestKey={0} lockEpoch={0} badgeText="Editing" />,
    );
    expect(screen.getByTestId("focus-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("First enabled")).not.toBeInTheDocument();

    rerender(
      <FocusRequestCard expanded={true} focusRequestKey={1} lockEpoch={0} badgeText="Editing" />,
    );
    expect(screen.getByTestId("focus-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("First enabled")).toHaveFocus();
    expect(screen.getByLabelText("Disabled control")).not.toHaveFocus();

    const second = screen.getByLabelText("Second enabled");
    second.focus();
    expect(second).toHaveFocus();
    rerender(
      <FocusRequestCard
        expanded={true}
        focusRequestKey={1}
        lockEpoch={0}
        badgeText="Editing again"
      />,
    );
    expect(screen.getByLabelText("Second enabled")).toHaveFocus();

    rerender(
      <FocusRequestCard
        expanded={true}
        focusRequestKey={2}
        lockEpoch={0}
        badgeText="Editing again"
      />,
    );
    expect(screen.getByLabelText("First enabled")).toHaveFocus();

    outside.focus();
    expect(outside).toHaveFocus();
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    focusSpy.mockClear();
    try {
      rerender(
        <FocusRequestCard
          expanded={true}
          focusRequestKey={3}
          lockEpoch={1}
          badgeText="Editing again"
        />,
      );
      const focusedFirst = focusSpy.mock.contexts.some(
        (node) =>
          node instanceof HTMLElement && node.getAttribute("aria-label") === "First enabled",
      );
      expect(focusedFirst).toBe(false);
    } finally {
      focusSpy.mockRestore();
    }
    expect(screen.getByTestId("focus-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("First enabled")).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(screen.queryByLabelText("First enabled"));

    await user.click(screen.getByTestId("focus-toggle"));
    expect(screen.getByLabelText("First enabled")).toHaveFocus();
    await user.keyboard("{Escape}");
    const toggle = screen.getByTestId("focus-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("First enabled")).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });
});

describe("TaxScreen row Edit focusRequestKey", () => {
  it("focuses the first payment control on each row Edit and keeps focus across refresh", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const payOne = makeTaxPayment({
      id: 1,
      paid_on: "2026-04-10",
      processor_name: "qa-verify-pay-1",
    });
    const payTwo = makeTaxPayment({
      id: 2,
      paid_on: "2026-06-15",
      amount_minor: "80000",
      net_minor: "80000",
      total_charged_minor: "80000",
      processor_name: "qa-verify-pay-2",
    });
    const populatedYear = makeTaxYear([payOne, payTwo]);
    const screenProps = {
      client: backend.client,
      pinnedLinks: [] as [],
      people: [QA_PERSON],
      accounts: QA_ACCOUNTS,
      today: "2026-11-28",
      lockEpoch: 0,
      reportingCurrency: "USD",
      reportingScale: 2,
      onDataUpdated: vi.fn().mockResolvedValue(undefined),
      onLockedError: vi.fn(),
    };

    const { rerender } = render(
      withProviders(<TaxScreen {...screenProps} taxYears={[populatedYear]} />),
    );

    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    expect(screen.getByTestId("toggle-tax-pay-form")).toHaveAttribute("aria-expanded", "false");

    await user.click(editButton("tax-pay-row-1"));
    expect(screen.getByTestId("toggle-tax-pay-form")).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("tax-pay-inst")).toHaveFocus();

    const notes = document.getElementById("tax-pay-notes");
    expect(notes).not.toBeNull();
    notes!.focus();
    expect(notes).toHaveFocus();

    await user.click(editButton("tax-pay-row-2"));
    expect(screen.getByTestId("toggle-tax-pay-form")).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("tax-pay-inst")).toHaveFocus();
    expect(screen.getByTestId("tax-pay-form-card-badge")).toHaveTextContent("Editing");

    const notesAgain = document.getElementById("tax-pay-notes");
    notesAgain!.focus();
    expect(notesAgain).toHaveFocus();

    const refreshedYear = makeTaxYear([
      { ...payOne, notes: "qa-verify-refresh-note", version: 2 },
      payTwo,
    ]);
    rerender(
      withProviders(<TaxScreen {...screenProps} taxYears={[refreshedYear]} />, "th"),
    );
    expect(screen.getByTestId("tax-pay-form-card-badge")).toHaveTextContent("กำลังแก้ไข");
    expect(document.getElementById("tax-pay-notes")).toBe(notesAgain);
    expect(notesAgain).toHaveFocus();
    expect(document.getElementById("tax-pay-inst")).not.toHaveFocus();
  });
});

describe("IdentityScoresScreen row Edit focusRequestKey", () => {
  it("focuses document and credit-score forms when editing a second row while expanded", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-06-15" });
    const docs = [
      makeDoc({ id: 10, doc_type: "passport" }),
      makeDoc({ id: 11, doc_type: "driver_license", name_on_document: "qa-verify-doc-2" }),
    ];
    const scores = [
      makeScore({ id: 101, bureau: "Experian", score: 740, recorded_on: "2026-01-15" }),
      makeScore({ id: 102, bureau: "Equifax", score: 760, recorded_on: "2026-06-15" }),
    ];

    render(
      withProviders(
        <IdentityScoresScreen
          client={backend.client}
          documents={docs}
          creditScores={scores}
          latestCreditScores={scores}
          people={[QA_PERSON]}
          viewMode="boxes"
          today="2026-06-15"
          lockEpoch={0}
          onDataUpdated={vi.fn().mockResolvedValue(undefined)}
          onLockedError={vi.fn()}
        />,
      ),
    );

    expect(screen.getByTestId("id-doc-form-toggle")).toHaveAttribute("aria-expanded", "false");
    await user.click(editButton("id-doc-row-10"));
    expect(screen.getByTestId("id-doc-form-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("id-doc-person")).toHaveFocus();

    document.getElementById("id-doc-type")!.focus();
    expect(document.getElementById("id-doc-type")).toHaveFocus();
    await user.click(editButton("id-doc-row-11"));
    expect(document.getElementById("id-doc-person")).toHaveFocus();

    await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
    expect(screen.getByTestId("id-score-form-toggle")).toHaveAttribute("aria-expanded", "false");
    await user.click(editButton("id-score-row-101"));
    expect(screen.getByTestId("id-score-form-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("id-sc-person")).toHaveFocus();

    document.getElementById("id-sc-val")!.focus();
    expect(document.getElementById("id-sc-val")).toHaveFocus();
    await user.click(editButton("id-score-row-102"));
    expect(document.getElementById("id-sc-person")).toHaveFocus();
  });
});

describe("BudgetScreen and LoyaltyScreen row Edit focusRequestKey", () => {
  it("focuses budget bill and income forms when editing a second row while expanded", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const view = makeFocusBudgetView(
      [makeBill(1, "qa-verify-rent"), makeBill(2, "qa-verify-power")],
      [makeIncome(1, "qa-verify-side-1"), makeIncome(2, "qa-verify-side-2")],
    );

    render(
      withProviders(
        <BudgetScreen
          client={backend.client}
          view={view}
          year={2026}
          month={11}
          onChangeMonth={vi.fn()}
          people={[QA_PERSON]}
          accounts={[]}
          properties={[]}
          policies={[]}
          viewMode="boxes"
          today="2026-11-28"
          lockEpoch={0}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={vi.fn().mockResolvedValue(undefined)}
          onLockedError={vi.fn()}
        />,
      ),
    );

    expect(screen.getByTestId("toggle-add-bill-form")).toHaveAttribute("aria-expanded", "false");
    await user.click(editButton("budget-line-row-1"));
    expect(screen.getByTestId("toggle-add-bill-form")).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("bgt-line-name")).toHaveFocus();

    document.getElementById("bgt-line-amount")!.focus();
    expect(document.getElementById("bgt-line-amount")).toHaveFocus();
    await user.click(editButton("budget-line-row-2"));
    expect(document.getElementById("bgt-line-name")).toHaveFocus();

    await user.click(screen.getByTestId("budget-tab-income"));
    expect(screen.getByTestId("toggle-add-income-form")).toHaveAttribute("aria-expanded", "false");
    await user.click(editButton("budget-inc-row-1"));
    expect(screen.getByTestId("toggle-add-income-form")).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("bgt-inc-name")).toHaveFocus();

    document.getElementById("bgt-inc-amount")!.focus();
    expect(document.getElementById("bgt-inc-amount")).toHaveFocus();
    await user.click(editButton("budget-inc-row-2"));
    expect(document.getElementById("bgt-inc-name")).toHaveFocus();
  });

  it("focuses the loyalty program name when editing a second program while expanded", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const programs = [
      makeProgram({ id: 1, name: "qa-verify-ur" }),
      makeProgram({ id: 2, name: "qa-verify-hotel" }),
    ];

    render(
      withProviders(
        <LoyaltyScreen
          client={backend.client}
          programs={programs}
          activities={[]}
          people={[QA_PERSON]}
          accounts={[]}
          viewMode="boxes"
          today="2026-11-26"
          lockEpoch={0}
          onDataUpdated={vi.fn().mockResolvedValue(undefined)}
          onLockedError={vi.fn()}
        />,
      ),
    );

    expect(screen.getByTestId("loy-program-form-toggle")).toHaveAttribute("aria-expanded", "false");
    await user.click(editButton("loy-prog-row-1"));
    expect(screen.getByTestId("loy-program-form-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("loy-name")).toHaveFocus();

    const unit = document.getElementById("loy-unit");
    expect(unit).not.toBeNull();
    unit!.focus();
    expect(unit).toHaveFocus();
    await user.click(editButton("loy-prog-row-2"));
    expect(document.getElementById("loy-name")).toHaveFocus();
  });
});
