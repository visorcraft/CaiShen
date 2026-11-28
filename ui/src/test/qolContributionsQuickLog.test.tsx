// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import type {
  AccountRowDto,
  ContributionRoomDto,
  ContributionsOverviewDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-adult-1",
    kind: "adult",
    color: "#2D7FF9",
    relationship: null,
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-adult-2",
    kind: "adult",
    color: "#16A34A",
    relationship: "spouse",
    archived: false,
  },
];

const QA_ACCOUNTS: AccountRowDto[] = [
  makeQaRow({
    id: 10,
    name: "qa-verify-p1-401k",
    kind: "retirement",
    subtype: "401k",
    bucket: "retirement",
    balance_minor: "5000000",
    converted_balance_minor: "5000000",
    last_checked: "2026-11-28",
    staleness: "fresh",
    owner_ids: [1],
    owner_names: ["qa-verify-adult-1"],
    is_joint: false,
  }),
  makeQaRow({
    id: 11,
    name: "qa-verify-p1-roth",
    kind: "retirement",
    subtype: "roth_ira",
    bucket: "retirement",
    balance_minor: "1500000",
    converted_balance_minor: "1500000",
    last_checked: "2026-11-28",
    staleness: "fresh",
    owner_ids: [1],
    owner_names: ["qa-verify-adult-1"],
    is_joint: false,
  }),
  makeQaRow({
    id: 12,
    name: "qa-verify-p2-roth",
    kind: "retirement",
    subtype: "roth_ira",
    bucket: "retirement",
    balance_minor: "1200000",
    converted_balance_minor: "1200000",
    last_checked: "2026-11-28",
    staleness: "fresh",
    owner_ids: [2],
    owner_names: ["qa-verify-adult-2"],
    is_joint: false,
  }),
];

function makeRoom(overrides: Partial<ContributionRoomDto> = {}): ContributionRoomDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    subtype_id: 2,
    account_kind: "retirement",
    subtype_code: "roth_ira",
    subtype_label: "Roth IRA",
    tax_year: 2026,
    limit_id: 10,
    limit_amount_minor: "700000",
    limit_note: null,
    limit_seeded: true,
    employee_used_minor: "450000",
    employer_total_minor: "0",
    rollover_total_minor: "0",
    remaining_room_minor: "250000",
    percent_used_bps: 6429,
    at_90_percent: false,
    at_100_percent: false,
    over_limit: false,
    accounts: [],
    ...overrides,
  };
}

function makeOverview(rooms: ContributionRoomDto[]): ContributionsOverviewDto {
  return {
    tax_year: 2026,
    starter_notice_visible: false,
    rooms,
    limits: [],
    entries: [],
  };
}

