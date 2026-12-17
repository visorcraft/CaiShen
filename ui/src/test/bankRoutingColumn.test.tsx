// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { TableColumnsProvider } from "@/components/TableColumns";
import { BankAccountsSpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { CashAccountRowDto, RegisterLayoutDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeCashRow(
  id: number,
  name: string,
  routingNumber: string | null,
): CashAccountRowDto {
  return {
    account: makeQaRow({
      id,
      name,
      kind: "checking",
      bucket: "cash",
      balance_minor: "420000",
      converted_balance_minor: "420000",
      last_checked: "2026-11-20",
      staleness: "fresh",
      closed_on: null,
    }),
    apy_bps: 25,
    has_account_number: false,
    has_member_number: false,
    routing_number: routingNumber,
  };
}

function makeClient(): CaiShenClient {
  return {
    revealSecret: vi.fn(async () => ({ value: "123" })),
    copySecretToClipboard: vi.fn(async () => ({
      copied: true,
      auto_clear_supported: true,
      clear_after_seconds: 20,
    })),
  } as unknown as CaiShenClient;
}

/** Mirrors App.tsx: saving a layout feeds back into `register_layouts`. */
function Harness({ rows }: { rows: readonly CashAccountRowDto[] }) {
  const [layouts, setLayouts] = useState<Record<string, RegisterLayoutDto>>({});
  return (
    <TableColumnsProvider
      registerLayouts={layouts}
      onSaveRegisterLayout={(key, layout) =>
        setLayouts((prev) => ({ ...prev, [key]: layout }))
      }
    >
      <BankAccountsSpreadsheet
        client={makeClient()}
        rows={rows}
        today="2026-11-26"
        reportingCurrency="USD"
        reportingScale={2}
        onDataUpdated={async () => {}}
        onLockedError={() => {}}
      />
    </TableColumnsProvider>
  );
}

function renderSheet(rows: readonly CashAccountRowDto[]) {
  render(
    <I18nProvider>
      <ToastProvider>
        <ContextMenuProvider>
          <Harness rows={rows} />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>,
  );
}

/** Header labels without the sort-direction arrow the active column appends. */
function headerNames(): string[] {
  return Array.from(
    screen.getByTestId("bank-accounts-spreadsheet").querySelectorAll("thead th"),
  ).map((th) => (th.textContent ?? "").replace(/[▲▼]$/, ""));
}

describe("Bank Accounts spreadsheet Routing # column", () => {
  it("shows Routing # on by default, right after Acc #, with a dash when unset", () => {
    renderSheet([
      makeCashRow(1, "qa-verify-routing-checking", "000000021"),
      makeCashRow(2, "qa-verify-no-routing-checking", null),
    ]);

    const names = headerNames();
    expect(names).toHaveLength(13);
    expect(names.slice(0, 5)).toEqual([
      "Bank / Account",
      "Type",
      "Acc #",
      "Routing #",
      "Owner",
    ]);

    expect(screen.getByTestId("bank-sheet-routing-1")).toHaveTextContent("000000021");
    expect(screen.getByTestId("bank-sheet-routing-2")).toHaveTextContent("-");
  });

  it("renders Routing # as a sortable, hideable column in Manage Columns", async () => {
    const user = userEvent.setup();
    renderSheet([makeCashRow(1, "qa-verify-routing-checking", "000000021")]);

    const sheet = screen.getByTestId("bank-accounts-spreadsheet");
    const header = within(sheet).getByRole("columnheader", { name: /Routing #/ });
    expect(header.querySelector("button.spreadsheet-sort-btn")).not.toBeNull();

    await user.click(screen.getByTestId("bank-accounts-columns-btn"));
    const panel = await screen.findByTestId("bank-accounts-columns-panel");
    const toggle = within(panel).getByTestId(
      "bank-accounts-col-toggle-routing",
    ) as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    await user.click(toggle);
    await waitFor(() => {
      expect(headerNames()).not.toContain("Routing #");
    });
    expect(screen.queryByTestId("bank-sheet-routing-1")).not.toBeInTheDocument();
  });

  it("shows Routing # on the Bank Accounts page spreadsheet", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-routing-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "420000",
          converted_balance_minor: "420000",
          last_checked: "2026-11-20",
          staleness: "fresh",
          login_url: null,
          closed_on: null,
        }),
      ],
    });
    await backend.client.setCashAccountExtras({
      account_id: 1,
      apy_bps: 25,
      routing_number: "000000021",
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await user.click(await screen.findByTestId("bank-accounts-view-mode-spreadsheet"));
    const sheet = await screen.findByTestId("bank-accounts-spreadsheet");

    expect(within(sheet).getByRole("columnheader", { name: /Routing #/ })).toBeInTheDocument();
    expect(screen.getByTestId("bank-sheet-routing-1")).toHaveTextContent("000000021");
  });
});
