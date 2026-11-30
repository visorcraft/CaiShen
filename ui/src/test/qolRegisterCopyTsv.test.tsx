// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { RegisterGrid } from "@/components/RegisterGrid";
import { ToastProvider } from "@/components/ToastProvider";
import type {
  AccountRowDto,
  AccountsViewDto,
  CustomColumnDefDto,
  CustomColumnValueDto,
  RegisterFilterDto,
  RegisterLayoutDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function makeAccountsView(rows: AccountRowDto[]): AccountsViewDto {
  return {
    rows,
    footer: {
      visible_total_minor: "0",
      person_share_minor: null,
      household_total_minor: "0",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
      open_card_balance_total_minor: null,
    },
    snapshot: null,
    filterable_fields: ["name", "kind", "bucket", "notes"],
  };
}

describe("RegisterGrid formula-safe Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies visible filtered and sorted rows respecting hidden columns and custom columns, neutralizes formulas, shows toast, and fires zero extra IPCs", async () => {
    const writeText = mockClipboardWrite();
    const rows: AccountRowDto[] = [
      makeQaRow({
        id: 1,
        name: "qa-verify-zeta-checking",
        kind: "checking",
        bucket: "cash",
        balance_minor: "250000",
        converted_balance_minor: "250000",
        staleness: "fresh",
        last_checked: "2026-11-26",
        notes: "=SUM(A1:A5)\tnotes",
        owner_ids: [1],
        owner_names: ["qa-verify-adult-1"],
      }),
      makeQaRow({
        id: 2,
        name: "qa-verify-alpha-checking",
        kind: "checking",
        bucket: "cash",
        balance_minor: "-12500",
        converted_balance_minor: "-12500",
        staleness: "stale",
        last_checked: "2026-09-01",
        notes: "+cmd|' /C calc'!A0",
        owner_ids: [1],
        owner_names: ["qa-verify-adult-1"],
      }),
      makeQaRow({
        id: 3,
        name: "qa-verify-beta-savings",
        kind: "savings",
        bucket: "cash",
        balance_minor: "99000",
        converted_balance_minor: "99000",
        staleness: "fresh",
        last_checked: "2026-11-26",
        notes: "Should be filtered out by quick search",
        owner_ids: [1],
        owner_names: ["qa-verify-adult-1"],
      }),
    ];

    const customDefs: CustomColumnDefDto[] = [
      {
        id: 10,
        register: "account",
        name: "Tier",
        col_type: "text",
        sort_order: 1,
        version: 1,
      },
    ];
    const customValues: CustomColumnValueDto[] = [
      { id: 101, column_def_id: 10, record_id: 1, value_text: "=HYPERLINK(\"https://example.com\")", version: 1 },
      { id: 102, column_def_id: 10, record_id: 2, value_text: "Gold", version: 1 },
    ];

    // Custom layout: show only Name, Balance, Notes, and custom:10 (in that order); hide all others.
    const savedLayout: RegisterLayoutDto = {
      order: ["name", "balance", "notes", "custom:10"],
      hidden: [
        "owners",
        "staleness",
        "last_checked",
        "kind",
        "bucket",
        "credit_limit",
        "utilization",
        "pending_amount",
        "annual_fee",
        "due_day",
        "statement_close_day",
        "last4",
        "login",
      ],
      widths: {},
    };

    const backend = createMockBackend({ unlocked: true, accounts: rows });
    const filter: RegisterFilterDto = {
      sort_by: "name",
      sort_desc: true,
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <RegisterGrid
              client={backend.client}
              registerTab="all"
              onRegisterTabChange={() => {}}
              view={makeAccountsView(rows)}
              people={[]}
              filter={filter}
              onFilterChange={() => {}}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              density="normal"
              maskAmounts={false}
              savedLayout={savedLayout}
              onSaveLayout={() => {}}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
              onSelectRow={() => {}}
              customColumnDefs={customDefs}
              customColumnValues={customValues}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    // Quick-search filters to the two "checking" rows only.
    const searchInput = screen.getByTestId("register-quick-search");
    fireEvent.change(searchInput, { target: { value: "checking" } });

    const callsBefore = backend.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Table tools" }));
    const copyBtn = screen.getByTestId("register-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);
    expect(copyBtn.textContent).toBe("Copy TSV");

    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const lines = copied.split("\n");
    // Header + 2 matching rows, sorted descending by name (zeta then alpha).
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("Account\tBalance\tNotes\tTier");
    expect(lines[1]).toBe(
      "qa-verify-zeta-checking\t$2,500.00\t'=SUM(A1:A5) notes\t'=HYPERLINK(\"https://example.com\")",
    );
    expect(lines[2]).toBe("qa-verify-alpha-checking\t-$125.00\t'+cmd|' /C calc'!A0\tGold");
    expect(copied).not.toContain("qa-verify-beta-savings");
    expect(copied).not.toContain("Owners");

    await waitFor(() => {
      const toast = screen.getByTestId("toast-card");
      expect(toast.textContent).toContain("Copied 2 rows as TSV");
    });

    // Strictly zero extra backend IPCs triggered by Copy TSV.
    expect(backend.calls.length).toBe(callsBefore);
  });

  it("disables Copy TSV with masked hint tooltip when maskAmounts is true", () => {
    const writeText = mockClipboardWrite();
    const rows = [
      makeQaRow({
        id: 1,
        name: "qa-verify-masked-acct",
        balance_minor: "50000",
        converted_balance_minor: "50000",
      }),
    ];
    const backend = createMockBackend({ unlocked: true, accounts: rows });

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <RegisterGrid
              client={backend.client}
              registerTab="all"
              onRegisterTabChange={() => {}}
              view={makeAccountsView(rows)}
              people={[]}
              filter={{}}
              onFilterChange={() => {}}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              density="normal"
              maskAmounts={true}
              onSaveLayout={() => {}}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
              onSelectRow={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Table tools" }));
    const copyBtn = screen.getByTestId("register-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    expect(copyBtn.getAttribute("title")).toBe("Disable privacy mode to copy table");

    fireEvent.click(copyBtn);
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("toast-card")).toBeNull();
  });

  it("disables Copy TSV cleanly when quick-search yields zero rows", () => {
    const writeText = mockClipboardWrite();
    const rows = [
      makeQaRow({
        id: 1,
        name: "qa-verify-solo-acct",
        balance_minor: "10000",
        converted_balance_minor: "10000",
      }),
    ];
    const backend = createMockBackend({ unlocked: true, accounts: rows });

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <RegisterGrid
              client={backend.client}
              registerTab="all"
              onRegisterTabChange={() => {}}
              view={makeAccountsView(rows)}
              people={[]}
              filter={{}}
              onFilterChange={() => {}}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              density="normal"
              maskAmounts={false}
              onSaveLayout={() => {}}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
              onSelectRow={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Table tools" }));
    const copyBtn = screen.getByTestId("register-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);

    const searchInput = screen.getByTestId("register-quick-search");
    fireEvent.change(searchInput, { target: { value: "non-existent-account-xyz" } });

    expect(copyBtn.disabled).toBe(true);
    fireEvent.click(copyBtn);
    expect(writeText).not.toHaveBeenCalled();
  });
});
