// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CollapsibleFormCard } from "@/components/CollapsibleFormCard";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { LoansPropertyScreen } from "@/components/LoansPropertyScreen";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  LoanRowDto,
  LoansViewDto,
  PersonDto,
  PropertiesViewDto,
  PropertyRowDto,
  VehicleRowDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeProperty(overrides: Partial<PropertyRowDto> = {}): PropertyRowDto {
  return {
    id: 1,
    nickname: "qa-verify-home",
    kind: "primary_residence",
    value_minor: "50000000",
    bucket: "real_estate",
    counts_toward_net_worth: true,
    business: false,
    version: 1,
    owner_ids: [1],
    owner_names: ["qa-verify-person"],
    is_joint: false,
    ...overrides,
  };
}

function makeVehicle(overrides: Partial<VehicleRowDto> = {}): VehicleRowDto {
  return {
    id: 10,
    nickname: "qa-verify-sedan",
    year: 2024,
    make: "Example",
    model: "Sedan",
    has_vin: false,
    owner_person_id: 1,
    owner_name: "qa-verify-person",
    value_minor: "2500000",
    bucket: "other_asset",
    counts_toward_net_worth: false,
    business: false,
    version: 1,
    linked_policy_ids: [],
    warranties: [],
    ...overrides,
  };
}

function makeLoan(overrides: Partial<Parameters<typeof makeQaRow>[0]> = {}): LoanRowDto {
  return {
    account: makeQaRow({
      id: 100,
      name: "qa-verify-mortgage",
      kind: "loan",
      subtype: "mortgage",
      bucket: "liability",
      currency: "USD",
      currency_scale: 2,
      balance_minor: "30000000",
      converted_balance_minor: "30000000",
      ...overrides,
    }),
  };
}

const QA_PERSON: PersonDto = {
  id: 1,
  legal_name: "qa-verify-person",
  preferred_name: "qa-verify-person",
  kind: "adult",
  archived: false,
  color: "#2a7fff",
};

function makeEmptyViews(): { propertiesView: PropertiesViewDto; loansView: LoansViewDto } {
  return {
    propertiesView: {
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
    },
    loansView: {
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
    },
  };
}

