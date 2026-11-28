// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RowDetailDrawer, type RowDetailDrawerProps } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, FooterDto, SaveBalanceReq, SaveBalanceResponseDto } from "@/ipc/types";

function makeRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 101,
    name: "qa-verify-checking",
    kind: "checking",
    bucket: "cash",
    currency: "USD",
    currency_scale: 2,
    balance_minor: "123456",
    converted_balance_minor: "123456",
    last_checked: "2026-04-01",
    staleness: "stale",
    version: 3,
    is_joint: false,
    business: false,
    counts_toward_net_worth: true,
    owner_names: ["Alex"],
    owner_ids: [1],
    primary_owner_color: "#2563eb",
    has_secret_note: false,
    ...overrides,
  };
}

const EMPTY_FOOTER: FooterDto = {
  visible_total_minor: "0",
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
};

function renderDrawer(props: Partial<RowDetailDrawerProps> & { client: CaiShenClient }) {
  const defaultProps: RowDetailDrawerProps = {
    row: makeRow(),
    today: "2026-04-15",
    lockEpoch: 1,
    onClose: vi.fn(),
    onLockedError: vi.fn(),
    ...props,
  };
  return render(
    <I18nProvider>
      <ToastProvider>
        <RowDetailDrawer {...defaultProps} />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("RowDetailDrawer inline quick balance update & confirm unchanged", () => {
  it("saves exact BigInt minor units with expected_version and triggers toast + refresh", async () => {
    const updatedRow = makeRow({
      balance_minor: "250050",
      converted_balance_minor: "250050",
      last_checked: "2026-04-15",
      staleness: "fresh",
      version: 4,
    });
    const saveBalance = vi.fn(
      async (_req: SaveBalanceReq): Promise<SaveBalanceResponseDto> => ({
        outcome: "applied",
        row: updatedRow,
        footer: EMPTY_FOOTER,
      }),
    );
    const client = { saveBalance } as unknown as CaiShenClient;
    const onDataUpdated = vi.fn(async () => {});
    const onRowUpdated = vi.fn();
    const onBalanceSaved = vi.fn();

    renderDrawer({
      client,
      onDataUpdated,
      onRowUpdated,
      onBalanceSaved,
    });

    const input = screen.getByTestId("drawer-quick-balance-input") as HTMLInputElement;
    expect(input.value).toBe("1234.56");

    fireEvent.change(input, { target: { value: "2,500.50" } });
    fireEvent.click(screen.getByTestId("drawer-quick-balance-save"));

    await waitFor(() => {
      expect(saveBalance).toHaveBeenCalledTimes(1);
    });

    const req = saveBalance.mock.calls[0]![0];
    expect(req.account_id).toBe(101);
    expect(req.expected_version).toBe(3);
    expect(req.edit).toEqual({
      kind: "set",
      amount_minor: "250050",
      as_of: "2026-04-15",
    });

    await waitFor(() => {
      expect(onRowUpdated).toHaveBeenCalledWith(updatedRow);
      expect(onBalanceSaved).toHaveBeenCalledTimes(1);
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByText(/Updated balance for qa-verify-checking/i)).toBeInTheDocument();
    expect(input.value).toBe("2500.50");
  });

  it("confirms balance unchanged with expected_version and triggers toast + refresh", async () => {
    const confirmedRow = makeRow({
      last_checked: "2026-04-15",
      staleness: "fresh",
      version: 4,
    });
    const saveBalance = vi.fn(
      async (_req: SaveBalanceReq): Promise<SaveBalanceResponseDto> => ({
        outcome: "confirmed",
        row: confirmedRow,
        footer: EMPTY_FOOTER,
      }),
    );
    const client = { saveBalance } as unknown as CaiShenClient;
    const onDataUpdated = vi.fn(async () => {});
    const onRowUpdated = vi.fn();

    renderDrawer({
      client,
      onDataUpdated,
      onRowUpdated,
    });

    fireEvent.click(screen.getByTestId("drawer-quick-confirm-btn"));

    await waitFor(() => {
      expect(saveBalance).toHaveBeenCalledTimes(1);
    });

    const req = saveBalance.mock.calls[0]![0];
    expect(req.account_id).toBe(101);
    expect(req.expected_version).toBe(3);
    expect(req.edit).toEqual({ kind: "confirm_unchanged" });

    await waitFor(() => {
      expect(onRowUpdated).toHaveBeenCalledWith(confirmedRow);
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });

    expect(
      screen.getByText(/Confirmed balance unchanged for qa-verify-checking/i),
    ).toBeInTheDocument();
  });

  it("shows inline validation error on invalid decimal input without calling IPC, and Escape reverts without closing drawer", async () => {
    const saveBalance = vi.fn();
    const client = { saveBalance } as unknown as CaiShenClient;
    const onClose = vi.fn();

    renderDrawer({
      client,
      onClose,
    });

    const input = screen.getByTestId("drawer-quick-balance-input") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "not-a-number" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByTestId("drawer-quick-balance-error")).toBeInTheDocument();
    expect(saveBalance).not.toHaveBeenCalled();

    // Escape while input is focused reverts draft and clears error without closing the drawer.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("1234.56");
    expect(screen.queryByTestId("drawer-quick-balance-error")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("masks balance display and quick balance input when maskAmounts is true, and disables controls on closed accounts", () => {
    const client = { saveBalance: vi.fn() } as unknown as CaiShenClient;
    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow()}
            today="2026-04-15"
            maskAmounts={true}
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const input = screen.getByTestId("drawer-quick-balance-input");
    expect(input).toHaveClass("amount-masked");

    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow({ closed_on: "2026-04-10" })}
            today="2026-04-15"
            maskAmounts={false}
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("drawer-quick-balance-input")).toBeDisabled();
    expect(screen.getByTestId("drawer-quick-balance-save")).toBeDisabled();
    expect(screen.getByTestId("drawer-quick-confirm-btn")).toBeDisabled();
    expect(screen.getByTestId("drawer-quick-balance-closed-hint")).toBeInTheDocument();
  });

  it("fences stale saveBalance responses when lockEpoch increments or row changes mid-flight", async () => {
    let resolvePending!: (res: SaveBalanceResponseDto) => void;
    const saveBalance = vi.fn(
      () =>
        new Promise<SaveBalanceResponseDto>((resolve) => {
          resolvePending = resolve;
        }),
    );
    const client = { saveBalance } as unknown as CaiShenClient;
    const onDataUpdated = vi.fn(async () => {});
    const onRowUpdated = vi.fn();
    const rowA = makeRow({ id: 101, name: "qa-verify-a", balance_minor: "10000", version: 1 });
    const rowB = makeRow({ id: 202, name: "qa-verify-b", balance_minor: "55000", version: 2 });

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowA}
            today="2026-04-15"
            lockEpoch={1}
            onDataUpdated={onDataUpdated}
            onRowUpdated={onRowUpdated}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const input = screen.getByTestId("drawer-quick-balance-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "999.99" } });
    fireEvent.click(screen.getByTestId("drawer-quick-balance-save"));
    expect(saveBalance).toHaveBeenCalledTimes(1);

    // Switch to rowB and increment lockEpoch while rowA save is still in flight.
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowB}
            today="2026-04-15"
            lockEpoch={2}
            onDataUpdated={onDataUpdated}
            onRowUpdated={onRowUpdated}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    // Draft immediately reset to rowB balance.
    expect((screen.getByTestId("drawer-quick-balance-input") as HTMLInputElement).value).toBe(
      "550.00",
    );

    // Resolve stale rowA response.
    await act(async () => {
      resolvePending({
        outcome: "applied",
        row: { ...rowA, balance_minor: "99999", version: 2 },
        footer: EMPTY_FOOTER,
      });
      await Promise.resolve();
    });

    // Stale response must be completely fenced: no callbacks, no toast, no draft overwrite.
    expect(onRowUpdated).not.toHaveBeenCalled();
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Updated balance for qa-verify-a/i)).toBeNull();
    expect((screen.getByTestId("drawer-quick-balance-input") as HTMLInputElement).value).toBe(
      "550.00",
    );
  });
});
