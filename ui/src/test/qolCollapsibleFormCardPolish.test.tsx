// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CollapsibleFormCard } from "@/components/CollapsibleFormCard";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import { TaxScreen } from "@/components/TaxScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  ContributionEntryDto,
  ContributionLimitDto,
  ContributionsOverviewDto,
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
