// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import type { SaveBalanceReq } from "@/ipc/types";
import {
  computeShareBps,
  formatSharePercent,
  sumPositiveMinorUnits,
} from "@/components/spreadsheet";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Exact BigInt portfolio share helpers", () => {
  it("computes basis points and formats 1-decimal percentages with exact BigInt math", () => {
    const total = sumPositiveMinorUnits(["7500000", "2500000", null, "-50000"]);
    expect(total).toBe(10000000n);

    expect(computeShareBps("7500000", total)).toBe(7500);
    expect(computeShareBps("2500000", total)).toBe(2500);
    expect(formatSharePercent(computeShareBps("7500000", total), "-")).toBe("75.0%");
    expect(formatSharePercent(computeShareBps("2500000", total), "-")).toBe("25.0%");
    expect(formatSharePercent(10000, "-")).toBe("100.0%");

    // Unknown, blank, negative, or zero total -> null / dash
    expect(computeShareBps(null, total)).toBeNull();
    expect(computeShareBps(undefined, total)).toBeNull();
    expect(computeShareBps("-100", total)).toBeNull();
    expect(computeShareBps("7500000", 0n)).toBeNull();
    expect(formatSharePercent(null, "-")).toBe("-");

    // Zero balance with positive total -> 0.0%
    expect(computeShareBps("0", total)).toBe(0);
    expect(formatSharePercent(0, "-")).toBe("0.0%");

    // Half-up rounding and values exceeding Number.MAX_SAFE_INTEGER
    expect(computeShareBps("1", 3n)).toBe(3333);
    expect(formatSharePercent(3333, "-")).toBe("33.3%");
    expect(computeShareBps("2", 3n)).toBe(6667);
    expect(formatSharePercent(6667, "-")).toBe("66.7%");

    const hugeTotal = 100000000000000000n;
    const hugePart = 42500000000000000n;
    expect(computeShareBps(hugePart.toString(), hugeTotal)).toBe(4250);
    expect(formatSharePercent(4250, "-")).toBe("42.5%");
  });
});

