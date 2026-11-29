// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { RegisterGrid } from "@/components/RegisterGrid";
import { RowDetailDrawer } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { InlineMoneyCell } from "@/components/spreadsheet/SpreadsheetPrimitives";
import { I18nProvider } from "@/i18n/I18nProvider";
import { formatMinorUnitsInput, parseBalanceExpressionToMinor } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  FooterDto,
  NeedsReviewDto,
  SaveBalanceReq,
  SaveBalanceResponseDto,
  SnapshotDto,
} from "@/ipc/types";

function makeRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 101,
    name: "qa-verify-checking",
    kind: "checking",
    bucket: "cash",
    currency: "USD",
    currency_scale: 2,
    balance_minor: "10000",
    converted_balance_minor: "10000",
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

const EMPTY_SNAPSHOT: SnapshotDto = {
  id: 1,
  as_of: "2026-04-15",
  origin: "computed",
  revised: false,
  include_entities: false,
  unallocated_minor: "0",
  buckets: [],
  total_minor: "0",
  gaps: [],
};

describe("parseBalanceExpressionToMinor (exact BigInt math)", () => {
  it("parses single signed/formatted values with isExpression=false", () => {
    expect(parseBalanceExpressionToMinor("1234.56", 2)).toEqual({
      ok: true,
      minor: 123456n,
      isExpression: false,
    });
    expect(parseBalanceExpressionToMinor("-50.25", 2)).toEqual({
      ok: true,
      minor: -5025n,
      isExpression: false,
    });
    expect(parseBalanceExpressionToMinor("$1,200.50", 2)).toEqual({
      ok: true,
      minor: 120050n,
      isExpression: false,
    });
    expect(parseBalanceExpressionToMinor("(45.00)", 2)).toEqual({
      ok: true,
      minor: -4500n,
      isExpression: false,
    });
    expect(formatMinorUnitsInput(130000n, 2)).toBe("1300.00");
  });

  it("evaluates addition and subtraction chains with exact BigInt arithmetic", () => {
    expect(parseBalanceExpressionToMinor("1250.50 + 49.50", 2)).toEqual({
      ok: true,
      minor: 130000n,
      isExpression: true,
    });
    expect(parseBalanceExpressionToMinor("5000 - 125.25", 2)).toEqual({
      ok: true,
      minor: 487475n,
      isExpression: true,
    });
    expect(parseBalanceExpressionToMinor("-100 + 25.50 - 0.50", 2)).toEqual({
      ok: true,
      minor: -7500n,
      isExpression: true,
    });
    expect(parseBalanceExpressionToMinor("$1,000 + $250.75 - 50.75", 2)).toEqual({
      ok: true,
      minor: 120000n,
      isExpression: true,
    });
    expect(parseBalanceExpressionToMinor("1,200.00 + 45.25 - 10", 2)).toEqual({
      ok: true,
      minor: 123525n,
      isExpression: true,
    });
    expect(parseBalanceExpressionToMinor("1000 + 250", 0)).toEqual({
      ok: true,
      minor: 1250n,
      isExpression: true,
    });
  });

  it("preserves exact precision above Number.MAX_SAFE_INTEGER with zero float loss", () => {
    expect(parseBalanceExpressionToMinor("9007199254740993 + 2", 0)).toEqual({
      ok: true,
      minor: 9007199254740995n,
      isExpression: true,
    });
    expect(parseBalanceExpressionToMinor("9007199254740995 - 2", 0)).toEqual({
      ok: true,
      minor: 9007199254740993n,
      isExpression: true,
    });
  });

  it("enforces i64 bounds and rejects overflow", () => {
    expect(parseBalanceExpressionToMinor("92233720368547758.07 + 0.01", 2)).toEqual({
      ok: false,
      error: "overflow",
    });
    expect(parseBalanceExpressionToMinor("9223372036854775807 + 1", 0)).toEqual({
      ok: false,
      error: "overflow",
    });
    expect(parseBalanceExpressionToMinor("-9223372036854775808 - 1", 0)).toEqual({
      ok: false,
      error: "overflow",
    });
  });

  it("rejects empty, malformed, unsupported operators, >16 terms, and multi-cell pastes", () => {
    expect(parseBalanceExpressionToMinor("   ", 2)).toEqual({ ok: false, error: "empty" });
    expect(parseBalanceExpressionToMinor("100 +", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("100 -", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("100 ++ 5", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("100 +- 5", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("100 * 2", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("100 / 2", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("(100 + 50)", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("100 + (50)", 2)).toEqual({ ok: false, error: "invalid" });
    expect(parseBalanceExpressionToMinor("abc", 2)).toEqual({ ok: false, error: "invalid" });

    // 16 terms allowed, 17 terms rejected
    const sixteen = Array.from({ length: 16 }, () => "1").join(" + ");
    expect(parseBalanceExpressionToMinor(sixteen, 0)).toEqual({
      ok: true,
      minor: 16n,
      isExpression: true,
    });
    const seventeen = Array.from({ length: 17 }, () => "1").join(" + ");
    expect(parseBalanceExpressionToMinor(seventeen, 0)).toEqual({
      ok: false,
      error: "invalid",
    });

    expect(parseBalanceExpressionToMinor("100\t200", 2)).toEqual({
      ok: false,
      error: "invalid",
      multiCell: true,
    });
  });
});

describe("Inline balance expression UI integration", () => {
  it("RowDetailDrawer shows live preview, respects maskAmounts, and saves exact BigInt minor units", async () => {
    const updatedRow = makeRow({
      balance_minor: "15000",
      converted_balance_minor: "15000",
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

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow()}
            today="2026-04-15"
            maskAmounts={false}
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const input = screen.getByTestId("drawer-quick-balance-input") as HTMLInputElement;
    expect(input.title).toMatch(/\+ and -/i);

    // Single value should not show expression preview.
    expect(screen.queryByTestId("drawer-quick-balance-preview")).toBeNull();

    // Typing an expression shows live preview.
    fireEvent.change(input, { target: { value: "100.25 + 49.75" } });
    expect(screen.getByTestId("drawer-quick-balance-preview")).toHaveTextContent("= $150.00");

    // Masking hides the live preview.
    rerender(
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
    expect(screen.queryByTestId("drawer-quick-balance-preview")).toBeNull();

    // Unmask and save -> sends exact "15000".
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={makeRow()}
            today="2026-04-15"
            maskAmounts={false}
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("drawer-quick-balance-save"));

    await waitFor(() => {
      expect(saveBalance).toHaveBeenCalledTimes(1);
    });
    expect(saveBalance.mock.calls[0]![0].edit).toEqual({
      kind: "set",
      amount_minor: "15000",
      as_of: "2026-04-15",
    });
  });

  it("InlineMoneyCell previews and commits exact BigInt sum on Enter", async () => {
    const onSave = vi.fn(async () => true);

    render(
      <I18nProvider>
        <ToastProvider>
          <InlineMoneyCell
            valueMinor="10000"
            currency="USD"
            scale={2}
            ariaLabel="Checking balance"
            onSave={onSave}
            maskAmounts={false}
            testId="cell-balance"
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("cell-balance"));
    const input = screen.getByTestId("cell-balance-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1250.50 + 49.50" } });

    expect(screen.getByTestId("cell-balance-preview")).toHaveTextContent("= $1,300.00");

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith("130000");
    });
  });

  it("NeedsReviewScreen previews and saves exact BigInt difference in Boxes view", async () => {
    const row = makeRow({ id: 202, name: "qa-verify-savings", balance_minor: "500000" });
    const data: NeedsReviewDto = {
      today: "2026-04-15",
      rows: [row],
      footer: EMPTY_FOOTER,
      snapshot: EMPTY_SNAPSHOT,
    };
    const saveBalance = vi.fn(
      async (_req: SaveBalanceReq): Promise<SaveBalanceResponseDto> => ({
        outcome: "applied",
        row: { ...row, balance_minor: "487475", version: 4 },
        footer: EMPTY_FOOTER,
      }),
    );
    const client = { saveBalance } as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <NeedsReviewScreen
              client={client}
              data={data}
              reportingCurrency="USD"
              reportingScale={2}
              viewMode="boxes"
              maskAmounts={false}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const input = screen.getByRole("textbox", { name: /qa-verify-savings/i }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "5000 - 125.25" } });
    expect(screen.getByTestId("review-balance-preview-202")).toHaveTextContent("= $4,874.75");

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(saveBalance).toHaveBeenCalledTimes(1);
    });
    expect(saveBalance.mock.calls[0]![0].edit).toEqual({
      kind: "set",
      amount_minor: "487475",
      as_of: "2026-04-15",
    });
  });
});

