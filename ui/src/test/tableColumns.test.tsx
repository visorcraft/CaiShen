// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { TableColumnsProvider } from "@/components/TableColumns";
import { CreditCardsSpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, CardRowDto, RegisterLayoutDto } from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

/** Hideable credit-card column ids in declaration order (the row name and actions are locked). */
const HIDEABLE_IDS = [
  "last4",
  "expiration",
  "cvv",
  "owner",
  "due",
  "limit",
  "balance",
  "util",
  "checked",
  "opened",
  "af",
  "autopay",
  "sub",
  "notes",
  "status",
  "login",
] as const;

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
  maskAmounts: boolean;
}

// Mirrors App.tsx: saving a layout feeds back into `register_layouts`.
function Harness({
  client,
  initialLayouts,
  onSaveRegisterLayout,
  lockEpoch,
  maskAmounts,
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
        maskAmounts={maskAmounts}
        lockEpoch={lockEpoch}
        onDataUpdated={async () => {}}
        onLockedError={() => {}}
      />
    </TableColumnsProvider>
  );
}

interface RenderOptions {
  initialLayouts?: Record<string, RegisterLayoutDto>;
  onSaveRegisterLayout?: (key: string, layout: RegisterLayoutDto) => void;
  lockEpoch?: number;
  maskAmounts?: boolean;
}

function renderSheet(client: CaiShenClient, options: RenderOptions = {}) {
  const {
    initialLayouts = {},
    onSaveRegisterLayout = () => {},
    lockEpoch = 0,
    maskAmounts = false,
  } = options;
  const tree = (epoch: number, mask: boolean) => (
    <I18nProvider>
      <ToastProvider>
        <ContextMenuProvider>
          <Harness
            client={client}
            initialLayouts={initialLayouts}
            onSaveRegisterLayout={onSaveRegisterLayout}
            lockEpoch={epoch}
            maskAmounts={mask}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );
  const { rerender } = render(tree(lockEpoch, maskAmounts));
  return {
    rerender: (epoch: number, mask: boolean) => rerender(tree(epoch, mask)),
  };
}

/** Header labels without the sort-direction arrow the active column appends. */
function headerNames(): string[] {
  return Array.from(
    screen.getByTestId("credit-cards-spreadsheet").querySelectorAll("thead th"),
  ).map((th) => (th.textContent ?? "").replace(/[▲▼]$/, ""));
}

function totalsCells(): HTMLTableCellElement[] {
  return Array.from(screen.getByTestId("cc-sheet-totals").querySelectorAll("td"));
}