describe("ContributionsScreen + Log quick pre-fill & Fill remaining chip", () => {
  it("pre-fills matching person/account, scrolls form into view, focuses Amount, fills exact BigInt remaining, and shows toast on submit in Boxes view", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: QA_PEOPLE,
      accounts: QA_ACCOUNTS,
    });
    const scrollSpy = vi.fn();
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;

    try {
      const rooms: ContributionRoomDto[] = [
        makeRoom({
          person_id: 1,
          person_name: "qa-verify-adult-1",
          subtype_id: 1,
          subtype_code: "401k",
          subtype_label: "401(k)",
          limit_amount_minor: "2350000",
          employee_used_minor: "2350000",
          remaining_room_minor: "0",
          percent_used_bps: 10000,
          at_100_percent: true,
        }),
        makeRoom({
          person_id: 2,
          person_name: "qa-verify-adult-2",
          subtype_id: 2,
          subtype_code: "roth_ira",
          subtype_label: "Roth IRA",
          limit_amount_minor: "700000",
          employee_used_minor: "450000",
          remaining_room_minor: "250000",
          percent_used_bps: 6429,
        }),
      ];

      render(
        <I18nProvider>
          <ToastProvider>
            <ContextMenuProvider>
              <ContributionsScreen
                client={backend.client}
                overview={makeOverview(rooms)}
                taxYear={2026}
                onChangeTaxYear={vi.fn()}
                people={QA_PEOPLE}
                accounts={QA_ACCOUNTS}
                subtypes={[]}
                viewMode="boxes"
                today="2026-11-28"
                reportingCurrency="USD"
                reportingScale={2}
                onDataUpdated={async () => {}}
                onLockedError={vi.fn()}
              />
            </ContextMenuProvider>
          </ToastProvider>
        </I18nProvider>,
      );

      // Click "+ Log" on person 2's Roth IRA room card
      const quickLogBtn = screen.getByTestId("contrib-quick-log-2-2");
      expect(quickLogBtn).toHaveTextContent("+ Log");
      expect(quickLogBtn).toHaveAttribute(
        "aria-label",
        "Log contribution for qa-verify-adult-2 Roth IRA",
      );
      await user.click(quickLogBtn);

      // Entries form is shown, scrolled into view, pre-selected to person 2's Roth IRA (id 12), and Amount focused
      const form = await screen.findByTestId("ctr-entry-form");
      expect(scrollSpy).toHaveBeenCalled();
      const acctSelect = within(form).getByLabelText("Retirement / education account") as HTMLSelectElement;
      expect(acctSelect.value).toBe("12");

      const amountInput = within(form).getByLabelText("Amount") as HTMLInputElement;
      expect(document.activeElement).toBe(amountInput);

      // Fill remaining chip shows formatted remaining amount and populates exact decimal string
      const fillBtn = within(form).getByTestId("contrib-fill-remaining-btn");
      expect(fillBtn).toHaveTextContent("Fill remaining ($2,500.00)");
      await user.click(fillBtn);
      expect(amountInput.value).toBe("2500.00");
      expect(document.activeElement).toBe(amountInput);

      // Submitting logs the contribution and emits a crisp toast
      await user.click(within(form).getByRole("button", { name: "Save" }));
      expect(await screen.findByText(/Contribution logged for qa-verify-p2-roth\./i)).toBeInTheDocument();
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
    }
  });

  it("respects maskAmounts=true on Fill remaining chip and omits chip when remaining_minor <= 0", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: QA_PEOPLE,
      accounts: QA_ACCOUNTS,
    });

    const rooms: ContributionRoomDto[] = [
      makeRoom({
        person_id: 1,
        person_name: "qa-verify-adult-1",
        subtype_id: 1,
        subtype_code: "401k",
        subtype_label: "401(k)",
        limit_amount_minor: "2350000",
        employee_used_minor: "2350000",
        remaining_room_minor: "0",
        percent_used_bps: 10000,
        at_100_percent: true,
      }),
      makeRoom({
        person_id: 1,
        person_name: "qa-verify-adult-1",
        subtype_id: 2,
        subtype_code: "roth_ira",
        subtype_label: "Roth IRA",
        limit_amount_minor: "700000",
        employee_used_minor: "450000",
        remaining_room_minor: "250000",
        percent_used_bps: 6429,
      }),
    ];

    render(
      <I18nProvider>
        <ContextMenuProvider>
          <ContributionsScreen
            client={backend.client}
            overview={makeOverview(rooms)}
            taxYear={2026}
            onChangeTaxYear={vi.fn()}
            people={QA_PEOPLE}
            accounts={QA_ACCOUNTS}
            subtypes={[]}
            viewMode="boxes"
            maskAmounts={true}
            today="2026-11-28"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    // Click + Log on Roth IRA (has $2,500 remaining) with maskAmounts=true
    await user.click(screen.getByTestId("contrib-quick-log-1-2"));
    const form = await screen.findByTestId("ctr-entry-form");
    const fillBtn = within(form).getByTestId("contrib-fill-remaining-btn");
    // Must NOT expose raw dollar amount in chip label when maskAmounts=true
    expect(fillBtn).toHaveTextContent("Fill remaining");
    expect(fillBtn.textContent).not.toContain("2,500");
    expect(fillBtn.textContent).not.toContain("$");

    // Clicking still fills exact BigInt decimal string into Amount
    await user.click(fillBtn);
    const amountInput = within(form).getByLabelText("Amount") as HTMLInputElement;
    expect(amountInput.value).toBe("2500.00");

    // Switching account to maxed-out 401(k) (remaining_room_minor = "0") hides the Fill remaining chip
    const acctSelect = within(form).getByLabelText("Retirement / education account");
    await user.selectOptions(acctSelect, "10");
    expect(screen.queryByTestId("contrib-fill-remaining-btn")).not.toBeInTheDocument();
  });

  it("works cleanly from Spreadsheet view room actions with reduced-motion scroll safety", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: QA_PEOPLE,
      accounts: QA_ACCOUNTS,
    });
    const scrollSpy = vi.fn();
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    document.documentElement.dataset.motion = "reduced";

    try {
      const rooms: ContributionRoomDto[] = [
        makeRoom({
          person_id: 1,
          person_name: "qa-verify-adult-1",
          subtype_id: 2,
          subtype_code: "roth_ira",
          subtype_label: "Roth IRA",
          limit_amount_minor: "700000",
          employee_used_minor: "100000",
          remaining_room_minor: "600000",
          percent_used_bps: 1429,
        }),
      ];

      function Harness() {
        const [viewMode, setViewMode] = useState<ViewMode>("spreadsheet");
        return (
          <I18nProvider>
            <ContextMenuProvider>
              <ContributionsScreen
                client={backend.client}
                overview={makeOverview(rooms)}
                taxYear={2026}
                onChangeTaxYear={vi.fn()}
                people={QA_PEOPLE}
                accounts={QA_ACCOUNTS}
                subtypes={[]}
                viewMode={viewMode}
                onChangeViewMode={setViewMode}
                today="2026-11-28"
                reportingCurrency="USD"
                reportingScale={2}
                onDataUpdated={async () => {}}
                onLockedError={vi.fn()}
              />
            </ContextMenuProvider>
          </I18nProvider>
        );
      }

      render(<Harness />);
      expect(screen.getByTestId("contributions-rooms-spreadsheet")).toBeInTheDocument();

      const sheetQuickLog = screen.getByTestId("contrib-quick-log-1-2");
      expect(sheetQuickLog).toHaveClass("spreadsheet-action-btn");
      expect(sheetQuickLog).toHaveTextContent("+ Log");
      await user.click(sheetQuickLog);

      const form = await screen.findByTestId("ctr-entry-form");
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "auto", block: "nearest" });
      const acctSelect = within(form).getByLabelText("Retirement / education account") as HTMLSelectElement;
      expect(acctSelect.value).toBe("11");
      const amountInput = within(form).getByLabelText("Amount") as HTMLInputElement;
      expect(document.activeElement).toBe(amountInput);

      await user.click(within(form).getByTestId("contrib-fill-remaining-btn"));
      expect(amountInput.value).toBe("6000.00");
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
      delete document.documentElement.dataset.motion;
    }
  });
});