function RegisterPreviewHarness({
  maskAmounts = false,
  lockEpoch = 1,
  locale = "en",
}: {
  maskAmounts?: boolean;
  lockEpoch?: number;
  locale?: "en" | "th";
}) {
  const saveBalance = vi.fn(
    async (): Promise<SaveBalanceResponseDto> => ({
      outcome: "applied",
      row: makeRow({ balance_minor: "15000", converted_balance_minor: "15000", version: 4 }),
      footer: EMPTY_FOOTER,
    }),
  );
  return (
    <I18nProvider initialLocale={locale}>
      <ContextMenuProvider>
        <RegisterGrid
          client={{ saveBalance } as unknown as CaiShenClient}
          view={{
            rows: [makeRow({ owner_names: ["qa-verify-owner"], owner_ids: [1] })],
            footer: EMPTY_FOOTER,
            snapshot: null,
            filterable_fields: ["name"],
          }}
          people={[]}
          filter={{ include_entities: true, include_closed: false, sort_by: "name", sort_desc: false }}
          registerTab="all"
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-04-15"
          density="normal"
          savedLayout={null}
          maskAmounts={maskAmounts}
          lockEpoch={lockEpoch}
          onFilterChange={() => {}}
          onRegisterTabChange={() => {}}
          onSaveLayout={() => {}}
          onSelectRow={() => {}}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </ContextMenuProvider>
    </I18nProvider>
  );
}

