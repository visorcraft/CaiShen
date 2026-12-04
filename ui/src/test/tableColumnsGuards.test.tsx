// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { useState, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { useSecretActions } from "@/components/useSecretActions";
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

function makeCardRow(overrides: Partial<AccountRowDto> = {}): CardRowDto {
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
      ...overrides,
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

    // Privacy Mode is off, so the visible CVV column loads its plaintext without a Reveal click.
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    expect(screen.queryByTestId("cc-sheet-cvv-1-reveal")).toBeNull();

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
      order: ["origin"],
      hidden: ["unallocated"],
      widths: {},
    });
  });

  it("loads secrets only for the rows the sheet renders", async () => {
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
              rows={[
                makeCardRow(),
                // Zero balance: hidden while "Hide $0" is on, so its secrets must not load.
                makeCardRow({ id: 2, name: "qa-verify-card-zero", balance_minor: "0" }),
              ]}
              today="2026-04-15"
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts={false}
              showZeroBalances={false}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ColumnsHarness>
        </ToastProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    const requestedIds = (client.revealSecret as ReturnType<typeof vi.fn>).mock.calls.map(
      (call) => (call[0] as { id: number }).id,
    );
    expect(requestedIds).toContain(1);
    expect(requestedIds).not.toContain(2);
  });

  it("reloads a secret the card editor hid", async () => {
    const client = {
      revealSecret: vi.fn(async () => ({ value: "123" })),
      copySecretToClipboard: vi.fn(async () => ({
        copied: true,
        auto_clear_supported: true,
        clear_after_seconds: 20,
      })),
    } as unknown as CaiShenClient;

    // Mirrors CardsCashExtrasScreen: the sheet shares the screen's controller, and saving a card
    // edit hides that card's secrets.
    function SharedSecrets() {
      const secretActions = useSecretActions({
        client,
        lockEpoch: 0,
        onLockedError: () => {},
        onNotice: () => {},
      });
      return (
        <>
          <button
            type="button"
            data-testid="hide-card-secrets"
            onClick={() =>
              secretActions.hide(
                { entity: "card_extras", id: 1, field: "cvv" },
                { entity: "card_extras", id: 1, field: "expiration" },
              )
            }
          >
            hide
          </button>
          <CreditCardsSpreadsheet
            client={client}
            rows={[makeCardRow()]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
            secretActions={secretActions}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </>
      );
    }

    render(
      <I18nProvider>
        <ToastProvider>
          <ColumnsHarness>
            <SharedSecrets />
          </ColumnsHarness>
        </ToastProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    fireEvent.click(screen.getByTestId("hide-card-secrets"));
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    const cvvCalls = (client.revealSecret as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call) => (call[0] as { field: string }).field === "cvv",
    );
    expect(cvvCalls).toHaveLength(2);
  });

  it("purges preloaded card secrets when Privacy Mode turns on after switching to Boxes", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-card-alpha",
          kind: "credit_card",
          bucket: "liability",
          last4: "4242",
          balance_minor: "12500",
          converted_balance_minor: "12500",
          credit_limit_minor: "1000000",
          staleness: "fresh",
        }),
      ],
      secrets: { "card_extras:1:cvv": "qa-verify-cvv-123" },
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("qa-verify-cvv-123");
    });

    await user.click(screen.getByTestId("credit-cards-view-mode-boxes"));

    // Boxes keeps the manual Reveal action. The sheet's automatic plaintext must not follow it.
    await waitFor(() => {
      expect(document.body.textContent).not.toContain("qa-verify-cvv-123");
    });
    expect(screen.getByTestId("reveal-card-secret-1-cvv")).toBeTruthy();

    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    await waitFor(() => {
      expect(document.body.textContent).not.toContain("qa-verify-cvv-123");
    });
  });

  it("reloads card secrets after a refresh changes the card, and drops a deleted one", async () => {
    const values: Record<string, string> = { cvv: "123", expiration: "12/29" };
    const client = {
      revealSecret: vi.fn(async (req: { field: string }) => ({ value: values[req.field] ?? "" })),
      copySecretToClipboard: vi.fn(async () => ({
        copied: true,
        auto_clear_supported: true,
        clear_after_seconds: 20,
      })),
    } as unknown as CaiShenClient;
    const row = makeCardRow();

    function Sheet({ current }: { current: CardRowDto }) {
      return (
        <I18nProvider>
          <ToastProvider>
            <ColumnsHarness>
              <CreditCardsSpreadsheet
                client={client}
                rows={[current]}
                today="2026-04-15"
                reportingCurrency="USD"
                reportingScale={2}
                maskAmounts={false}
                onDataUpdated={async () => {}}
                onLockedError={() => {}}
              />
            </ColumnsHarness>
          </ToastProvider>
        </I18nProvider>
      );
    }

    const { rerender } = render(<Sheet current={row} />);
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });

    values.cvv = "456";
    rerender(<Sheet current={{ ...row, account: { ...row.account, version: row.account.version + 1 } }} />);
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("456");
    });

    rerender(<Sheet current={{ ...row, account: { ...row.account, version: row.account.version + 2 }, has_cvv: false }} />);
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).not.toContain("456");
    });
  });

  it("does not let a privacy toggle during an in-flight reveal fail the next pass", async () => {
    let open = false;
    const held: Array<(value: { value: string }) => void> = [];
    const client = {
      revealSecret: vi.fn(
        () =>
          new Promise<{ value: string }>((resolve) => {
            if (open) {
              resolve({ value: "456" });
              return;
            }
            held.push(resolve);
          }),
      ),
      copySecretToClipboard: vi.fn(async () => ({
        copied: true,
        auto_clear_supported: true,
        clear_after_seconds: 20,
      })),
    } as unknown as CaiShenClient;

    function Sheet({ masked }: { masked: boolean }) {
      return (
        <I18nProvider>
          <ToastProvider>
            <ColumnsHarness>
              <CreditCardsSpreadsheet
                client={client}
                rows={[makeCardRow()]}
                today="2026-04-15"
                reportingCurrency="USD"
                reportingScale={2}
                maskAmounts={masked}
                onDataUpdated={async () => {}}
                onLockedError={() => {}}
              />
            </ColumnsHarness>
          </ToastProvider>
        </I18nProvider>
      );
    }

    const { rerender } = render(<Sheet masked={false} />);
    await waitFor(() => {
      expect(held.length).toBeGreaterThan(0);
    });
    rerender(<Sheet masked />);
    rerender(<Sheet masked={false} />);
    open = true;
    for (const resolve of held) {
      resolve({ value: "old" });
    }
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("456");
    });
  });

  it("starts automatic reveals when a slot frees after the previous sheet unmounts", async () => {
    let hold = true;
    const held: Array<(value: { value: string }) => void> = [];
    const client = {
      revealSecret: vi.fn(
        () =>
          new Promise<{ value: string }>((resolve) => {
            if (!hold) {
              resolve({ value: "789" });
              return;
            }
            held.push(resolve);
          }),
      ),
      copySecretToClipboard: vi.fn(async () => ({
        copied: true,
        auto_clear_supported: true,
        clear_after_seconds: 20,
      })),
    } as unknown as CaiShenClient;
    const rows = [1, 2, 3, 4].map((id) =>
      makeCardRow({ id, name: `qa-verify-card-${id}` }),
    );

    function Sheet({ current }: { current: CardRowDto[] }) {
      return (
        <I18nProvider>
          <ToastProvider>
            <ColumnsHarness>
              <CreditCardsSpreadsheet
                client={client}
                rows={current}
                today="2026-04-15"
                reportingCurrency="USD"
                reportingScale={2}
                maskAmounts={false}
                onDataUpdated={async () => {}}
                onLockedError={() => {}}
              />
            </ColumnsHarness>
          </ToastProvider>
        </I18nProvider>
      );
    }

    const first = render(<Sheet current={rows} />);
    try {
      await waitFor(() => {
        expect(held.length).toBe(8);
      });
      first.unmount();
      render(<Sheet current={[makeCardRow({ id: 9, name: "qa-verify-card-9" })]} />);
      expect(screen.getByTestId("cc-sheet-cvv-9-value").textContent).not.toBe("789");
      hold = false;
      for (const resolve of held) {
        resolve({ value: "old" });
      }
      await waitFor(() => {
        expect(screen.getByTestId("cc-sheet-cvv-9-value").textContent).toBe("789");
      });
    } finally {
      hold = false;
      for (const resolve of held) {
        resolve({ value: "old" });
      }
    }
  });

  it("keeps the saved slot of a column the table is not rendering right now", () => {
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
          initial={{
            "cols:probe": { order: ["unallocated", "origin"], hidden: [], widths: {} },
          }}
          onSave={onSave}
        >
          <Probe />
        </ColumnsHarness>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("probe-columns-btn"));
    fireEvent.click(screen.getByTestId("probe-col-toggle-origin"));

    // `unallocated` is absent from `columns`; hiding Origin must not move it to the end.
    expect(onSave).toHaveBeenCalledWith("cols:probe", {
      order: ["unallocated", "origin"],
      hidden: ["origin"],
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
