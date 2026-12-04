// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { TableColumnsProvider } from "@/components/TableColumns";
import { CreditCardsSpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, CardRowDto, RegisterLayoutDto } from "@/ipc/types";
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

function makeClient() {
  return {
    revealSecret: vi.fn(async () => ({ value: "123" })),
    copySecretToClipboard: vi.fn(async () => ({
      copied: true,
      auto_clear_supported: true,
      clear_after_seconds: 20,
    })),
  } as unknown as CaiShenClient;
}

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

interface HarnessProps {
  client: CaiShenClient;
  initialLayouts: Record<string, RegisterLayoutDto>;
  onSaveRegisterLayout: (key: string, layout: RegisterLayoutDto) => void;
  lockEpoch: number;
}

// Mirrors App.tsx: saving a layout feeds back into `register_layouts`.
function Harness({
  client,
  initialLayouts,
  onSaveRegisterLayout,
  lockEpoch,
}: HarnessProps) {
  const [layouts, setLayouts] = useState(initialLayouts);
  return (
    <TableColumnsProvider
      registerLayouts={layouts}
      onSaveRegisterLayout={(key, layout) => {
        onSaveRegisterLayout(key, layout);
        setLayouts((prev) => ({ ...prev, [key]: layout }));
      }}
    >
      <CreditCardsSpreadsheet
        client={client}
        rows={[makeCardRow()]}
        today="2026-04-15"
        reportingCurrency="USD"
        reportingScale={2}
        maskAmounts={false}
        lockEpoch={lockEpoch}
        onDataUpdated={async () => {}}
        onLockedError={() => {}}
      />
    </TableColumnsProvider>
  );
}

function renderSheet(
  client: CaiShenClient,
  initialLayouts: Record<string, RegisterLayoutDto> = {},
  onSaveRegisterLayout: (key: string, layout: RegisterLayoutDto) => void = () => {},
  lockEpoch = 0,
) {
  const tree = (epoch: number) => (
    <I18nProvider>
      <ToastProvider>
        <Harness
          client={client}
          initialLayouts={initialLayouts}
          onSaveRegisterLayout={onSaveRegisterLayout}
          lockEpoch={epoch}
        />
      </ToastProvider>
    </I18nProvider>
  );
  const { rerender } = render(tree(lockEpoch));
  return { rerender: (epoch: number) => rerender(tree(epoch)) };
}

function headerNames(): string[] {
  return Array.from(
    screen.getByTestId("credit-cards-spreadsheet").querySelectorAll("thead th"),
  ).map((th) => th.textContent ?? "");
}

function totalsColSpan(): number {
  const row = screen.getByTestId("cc-sheet-totals");
  return Array.from(row.querySelectorAll("td")).reduce((sum, td) => sum + (td.colSpan || 1), 0);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("per-table column visibility", () => {
  it("keeps secret-backed CVV and Expiration columns hidden until the user opts in", () => {
    renderSheet(makeClient());
    expect(headerNames()).toHaveLength(16);
    expect(headerNames()).not.toContain("CVV");
    expect(headerNames()).not.toContain("Expiration");
    expect(totalsColSpan()).toBe(16);

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-cvv"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-expiration"));

    expect(headerNames()).toContain("CVV");
    expect(headerNames()).toContain("Expiration");
    expect(totalsColSpan()).toBe(18);
    expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).not.toBe("123");
  });

  it("reveals a secret cell on demand and never exports it to TSV", async () => {
    const client = makeClient();
    const writeText = mockClipboardWrite();
    renderSheet(client);

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-cvv"));
    fireEvent.click(screen.getByTestId("cc-sheet-cvv-1-reveal"));

    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    expect(client.revealSecret).toHaveBeenCalledWith({
      entity: "card_extras",
      id: 1,
      field: "cvv",
    });

    fireEvent.click(screen.getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copied = writeText.mock.calls[0]?.[0] ?? "";
    expect(copied).not.toContain("123");
    expect(copied.split("\n")[0]).not.toContain("CVV");
  });

  it("hides a column from the header, every row, the totals row, and the TSV export", async () => {
    const writeText = mockClipboardWrite();
    renderSheet(makeClient());

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-notes"));

    expect(headerNames()).not.toContain("Notes");
    const row = screen.getByTestId("cc-sheet-row-1");
    expect(within(row).queryByText("Primary travel card")).toBeNull();
    expect(row.querySelectorAll("td")).toHaveLength(15);
    expect(totalsColSpan()).toBe(15);

    fireEvent.click(screen.getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect((writeText.mock.calls[0]?.[0] ?? "").split("\n")[0]).not.toContain("Notes");
  });

  it("persists visibility per table and keeps secret columns hidden across a first edit", () => {
    const onSave = vi.fn();
    renderSheet(makeClient(), {}, onSave);

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-owner"));

    expect(onSave).toHaveBeenCalledWith("cols:credit-cards", {
      order: [],
      hidden: ["expiration", "cvv", "owner"],
      widths: {},
    });
    expect(headerNames()).not.toContain("Owner");
    expect(headerNames()).not.toContain("CVV");
    expect(totalsColSpan()).toBe(15);
  });

  it("closes the panel and clears its filter when the book locks", () => {
    const { rerender } = renderSheet(makeClient());

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.change(screen.getByTestId("credit-cards-columns-search"), {
      target: { value: "cvv" },
    });
    expect(screen.getByTestId("credit-cards-columns-panel")).toBeInTheDocument();

    rerender(1);

    expect(screen.queryByTestId("credit-cards-columns-panel")).toBeNull();
    expect(screen.getByTestId("credit-cards-columns-btn")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("closes the panel on Escape and on an outside click", () => {
    renderSheet(makeClient());
    const button = screen.getByTestId("credit-cards-columns-btn");

    fireEvent.click(button);
    expect(screen.getByTestId("credit-cards-columns-panel")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("credit-cards-columns-panel")).toBeNull();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("credit-cards-columns-panel")).toBeNull();
  });

  it("restores saved visibility and reveals every non-secret column from Show all", () => {
    const onSave = vi.fn();
    renderSheet(
      makeClient(),
      { "cols:credit-cards": { order: [], hidden: ["expiration", "cvv", "owner"], widths: {} } },
      onSave,
    );

    expect(headerNames()).not.toContain("Owner");
    expect(headerNames()).not.toContain("CVV");
    expect(totalsColSpan()).toBe(15);

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-columns-show-all"));

    expect(onSave).toHaveBeenCalledWith("cols:credit-cards", {
      order: [],
      hidden: ["expiration", "cvv"],
      widths: {},
    });
    expect(headerNames()).toContain("Owner");
    expect(headerNames()).not.toContain("CVV");
    expect(totalsColSpan()).toBe(16);
  });
});