async function editRegisterBalance(value: string): Promise<HTMLInputElement> {
  fireEvent.click(screen.getByTestId("balance-cell-101"));
  fireEvent.keyDown(screen.getByTestId("register-grid"), { key: "Enter" });
  const editor = (await screen.findByTestId("balance-editor-101")) as HTMLInputElement;
  fireEvent.change(editor, { target: { value } });
  return editor;
}

describe("Register balance expression preview", () => {
  it("shows an evaluated preview for expressions and hides incomplete, overflow, and single values", async () => {
    render(<RegisterPreviewHarness />);
    await editRegisterBalance("100+50");
    expect(screen.getByTestId("register-balance-expr-preview")).toHaveTextContent("= $150.00");
    expect(screen.getByTestId("register-balance-expr-preview")).toHaveClass("balance-expr-preview");
    expect(screen.getByTestId("register-balance-expr-preview")).toHaveAttribute("aria-live", "polite");

    fireEvent.change(screen.getByTestId("balance-editor-101"), { target: { value: "-20+5" } });
    expect(screen.getByTestId("register-balance-expr-preview")).toHaveTextContent("= -$15.00");

    fireEvent.change(screen.getByTestId("balance-editor-101"), { target: { value: "1,250.50 + 49.50" } });
    expect(screen.getByTestId("register-balance-expr-preview")).toHaveTextContent("= $1,300.00");

    fireEvent.change(screen.getByTestId("balance-editor-101"), {
      target: { value: Array.from({ length: 16 }, () => "1").join("+") },
    });
    expect(screen.getByTestId("register-balance-expr-preview")).toHaveTextContent("= $16.00");

    fireEvent.change(screen.getByTestId("balance-editor-101"), { target: { value: "100+" } });
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-banner")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("balance-editor-101"), {
      target: { value: Array.from({ length: 17 }, () => "1").join("+") },
    });
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-banner")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("balance-editor-101"), {
      target: { value: "92233720368547758.07+0.01" },
    });
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-banner")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("balance-editor-101"), { target: { value: "42.00" } });
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();
  });

  it("parses grouped amounts in the Thai locale without leaking a masked preview", async () => {
    const { rerender } = render(<RegisterPreviewHarness locale="th" />);
    await editRegisterBalance("1,250.50 + 49.50");
    expect(screen.getByTestId("register-balance-expr-preview").textContent ?? "").toMatch(/1,300\.00|1300\.00/);

    rerender(<RegisterPreviewHarness locale="th" maskAmounts />);
    expect(screen.getByTestId("balance-editor-101")).toBeInTheDocument();
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();
    expect(screen.queryByText(/1,300/)).not.toBeInTheDocument();
  });

  it("clears the preview on Escape, commit, and lock", async () => {
    const { rerender } = render(<RegisterPreviewHarness lockEpoch={1} />);
    const editor = await editRegisterBalance("100+50");
    expect(screen.getByTestId("register-balance-expr-preview")).toBeInTheDocument();
    fireEvent.keyDown(editor, { key: "Escape" });
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();

    const committed = await editRegisterBalance("10+5");
    expect(screen.getByTestId("register-balance-expr-preview")).toHaveTextContent("= $15.00");
    fireEvent.keyDown(committed, { key: "Enter" });
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-101")).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();

    await editRegisterBalance("-20+5");
    expect(screen.getByTestId("register-balance-expr-preview")).toBeInTheDocument();
    rerender(<RegisterPreviewHarness lockEpoch={2} />);
    expect(screen.queryByTestId("balance-editor-101")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-balance-expr-preview")).not.toBeInTheDocument();
  });
});
