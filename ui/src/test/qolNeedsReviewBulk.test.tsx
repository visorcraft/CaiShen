// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { IpcClientError } from "@/ipc/client";
import type { AccountRowDto, NeedsReviewDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeReviewData(rows: AccountRowDto[], today = "2026-11-26"): NeedsReviewDto {
  return {
    today,
    rows,
    footer: {
      visible_total_minor: "900000",
      household_total_minor: "900000",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    },
    snapshot: null,
  };
}

function makeStaleRows(): AccountRowDto[] {
  return [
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
    makeQaRow({
      id: 102,
      name: "qa-verify-beta-savings",
      kind: "savings",
      staleness: "stale",
      balance_minor: "250000",
      converted_balance_minor: "250000",
      last_checked: "2026-08-02",
      version: 3,
    }),
    makeQaRow({
      id: 103,
      name: "qa-verify-gamma-brokerage",
      kind: "brokerage",
      staleness: "stale",
      balance_minor: "500000",
      converted_balance_minor: "500000",
      last_checked: "2026-08-03",
      version: 4,
    }),
  ];
}

function renderReviewSheet(opts: {
  rows?: AccountRowDto[];
  readOnly?: boolean;
  confirmBeforeDelete?: boolean;
  onDataUpdated?: () => Promise<void>;
  onLockedError?: () => void;
}) {
  const rows = opts.rows ?? makeStaleRows();
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-26",
    accounts: rows,
  });
  const onDataUpdated = opts.onDataUpdated ?? vi.fn().mockResolvedValue(undefined);
  const onLockedError = opts.onLockedError ?? vi.fn();
  const onSelectRow = vi.fn();
  const confirmBeforeDelete = opts.confirmBeforeDelete ?? false;

  const view = (lockEpoch: number) => (
    <I18nProvider initialLocale="en">
      <ConfirmDialogProvider confirmBeforeDelete={confirmBeforeDelete} lockEpoch={lockEpoch}>
        <ToastProvider>
          <ContextMenuProvider>
            <NeedsReviewScreen
              client={backend.client}
              data={makeReviewData(rows)}
              reportingCurrency="USD"
              reportingScale={2}
              viewMode="spreadsheet"
              readOnly={opts.readOnly ?? false}
              confirmBeforeDelete={confirmBeforeDelete}
              lockEpoch={lockEpoch}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
              onSelectRow={onSelectRow}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </ConfirmDialogProvider>
    </I18nProvider>
  );

  const utils = render(view(0));

  return {
    ...utils,
    backend,
    rows,
    onDataUpdated,
    onLockedError,
    rerenderEpoch: (lockEpoch: number) => utils.rerender(view(lockEpoch)),
  };
}

