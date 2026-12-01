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

function columnHeaderLabels(scope: HTMLElement): string[] {
  return within(scope).getAllByRole("columnheader").map((th) =>
    (th.textContent ?? "").replace(/\u25B2|\u25BC/g, "").trim(),
  );
}

function renderReminders(options: {
  items: AgendaItemDto[];
  viewMode: "boxes" | "spreadsheet";
  onNavigateToScreen?: (screen: ActiveScreen) => void;
}) {
  const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
  return render(
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <AgendaScreen
          client={backend.client}
          view={makeAgendaView(options.items)}
          people={QA_PEOPLE}
          lastNotificationSync={null}
          onNotificationSynced={vi.fn()}
          viewMode={options.viewMode}
          reportingCurrency="USD"
          reportingScale={2}
          onNavigateToScreen={options.onNavigateToScreen}
          onDataUpdated={vi.fn(async () => {})}
          onLockedError={vi.fn()}
        />
      </ContextMenuProvider>
    </I18nProvider>,
  );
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

    renderReminders({ items, viewMode: "boxes", onNavigateToScreen: onNavigate });

    const policyRow = screen.getByTestId("ag-item-policy_renewal:1");
    const docRow = screen.getByTestId("ag-item-document_expiration:2");
    const openPolicyBtn = screen.getByTestId("ag-open-policy_renewal:1");
    const openDocBtn = screen.getByTestId("ag-open-document_expiration:2");
    expect(policyRow).toHaveClass("ag-row--navigable");
    expect(policyRow).not.toHaveAttribute("tabindex");
    expect(docRow).not.toHaveAttribute("tabindex");
    expect(policyRow.querySelectorAll("button, a, input, select, textarea, [tabindex]")).toHaveLength(1);
    expect(docRow.querySelectorAll("button, a, input, select, textarea, [tabindex]")).toHaveLength(1);

    await user.click(policyRow);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenLastCalledWith("insurance");

    expect(openDocBtn).toHaveTextContent("Open in Identity & credit scores");
    expect(openDocBtn).toHaveAttribute(
      "aria-label",
      "Open qa-verify-passport in Identity & credit scores",
    );
    await user.click(openDocBtn);
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenLastCalledWith("identity");

    openPolicyBtn.focus();
    await user.tab({ shift: true });
    expect(policyRow).not.toHaveFocus();
    expect(docRow).not.toHaveFocus();
    await user.tab();
    expect(openPolicyBtn).toHaveFocus();
    await user.tab();
    expect(openDocBtn).toHaveFocus();
    expect(policyRow).not.toHaveFocus();
    expect(docRow).not.toHaveFocus();

    await user.keyboard("{Enter}");
    expect(onNavigate).toHaveBeenCalledTimes(3);
    expect(onNavigate).toHaveBeenLastCalledWith("identity");
    openDocBtn.focus();
    await user.keyboard("[Space]");
    expect(onNavigate).toHaveBeenCalledTimes(4);
    expect(onNavigate).toHaveBeenLastCalledWith("identity");

    fireEvent.contextMenu(docRow, { clientX: 120, clientY: 140 });
    const menu = screen.getByRole("menu");
    const openMenuItem = within(menu).getByRole("menuitem", {
      name: "Open in Identity & credit scores",
    });
    await user.click(openMenuItem);
    expect(onNavigate).toHaveBeenCalledTimes(5);
    expect(onNavigate).toHaveBeenLastCalledWith("identity");
  });

  it("selects spreadsheet cells and navigates on double-click, compact Open, Enter, and context menu", async () => {
    const user = userEvent.setup();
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

    renderReminders({ items, viewMode: "spreadsheet", onNavigateToScreen: onNavigate });

    const taxRow = screen.getByTestId("ag-item-tax_installment_due:7");
    const warRow = screen.getByTestId("ag-item-warranty_date:8");
    const openTaxBtn = screen.getByTestId("ag-open-tax_installment_due:7");
    const openWarBtn = screen.getByTestId("ag-open-warranty_date:8");
    expect(taxRow).toHaveClass("ag-row--navigable");
    expect(taxRow).not.toHaveAttribute("tabindex");
    expect(warRow).not.toHaveAttribute("tabindex");
    expect(taxRow.querySelectorAll("button, a, input, select, textarea, [tabindex]")).toHaveLength(2);
    expect(warRow.querySelectorAll("button, a, input, select, textarea, [tabindex]")).toHaveLength(2);

    const titleCell = within(taxRow).getByRole("cell", { name: "qa-verify-q4-tax" });
    await user.click(titleCell);
    expect(titleCell).toHaveFocus();
    expect(titleCell).toHaveAttribute("data-sheet-cell-selected", "true");
    expect(onNavigate).not.toHaveBeenCalled();

    await user.dblClick(titleCell);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenLastCalledWith("tax");

    expect(openWarBtn).toHaveClass("spreadsheet-action-btn");
    expect(openWarBtn).toHaveTextContent("Open");
    expect(openWarBtn).toHaveAttribute(
      "aria-label",
      "Open qa-verify-sedan in Assets & property",
    );
    await user.click(openWarBtn);
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenLastCalledWith("assets-property");

    openTaxBtn.focus();
    await user.tab({ shift: true });
    expect(taxRow).not.toHaveFocus();
    expect(warRow).not.toHaveFocus();
    await user.tab();
    expect(openTaxBtn).toHaveFocus();
    await user.tab(); // taxRow more-actions button
    await user.tab();
    expect(openWarBtn).toHaveFocus();
    expect(taxRow).not.toHaveFocus();
    expect(warRow).not.toHaveFocus();

    await user.keyboard("{Enter}");
    expect(onNavigate).toHaveBeenCalledTimes(3);
    expect(onNavigate).toHaveBeenLastCalledWith("assets-property");
    openWarBtn.focus();
    await user.keyboard("[Space]");
    expect(onNavigate).toHaveBeenCalledTimes(4);
    expect(onNavigate).toHaveBeenLastCalledWith("assets-property");

    fireEvent.contextMenu(warRow, { clientX: 160, clientY: 180 });
    const menu = screen.getByRole("menu");
    const openMenuItem = within(menu).getByRole("menuitem", {
      name: "Open in Assets & property",
    });
    await user.click(openMenuItem);
    expect(onNavigate).toHaveBeenCalledTimes(5);
    expect(onNavigate).toHaveBeenLastCalledWith("assets-property");
  });

  it("renders a Boxes thead that matches every body row, with Actions only when navigation is available", () => {
    const items: AgendaItemDto[] = [
      makeItem({
        item_key: "policy_renewal:1",
        title: "qa-verify-home-policy",
        kind: "policy_renewal",
        source_table: "policy",
        overdue: true,
        days_remaining: -3,
      }),
      makeItem({
        item_key: "tax_installment_due:7",
        title: "qa-verify-q4-tax",
        kind: "tax_installment_due",
        source_table: "tax_installment",
        days_remaining: 40,
      }),
    ];

    const withNav = renderReminders({
      items,
      viewMode: "boxes",
      onNavigateToScreen: vi.fn(),
    });
    const navigableTables = document.querySelectorAll<HTMLTableElement>(
      ".ag-urgency-groups table.data-table",
    );
    expect(navigableTables.length).toBeGreaterThan(1);
    for (const table of navigableTables) {
      const headers = within(table).getAllByRole("columnheader");
      expect(columnHeaderLabels(table)).toEqual(["Status", "Title", "Owner", "Timing", "Actions"]);
      expect(headers[4]).toHaveClass("spreadsheet-th--actions", "ag-row-nav-cell");
      const bodyRows = table.querySelectorAll("tbody > tr");
      expect(bodyRows.length).toBeGreaterThan(0);
      for (const row of bodyRows) {
        expect(row.querySelectorAll("td")).toHaveLength(headers.length);
      }
    }
    withNav.unmount();

    renderReminders({ items, viewMode: "boxes" });
    const plainTables = document.querySelectorAll<HTMLTableElement>(
      ".ag-urgency-groups table.data-table",
    );
    expect(plainTables.length).toBeGreaterThan(1);
    for (const table of plainTables) {
      const headers = within(table).getAllByRole("columnheader");
      expect(columnHeaderLabels(table)).toEqual(["Status", "Title", "Owner", "Timing"]);
      expect(table.querySelector(".spreadsheet-th--actions")).toBeNull();
      const bodyRows = table.querySelectorAll("tbody > tr");
      expect(bodyRows.length).toBeGreaterThan(0);
      for (const row of bodyRows) {
        expect(row.querySelectorAll("td")).toHaveLength(headers.length);
      }
    }
  });

  it("renders Reminders spreadsheet columns with Title sticky at column 0", () => {
    const items: AgendaItemDto[] = [
      makeItem({
        item_key: "policy_renewal:1",
        title: "qa-verify-home-policy",
        subtitle: "qa-verify-home",
        kind: "policy_renewal",
        source_table: "policy",
      }),
    ];
    const expected = ["Title", "Status", "Category", "Owner", "Date", "Timing", "Amount"];

    const withNav = renderReminders({
      items,
      viewMode: "spreadsheet",
      onNavigateToScreen: vi.fn(),
    });
    const table = document.querySelector<HTMLTableElement>('[data-spreadsheet-table="agenda"]');
    expect(table).not.toBeNull();
    const headers = within(table!).getAllByRole("columnheader");
    expect(columnHeaderLabels(table!)).toEqual([...expected, "Actions"]);
    expect(headers[0]).toHaveClass("spreadsheet-col-sticky");
    expect(headers[7]).toHaveClass("spreadsheet-th--actions");
    const row = screen.getByTestId("ag-item-policy_renewal:1");
    const cells = row.querySelectorAll("td");
    expect(cells).toHaveLength(8);
    expect(cells[0]).toHaveClass("spreadsheet-col-sticky", "spreadsheet-cell-name");
    expect(cells[0]).toHaveTextContent("qa-verify-home-policy");
    expect(cells[1]?.querySelector("[data-testid='ag-status-policy_renewal:1']")).not.toBeNull();
    expect(cells[2]?.querySelector("[data-testid='ag-kind-policy_renewal:1']")).not.toBeNull();
    expect(cells[7]).toHaveClass("spreadsheet-td--actions");
    expect(cells[7]?.querySelector(".spreadsheet-action-group .spreadsheet-action-btn")).not.toBeNull();
    withNav.unmount();

    renderReminders({ items, viewMode: "spreadsheet" });
    const plain = document.querySelector<HTMLTableElement>('[data-spreadsheet-table="agenda"]');
    expect(plain).not.toBeNull();
    expect(columnHeaderLabels(plain!)).toEqual([...expected, "Actions"]);
    expect(within(plain!).getAllByRole("columnheader")[0]).toHaveClass("spreadsheet-col-sticky");
    const plainRow = screen.getByTestId("ag-item-policy_renewal:1");
    const plainCells = plainRow.querySelectorAll("td");
    expect(plainCells).toHaveLength(8);
    expect(plainCells[0]).toHaveClass("spreadsheet-col-sticky", "spreadsheet-cell-name");
    expect(plainCells[7]).toHaveClass("spreadsheet-td--actions");
  });

  it("clamps the reminders help panel inside a narrow viewport and dismisses on Escape or outside pointer", async () => {
    const user = userEvent.setup();
    const viewport = { width: 320, height: 400 };
    const anchor = { left: 290, top: 300, width: 24, height: 24, panelHeight: 180 };
    const widthSpy = vi.spyOn(window, "innerWidth", "get").mockImplementation(() => viewport.width);
    const heightSpy = vi.spyOn(window, "innerHeight", "get").mockImplementation(() => viewport.height);
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.id === "reminders-info-panel") {
          return new DOMRect(0, 0, 304, anchor.panelHeight);
        }
        if (this.getAttribute("aria-label") === "About reminder exclusions") {
          return new DOMRect(anchor.left, anchor.top, anchor.width, anchor.height);
        }
        return originalRect.call(this);
      },
    );

    try {
      renderReminders({
        items: [
          makeItem({
            item_key: "policy_renewal:1",
            title: "qa-verify-home-policy",
            kind: "policy_renewal",
            source_table: "policy",
          }),
        ],
        viewMode: "boxes",
      });

      await user.click(screen.getByTestId("screen-header-collapse-btn"));
      expect(document.querySelector(".screen-header--collapsed")).not.toBeNull();

      const infoButton = screen.getByRole("button", { name: "About reminder exclusions" });
      expect(infoButton).toHaveTextContent("?");
      expect(infoButton).toHaveAttribute("aria-expanded", "false");
      await user.click(infoButton);

      const panel = screen.getByTestId("ag-exclusion-note");
      expect(panel.id).toBe("reminders-info-panel");
      expect(document.querySelector(".reminders-info")?.contains(panel)).toBe(true);
      expect(infoButton).toHaveAttribute("aria-expanded", "true");
      expect(infoButton).toHaveAttribute("aria-controls", "reminders-info-panel");
      expect(panel.style.position).toBe("fixed");
      expect(panel.style.right).toBe("auto");
      expect(panel.style.left).toBe("8px");
      expect(panel.style.width).toBe("304px");
      expect(panel.style.top).toBe("114px");
      const left = Number.parseFloat(panel.style.left);
      const top = Number.parseFloat(panel.style.top);
      const width = Number.parseFloat(panel.style.width);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left + width).toBeLessThanOrEqual(viewport.width - 8);
      expect(top).toBeGreaterThanOrEqual(8);
      expect(top + anchor.panelHeight).toBeLessThanOrEqual(viewport.height - 8);

      viewport.width = 900;
      viewport.height = 800;
      anchor.left = 40;
      anchor.top = 30;
      fireEvent(window, new Event("resize"));
      expect(panel.style.left).toBe("40px");
      expect(panel.style.top).toBe("60px");
      expect(panel.style.width).toBe("352px");

      anchor.top = 100;
      fireEvent.scroll(window);
      expect(panel.style.top).toBe("130px");
      expect(document.querySelector(".screen-header--collapsed")).not.toBeNull();

      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("ag-exclusion-note")).not.toBeInTheDocument();
      expect(infoButton).toHaveFocus();
      expect(infoButton).toHaveAttribute("aria-expanded", "false");

      await user.click(infoButton);
      const reopened = screen.getByTestId("ag-exclusion-note");
      expect(reopened.style.position).toBe("fixed");
      expect(Number.parseFloat(reopened.style.left)).toBeGreaterThanOrEqual(8);
      expect(
        Number.parseFloat(reopened.style.left) + Number.parseFloat(reopened.style.width),
      ).toBeLessThanOrEqual(viewport.width - 8);

      fireEvent.pointerDown(screen.getByRole("heading", { name: "Reminders" }));
      expect(screen.queryByTestId("ag-exclusion-note")).not.toBeInTheDocument();
      expect(infoButton).toHaveAttribute("aria-expanded", "false");
    } finally {
      rectSpy.mockRestore();
      widthSpy.mockRestore();
      heightSpy.mockRestore();
    }
  });
});
