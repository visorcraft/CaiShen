// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { RowDetailDrawer, type RowDetailDrawerProps } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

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
    staleness: "fresh",
    version: 2,
    is_joint: false,
    business: false,
    counts_toward_net_worth: true,
    owner_names: ["qa-verify-adult-1"],
    owner_ids: [1],
    primary_owner_color: "#2563eb",
    notes: "Existing note",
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
    <I18nProvider>
      <ToastProvider>
        <RowDetailDrawer {...defaultProps} />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("RowDetailDrawer previous / next account navigation", () => {
  it("displays exact position, disables Prev at index 0 and Next at last index, and omits stepper when total <= 1 or omitted", () => {
    const onNavigatePrev = vi.fn();
    const onNavigateNext = vi.fn();

    const { rerender } = renderDrawer({
      navPosition: { index: 0, total: 3 },
      onNavigatePrev,
      onNavigateNext,
    });

    expect(screen.getByTestId("drawer-row-nav")).toBeInTheDocument();
    expect(screen.getByTestId("drawer-nav-position")).toHaveTextContent("1 / 3");
    expect(screen.getByTestId("drawer-nav-prev")).toBeDisabled();
    expect(screen.getByTestId("drawer-nav-prev")).toHaveAttribute(
      "title",
      "Previous account (Alt+Up)",
    );
    expect(screen.getByTestId("drawer-nav-next")).toBeEnabled();
    expect(screen.getByTestId("drawer-nav-next")).toHaveAttribute(
      "title",
      "Next account (Alt+Down)",
    );

    const client = {
      listBalanceObservations: vi.fn(async () => []),
    } as unknown as CaiShenClient;

    // Middle index: both enabled
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow({ id: 102, name: "qa-verify-savings" })}
            today="2026-04-15"
            lockEpoch={1}
            navPosition={{ index: 1, total: 3 }}
            onNavigatePrev={onNavigatePrev}
            onNavigateNext={onNavigateNext}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("drawer-nav-position")).toHaveTextContent("2 / 3");
    expect(screen.getByTestId("drawer-nav-prev")).toBeEnabled();
    expect(screen.getByTestId("drawer-nav-next")).toBeEnabled();

    // Last index: Prev enabled, Next disabled
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow({ id: 103, name: "qa-verify-card" })}
            today="2026-04-15"
            lockEpoch={1}
            navPosition={{ index: 2, total: 3 }}
            onNavigatePrev={onNavigatePrev}
            onNavigateNext={onNavigateNext}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("drawer-nav-position")).toHaveTextContent("3 / 3");
    expect(screen.getByTestId("drawer-nav-prev")).toBeEnabled();
    expect(screen.getByTestId("drawer-nav-next")).toBeDisabled();

    // total <= 1: stepper omitted
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow()}
            today="2026-04-15"
            lockEpoch={1}
            navPosition={{ index: 0, total: 1 }}
            onNavigatePrev={onNavigatePrev}
            onNavigateNext={onNavigateNext}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.queryByTestId("drawer-row-nav")).toBeNull();

    // navPosition omitted: stepper omitted
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow()}
            today="2026-04-15"
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.queryByTestId("drawer-row-nav")).toBeNull();
  });

  it("invokes onNavigateNext / onNavigatePrev on button click and Alt+ArrowDown / Alt+ArrowUp, and pauses shortcuts during inline notes edit", () => {
    const onNavigatePrev = vi.fn();
    const onNavigateNext = vi.fn();

    renderDrawer({
      navPosition: { index: 1, total: 3 },
      onNavigatePrev,
      onNavigateNext,
    });

    fireEvent.click(screen.getByTestId("drawer-nav-next"));
    expect(onNavigateNext).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("drawer-nav-prev"));
    expect(onNavigatePrev).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "ArrowDown", altKey: true });
    expect(onNavigateNext).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "ArrowUp", altKey: true });
    expect(onNavigatePrev).toHaveBeenCalledTimes(2);

    // Enter inline notes edit mode -> Alt+ArrowUp / Alt+ArrowDown must not navigate away
    fireEvent.click(screen.getByTestId("drawer-notes-edit-btn"));
    expect(screen.getByTestId("drawer-notes-textarea")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(window, { key: "ArrowUp", altKey: true });
    expect(onNavigateNext).toHaveBeenCalledTimes(2);
    expect(onNavigatePrev).toHaveBeenCalledTimes(2);
  });

  it("steps smoothly from row 1 -> row 2 -> row 1 inside full App Register without closing the drawer", async () => {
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
          balance_minor: "100000",
          converted_balance_minor: "100000",
          last_checked: "2026-11-25",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "250000",
          converted_balance_minor: "250000",
          last_checked: "2026-11-25",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          last_checked: "2026-11-25",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Navigate to Register screen and open Details for row 1
    await user.click(await screen.findByRole("button", { name: /Register/i }));
    const balanceCell1 = await screen.findByTestId("balance-cell-1");
    const row1 = balanceCell1.closest('[role="row"]') as HTMLElement;
    await user.click(within(row1).getByRole("button", { name: "qa-verify-checking" }));

    const drawer = await screen.findByTestId("row-detail-drawer");
    expect(within(drawer).getByRole("heading", { level: 2 })).toHaveTextContent(
      "qa-verify-checking",
    );
    expect(within(drawer).getByTestId("drawer-nav-position")).toHaveTextContent("1 / 3");
    expect(within(drawer).getByTestId("drawer-nav-prev")).toBeDisabled();
    expect(within(drawer).getByTestId("drawer-nav-next")).toBeEnabled();

    // Step forward via Next button: row 1 -> row 2
    await user.click(within(drawer).getByTestId("drawer-nav-next"));
    await waitFor(() => {
      expect(within(drawer).getByRole("heading", { level: 2 })).toHaveTextContent(
        "qa-verify-savings",
      );
    });
    expect(within(drawer).getByTestId("drawer-nav-position")).toHaveTextContent("2 / 3");
    expect(within(drawer).getByTestId("drawer-nav-prev")).toBeEnabled();
    expect(within(drawer).getByTestId("drawer-nav-next")).toBeEnabled();

    // Step backward via Alt+ArrowUp: row 2 -> row 1
    fireEvent.keyDown(window, { key: "ArrowUp", altKey: true });
    await waitFor(() => {
      expect(within(drawer).getByRole("heading", { level: 2 })).toHaveTextContent(
        "qa-verify-checking",
      );
    });
    expect(within(drawer).getByTestId("drawer-nav-position")).toHaveTextContent("1 / 3");
    expect(within(drawer).getByTestId("drawer-nav-prev")).toBeDisabled();
    expect(screen.getByTestId("row-detail-drawer")).toBeInTheDocument();
  });
});
