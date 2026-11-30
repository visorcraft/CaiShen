// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import {
  CreditCardsSpreadsheet,
  serializeTableToTsv,
} from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, CardRowDto } from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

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
    has_expiration: false,
    has_cvv: false,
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

const dummyClient = {} as unknown as CaiShenClient;

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

describe("serializeTableToTsv", () => {
  it("strips embedded tabs, carriage returns, and newlines into single spaces", () => {
    const tsv = serializeTableToTsv(
      ["Account\tName", "Notes\nField"],
      [["Line 1\r\nLine 2", "Col A\tCol B\nCol C\rCol D"]],
    );
    expect(tsv).toBe("Account Name\tNotes Field\nLine 1 Line 2\tCol A Col B Col C Col D");
  });

  it("preserves legitimate negative and positive currency and numeric values", () => {
    const tsv = serializeTableToTsv(
      ["Label", "Amount", "Rate"],
      [
        ["Credit", "-$125.00", "-12.5%"],
        ["Plain", "-125.00", "+3.25%"],
        ["Positive", "+$1,234.56", "-"],
        ["FX", "-USD 50.00", "-฿1,200.00"],
      ],
    );
    const lines = tsv.split("\n");
    expect(lines[1]).toBe("Credit\t-$125.00\t-12.5%");
    expect(lines[2]).toBe("Plain\t-125.00\t+3.25%");
    expect(lines[3]).toBe("Positive\t+$1,234.56\t-");
    expect(lines[4]).toBe("FX\t-USD 50.00\t-฿1,200.00");
  });

  it("neutralizes spreadsheet formula injection prefixes with a leading apostrophe", () => {
    const tsv = serializeTableToTsv(
      ["Formula", "Payload"],
      [
        ["=SUM(A1:A5)", "@SUM(1,2)"],
        ["+SUM(A1)", "-SUM(A1)"],
        ["+cmd|' /C calc'!A0", "-foo"],
        ["+1+1", " =HYPERLINK(\"https://example.com\")"],
      ],
    );
    const lines = tsv.split("\n");
    expect(lines[1]).toBe("'=SUM(A1:A5)\t'@SUM(1,2)");
    expect(lines[2]).toBe("'+SUM(A1)\t'-SUM(A1)");
    expect(lines[3]).toBe("'+cmd|' /C calc'!A0\t'-foo");
    expect(lines[4]).toBe("'+1+1\t' =HYPERLINK(\"https://example.com\")");
  });
});

describe("SpreadsheetToolbar 1-click Copy TSV", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies valid TSV for currently filtered rows and shows a localized success toast", async () => {
    const writeText = mockClipboardWrite();
    const rows: CardRowDto[] = [
      makeCardRow({
        id: 1,
        name: "qa-verify-card-alpha",
        balance_minor: "12500",
        notes: "=SUM(A1)\tnote",
      }),
      makeCardRow({
        id: 2,
        name: "qa-verify-card-beta",
        last4: "9999",
        balance_minor: "45000",
        notes: "Groceries",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <CreditCardsSpreadsheet
            client={dummyClient}
            rows={rows}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const searchInput = screen.getByTestId("credit-cards-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "alpha" } });

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);
    expect(copyBtn.textContent).toBe("Copy TSV");

    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const lines = copied.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Card\tAcc #\tOwner\tDue\tLimit\tBalance");
    expect(lines[1]).toContain("qa-verify-card-alpha");
    expect(lines[1]).toContain("$125.00");
    expect(lines[1]).toContain("'=SUM(A1) note");
    expect(copied).not.toContain("qa-verify-card-beta");

    await waitFor(() => {
      const toast = screen.getByTestId("toast-card");
      expect(toast.textContent).toContain("Copied 1 rows as TSV");
    });
  });

  it("disables Copy TSV and never copies when Privacy Mask (maskAmounts) is active", () => {
    const writeText = mockClipboardWrite();
    const rows: CardRowDto[] = [
      makeCardRow({
        id: 1,
        name: "qa-verify-card-alpha",
        balance_minor: "99900",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <CreditCardsSpreadsheet
            client={dummyClient}
            rows={rows}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    expect(copyBtn.getAttribute("title")).toBe("Disable privacy mode to copy table");

    fireEvent.click(copyBtn);

    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("toast-card")).toBeNull();
  });

  it("hides Copy TSV button when filtered rowCount is zero", () => {
    const rows: CardRowDto[] = [makeCardRow({ id: 1, name: "qa-verify-card-alpha" })];

    render(
      <I18nProvider>
        <ToastProvider>
          <CreditCardsSpreadsheet
            client={dummyClient}
            rows={rows}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("sheet-copy-tsv-btn")).toBeTruthy();

    const searchInput = screen.getByTestId("credit-cards-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "no-matching-row-xyz" } });

    expect(screen.queryByTestId("sheet-copy-tsv-btn")).toBeNull();
  });

  it("shows an error toast when TSV copy fails and does not leak table contents", async () => {
    const writeText = vi.fn(async (_text: string) => {
      throw new Error("clipboard denied");
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => false,
    });

    render(
      <I18nProvider>
        <ToastProvider>
          <CreditCardsSpreadsheet
            client={dummyClient}
            rows={[
              makeCardRow({
                id: 1,
                name: "qa-verify-card-alpha",
                balance_minor: "12500",
                notes: "Primary travel card",
              }),
            ]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("sheet-copy-tsv-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("toast-card")).toHaveTextContent("Could not copy to clipboard.");
    });
    const toast = screen.getByTestId("toast-card").textContent ?? "";
    expect(toast).not.toContain("qa-verify-card-alpha");
    expect(toast).not.toContain("$125.00");
    expect(toast).not.toContain("Primary travel card");
    expect(toast).not.toContain("\t");
    expect(writeText).toHaveBeenCalled();
    const leakedAttempt = String(writeText.mock.calls[0]?.[0] ?? "");
    expect(leakedAttempt).toContain("qa-verify-card-alpha");
    expect(toast).not.toContain(leakedAttempt);
    Reflect.deleteProperty(document, "execCommand");
  });
});
