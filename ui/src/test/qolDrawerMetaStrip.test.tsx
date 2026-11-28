// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RowDetailDrawer, type RowDetailDrawerProps } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto } from "@/ipc/types";

function makeRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 201,
    name: "qa-verify-meta-checking",
    kind: "checking",
    subtype: "High-Yield",
    bucket: "cash",
    currency: "USD",
    currency_scale: 2,
    balance_minor: "250000",
    converted_balance_minor: "250000",
    last_checked: "2026-04-10",
    staleness: "fresh",
    version: 3,
    is_joint: false,
    business: false,
    counts_toward_net_worth: true,
    owner_names: ["qa-verify-adult-1"],
    owner_ids: [1],
    primary_owner_color: "#2563eb",
    notes: null,
    has_secret_note: false,
    ...overrides,
  };
}

function renderDrawer(props: Partial<RowDetailDrawerProps> = {}) {
  const client = {
    listBalanceObservations: vi.fn(async () => []),
  } as unknown as CaiShenClient;
  const defaultProps: RowDetailDrawerProps = {
    client,
    row: makeRow(),
    today: "2026-04-15",
    lockEpoch: 1,
    onClose: vi.fn(),
    onLockedError: vi.fn(),
    ...props,
  };
  return render(
    <I18nProvider dateFormat="iso">
      <ToastProvider>
        <RowDetailDrawer {...defaultProps} />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("RowDetailDrawer top metadata summary chips and attachments shortcut", () => {
  it("renders Open status, localized kind + subtype, currency, owner dot + names, and omits excluded badge when included in net worth", () => {
    renderDrawer({
      row: makeRow({
        kind: "checking",
        subtype: "High-Yield",
        currency: "EUR",
        owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
        primary_owner_color: "#16a34a",
        counts_toward_net_worth: true,
      }),
    });

    const strip = screen.getByTestId("drawer-meta-strip");
    expect(strip).toBeInTheDocument();

    const statusChip = within(strip).getByTestId("drawer-status-chip");
    expect(statusChip).toHaveTextContent("Open");
    expect(statusChip).toHaveClass("badge--fresh");

    expect(within(strip).getByTestId("drawer-kind-chip")).toHaveTextContent(
      "Checking · High-Yield",
    );

    const currencyChip = within(strip).getByTestId("drawer-currency-chip");
    expect(currencyChip).toHaveTextContent("EUR");
    expect(currencyChip).toHaveClass("mono-num");

    const ownersChip = within(strip).getByTestId("drawer-owners-chip");
    expect(ownersChip).toHaveTextContent("qa-verify-adult-1, qa-verify-adult-2");
    const ownerDot = ownersChip.querySelector(".owner-dot") as HTMLElement | null;
    expect(ownerDot).not.toBeNull();
    expect(ownerDot?.style.backgroundColor).toBe("rgb(22, 163, 74)");

    expect(within(strip).queryByTestId("drawer-excluded-chip")).toBeNull();
    expect(within(strip).queryByTestId("drawer-attachments-shortcut")).toBeNull();
  });

  it("renders Closed status with strict UTC civil date, kind without subtype when empty, and excluded-from-net-worth badge only when excluded", () => {
    renderDrawer({
      row: makeRow({
        kind: "savings",
        subtype: null,
        closed_on: "2026-03-01",
        counts_toward_net_worth: false,
      }),
    });

    const strip = screen.getByTestId("drawer-meta-strip");

    const statusChip = within(strip).getByTestId("drawer-status-chip");
    expect(statusChip).toHaveTextContent("Closed · 2026-03-01");
    expect(statusChip).toHaveClass("badge--aging");

    expect(within(strip).getByTestId("drawer-kind-chip")).toHaveTextContent("Savings");
    expect(within(strip).getByTestId("drawer-kind-chip")).not.toHaveTextContent("·");

    const excludedChip = within(strip).getByTestId("drawer-excluded-chip");
    expect(excludedChip).toHaveTextContent("Excluded from net worth");
    expect(excludedChip).toHaveClass("badge--aging");
  });

  it("displays exact attachment count on the shortcut pill and invokes onOpenAttachments(row) on click", () => {
    const onOpenAttachments = vi.fn();
    const row = makeRow({ id: 305, name: "qa-verify-attached-account" });

    const { rerender } = renderDrawer({
      row,
      attachmentCount: 3,
      onOpenAttachments,
    });

    const shortcut = screen.getByTestId("drawer-attachments-shortcut");
    expect(shortcut).toHaveTextContent("Files (3)");
    expect(shortcut).toHaveClass("mono-num");
    expect(shortcut.querySelector("svg")).not.toBeNull();

    fireEvent.click(shortcut);
    expect(onOpenAttachments).toHaveBeenCalledTimes(1);
    expect(onOpenAttachments).toHaveBeenCalledWith(row);

    const client = {
      listBalanceObservations: vi.fn(async () => []),
    } as unknown as CaiShenClient;

    rerender(
      <I18nProvider dateFormat="iso">
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={row}
            today="2026-04-15"
            lockEpoch={1}
            attachmentCount={0}
            onOpenAttachments={onOpenAttachments}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("drawer-attachments-shortcut")).toHaveTextContent("Files (0)");
  });
});
