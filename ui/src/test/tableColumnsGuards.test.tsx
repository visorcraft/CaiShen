// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { useState, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import {
  TableColumnsProvider,
  useTableColumns,
  type TableColumnDef,
} from "@/components/TableColumns";
import { BudgetSpreadsheet, CreditCardsSpreadsheet } from "@/components/spreadsheet";
import { sheetCellCopyText } from "@/components/spreadsheet/SpreadsheetPrimitives";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  BudgetLineDto,
  CardRowDto,
  NeedsReviewDto,
  RegisterLayoutDto,
  ServiceDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const dummyClient = {} as unknown as CaiShenClient;

/** Mirrors App.tsx: a saved layout feeds back into `register_layouts`. */
function ColumnsHarness({
  children,
  initial = {},
  onSave,
}: {
  children: ReactNode;
  initial?: Record<string, RegisterLayoutDto>;
  onSave?: (key: string, layout: RegisterLayoutDto) => void;
}) {
  const [layouts, setLayouts] = useState(initial);
  return (
    <TableColumnsProvider
      registerLayouts={layouts}
      onSaveRegisterLayout={(key, layout) => {
        onSave?.(key, layout);
        setLayouts((prev) => ({ ...prev, [key]: layout }));
      }}
    >
      {children}
    </TableColumnsProvider>
  );
}

function makeBudgetLine(overrides: Partial<BudgetLineDto> = {}): BudgetLineDto {
  return {
    id: 1,
    name: "qa-verify-fiber-internet",
    amount_minor: "8500",
    amount_kind: "fixed",
    cadence: "monthly",
    times_per_year: null,
    due_rule_kind: "day_of_month",
    due_day: 12,
    due_date: null,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay: true,
    url: null,
    category: "Utilities",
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
    source_differs: false,
    monthly_share_minor: "8500",
    effective_monthly_minor: "8500",
    notes: "Monthly home fiber",
    version: 1,
    ...overrides,
  };
}

function makeService(overrides: Partial<ServiceDto> = {}): ServiceDto {
  return {
    id: 10,
    name: "qa-verify-electric-plan",
    provider_name: "Example Power",
    last4: "1234",
    login_url: null,
    login_username: null,
    service_address: null,
    property_id: null,
    property_nickname: null,
    started_on: "2025-01-01",
    rate_text: "$0.14/kWh",
    rate_detail: null,
    rate_numeric_bps: null,
    rate_lock_ends_on: null,
    autopay: false,
    pay_from_account_id: null,
    pay_from_account_name: null,
    autopay_day: 20,
    prepaid_through: null,
    url: null,
    has_account_number: true,
    notes: "Fixed 12-month rate",
    version: 1,
    ...overrides,
  };
}

function makeCardRow(): CardRowDto {
  return {
    account: makeQaRow({
      id: 1,
      name: "qa-verify-card-alpha",
      kind: "credit_card",
      bucket: "liability",
      last4: "4242",
      balance_minor: "12500",
      converted_balance_minor: "12500",
      last_checked: "2026-04-10",
      staleness: "fresh",
      credit_limit_minor: "1000000",
      due_day: 15,
      annual_fee_minor: "9500",
      opened_on: "2024-01-15",
      closed_on: null,
      notes: "Primary travel card",
    }),
    has_full_number: false,
    has_expiration: true,
    has_cvv: true,
    has_pin: false,
    network: "Visa",
    product: "Sapphire",
    autopay_kind: "full_statement",
    autopay_day: 15,
    signup_bonus_status: "none",
    signup_bonus_reward_text: null,
    signup_bonus_urgent: false,
    prior_products: [],
    authorized_users: [],
    reward_rules: [],
  };
}

