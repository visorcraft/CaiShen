// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgendaScreen, targetScreenForReminder } from "@/components/AgendaScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { ActiveScreen } from "@/hooks/appDefaults";
import type {
  AgendaItemDto,
  AgendaViewDto,
  PersonDto,
  SignupBonusViewDto,
} from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeItem(
  overrides: Partial<AgendaItemDto> & { item_key: string; title: string },
): AgendaItemDto {
  return {
    kind: "policy_renewal",
    subtitle: null,
    source_table: "policy",
    source_id: 1,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    owner_ids: [1],
    due_on: "2026-12-10",
    days_remaining: 14,
    remaining_miles: null,
    mileage_cap: null,
    current_odometer_miles: null,
    percent_used_bps: null,
    amount_minor: null,
    currency: null,
    overdue: false,
    ...overrides,
  };
}

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-adult-1",
    kind: "adult",
    color: "#3b82f6",
    archived: false,
  },
];

function makeAgendaView(items: AgendaItemDto[]): AgendaViewDto {
  return {
    as_of: "2026-11-26",
    settings: {
      document_expiry_days: 180,
      policy_renewal_days: 45,
      warranty_days: 60,
      warranty_miles: 1000,
      promo_rate_days: 45,
      signup_bonus_days: 45,
      annual_fee_days: 45,
      tax_installment_days: 21,
      rate_lock_days: 60,
      manual_premium_days: 21,
      notifications_enabled: true,
      version: 1,
    },
    items,
  };
}

function makeSignupBonus(id: number, accountKind: string, reqId: number): SignupBonusViewDto {
  return {
    id,
    account_id: id * 10,
    account_name: `qa-verify-acct-${id}`,
    account_kind: accountKind,
    account_currency: "USD",
    title: `qa-verify-bonus-${id}`,
    status: "active",
    started_on: "2026-10-01",
    reward_kind: "cash",
    version: 1,
    all_requirements_met: false,
    requirements: [
      {
        id: reqId,
        bonus_id: id,
        sort_order: 0,
        kind: "spend",
        current_amount_minor: "0",
        current_count: 0,
        progress_bps: 0,
        completed: false,
        satisfied: false,
      },
    ],
  };
}

