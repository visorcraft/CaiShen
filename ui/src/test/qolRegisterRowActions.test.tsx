// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { RegisterGrid } from "@/components/RegisterGrid";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { IpcClientError, type CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, FooterDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("RegisterGrid compact row actions and anchored more menu", () => {
  it("opens details by name and attachments by badge, with remaining actions in the anchored menu", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "125000",
          converted_balance_minor: "125000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          version: 3,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-closed-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          staleness: "fresh",
          last_checked: "2026-11-26",
          closed_on: "2026-10-01",
          version: 5,
        }),
      ],
    });

    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-statement.txt",
      mime_type: "text/plain",
      bytes_base64: btoa("qa-verify-attachment"),
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Show all accounts (open + closed) so both rows are visible.
    const statusFilter = screen.getByTestId("register-status-filter");
    await user.click(within(statusFilter).getByRole("button", { name: /^All/i }));
    await screen.findByTestId("balance-cell-2");

    // The account cell selects and focuses the grid without opening the drawer.
    const row1 = screen.getByTestId("balance-cell-1").closest("[role='row']") as HTMLElement;
    const accountCell = within(row1).getByRole("gridcell", { name: /qa-verify-checking/ });
    expect(within(accountCell).queryByRole("button", { name: "Details" })).not.toBeInTheDocument();
    expect(within(accountCell).queryByRole("button", { name: "Files" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("row-attachments-btn-2")).not.toBeInTheDocument();

    await user.click(accountCell);
    expect(screen.getByRole("grid")).toHaveFocus();
    expect(accountCell).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();

    await user.click(within(accountCell).getByRole("button", { name: "qa-verify-checking" }));
    const drawer = await screen.findByTestId("row-detail-drawer");
    expect(within(drawer).getByRole("heading", { name: "qa-verify-checking" })).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Close details" }));

    const badge = within(accountCell).getByRole("button", { name: "Files (1)" });
    expect(badge).toHaveTextContent(/^1$/);
    await user.click(badge);
    const attachments = await screen.findByTestId("attachments-drawer");
    await user.click(within(attachments).getByRole("button", { name: "Close" }));
    const moreBtn1 = within(row1).getByTestId("register-row-more-1");
    expect(moreBtn1).toHaveClass(
      "spreadsheet-action-btn",
      "spreadsheet-action-btn--icon",
      "register-row-more-btn",
    );
    expect(moreBtn1).toHaveAttribute("aria-haspopup", "menu");

    // Clicking the anchored button opens the row ContextMenu with all expected actions.
    await user.click(moreBtn1);
    const menu1 = await screen.findByRole("menu");
    expect(within(menu1).getByRole("menuitem", { name: "Confirm unchanged" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Open details" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Attachments" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Copy account name" })).toBeInTheDocument();
    expect(within(menu1).getByRole("menuitem", { name: "Copy balance" })).toBeInTheDocument();
    const closeItem = within(menu1).getByRole("menuitem", { name: "Close account" });
    expect(closeItem).toBeInTheDocument();

    await user.click(within(menu1).getByRole("menuitem", { name: "Open details" }));
    await user.click(within(await screen.findByTestId("row-detail-drawer")).getByRole("button", { name: "Close details" }));

    await user.click(moreBtn1);
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Attachments" }));
    await user.click(within(await screen.findByTestId("attachments-drawer")).getByRole("button", { name: "Close" }));

    // Clicking Close account inside the menu calls close_account cleanly.
    await user.click(moreBtn1);
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Close account" }));
    await waitFor(() => {
      const closeCall = backend.calls.find((c) => c.command === "close_account");
      expect(closeCall).toBeDefined();
      expect(closeCall?.args?.account_id).toBe(1);
    });

    // Closed row's anchored menu offers Reopen account.
    const moreBtn2 = screen.getByTestId("register-row-more-2");
    await user.click(moreBtn2);
    const menu2 = await screen.findByRole("menu");
    expect(within(menu2).getByRole("menuitem", { name: "Reopen account" })).toBeInTheDocument();
  });

  it("stops click propagation on register-row-more so clicking it does not steal active row selection", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-alpha",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-beta",
          kind: "savings",
          bucket: "cash",
          balance_minor: "75000",
          converted_balance_minor: "75000",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Select row 1 explicitly.
    const row1Balance = screen.getByTestId("balance-cell-1");
    await user.click(row1Balance);
    const row1 = row1Balance.closest("[role='row']") as HTMLElement;
    const row2 = screen.getByTestId("balance-cell-2").closest("[role='row']") as HTMLElement;
    expect(row1).toHaveClass("grid-row--active");
    expect(row2).not.toHaveClass("grid-row--active");

    // Clicking row 2's more button opens row 2's menu without changing active row selection to row 2.
    await user.click(screen.getByTestId("register-row-more-2"));
    await screen.findByRole("menu");
    expect(row1).toHaveClass("grid-row--active");
    expect(row2).not.toHaveClass("grid-row--active");
  });
});