describe("Iteration 012: Needs Review Spreadsheet bulk selection and actions", () => {
  it("supports individual selection, Shift+Click range selection, Select All indeterminate state, and Clear selection", async () => {
    const user = userEvent.setup();
    renderReviewSheet({});

    const selectAll = screen.getByTestId("review-select-all") as HTMLInputElement;
    const cb101 = screen.getByTestId("review-select-101") as HTMLInputElement;
    const cb102 = screen.getByTestId("review-select-102") as HTMLInputElement;
    const cb103 = screen.getByTestId("review-select-103") as HTMLInputElement;

    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();
    expect(selectAll.checked).toBe(false);
    expect(selectAll.indeterminate).toBe(false);

    // Individual selection
    await user.click(cb101);
    expect(cb101.checked).toBe(true);
    expect(selectAll.indeterminate).toBe(true);
    expect(screen.getByTestId("review-bulk-bar")).toBeInTheDocument();
    expect(screen.getByTestId("review-bulk-count")).toHaveTextContent("1 selected");

    // Shift+Click row 103 selects range 101..103
    fireEvent.click(cb103, { shiftKey: true });
    expect(cb101.checked).toBe(true);
    expect(cb102.checked).toBe(true);
    expect(cb103.checked).toBe(true);
    expect(selectAll.checked).toBe(true);
    expect(selectAll.indeterminate).toBe(false);
    expect(screen.getByTestId("review-bulk-count")).toHaveTextContent("3 selected");

    // Toggle Select All off clears all visible
    await user.click(selectAll);
    expect(cb101.checked).toBe(false);
    expect(cb102.checked).toBe(false);
    expect(cb103.checked).toBe(false);
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();

    // Toggle Select All on, then Clear selection button
    await user.click(selectAll);
    expect(screen.getByTestId("review-bulk-count")).toHaveTextContent("3 selected");
    await user.click(screen.getByTestId("review-bulk-clear-btn"));
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();
    expect(cb101.checked).toBe(false);
  });

  it("bulk confirms selected rows unchanged, refreshes once, clears selection, and emits summary banner and toast", async () => {
    const user = userEvent.setup();
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);
    const { backend } = renderReviewSheet({ onDataUpdated });

    const saveSpy = vi.spyOn(backend.client, "saveBalance");

    await user.click(screen.getByTestId("review-select-101"));
    await user.click(screen.getByTestId("review-select-103"));
    expect(screen.getByTestId("review-bulk-count")).toHaveTextContent("2 selected");

    await user.click(screen.getByTestId("review-bulk-confirm-btn"));

    await waitFor(() => {
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });

    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(saveSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        account_id: 101,
        expected_version: 2,
        edit: { kind: "confirm_unchanged" },
      }),
      expect.any(Object),
    );
    expect(saveSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        account_id: 103,
        expected_version: 4,
        edit: { kind: "confirm_unchanged" },
      }),
      expect.any(Object),
    );

    // Selection cleared after bulk operation
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();

    // Single toast shows bulk confirmation summary (no duplicate banner + toast)
    const matches = await screen.findAllByText("Confirmed 2 accounts unchanged.");
    expect(matches).toHaveLength(1);
  });

  it("bulk marks selected open rows closed, refreshes once, clears selection, and emits summary", async () => {
    const user = userEvent.setup();
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);
    const { backend } = renderReviewSheet({ onDataUpdated });

    const closeSpy = vi.spyOn(backend.client, "closeAccount");

    await user.click(screen.getByTestId("review-select-101"));
    await user.click(screen.getByTestId("review-select-102"));
    await user.click(screen.getByTestId("review-bulk-close-btn"));

    await waitFor(() => {
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });

    expect(closeSpy).toHaveBeenCalledTimes(2);
    expect(closeSpy).toHaveBeenNthCalledWith(1, 101, "2026-11-26", 2);
    expect(closeSpy).toHaveBeenNthCalledWith(2, 102, "2026-11-26", 3);
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();

    const matches = await screen.findAllByText("Marked 2 accounts as closed.");
    expect(matches).toHaveLength(1);
  });

  it("aborts bulk confirm immediately on locked error and invokes onLockedError", async () => {
    const user = userEvent.setup();
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);
    const onLockedError = vi.fn();
    const { backend } = renderReviewSheet({ onDataUpdated, onLockedError });

    const saveSpy = vi
      .spyOn(backend.client, "saveBalance")
      .mockRejectedValueOnce(new IpcClientError("locked"));

    await user.click(screen.getByTestId("review-select-all"));
    await user.click(screen.getByTestId("review-bulk-confirm-btn"));

    await waitFor(() => {
      expect(onLockedError).toHaveBeenCalledTimes(1);
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(onDataUpdated).not.toHaveBeenCalled();
  });

  it("disables selection checkboxes and hides bulk action bar in readOnly mode", () => {
    renderReviewSheet({ readOnly: true });

    const selectAll = screen.getByTestId("review-select-all") as HTMLInputElement;
    const cb101 = screen.getByTestId("review-select-101") as HTMLInputElement;
    expect(selectAll).toBeDisabled();
    expect(cb101).toBeDisabled();
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();
  });

  it("confirms bulk close with the eligible open count and skips IPC when cancelled", async () => {
    const rows = [
      ...makeStaleRows(),
      makeQaRow({
        id: 104,
        name: "qa-verify-already-closed",
        kind: "checking",
        staleness: "stale",
        closed_on: "2026-01-01",
        balance_minor: "1000",
        converted_balance_minor: "1000",
        version: 9,
      }),
    ];
    const { backend } = renderReviewSheet({ rows, confirmBeforeDelete: true });
    const closeSpy = vi.spyOn(backend.client, "closeAccount");

    fireEvent.click(screen.getByTestId("review-select-101"));
    fireEvent.click(screen.getByTestId("review-bulk-close-btn"));
    expect(await screen.findByTestId("confirm-dialog-message")).toHaveTextContent(
      "Mark 1 selected account as closed?",
    );
    fireEvent.click(screen.getByTestId("confirm-dialog-cancel"));
    await waitFor(() => {
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    });
    expect(closeSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("review-bulk-count")).toHaveTextContent("1 selected");

    fireEvent.click(screen.getByTestId("review-select-102"));
    fireEvent.click(screen.getByTestId("review-select-104"));
    fireEvent.click(screen.getByTestId("review-bulk-close-btn"));

    expect(await screen.findByTestId("confirm-dialog-message")).toHaveTextContent(
      "Mark 2 selected accounts as closed?",
    );
    fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(2);
    });
    expect(closeSpy).toHaveBeenNthCalledWith(1, 101, "2026-11-26", 2);
    expect(closeSpy).toHaveBeenNthCalledWith(2, 102, "2026-11-26", 3);
    expect(closeSpy.mock.calls.some((call) => call[0] === 104)).toBe(false);
  });

  it("skips the bulk close confirmation when confirmBeforeDelete is false", async () => {
    const { backend } = renderReviewSheet({ confirmBeforeDelete: false });
    const closeSpy = vi.spyOn(backend.client, "closeAccount");

    fireEvent.click(screen.getByTestId("review-select-101"));
    fireEvent.click(screen.getByTestId("review-bulk-close-btn"));

    expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("reports partial bulk close success when one close conflicts", async () => {
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);
    const { backend } = renderReviewSheet({ onDataUpdated, confirmBeforeDelete: false });
    vi.spyOn(backend.client, "closeAccount")
      .mockResolvedValueOnce(
        makeQaRow({ id: 101, closed_on: "2026-11-26", version: 3 }),
      )
      .mockRejectedValueOnce(new IpcClientError("conflict"));

    fireEvent.click(screen.getByTestId("review-select-101"));
    fireEvent.click(screen.getByTestId("review-select-102"));
    fireEvent.click(screen.getByTestId("review-bulk-close-btn"));

    await waitFor(() => {
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });
    const matches = await screen.findAllByText("Completed 1; 1 failed.");
    expect(matches).toHaveLength(1);
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();
  });

  it("aborts the rest of a bulk close when lockEpoch changes mid-batch", async () => {
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);
    const { backend, rerenderEpoch } = renderReviewSheet({
      onDataUpdated,
      confirmBeforeDelete: false,
    });
    let release!: (row: AccountRowDto) => void;
    const gate = new Promise<AccountRowDto>((resolve) => {
      release = resolve;
    });
    const closeSpy = vi.spyOn(backend.client, "closeAccount").mockImplementationOnce(() => gate);

    fireEvent.click(screen.getByTestId("review-select-101"));
    fireEvent.click(screen.getByTestId("review-select-102"));
    fireEvent.click(screen.getByTestId("review-bulk-close-btn"));

    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
    rerenderEpoch(1);

    await act(async () => {
      release(makeQaRow({ id: 101, closed_on: "2026-11-26", version: 3 }));
      await Promise.resolve();
    });

    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Marked .* as closed/)).not.toBeInTheDocument();
  });

  it("aborts the rest of a bulk confirm when lockEpoch changes mid-batch", async () => {
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);
    const onLockedError = vi.fn();
    const { backend, rerenderEpoch } = renderReviewSheet({ onDataUpdated, onLockedError });
    let release!: (value: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const saveSpy = vi.spyOn(backend.client, "saveBalance").mockImplementationOnce(() => gate as never);

    fireEvent.click(screen.getByTestId("review-select-101"));
    fireEvent.click(screen.getByTestId("review-select-103"));
    fireEvent.click(screen.getByTestId("review-bulk-confirm-btn"));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
    rerenderEpoch(1);

    await act(async () => {
      release({ outcome: "confirmed" });
      await Promise.resolve();
    });

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
    expect(screen.queryByText(/Confirmed/)).not.toBeInTheDocument();
  });
});