describe("Reminders clickable row navigation & hover affordance (Iteration 068)", () => {
  it("maps every reminder kind and source_table cleanly to its exact ActiveScreen", () => {
    const bonuses: SignupBonusViewDto[] = [
      makeSignupBonus(101, "checking", 201),
      makeSignupBonus(102, "brokerage", 202),
      makeSignupBonus(103, "retirement", 203),
      makeSignupBonus(104, "education", 204),
      makeSignupBonus(105, "loan", 205),
      makeSignupBonus(106, "credit_card", 206),
    ];

    const cases: Array<[AgendaItemDto, ActiveScreen | null]> = [
      [
        makeItem({
          item_key: "doc",
          title: "Passport",
          kind: "document_expiration",
          source_table: "identity_document",
        }),
        "identity",
      ],
      [
        makeItem({
          item_key: "pol-ren",
          title: "Auto renewal",
          kind: "policy_renewal",
          source_table: "policy",
        }),
        "insurance",
      ],
      [
        makeItem({
          item_key: "pol-prem",
          title: "Manual premium",
          kind: "manual_premium_due",
          source_table: "policy",
        }),
        "insurance",
      ],
      [
        makeItem({
          item_key: "war-date",
          title: "Warranty date",
          kind: "warranty_date",
          source_table: "vehicle_warranty",
        }),
        "assets-property",
      ],
      [
        makeItem({
          item_key: "war-mi",
          title: "Warranty mileage",
          kind: "warranty_mileage",
          source_table: "vehicle_warranty",
        }),
        "assets-property",
      ],
      [
        makeItem({
          item_key: "fee",
          title: "Card annual fee",
          kind: "annual_fee_due",
          source_table: "account",
        }),
        "credit-cards",
      ],
      [
        makeItem({
          item_key: "promo-card",
          title: "Promo APR",
          kind: "promo_rate_end",
          source_table: "account",
        }),
        "credit-cards",
      ],
      [
        makeItem({
          item_key: "promo-cash",
          title: "Promo APY",
          kind: "promo_rate_end",
          source_table: "cash_account_extras",
        }),
        "bank-accounts",
      ],
      [
        makeItem({
          item_key: "tax",
          title: "Q4 Estimated",
          kind: "tax_installment_due",
          source_table: "tax_installment",
        }),
        "tax",
      ],
      [
        makeItem({
          item_key: "svc",
          title: "Electric lock",
          kind: "rate_lock_end",
          source_table: "service",
        }),
        "budget",
      ],
      [
        makeItem({
          item_key: "c90",
          title: "IRA 90%",
          kind: "contribution_room_90",
          source_table: "contribution_limit",
        }),
        "contributions",
      ],
      [
        makeItem({
          item_key: "c100",
          title: "IRA 100%",
          kind: "contribution_room_100",
          source_table: "contribution_limit",
        }),
        "contributions",
      ],
      [
        makeItem({
          item_key: "sub-bank",
          title: "Checking bonus",
          kind: "signup_bonus_deadline",
          source_table: "signup_bonus",
          source_id: 101,
        }),
        "bank-accounts",
      ],
      [
        makeItem({
          item_key: "sub-inv",
          title: "Brokerage req",
          kind: "signup_bonus_deadline",
          source_table: "signup_bonus_requirement",
          source_id: 202,
        }),
        "investments",
      ],
      [
        makeItem({
          item_key: "sub-ret",
          title: "Retirement req",
          kind: "signup_bonus_deadline",
          source_table: "signup_bonus_requirement",
          source_id: 203,
        }),
        "retirement",
      ],
      [
        makeItem({
          item_key: "sub-edu",
          title: "Education req",
          kind: "signup_bonus_deadline",
          source_table: "signup_bonus_requirement",
          source_id: 204,
        }),
        "education",
      ],
      [
        makeItem({
          item_key: "sub-loan",
          title: "Loan req",
          kind: "signup_bonus_deadline",
          source_table: "signup_bonus_requirement",
          source_id: 205,
        }),
        "assets-property",
      ],
      [
        makeItem({
          item_key: "sub-card",
          title: "Card bonus",
          kind: "signup_bonus_deadline",
          source_table: "signup_bonus",
          source_id: 106,
        }),
        "credit-cards",
      ],
      [
        makeItem({
          item_key: "loyalty",
          title: "Miles expiry",
          kind: "custom_loyalty",
          source_table: "loyalty_program",
        }),
        "loyalty",
      ],
      [
        makeItem({
          item_key: "benefits",
          title: "FSA deadline",
          kind: "custom_benefits",
          source_table: "benefits_record",
        }),
        "benefits",
      ],
      [
        makeItem({
          item_key: "unknown",
          title: "Unknown source",
          kind: "unknown_future_kind",
          source_table: "unknown_table",
        }),
        null,
      ],
    ];

    for (const [item, expected] of cases) {
      expect(targetScreenForReminder(item, bonuses)).toBe(expected);
    }

    // Fallback when called with 1 argument (no signupBonuses list)
    expect(
      targetScreenForReminder(
        makeItem({
          item_key: "sub-fallback",
          title: "Card bonus",
          kind: "signup_bonus_deadline",
          source_table: "signup_bonus",
          source_id: 999,
        }),
      ),
    ).toBe("credit-cards");
  });

  it("navigates on row click, Open cue click, keyboard Enter/Space, and context menu in Boxes mode", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const onNavigate = vi.fn();
    const items: AgendaItemDto[] = [
      makeItem({
        item_key: "policy_renewal:1",
        title: "qa-verify-home-policy",
        kind: "policy_renewal",
        source_table: "policy",
      }),
      makeItem({
        item_key: "document_expiration:2",
        title: "qa-verify-passport",
        kind: "document_expiration",
        source_table: "identity_document",
      }),
    ];

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <AgendaScreen
            client={backend.client}
            view={makeAgendaView(items)}
            people={QA_PEOPLE}
            lastNotificationSync={null}
            onNotificationSynced={vi.fn()}
            viewMode="boxes"
            reportingCurrency="USD"
            reportingScale={2}
            onNavigateToScreen={onNavigate}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const policyRow = screen.getByTestId("ag-item-policy_renewal:1");
    const docRow = screen.getByTestId("ag-item-document_expiration:2");
    expect(policyRow).toHaveClass("ag-row--navigable");
    expect(policyRow).toHaveAttribute("tabindex", "0");

    // 1. Click row itself -> navigates to insurance once
    await user.click(policyRow);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenLastCalledWith("insurance");

    // 2. Click trailing Open cue button -> navigates to identity once (no double trigger)
    const openDocBtn = screen.getByTestId("ag-open-document_expiration:2");
    expect(openDocBtn).toHaveTextContent("Open in Identity & scores");
    expect(openDocBtn).toHaveAttribute(
      "aria-label",
      "Open qa-verify-passport in Identity & scores",
    );
    await user.click(openDocBtn);
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenLastCalledWith("identity");

    // 3. Keyboard Enter on focused row -> navigates cleanly
    policyRow.focus();
    await user.keyboard("{Enter}");
    expect(onNavigate).toHaveBeenCalledTimes(3);
    expect(onNavigate).toHaveBeenLastCalledWith("insurance");

    // 4. Right-click context menu shows "Open in <Screen>" and navigates
    fireEvent.contextMenu(docRow, { clientX: 120, clientY: 140 });
    const menu = screen.getByRole("menu");
    const openMenuItem = within(menu).getByRole("menuitem", {
      name: "Open in Identity & scores",
    });
    await user.click(openMenuItem);
    expect(onNavigate).toHaveBeenCalledTimes(4);
    expect(onNavigate).toHaveBeenLastCalledWith("identity");
  });

  it("navigates on row click, compact Open button, keyboard Enter, and context menu in Spreadsheet mode", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const onNavigate = vi.fn();
    const items: AgendaItemDto[] = [
      makeItem({
        item_key: "tax_installment_due:7",
        title: "qa-verify-q4-tax",
        kind: "tax_installment_due",
        source_table: "tax_installment",
      }),
      makeItem({
        item_key: "warranty_date:8",
        title: "qa-verify-sedan",
        kind: "warranty_date",
        source_table: "vehicle_warranty",
      }),
    ];

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <AgendaScreen
            client={backend.client}
            view={makeAgendaView(items)}
            people={QA_PEOPLE}
            lastNotificationSync={null}
            onNotificationSynced={vi.fn()}
            viewMode="spreadsheet"
            reportingCurrency="USD"
            reportingScale={2}
            onNavigateToScreen={onNavigate}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const taxRow = screen.getByTestId("ag-item-tax_installment_due:7");
    const warRow = screen.getByTestId("ag-item-warranty_date:8");
    expect(taxRow).toHaveClass("ag-row--navigable");
    expect(taxRow).toHaveAttribute("tabindex", "0");

    // 1. Click row in spreadsheet mode -> navigates to tax
    await user.click(taxRow);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenLastCalledWith("tax");

    // 2. Click compact Open button in Actions column -> navigates once with accessible aria-label
    const openWarBtn = screen.getByTestId("ag-open-warranty_date:8");
    expect(openWarBtn).toHaveClass("spreadsheet-action-btn");
    expect(openWarBtn).toHaveTextContent("Open");
    expect(openWarBtn).toHaveAttribute(
      "aria-label",
      "Open qa-verify-sedan in Assets & property",
    );
    await user.click(openWarBtn);
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenLastCalledWith("assets-property");

    // 3. Keyboard Enter on focused spreadsheet row -> navigates cleanly
    taxRow.focus();
    await user.keyboard("{Enter}");
    expect(onNavigate).toHaveBeenCalledTimes(3);
    expect(onNavigate).toHaveBeenLastCalledWith("tax");

    // 4. Right-click context menu in spreadsheet mode -> shows "Open in Assets & property"
    fireEvent.contextMenu(warRow, { clientX: 160, clientY: 180 });
    const menu = screen.getByRole("menu");
    const openMenuItem = within(menu).getByRole("menuitem", {
      name: "Open in Assets & property",
    });
    await user.click(openMenuItem);
    expect(onNavigate).toHaveBeenCalledTimes(4);
    expect(onNavigate).toHaveBeenLastCalledWith("assets-property");
  });
});