const LIFE_FOOTER: FooterDto = {
  visible_total_minor: "0",
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function LifecycleHarness({
  rows,
  client,
  lockEpoch = 0,
  readOnly = false,
  onDataUpdated = async () => {},
  onLockedError = () => {},
}: {
  rows: AccountRowDto[];
  client: CaiShenClient;
  lockEpoch?: number;
  readOnly?: boolean;
  onDataUpdated?: () => Promise<void>;
  onLockedError?: () => void;
}) {
  return (
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ContextMenuProvider>
          <RegisterGrid
            client={client}
            view={{
              rows,
              footer: LIFE_FOOTER,
              snapshot: null,
              filterable_fields: ["name"],
            }}
            people={[]}
            filter={{ include_entities: true, include_closed: true, sort_by: "name", sort_desc: false }}
            statusFilter="all"
            registerTab="all"
            reportingCurrency="USD"
            reportingScale={2}
            today="2026-11-28"
            density="normal"
            savedLayout={null}
            readOnly={readOnly}
            lockEpoch={lockEpoch}
            onFilterChange={() => {}}
            onRegisterTabChange={() => {}}
            onSaveLayout={() => {}}
            onSelectRow={() => {}}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

async function chooseRowAction(rowId: number, name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByTestId(`register-row-more-${rowId}`));
  await user.click(await screen.findByRole("menuitem", { name }));
}

describe("Register close and reopen lifecycle guards", () => {
  const openRow = makeQaRow({
    id: 1,
    name: "qa-verify-checking",
    kind: "checking",
    bucket: "cash",
    balance_minor: "100",
    converted_balance_minor: "100",
    version: 4,
    closed_on: null,
  });

  it("dedups close while the RPC and refresh are in flight, then reopens with the closed version", async () => {
    const closeGate = deferred<AccountRowDto>();
    const refreshGate = deferred<void>();
    const closedRow = { ...openRow, closed_on: "2026-11-28", version: 9 };
    const closeAccount = vi.fn(() => closeGate.promise);
    const reopenAccount = vi.fn(async () => ({ ...closedRow, closed_on: null, version: 10 }));
    const onDataUpdated = vi.fn(() => refreshGate.promise);
    render(
      <LifecycleHarness
        rows={[openRow]}
        client={{ closeAccount, reopenAccount } as unknown as CaiShenClient}
        onDataUpdated={onDataUpdated}
      />,
    );

    await chooseRowAction(1, "Close account");
    await waitFor(() => expect(closeAccount).toHaveBeenCalledTimes(1));
    expect(closeAccount).toHaveBeenCalledWith(1, "2026-11-28", 4);
    await chooseRowAction(1, "Close account");
    expect(closeAccount).toHaveBeenCalledTimes(1);

    closeGate.resolve(closedRow);
    await waitFor(() => expect(onDataUpdated).toHaveBeenCalledTimes(1));
    await chooseRowAction(1, "Close account");
    expect(closeAccount).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("toast-card")).not.toBeInTheDocument();

    refreshGate.resolve();
    expect(await screen.findByTestId("toast-card")).toHaveTextContent("Marked qa-verify-checking as closed.");
    fireEvent.click(screen.getByTestId("toast-action-btn"));
    await waitFor(() => expect(reopenAccount).toHaveBeenCalledTimes(1));
    expect(reopenAccount).toHaveBeenCalledWith(1, 9);
    expect(await screen.findByTestId("toast-card")).toHaveTextContent("Reopened qa-verify-checking.");
  });

  it("toasts a direct reopen and rejects a stale toast action after a conflicting version", async () => {
    const closed = { ...openRow, closed_on: "2026-10-01", version: 5 };
    const reopenAccount = vi.fn(async () => ({ ...closed, closed_on: null, version: 6 }));
    const { unmount } = render(
      <LifecycleHarness
        rows={[closed]}
        client={{ closeAccount: vi.fn(), reopenAccount } as unknown as CaiShenClient}
      />,
    );
    await chooseRowAction(1, "Reopen account");
    expect(await screen.findByTestId("toast-card")).toHaveTextContent("Reopened qa-verify-checking.");
    expect(reopenAccount).toHaveBeenCalledWith(1, 5);
    unmount();

    const conflictClosed = { ...openRow, closed_on: "2026-11-28", version: 9 };
    const conflictReopen = vi.fn(async () => {
      throw new IpcClientError("conflict");
    });
    const onDataUpdated = vi.fn(async () => {});
    render(
      <LifecycleHarness
        rows={[openRow]}
        client={
          {
            closeAccount: vi.fn(async () => conflictClosed),
            reopenAccount: conflictReopen,
          } as unknown as CaiShenClient
        }
        onDataUpdated={onDataUpdated}
      />,
    );
    await chooseRowAction(1, "Close account");
    onDataUpdated.mockClear();
    fireEvent.click(await screen.findByTestId("toast-action-btn"));
    await waitFor(() => expect(conflictReopen).toHaveBeenCalledWith(1, 9));
    await waitFor(() => expect(onDataUpdated).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("register-banner")).not.toBeInTheDocument();
    expect(screen.queryByText("Reopened qa-verify-checking.")).not.toBeInTheDocument();
  });

  it("still toasts after a generic refresh failure and skips the toast when refresh reports locked", async () => {
    const closedRow = { ...openRow, closed_on: "2026-11-28", version: 9 };
    const closeAccount = vi.fn(async () => closedRow);
    const onDataUpdated = vi.fn(async () => {
      throw new Error("qa-verify-refresh");
    });
    const { unmount } = render(
      <LifecycleHarness
        rows={[openRow]}
        client={{ closeAccount, reopenAccount: vi.fn() } as unknown as CaiShenClient}
        onDataUpdated={onDataUpdated}
      />,
    );
    await chooseRowAction(1, "Close account");
    expect(await screen.findByTestId("toast-card")).toHaveTextContent("Marked qa-verify-checking as closed.");
    unmount();

    const onLockedError = vi.fn();
    const lockedRefresh = vi.fn(async () => {
      throw new IpcClientError("locked");
    });
    render(
      <LifecycleHarness
        rows={[openRow]}
        client={{ closeAccount: vi.fn(async () => closedRow), reopenAccount: vi.fn() } as unknown as CaiShenClient}
        onDataUpdated={lockedRefresh}
        onLockedError={onLockedError}
      />,
    );
    await chooseRowAction(1, "Close account");
    await waitFor(() => expect(onLockedError).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("toast-card")).not.toBeInTheDocument();
  });

  it("does not close in read-only mode or after the lock epoch changes", async () => {
    const closeAccount = vi.fn();
    const { rerender } = render(
      <LifecycleHarness
        rows={[openRow]}
        client={{ closeAccount, reopenAccount: vi.fn() } as unknown as CaiShenClient}
        readOnly
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByTestId("register-row-more-1"));
    const disabled = await screen.findByRole("menuitem", { name: "Close account" });
    expect(disabled).toBeDisabled();
    fireEvent.click(disabled);
    expect(closeAccount).not.toHaveBeenCalled();

    const gate = deferred<AccountRowDto>();
    const pendingClose = vi.fn(() => gate.promise);
    const onDataUpdated = vi.fn(async () => {});
    rerender(
      <LifecycleHarness
        rows={[openRow]}
        client={{ closeAccount: pendingClose, reopenAccount: vi.fn() } as unknown as CaiShenClient}
        onDataUpdated={onDataUpdated}
        lockEpoch={0}
        readOnly={false}
      />,
    );
    await chooseRowAction(1, "Close account");
    await waitFor(() => expect(pendingClose).toHaveBeenCalledTimes(1));
    rerender(
      <LifecycleHarness
        rows={[openRow]}
        client={{ closeAccount: pendingClose, reopenAccount: vi.fn() } as unknown as CaiShenClient}
        onDataUpdated={onDataUpdated}
        lockEpoch={3}
      />,
    );
    gate.resolve({ ...openRow, closed_on: "2026-11-28", version: 9 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.queryByTestId("toast-card")).not.toBeInTheDocument();
  });

  it("ignores the toast Reopen action after the book locks", async () => {
    const closedRow = { ...openRow, closed_on: "2026-11-28", version: 9 };
    const reopenAccount = vi.fn(async () => ({ ...closedRow, closed_on: null, version: 10 }));
    const { rerender } = render(
      <LifecycleHarness
        rows={[openRow]}
        client={
          {
            closeAccount: vi.fn(async () => closedRow),
            reopenAccount,
          } as unknown as CaiShenClient
        }
        lockEpoch={1}
      />,
    );
    await chooseRowAction(1, "Close account");
    expect(await screen.findByTestId("toast-card")).toHaveTextContent("Marked qa-verify-checking as closed.");
    rerender(
      <LifecycleHarness
        rows={[openRow]}
        client={
          {
            closeAccount: vi.fn(async () => closedRow),
            reopenAccount,
          } as unknown as CaiShenClient
        }
        lockEpoch={2}
      />,
    );
    fireEvent.click(screen.getByTestId("toast-action-btn"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reopenAccount).not.toHaveBeenCalled();
  });
});