function totalsColSpan(): number {
  return totalsCells().reduce((sum, td) => sum + (td.colSpan || 1), 0);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("per-table column visibility and order", () => {
  it("shows Expiration and CVV right after Acc # by default", () => {
    renderSheet(makeClient());
    const names = headerNames();
    expect(names).toHaveLength(18);
    expect(names.slice(0, 4)).toEqual(["Card", "Acc #", "Expiration", "CVV"]);
    expect(totalsColSpan()).toBe(18);
  });

  it("shows the secret values in plaintext with no Reveal button when Privacy Mode is off", async () => {
    const client = makeClient();
    renderSheet(client);

    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    expect(screen.getByTestId("cc-sheet-expiration-1-value").textContent).toBe("123");
    expect(screen.queryByTestId("cc-sheet-cvv-1-reveal")).toBeNull();
    expect(screen.queryByTestId("cc-sheet-expiration-1-reveal")).toBeNull();
    expect(screen.getByTestId("cc-sheet-cvv-1-copy")).toBeInTheDocument();
    expect(client.revealSecret).toHaveBeenCalledWith({
      entity: "card_extras",
      id: 1,
      field: "cvv",
    });
    expect(client.revealSecret).toHaveBeenCalledWith({
      entity: "card_extras",
      id: 1,
      field: "expiration",
    });
  });

  it("masks the secret values and offers Reveal when Privacy Mode is on", async () => {
    const client = makeClient();
    const { rerender } = renderSheet(client, { maskAmounts: true });

    expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("••••••••");
    expect(screen.getByTestId("cc-sheet-expiration-1-value").textContent).toBe("••••••••");
    expect(client.revealSecret).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("cc-sheet-cvv-1-reveal"));
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    expect(client.revealSecret).toHaveBeenCalledTimes(1);

    // Turning Privacy Mode on again drops the plaintext; off reloads it without a click.
    rerender(0, false);
    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });
    rerender(0, true);
    expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("••••••••");
    expect(screen.getByTestId("cc-sheet-cvv-1-reveal")).toBeInTheDocument();
  });

  it("never exports a secret column to TSV", async () => {
    const writeText = mockClipboardWrite();
    renderSheet(makeClient());

    await waitFor(() => {
      expect(screen.getByTestId("cc-sheet-cvv-1-value").textContent).toBe("123");
    });

    fireEvent.click(screen.getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copied = writeText.mock.calls[0]?.[0] ?? "";
    expect(copied).not.toContain("123");
    const header = copied.split("\n")[0] ?? "";
    expect(header).not.toContain("CVV");
    expect(header).not.toContain("Expiration");
  });

  it("hides a column from the header, every row, the totals row, and the TSV export", async () => {
    const writeText = mockClipboardWrite();
    renderSheet(makeClient());

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-notes"));

    expect(headerNames()).not.toContain("Notes");
    const row = screen.getByTestId("cc-sheet-row-1");
    expect(within(row).queryByText("Primary travel card")).toBeNull();
    expect(row.querySelectorAll("td")).toHaveLength(17);
    expect(totalsColSpan()).toBe(17);

    fireEvent.click(screen.getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect((writeText.mock.calls[0]?.[0] ?? "").split("\n")[0]).not.toContain("Notes");
  });

  it("persists visibility together with the full column order", () => {
    const onSave = vi.fn();
    renderSheet(makeClient(), { onSaveRegisterLayout: onSave });

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-toggle-owner"));

    expect(onSave).toHaveBeenCalledWith("cols:credit-cards", {
      order: [...HIDEABLE_IDS],
      hidden: ["owner"],
      widths: {},
    });
    expect(headerNames()).not.toContain("Owner");
    expect(headerNames()).toContain("CVV");
    expect(totalsColSpan()).toBe(17);
  });

  it("reorders columns with Move left and persists the new order", () => {
    const onSave = vi.fn();
    renderSheet(makeClient(), { onSaveRegisterLayout: onSave });

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-col-move-left-owner"));

    const expected = [...HIDEABLE_IDS];
    const owner = expected.indexOf("owner");
    const cvv = expected.indexOf("cvv");
    expected[owner] = "cvv";
    expected[cvv] = "owner";
    expect(onSave).toHaveBeenCalledWith("cols:credit-cards", {
      order: expected,
      hidden: [],
      widths: {},
    });

    const names = headerNames();
    expect(names.slice(0, 5)).toEqual(["Card", "Acc #", "Expiration", "Owner", "CVV"]);
    expect(totalsColSpan()).toBe(names.length);
  });

  it("restores a saved column order", () => {
    renderSheet(makeClient(), {
      initialLayouts: {
        "cols:credit-cards": {
          order: ["cvv", "expiration", "last4"],
          hidden: [],
          widths: {},
        },
      },
    });

    expect(headerNames().slice(0, 4)).toEqual(["Card", "CVV", "Expiration", "Acc #"]);
  });

  it("ignores duplicate ids in a saved order", () => {
    renderSheet(makeClient(), {
      initialLayouts: {
        "cols:credit-cards": { order: ["cvv", "cvv", "last4"], hidden: [], widths: {} },
      },
    });

    const names = headerNames();
    expect(names).toHaveLength(18);
    expect(new Set(names).size).toBe(18);
    expect(names.slice(0, 3)).toEqual(["Card", "CVV", "Acc #"]);
  });

  it("keeps every total in the footer after a total column moves ahead of another", () => {
    renderSheet(makeClient());

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    // Balance sits after Limit by default; moving it left puts a total before the old first one.
    fireEvent.click(screen.getByTestId("credit-cards-col-move-left-balance"));

    const names = headerNames();
    const balanceIndex = names.indexOf("Balance");
    expect(balanceIndex).toBeGreaterThan(0);
    const cells = totalsCells();
    // The label spans exactly the columns before the first total, and that total still renders.
    expect(cells[0]?.colSpan).toBe(balanceIndex);
    expect(cells[1]?.textContent).not.toBe("");
    expect(totalsColSpan()).toBe(names.length);
  });

  it("opens the panel from the header row's Manage Columns context menu", () => {
    renderSheet(makeClient());
    const headerRow = screen
      .getByTestId("credit-cards-spreadsheet")
      .querySelector("thead tr") as HTMLTableRowElement;

    fireEvent.contextMenu(headerRow);
    fireEvent.click(screen.getByTestId("ctx-item-manage-columns"));

    expect(screen.getByTestId("credit-cards-columns-panel")).toBeInTheDocument();
  });

  it("closes the panel and clears its filter when the book locks", () => {
    const { rerender } = renderSheet(makeClient());

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.change(screen.getByTestId("credit-cards-columns-search"), {
      target: { value: "cvv" },
    });
    expect(screen.getByTestId("credit-cards-columns-panel")).toBeInTheDocument();

    rerender(1, false);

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

  it("reveals every hidden column from Show all", () => {
    const onSave = vi.fn();
    renderSheet(makeClient(), {
      initialLayouts: {
        "cols:credit-cards": { order: [], hidden: ["owner"], widths: {} },
      },
      onSaveRegisterLayout: onSave,
    });

    expect(headerNames()).not.toContain("Owner");
    expect(totalsColSpan()).toBe(17);

    fireEvent.click(screen.getByTestId("credit-cards-columns-btn"));
    fireEvent.click(screen.getByTestId("credit-cards-columns-show-all"));

    expect(onSave).toHaveBeenCalledWith("cols:credit-cards", {
      order: [...HIDEABLE_IDS],
      hidden: [],
      widths: {},
    });
    expect(headerNames()).toContain("Owner");
    expect(headerNames()).toContain("CVV");
    expect(totalsColSpan()).toBe(18);
  });
});
