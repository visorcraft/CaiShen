import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { RegisterGrid } from "@/components/RegisterGrid";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  MAX_INVALID_PASTE_DISPLAY_LENGTH,
  formatCivilDate,
  formatInteger,
  formatInvalidPasteForInput,
  formatMoneyExact,
  formatUtilization,
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { AccountsViewDto, RegisterFilterDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Frontend Performance Regressions (C1-C3, H1-H4, M1-M4)", () => {
  it("C1: fires only scoped active-screen IPCs (not 32 IPCs!) on unlock, register tab switch, client-side sort, debounced filter, and cell save, and never re-fires sync_agenda_notifications", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-perf-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-perf-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: "100000",
          annual_fee_minor: "9500",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    await waitFor(() => {
      expect(
        backend.calls.filter((c) => c.command === "sync_agenda_notifications"),
      ).toHaveLength(1);
    });

    // Initial unlock loads ONLY core + active screen + 1 background notification sync (far fewer than 32 IPCs!)
    const unlockCommands = backend.calls.map((c) => c.command);
    expect(unlockCommands.length).toBeLessThan(12);
    expect(unlockCommands).not.toContain("list_investments");
    expect(unlockCommands).not.toContain("get_budget_view");
    expect(unlockCommands).not.toContain("list_policies");

    // Navigate to Register -> loads register data only (not all 32 IPCs!)
    const beforeRegister = backend.calls.length;
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");
    const registerNavCalls = backend.calls.slice(beforeRegister).map((c) => c.command);
    expect(registerNavCalls).toContain("list_accounts");
    expect(registerNavCalls.length).toBeLessThanOrEqual(5);
    expect(registerNavCalls).not.toContain("sync_agenda_notifications");
    expect(registerNavCalls).not.toContain("get_budget_view");

    // Switching register categories filters the loaded rows with zero IPCs.
    const beforeTabSwitch = backend.calls.length;
    await user.click(screen.getByRole("tab", { name: /^Credit cards/ }));
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    });
    const tabSwitchCalls = backend.calls.slice(beforeTabSwitch).map((c) => c.command);
    expect(tabSwitchCalls).toEqual([]);

    await user.click(screen.getByRole("tab", { name: /^All accounts/ }));
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");
    });

    // Clicking a column sort header sorts client-side with ZERO backend IPCs!
    const beforeSort = backend.calls.length;
    await user.click(within(screen.getByTestId("register-grid")).getByRole("button", { name: /Account/i }));
    await new Promise((r) => setTimeout(r, 30));
    expect(backend.calls.slice(beforeSort)).toHaveLength(0);

    // Rapid typing in filter_value debounces into ONE list_accounts IPC (not 1 per keystroke, not 32 per keystroke!)
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.selectOptions(screen.getByLabelText("Filter column"), "name");
    await new Promise((r) => setTimeout(r, 30));
    const beforeFilterType = backend.calls.length;
    const filterInput = screen.getByLabelText("Filter value");
    await user.type(filterInput, "qa-perf-card");
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    });
    const filterCalls = backend.calls.slice(beforeFilterType).map((c) => c.command);
    expect(filterCalls).toEqual(["list_accounts"]);

    // Clear filter back to all rows
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");
    });

    // Saving a balance cell on unfiltered Register uses local BigInt parsing (0 parse_money_input)
    // and patches row/footer/snapshot directly from SaveBalanceResponseDto (ONLY 1 IPC: save_balance!)
    const beforeSave = backend.calls.length;
    await user.dblClick(screen.getByTestId("balance-cell-2"));
    const editor = await screen.findByTestId("balance-editor-2");
    fireEvent.paste(editor, { clipboardData: { getData: () => "$1,250.00" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$1,250.00");
    });
    const saveCalls = backend.calls.slice(beforeSave).map((c) => c.command);
    expect(saveCalls).toEqual(["save_balance"]);

    // sync_agenda_notifications STILL ran only ONCE (on initial unlock)!
    expect(
      backend.calls.filter((c) => c.command === "sync_agenda_notifications"),
    ).toHaveLength(1);
  });

  it("C1: drops stale out-of-order list_accounts responses on rapid register column filter changes", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-stale-check",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-stale-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
        }),
      ],
    });

    const slowCardsGate = deferred<void>();
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        const res = await backend.transport.invoke<T>(command, args);
        if (
          command === "list_accounts" &&
          (args?.filter as RegisterFilterDto | undefined)?.filter_value === "qa-stale-card"
        ) {
          await slowCardsGate.promise;
        }
        return res;
      },
    };

    render(<App client={createClient(wrappedTransport)} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Hold the card response in flight while a newer checking filter resolves.
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.selectOptions(screen.getByLabelText("Filter column"), "name");
    const filterInput = screen.getByLabelText("Filter value");
    fireEvent.change(filterInput, { target: { value: "qa-stale-card" } });
    await waitFor(() => {
      expect(backend.calls.some((call) =>
        call.command === "list_accounts" &&
        (call.args?.filter as RegisterFilterDto)?.filter_value === "qa-stale-card",
      )).toBe(true);
    });
    fireEvent.change(filterInput, { target: { value: "qa-stale-check" } });

    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toBeInTheDocument();
      expect(screen.queryByTestId("balance-cell-2")).not.toBeInTheDocument();
    });

    // Now resolve the stale Cards response -> MUST be dropped so Cash row remains visible!
    slowCardsGate.resolve();
    await new Promise((r) => setTimeout(r, 30));

    expect(screen.getByTestId("balance-cell-1")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-2")).not.toBeInTheDocument();
  });

  it("C1: RegisterGrid paste + Tab updates row/footer immediately and moves focus/selection without awaiting any reload", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-tab-acct",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
          last_checked: "2026-11-26",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    const grid = await screen.findByTestId("register-grid");
    await screen.findByTestId("balance-cell-1");

    const beforeCommit = backend.calls.length;
    await user.dblClick(screen.getByTestId("balance-cell-1"));
    const editor = await screen.findByTestId("balance-editor-1");

    fireEvent.paste(editor, { clipboardData: { getData: () => "$2,500.75" } });
    expect(editor).toHaveValue("2500.75");
    fireEvent.keyDown(editor, { key: "Tab" });

    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$2,500.75");
      expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$2,500.75");
      // Selection moved from balance (col 2) to staleness (col 3) and focus restored to grid!
      expect(grid.getAttribute("aria-activedescendant")).toBe("register-cell-1-staleness");
      expect(document.activeElement).toBe(grid);
    });

    const commitCommands = backend.calls.slice(beforeCommit).map((c) => c.command);
    expect(commitCommands).toEqual(["save_balance"]);
  });

  it("H3: bounded invalid paste handles 50KB whitespace strings in < 5ms and exact BigInt parser enforces i64 bounds", () => {
    const hugeLeadingSpaces = `${" ".repeat(50_000)}USD`;
    const hugeMiddleSpaces = `1${" ".repeat(50_000)}USD`;
    const hugeMultiline = `${"123.45\n".repeat(8_000)}`;

    const t0 = performance.now();
    const r1 = trySanitizeMoneyInput(hugeLeadingSpaces, "en-US");
    const r2 = trySanitizeMoneyInput(hugeMiddleSpaces, "en-US");
    const r3 = trySanitizeMoneyInput(hugeMultiline, "en-US");
    const f1 = formatInvalidPasteForInput(hugeMiddleSpaces);
    const f2 = formatInvalidPasteForInput(hugeMultiline);
    const elapsedMs = performance.now() - t0;

    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    expect(r3.ok).toBe(false);
    expect(f1.length).toBeLessThanOrEqual(MAX_INVALID_PASTE_DISPLAY_LENGTH);
    expect(f2.length).toBeLessThanOrEqual(MAX_INVALID_PASTE_DISPLAY_LENGTH);
    expect(elapsedMs).toBeLessThan(5);

    // Exact BigInt minor unit parser matches caishen-core::parse_minor_units (zero floats!)
    expect(parseSanitizedDecimalToMinor("0", 2)).toEqual({ ok: true, minorUnits: "0" });
    expect(parseSanitizedDecimalToMinor("-0.00", 2)).toEqual({ ok: true, minorUnits: "0" });
    expect(parseSanitizedDecimalToMinor("1250.75", 2)).toEqual({ ok: true, minorUnits: "125075" });
    expect(parseSanitizedDecimalToMinor("1250.751", 2)).toEqual({
      ok: false,
      error: "invalid_money",
    });
    expect(parseSanitizedDecimalToMinor("92233720368547758.07", 2)).toEqual({
      ok: true,
      minorUnits: "9223372036854775807",
    });
    expect(parseSanitizedDecimalToMinor("92233720368547758.08", 2)).toEqual({
      ok: false,
      error: "overflow",
    });
    expect(parseSanitizedDecimalToMinor("-92233720368547758.08", 2)).toEqual({
      ok: true,
      minorUnits: "-9223372036854775808",
    });
    expect(parseSanitizedDecimalToMinor("-92233720368547758.09", 2)).toEqual({
      ok: false,
      error: "overflow",
    });
    expect(parseSanitizedDecimalToMinor("0.12345678", 8)).toEqual({
      ok: true,
      minorUnits: "12345678",
    });
  });

  it("C2: caches Intl.NumberFormat and Intl.DateTimeFormat across repeated formatting calls", () => {
    const numberFmtSpy = vi.spyOn(Intl, "NumberFormat");
    const dateFmtSpy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      // Use a fresh locale tag so cache starts cold for this test
      const testLocale = "en-GB";
      numberFmtSpy.mockClear();
      dateFmtSpy.mockClear();

      for (let i = 0; i < 100; i += 1) {
        formatMoneyExact(String(i * 100), "GBP", 2, testLocale);
      }
      expect(numberFmtSpy).toHaveBeenCalledTimes(1);

      numberFmtSpy.mockClear();
      for (let i = 0; i < 100; i += 1) {
        formatInteger(testLocale, i * 1000);
      }
      expect(numberFmtSpy).toHaveBeenCalledTimes(1);

      numberFmtSpy.mockClear();
      for (let i = 0; i < 100; i += 1) {
        formatUtilization("0.2500", testLocale);
      }
      expect(numberFmtSpy).toHaveBeenCalledTimes(1);

      dateFmtSpy.mockClear();
      for (let i = 0; i < 100; i += 1) {
        formatCivilDate("2026-11-26", testLocale);
      }
      expect(dateFmtSpy).toHaveBeenCalledTimes(1);
    } finally {
      numberFmtSpy.mockRestore();
      dateFmtSpy.mockRestore();
    }
  });

  it("C3: RegisterGridRow memoization re-renders ONLY 2 rows on ArrowDown and ONLY 1 row on typing", async () => {
    const rows = Array.from({ length: 15 }, (_, i) =>
      makeQaRow({
        id: i + 1,
        name: `qa-memo-row-${String(i + 1).padStart(2, "0")}`,
        kind: "checking",
        bucket: "cash",
        balance_minor: String((i + 1) * 10000),
        converted_balance_minor: String((i + 1) * 10000),
        staleness: "fresh",
        last_checked: "2026-11-26",
      }),
    );

    const backend = createMockBackend({ unlocked: true, accounts: rows });
    const view: AccountsViewDto = {
      rows,
      footer: {
        visible_total_minor: "1200000",
        person_share_minor: null,
        household_total_minor: "1200000",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
      snapshot: null,
      filterable_fields: ["name"],
    };

    const renderedRowIds: number[] = [];
    const onRowRender = (id: number) => {
      renderedRowIds.push(id);
    };

    render(
      <I18nProvider initialLocale="en">
        <RegisterGrid
          client={backend.client}
          registerTab="all"
          onRegisterTabChange={() => {}}
          view={view}
          people={[]}
          filter={{ include_closed: false, include_entities: true, sort_by: "name", sort_desc: false }}
          onFilterChange={() => {}}
          today="2026-11-26"
          reportingCurrency="USD"
          reportingScale={2}
          density="normal"
          onSaveLayout={() => {}}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
          onSelectRow={() => {}}
          onRowRender={onRowRender}
        />
      </I18nProvider>,
    );

    const grid = await screen.findByTestId("register-grid");
    await screen.findByTestId("balance-cell-1");
    expect(renderedRowIds.length).toBeGreaterThanOrEqual(10);

    // ArrowDown from row 1 -> row 2 MUST re-render ONLY rows 1 and 2!
    renderedRowIds.length = 0;
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(new Set(renderedRowIds)).toEqual(new Set([1, 2]));

    // Start balance edit on row 2 and type -> MUST re-render ONLY row 2!
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "Enter" });
    const editor = await screen.findByTestId("balance-editor-2");

    renderedRowIds.length = 0;
    fireEvent.change(editor, { target: { value: "999.00" } });
    expect(new Set(renderedRowIds)).toEqual(new Set([2]));
  });

  it("H4: debounces save_device_settings on rapid column layout changes and flushes on lock", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-layout-acct",
          kind: "checking",
          bucket: "cash",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.click(screen.getByRole("button", { name: "Columns" }));
    const panel = await screen.findByTestId("column-layout-panel");
    const widthInputs = within(panel).getAllByLabelText("Width (px)");

    const beforeEdits = backend.calls.filter((c) => c.command === "save_device_settings").length;
    // Rapidly change width 4 times -> debounced (0 immediate IPCs!)
    fireEvent.change(widthInputs[0]!, { target: { value: "280" } });
    fireEvent.change(widthInputs[0]!, { target: { value: "300" } });
    fireEvent.change(widthInputs[0]!, { target: { value: "320" } });
    fireEvent.change(widthInputs[0]!, { target: { value: "340" } });

    expect(
      backend.calls.filter((c) => c.command === "save_device_settings").length - beforeEdits,
    ).toBe(0);

    // Clicking Lock flushes the pending debounced layout save immediately!
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByTestId("lock-privacy-curtain");

    const afterLock =
      backend.calls.filter((c) => c.command === "save_device_settings").length - beforeEdits;
    expect(afterLock).toBe(1);
    expect(backend.getSettings().register_layouts["register:all"]?.widths?.name).toBe(340);
  });

  it("C1 regression: custom-column edits bump local row.version so consecutive custom/boolean/balance edits never hit spurious conflict", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { register_layouts: { "register:all": { order: [], hidden: [], widths: {} } } },
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-ccol-ver-acct",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          version: 1,
        }),
      ],
    });
    const textDef = await backend.client.createCustomColumnDef({
      register: "account",
      name: "Tier",
      col_type: "text",
      sort_order: 0,
    });
    const boolDef = await backend.client.createCustomColumnDef({
      register: "account",
      name: "Verified",
      col_type: "boolean",
      sort_order: 1,
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId(`custom-cell-${textDef.id}-1`);

    const beforeEdits = backend.calls.length;

    // 1. Text custom-column edit (version 1 -> 2)
    await user.dblClick(screen.getByTestId(`custom-cell-${textDef.id}-1`));
    const textEditor = await screen.findByTestId(`custom-cell-editor-${textDef.id}-1`);
    await user.type(textEditor, "gold");
    fireEvent.keyDown(textEditor, { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId(`custom-cell-${textDef.id}-1`)).toHaveTextContent("gold");
    });

    // 2. Boolean custom-column toggle #1 (version 2 -> 3)
    const boolSelect = screen.getByTestId(`custom-cell-bool-${boolDef.id}-1`);
    await user.selectOptions(boolSelect, "true");
    await waitFor(() => {
      expect(boolSelect).toHaveValue("true");
    });

    // 3. Boolean custom-column toggle #2 (version 3 -> 4)
    await user.selectOptions(boolSelect, "false");
    await waitFor(() => {
      expect(boolSelect).toHaveValue("false");
    });

    // 4. Immediate balance edit on the SAME row (version 4 -> 5) -> MUST NOT conflict!
    await user.dblClick(screen.getByTestId("balance-cell-1"));
    const balEditor = await screen.findByTestId("balance-editor-1");
    fireEvent.paste(balEditor, { clipboardData: { getData: () => "$750.00" } });
    fireEvent.keyDown(balEditor, { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$750.00");
    });

    const editCalls = backend.calls.slice(beforeEdits);
    expect(editCalls.map((c) => c.command)).toEqual([
      "set_custom_column_value",
      "set_custom_column_value",
      "set_custom_column_value",
      "save_balance",
    ]);
    expect((editCalls[0]?.args?.req as { expected_version?: number }).expected_version).toBe(1);
    expect((editCalls[1]?.args?.req as { expected_version?: number }).expected_version).toBe(2);
    expect((editCalls[2]?.args?.req as { expected_version?: number }).expected_version).toBe(3);
    expect((editCalls[3]?.args?.req as { expected_version?: number }).expected_version).toBe(4);
    expect(screen.getByTestId("register-banner")).not.toHaveTextContent(/conflict/i);
  });

  it("C1 regression: drops stale secondary-screen list_accounts response when superseded by newer register list_accounts", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-sec-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-sec-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
        }),
      ],
    });

    const slowSecondaryAccountsGate = deferred<void>();
    let listAccountsCount = 0;
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        const callIndex = command === "list_accounts" ? ++listAccountsCount : 0;
        const res = await backend.transport.invoke<T>(command, args);
        // Stall ONLY the first list_accounts call (triggered by Cards & Cash secondary screen)
        if (command === "list_accounts" && callIndex === 1) {
          await slowSecondaryAccountsGate.promise;
        }
        return res;
      },
    };

    render(<App client={createClient(wrappedTransport)} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Credit cards while "accounts" is unloaded -> kicks off slow list_accounts (#1, unfiltered)
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await waitFor(() => {
      expect(listAccountsCount).toBe(1);
    });

    // A newer Register request uses the column filter and resolves with one card row.
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-2");
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.selectOptions(screen.getByLabelText("Filter column"), "name");
    await user.type(screen.getByLabelText("Filter value"), "qa-sec-card");
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();
      expect(screen.queryByTestId("balance-cell-1")).not.toBeInTheDocument();
    });

    // Release the stale unfiltered list_accounts from Cards & Cash -> MUST be dropped!
    slowSecondaryAccountsGate.resolve();
    await new Promise((r) => setTimeout(r, 30));

    expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-1")).not.toBeInTheDocument();
  });
});