describe("InvestmentsSpreadsheet and RetirementSpreadsheet compact Actions and Share % column", () => {
  function setupInvestmentsBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 11,
          name: "qa-verify-brokerage-core",
          kind: "brokerage",
          bucket: "investments",
          balance_minor: "7500000",
          converted_balance_minor: "7500000",
          last_checked: "2026-11-01",
          staleness: "aging",
          login_url: "https://broker.example.com/login",
          closed_on: null,
        }),
        makeQaRow({
          id: 12,
          name: "qa-verify-crypto-wallet",
          kind: "crypto_wallet",
          bucket: "investments",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          last_checked: "2026-11-20",
          staleness: "fresh",
          login_url: null,
          closed_on: null,
        }),
        makeQaRow({
          id: 13,
          name: "qa-verify-unknown-brokerage",
          kind: "brokerage",
          bucket: "investments",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
          login_url: null,
          closed_on: null,
        }),
        makeQaRow({
          id: 14,
          name: "qa-verify-closed-brokerage",
          kind: "brokerage",
          bucket: "investments",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-10-10",
          staleness: "fresh",
          login_url: null,
          closed_on: "2026-10-15",
        }),
      ],
    });
    backend.calls.length = 0;
    return backend;
  }

  function setupRetirementBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 21,
          name: "qa-verify-401k-plan",
          kind: "retirement",
          bucket: "retirement",
          subtype: "401(k)",
          balance_minor: "7500000",
          converted_balance_minor: "7500000",
          last_checked: "2026-11-01",
          staleness: "aging",
          login_url: "https://retire.example.com/login",
          closed_on: null,
        }),
        makeQaRow({
          id: 22,
          name: "qa-verify-roth-ira",
          kind: "retirement",
          bucket: "retirement",
          subtype: "Roth IRA",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          last_checked: "2026-11-20",
          staleness: "fresh",
          login_url: null,
          closed_on: null,
        }),
        makeQaRow({
          id: 23,
          name: "qa-verify-unknown-ira",
          kind: "retirement",
          bucket: "retirement",
          subtype: "Traditional IRA",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
          login_url: null,
          closed_on: null,
        }),
        makeQaRow({
          id: 24,
          name: "qa-verify-closed-ira",
          kind: "retirement",
          bucket: "retirement",
          subtype: "Traditional IRA",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-10-10",
          staleness: "fresh",
          login_url: null,
          closed_on: "2026-10-15",
        }),
      ],
    });
    backend.calls.length = 0;
    return backend;
  }

  it.each([
    { page: /^Investments/i, mode: "investments", sheetId: "investments", kind: "brokerage" },
    { page: /^Retirement/i, mode: "retirement", sheetId: "retirement", kind: "retirement" },
    { page: /^Education/i, mode: "education", sheetId: "retirement", kind: "education" },
    { page: /^Assets & property/i, mode: "assets-property", sheetId: "loans", kind: "loan" },
  ])("shows and masks the account number in the $mode spreadsheet", async ({ page, mode, sheetId, kind }) => {
    const user = userEvent.setup();
    const accountNumber = "qa-verify-0078";
    const backend = createMockBackend({
      unlocked: true,
      accounts: [makeQaRow({
        id: 91,
        kind,
        name: "qa-verify-numbered-account",
        last4: "0078",
        account_number: kind === "brokerage" ? null : accountNumber,
      })],
    });
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: page }));
    await user.click(await screen.findByTestId(`${mode}-view-mode-spreadsheet`));
    if (kind === "loan") await user.click(screen.getByTestId("lp-tab-loans"));

    const sheet = within(await screen.findByTestId(`${sheetId}-spreadsheet`));
    expect(sheet.getByRole("columnheader", { name: "Acc #" })).toBeInTheDocument();
    const header = sheet.getByRole("columnheader", { name: "Acc #" });
    if (kind !== "loan") {
      expect(header.previousElementSibling).toHaveTextContent(kind === "brokerage" ? "Type" : "Subtype");
      expect(header.nextElementSibling).toHaveTextContent("Owner");
    }
    if (kind === "brokerage") {
      expect(sheet.getByRole("cell", { name: "0078" })).toHaveTextContent(/^0078$/);
      await user.click(sheet.getByRole("button", { name: "qa-verify-numbered-account" }));
      const drawer = within(await screen.findByTestId("row-detail-drawer"));
      await user.click(drawer.getByRole("button", { name: "Edit account number" }));
      const form = within(drawer.getByRole("form", { name: "Edit account number" }));
      await user.type(form.getByLabelText("Edit account number"), accountNumber);
      await user.click(form.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(drawer.getByTestId("detail-last4-value")).toHaveTextContent(accountNumber));
      await user.keyboard("{Escape}");
    }
    const numberCell = await sheet.findByRole("cell", { name: new RegExp(accountNumber) });
    expect(numberCell).toHaveTextContent(accountNumber);
    await user.click(sheet.getByTestId("sheet-copy-tsv-btn"));
    expect(await navigator.clipboard.readText()).toContain("••••0078");
    expect(await navigator.clipboard.readText()).not.toContain(accountNumber);

    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(numberCell).toHaveTextContent("••••0078");
    expect(numberCell).not.toHaveTextContent(accountNumber);
  });

  it("renders Share % and compact single-line Actions in InvestmentsSpreadsheet and supports confirm_unchanged and close_account", async () => {
    const user = userEvent.setup();
    const backend = setupInvestmentsBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    await user.click(await screen.findByTestId("investments-view-mode-spreadsheet"));
    const sheet = await screen.findByTestId("investments-spreadsheet");
    await user.click(screen.getByTestId("investments-status-filter-all"));

    expect(sheet.querySelector("td .btn-row")).toBeNull();

    const headers = sheet.querySelectorAll("thead th");
    expect(headers).toHaveLength(13);
    expect(headers[12]).toHaveClass("spreadsheet-th--actions");

    expect(screen.getByTestId("inv-sheet-share-11")).toHaveTextContent("75.0%");
    expect(screen.getByTestId("inv-sheet-share-12")).toHaveTextContent("25.0%");
    expect(screen.getByTestId("inv-sheet-share-13").textContent?.trim()).not.toContain("%");
    expect(screen.getByTestId("inv-sheet-total-share")).toHaveTextContent("100.0%");

    const totalsRow = screen.getByTestId("inv-sheet-totals");
    const totalColSpan = Array.from(totalsRow.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(totalColSpan).toBe(13);

    // Compact action group structure and closed disable state
    const row11 = screen.getByTestId("inv-sheet-row-11");
    expect(row11.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group")).not.toBeNull();
    expect(screen.getByTestId("inv-sheet-action-confirm-11")).not.toBeDisabled();
    expect(screen.getByTestId("inv-sheet-action-confirm-14")).toBeDisabled();
    expect(screen.getByTestId("inv-sheet-more-14")).not.toBeDisabled();

    // Sort by Share % ascending then descending
    const shareHeaderBtn = within(sheet).getByRole("button", { name: /Share %/i });
    await user.click(shareHeaderBtn);
    const ascIds = Array.from(sheet.querySelectorAll("tbody tr")).map((tr) =>
      tr.getAttribute("data-testid"),
    );
    expect(ascIds.indexOf("inv-sheet-row-12")).toBeLessThan(ascIds.indexOf("inv-sheet-row-11"));
    await user.click(shareHeaderBtn);
    const descIds = Array.from(sheet.querySelectorAll("tbody tr")).map((tr) =>
      tr.getAttribute("data-testid"),
    );
    expect(descIds.indexOf("inv-sheet-row-11")).toBeLessThan(descIds.indexOf("inv-sheet-row-12"));

    // Click compact confirm button -> save_balance confirm_unchanged
    await user.click(screen.getByTestId("inv-sheet-action-confirm-11"));
    await waitFor(() => {
      expect(
        backend.calls.some((c) => {
          if (c.command !== "save_balance") return false;
          const req = c.args?.req as { account_id?: number; edit?: { kind?: string } } | undefined;
          return req?.account_id === 11 && req?.edit?.kind === "confirm_unchanged";
        }),
      ).toBe(true);
    });

    // Click more button -> opens context menu and triggers close_account
    await user.click(screen.getByTestId("inv-sheet-more-11"));
    const menu = await screen.findByTestId("context-menu");
    expect(within(menu).getByTestId("ctx-item-open-login")).toBeInTheDocument();
    await user.click(within(menu).getByTestId("ctx-item-close-account"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "close_account" &&
            c.args?.account_id === 11 &&
            c.args?.closed_on === "2026-11-26",
        ),
      ).toBe(true);
    });
  });

  it("renders Share % and compact single-line Actions in RetirementSpreadsheet and supports confirm_unchanged and close_account", async () => {
    const user = userEvent.setup();
    const backend = setupRetirementBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Retirement/i }));
    await user.click(await screen.findByTestId("retirement-view-mode-spreadsheet"));
    const sheet = await screen.findByTestId("retirement-spreadsheet");
    await user.click(screen.getByTestId("retirement-status-filter-all"));

    expect(sheet.querySelector("td .btn-row")).toBeNull();

    const headers = sheet.querySelectorAll("thead th");
    expect(headers).toHaveLength(12);
    expect(headers[11]).toHaveClass("spreadsheet-th--actions");

    expect(screen.getByTestId("ret-sheet-share-21")).toHaveTextContent("75.0%");
    expect(screen.getByTestId("ret-sheet-share-22")).toHaveTextContent("25.0%");
    expect(screen.getByTestId("ret-sheet-share-23").textContent?.trim()).not.toContain("%");
    expect(screen.getByTestId("ret-sheet-total-share")).toHaveTextContent("100.0%");

    const totalsRow = screen.getByTestId("ret-sheet-totals");
    const totalColSpan = Array.from(totalsRow.querySelectorAll("td")).reduce(
      (sum, td) => sum + (td.colSpan || 1),
      0,
    );
    expect(totalColSpan).toBe(12);

    // Compact action group structure and closed disable state
    const row21 = screen.getByTestId("ret-sheet-row-21");
    expect(row21.querySelector("td.spreadsheet-td--actions .spreadsheet-action-group")).not.toBeNull();
    expect(screen.getByTestId("ret-sheet-action-confirm-21")).not.toBeDisabled();
    expect(screen.getByTestId("ret-sheet-action-confirm-24")).toBeDisabled();
    expect(screen.getByTestId("ret-sheet-more-24")).not.toBeDisabled();

    // Click compact confirm button -> save_balance confirm_unchanged
    await user.click(screen.getByTestId("ret-sheet-action-confirm-21"));
    await waitFor(() => {
      expect(
        backend.calls.some((c) => {
          if (c.command !== "save_balance") return false;
          const req = c.args?.req as { account_id?: number; edit?: { kind?: string } } | undefined;
          return req?.account_id === 21 && req?.edit?.kind === "confirm_unchanged";
        }),
      ).toBe(true);
    });

    // Click more button -> opens context menu and triggers close_account
    await user.click(screen.getByTestId("ret-sheet-more-21"));
    const menu = await screen.findByTestId("context-menu");
    expect(within(menu).getByTestId("ctx-item-open-login")).toBeInTheDocument();
    await user.click(within(menu).getByTestId("ctx-item-close-account"));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "close_account" &&
            c.args?.account_id === 21 &&
            c.args?.closed_on === "2026-11-26",
        ),
      ).toBe(true);
    });
  });

  it.each([false, true])("handles an Education balance save on blur after a concurrent edit (balance changed: %s)", async (balanceChanged) => {
    const user = userEvent.setup();
    const account = makeQaRow({
      id: 91,
      name: "qa-verify-education-account",
      kind: "education",
      bucket: "retirement",
      balance_minor: "10000",
      version: 3,
    });
    const backend = createMockBackend({ unlocked: true, accounts: [account] });
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Education/i }));
    await user.click(await screen.findByTestId("education-view-mode-spreadsheet"));
    await user.click(await screen.findByTestId("ret-sheet-balance-91"));
    const input = screen.getByTestId("ret-sheet-balance-91-input");
    await user.clear(input);
    await user.type(input, "250");
    backend.mutateAccountExternal(account.id, {
      version: 4,
      ...(balanceChanged ? { balance_minor: "15000" } : {}),
    });
    await user.click(screen.getByRole("heading", { name: "Education" }));

    if (balanceChanged) {
      expect(await screen.findByTestId("edu-banner")).toHaveTextContent("Conflict");
      expect(input).toHaveValue("250");
      expect(await screen.findByText(/Latest saved balance: \$150\.00/)).toBeInTheDocument();
      await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
      expect(screen.getByText(/Latest saved balance: ••••/)).toBeInTheDocument();
      backend.mutateAccountExternal(account.id, { version: 9, balance_minor: "17500" });
      fireEvent.keyDown(window, { key: "F5" });
      await waitFor(() => expect(screen.queryByTestId("edu-banner")).not.toBeInTheDocument());
      expect(input).toHaveValue("250");
      await user.click(input);
      await user.click(screen.getByRole("heading", { name: "Education" }));
      await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
      expect(screen.getByText(/Latest saved balance: \$150\.00/)).toBeInTheDocument();
      await user.click(input);
      await user.keyboard("{Enter}");
      expect(await screen.findByText(/Latest saved balance: \$175\.00/)).toBeInTheDocument();
      expect(input).toHaveValue("250");
      await user.click(input);
      await user.keyboard("{Enter}");
      expect(await screen.findByTestId("ret-sheet-balance-91")).toHaveTextContent("$250.00");
    } else {
      expect(await screen.findByTestId("ret-sheet-balance-91")).toHaveTextContent("$250.00");
      expect(screen.queryByTestId("edu-banner")).not.toBeInTheDocument();
    }
    const saves = backend.calls
      .filter((call) => call.command === "save_balance")
      .map((call) => call.args?.req as SaveBalanceReq);
    expect(saves.map((save) => save.expected_version)).toEqual(balanceChanged ? [3, 5, 10] : [3, 5]);
    if (!balanceChanged) {
      expect(saves[1]).toEqual({ ...saves[0], expected_version: 5 });
    }
  });
});