function ControlledCardHarness({
  initialExpanded = false,
  lockEpoch = 0,
  autoFocusFirstInput = true,
  onExternalChange,
}: {
  initialExpanded?: boolean;
  lockEpoch?: number;
  autoFocusFirstInput?: boolean;
  onExternalChange?: (next: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(initialExpanded);
  return (
    <CollapsibleFormCard
      title="Add test item"
      toggleLabel={expanded ? "Hide form" : "+ Add item"}
      expanded={expanded}
      onExpandedChange={(next) => {
        setExpanded(next);
        onExternalChange?.(next);
      }}
      testId="test-collapsible-card"
      toggleTestId="test-collapsible-toggle"
      lockEpoch={lockEpoch}
      autoFocusFirstInput={autoFocusFirstInput}
    >
      <form>
        <input aria-label="First field" type="text" />
        <input aria-label="Second field" type="text" />
      </form>
    </CollapsibleFormCard>
  );
}

describe("CollapsibleFormCard", () => {
  it("toggles aria-expanded, links aria-controls, focuses first input on expand, and collapses on Escape with focus restoration", async () => {
    const user = userEvent.setup();
    render(<ControlledCardHarness initialExpanded={false} autoFocusFirstInput={true} />);

    const toggle = screen.getByTestId("test-collapsible-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const controlsId = toggle.getAttribute("aria-controls");
    expect(controlsId).toBeTruthy();
    expect(screen.queryByLabelText("First field")).not.toBeInTheDocument();

    // Expand via click -> focuses first enabled input
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const firstInput = screen.getByLabelText("First field");
    expect(firstInput).toBeInTheDocument();
    expect(firstInput.closest(`#${CSS.escape(controlsId!)}`)).not.toBeNull();
    expect(firstInput).toHaveFocus();

    // Pressing Escape inside the open form collapses it and restores focus to the toggle button
    await user.keyboard("{Escape}");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("First field")).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });

  it("synchronously collapses when lockEpoch changes", async () => {
    const onChangeSpy = vi.fn();
    const { rerender } = render(
      <ControlledCardHarness
        initialExpanded={true}
        lockEpoch={0}
        onExternalChange={onChangeSpy}
      />,
    );

    const toggle = screen.getByTestId("test-collapsible-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("First field")).toBeInTheDocument();

    // Increment lockEpoch -> collapses synchronously and notifies parent
    rerender(
      <ControlledCardHarness
        initialExpanded={true}
        lockEpoch={1}
        onExternalChange={onChangeSpy}
      />,
    );

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("First field")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(onChangeSpy).toHaveBeenCalledWith(false);
    });
  });
});

describe("LoansPropertyScreen CollapsibleFormCard integration", () => {
  it("defaults Add Property, Add Vehicle, and Add Loan forms to collapsed when items exist, and expands on click", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const { propertiesView, loansView } = makeEmptyViews();
    propertiesView.rows = [makeProperty()];
    loansView.rows = [makeLoan()];
    const vehicles = [makeVehicle()];
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={[QA_PERSON]}
            today="2026-11-28"
            lockEpoch={0}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={onDataUpdated}
            onLockedError={vi.fn()}
            onSelectRow={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    // 1. Properties tab: collapsed by default when >= 1 property exists
    const propPanel = screen.getByTestId("property-form-panel");
    const propToggle = within(propPanel).getByTestId("toggle-add-property-form");
    expect(propToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(propPanel).queryByLabelText("Nickname")).not.toBeInTheDocument();

    // Expand property form, verify input appears and focuses
    await user.click(propToggle);
    expect(propToggle).toHaveAttribute("aria-expanded", "true");
    const propNickname = within(propPanel).getByLabelText("Nickname");
    expect(propNickname).toHaveFocus();

    // Lock epoch change synchronously collapses open property form
    rerender(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={vehicles}
            people={[QA_PERSON]}
            today="2026-11-28"
            lockEpoch={1}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={onDataUpdated}
            onLockedError={vi.fn()}
            onSelectRow={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("toggle-add-property-form")).toHaveAttribute("aria-expanded", "false");
    expect(within(propPanel).queryByLabelText("Nickname")).not.toBeInTheDocument();

    // 2. Vehicles tab: collapsed by default when >= 1 vehicle exists
    await user.click(screen.getByTestId("lp-tab-vehicles"));
    const vehPanel = screen.getByTestId("vehicle-form-panel");
    const vehToggle = within(vehPanel).getByTestId("toggle-add-vehicle-form");
    expect(vehToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(vehPanel).queryByLabelText("Nickname")).not.toBeInTheDocument();

    await user.click(vehToggle);
    expect(vehToggle).toHaveAttribute("aria-expanded", "true");
    expect(within(vehPanel).getByLabelText("Nickname")).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(vehToggle).toHaveAttribute("aria-expanded", "false");
    expect(vehToggle).toHaveFocus();

    // 3. Loans tab: collapsed by default when >= 1 loan exists, expands and submits createAccount
    await user.click(screen.getByTestId("lp-tab-loans"));
    const loanPanel = screen.getByTestId("loan-form-panel");
    const loanToggle = within(loanPanel).getByTestId("toggle-add-loan-form");
    expect(loanToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(loanPanel).queryByLabelText("Loan name")).not.toBeInTheDocument();

    await user.click(loanToggle);
    expect(loanToggle).toHaveAttribute("aria-expanded", "true");
    const loanNameInput = within(loanPanel).getByLabelText("Loan name");
    expect(loanNameInput).toHaveFocus();

    await user.type(loanNameInput, "qa-verify-auto-loan");
    await user.selectOptions(within(loanPanel).getByLabelText("Subtype (optional)"), "auto");
    await user.click(within(loanPanel).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "create_account" &&
            (c.args?.req as { name?: string; kind?: string; subtype?: string; bucket?: string })
              ?.name === "qa-verify-auto-loan" &&
            (c.args?.req as { kind?: string })?.kind === "loan" &&
            (c.args?.req as { subtype?: string })?.subtype === "auto" &&
            (c.args?.req as { bucket?: string })?.bucket === "liability",
        ),
      ).toBe(true);
    });
    expect(onDataUpdated).toHaveBeenCalled();
    expect(loanToggle).toHaveAttribute("aria-expanded", "false");
  });

  it("defaults Add Property, Add Vehicle, and Add Loan forms to expanded when each tab is empty", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const { propertiesView, loansView } = makeEmptyViews();

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoansPropertyScreen
            client={backend.client}
            loansView={loansView}
            propertiesView={propertiesView}
            vehicles={[]}
            people={[QA_PERSON]}
            today="2026-11-28"
            lockEpoch={0}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn().mockResolvedValue(undefined)}
            onLockedError={vi.fn()}
            onSelectRow={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    // Properties empty -> expanded immediately
    expect(screen.getByTestId("toggle-add-property-form")).toHaveAttribute("aria-expanded", "true");
    expect(within(screen.getByTestId("property-form-panel")).getByLabelText("Nickname")).toBeInTheDocument();

    // Vehicles empty -> expanded immediately
    await user.click(screen.getByTestId("lp-tab-vehicles"));
    expect(screen.getByTestId("toggle-add-vehicle-form")).toHaveAttribute("aria-expanded", "true");
    expect(within(screen.getByTestId("vehicle-form-panel")).getByLabelText("Nickname")).toBeInTheDocument();

    // Loans empty -> expanded immediately
    await user.click(screen.getByTestId("lp-tab-loans"));
    expect(screen.getByTestId("toggle-add-loan-form")).toHaveAttribute("aria-expanded", "true");
    expect(within(screen.getByTestId("loan-form-panel")).getByLabelText("Loan name")).toBeInTheDocument();
  });
});