function makeReviewData(rows: AccountRowDto[]): NeedsReviewDto {
  return {
    today: "2026-11-26",
    rows,
    footer: {
      visible_total_minor: "150000",
      household_total_minor: "150000",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    },
    snapshot: null,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("column visibility guards", () => {
  it("hides a column from every row variant of the Budget table", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <ColumnsHarness>
            <BudgetSpreadsheet
              client={dummyClient}
              lines={[makeBudgetLine()]}
              services={[makeService()]}
              today="2026-04-15"
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts={false}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ColumnsHarness>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("budget-columns-btn"));
    fireEvent.click(screen.getByTestId("budget-col-toggle-notes"));

    const table = document.querySelector('[data-spreadsheet-table="budget"]') as HTMLTableElement;
    const headerCount = table.querySelectorAll("thead th").length;
    expect(headerCount).toBe(10);

    for (const rowId of ["bgt-sheet-bill-1", "bgt-sheet-svc-10"]) {
      const row = screen.getByTestId(rowId);
      expect(row.querySelectorAll("td")).toHaveLength(headerCount);
      expect(row.textContent).not.toContain("Monthly home fiber");
      expect(row.textContent).not.toContain("Fixed 12-month rate");
    }

    const totals = screen.getByTestId("bgt-sheet-totals");
    const span = Array.from(totals.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(span).toBe(headerCount);
  });

  it("never copies a revealed secret as cell text and routes copy through the managed button", async () => {
    const client = {
      revealSecret: vi.fn(async () => ({ value: "123" })),
      copySecretToClipboard: vi.fn(async () => ({
        copied: true,
        auto_clear_supported: true,
        clear_after_seconds: 20,
      })),
    } as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <ColumnsHarness>
            <CreditCardsSpreadsheet
              client={client}
              rows={[makeCardRow()]}
              today="2026-04-15"
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts={false}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ColumnsHarness>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-cvv"));
    fireEvent.click(screen.getByTestId("cc-sheet-cvv-1-reveal"));
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });

    const cell = screen.getByTestId("cc-sheet-cvv-1-value").closest("td") as HTMLTableCellElement;
    expect(sheetCellCopyText(cell)).toBeNull();

    const managed = cell.querySelector<HTMLButtonElement>(
      'button[data-sheet-managed-copy="true"]',
    );
    expect(managed).not.toBeNull();
    fireEvent.click(managed as HTMLButtonElement);
    await waitFor(() => {
      expect(client.copySecretToClipboard).toHaveBeenCalledWith({
        entity: "card_extras",
        id: 1,
        field: "cvv",
      });
    });
  });

  it("keeps a saved hidden id for a column the table is not rendering right now", () => {
    const onSave = vi.fn();
    const columns: readonly TableColumnDef[] = [
      { id: "date", label: "Date", locked: true },
      { id: "origin", label: "Origin" },
    ];

    function Probe() {
      const cols = useTableColumns("probe", columns);
      return (
        <>
          {cols.button}
          {cols.panel}
        </>
      );
    }

    render(
      <I18nProvider>
        <ColumnsHarness
          initial={{ "cols:probe": { order: [], hidden: ["unallocated", "origin"], widths: {} } }}
          onSave={onSave}
        >
          <Probe />
        </ColumnsHarness>
      </I18nProvider>,
    );

    // `unallocated` is absent from `columns`; un-hiding Origin must not drop its saved id.
    fireEvent.click(screen.getByTestId("probe-columns-btn"));
    fireEvent.click(screen.getByTestId("probe-col-toggle-origin"));

    expect(onSave).toHaveBeenCalledWith("cols:probe", {
      order: [],
      hidden: ["unallocated"],
      widths: {},
    });
  });

  it("refuses to save a Needs review draft while its editor column is hidden", () => {
    const rows = [
      makeQaRow({
        id: 101,
        name: "qa-verify-alpha-checking",
        kind: "checking",
        staleness: "stale",
        balance_minor: "150000",
        converted_balance_minor: "150000",
        last_checked: "2026-08-01",
        version: 2,
      }),
    ];
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26", accounts: rows });
    const saveBalance = vi.spyOn(backend.client, "saveBalance");

    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={0}>
          <ToastProvider>
            <ContextMenuProvider>
              <ColumnsHarness>
                <NeedsReviewScreen
                  client={backend.client}
                  data={makeReviewData(rows)}
                  reportingCurrency="USD"
                  reportingScale={2}
                  viewMode="spreadsheet"
                  readOnly={false}
                  confirmBeforeDelete={false}
                  lockEpoch={0}
                  onDataUpdated={async () => {}}
                  onLockedError={() => {}}
                  onSelectRow={() => {}}
                />
              </ColumnsHarness>
            </ContextMenuProvider>
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );

    // Clear the draft, then hide the editor column.
    fireEvent.change(screen.getByTestId("review-sheet-input-101"), { target: { value: "" } });
    fireEvent.click(screen.getByTestId("needs-review-columns-btn"));
    fireEvent.click(screen.getByTestId("needs-review-col-toggle-new-balance"));

    const save = screen.getByTestId("review-sheet-save-101") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(saveBalance).not.toHaveBeenCalled();

    // "Confirm unchanged" stays available.
    expect((screen.getByTestId("review-sheet-confirm-101") as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});
