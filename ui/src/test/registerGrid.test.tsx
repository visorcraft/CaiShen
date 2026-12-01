import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { selectGlobalPerson } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { compareByField, RegisterGrid } from "@/components/RegisterGrid";
import { I18nProvider } from "@/i18n/I18nProvider";
import { IpcClientError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  CustomColumnDefDto,
  CustomColumnValueDto,
  FooterDto,
  RegisterFilterDto,
  SaveBalanceReq,
  SaveBalanceResponseDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Virtualized register grid, keyboard navigation, paste, invalid retention, person filter, and conflict", () => {
  it("virtualizes 2,000 rows without mounting all DOM nodes", async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 2000 }, (_, i) =>
      makeQaRow({
        id: i + 1,
        name: `qa-verify-acct-${String(i + 1).padStart(4, "0")}`,
        kind: i % 2 === 0 ? "checking" : "credit_card",
        bucket: i % 2 === 0 ? "cash" : "liability",
        balance_minor: "10000",
        converted_balance_minor: "10000",
        staleness: "fresh",
        last_checked: "2026-11-26",
        credit_limit_minor: i % 2 === 0 ? null : "100000",
      }),
    );

    const backend = createMockBackend({ unlocked: true, accounts: rows });
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /Register/i }));

    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("2,000 rows");
    });

    const grid = screen.getByTestId("register-grid");
    const renderedRows = within(grid).getAllByRole("row");
    // 1 header row + ~20-35 virtualized body rows (far fewer than 2,000!)
    expect(renderedRows.length).toBeGreaterThan(5);
    expect(renderedRows.length).toBeLessThan(80);
  });

  it("supports keyboard nav (Arrow/Enter/Tab/Esc/printable/Ctrl+Shift+O), paste stripping, invalid cell retention, and conflict refresh", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-alpha",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          login_url: "https://example.test/qa-alpha",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-beta",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          login_url: "https://example.test/qa-beta",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          is_joint: true,
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /Register/i }));

    const grid = await screen.findByTestId("register-grid");
    await screen.findByTestId("balance-cell-1");

    // Ctrl+Shift+O opens active row's login URL in system browser
    grid.focus();
    fireEvent.keyDown(grid, { key: "O", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "open_login_url" &&
            c.args?.url === "https://example.test/qa-alpha",
        ),
      ).toBe(true);
    });

    // ArrowRight twice to reach Balance column (name -> owners -> balance), then press Enter to edit
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "Enter" });

    const editor = await screen.findByTestId("balance-editor-1");
    expect(editor).toHaveValue("500.00");

    // Esc cancels edit without calling save_balance
    fireEvent.keyDown(editor, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    });
    expect(backend.calls.filter((c) => c.command === "save_balance")).toHaveLength(0);

    // ArrowDown to row 2 (joint), type printable key to start inline edit, paste "$1,250.00"
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "1" });
    const editor2 = await screen.findByTestId("balance-editor-2");
    expect(editor2).toHaveValue("1");

    // Enter invalid money -> stays in cell without calling save_balance!
    await user.clear(editor2);
    await user.type(editor2, "abc-invalid");
    fireEvent.keyDown(editor2, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("register-banner")).toHaveTextContent(
        "Invalid money value. Kept in cell without writing.",
      );
    });
    expect(screen.getByTestId("balance-editor-2")).toHaveValue("abc-invalid");
    expect(backend.calls.filter((c) => c.command === "save_balance")).toHaveLength(0);

    // Paste "$1,250.00" -> strips symbol & separator, commits cleanly!
    fireEvent.paste(screen.getByTestId("balance-editor-2"), {
      clipboardData: { getData: () => "$1,250.00" },
    });
    expect(screen.getByTestId("balance-editor-2")).toHaveValue("1250.00");
    fireEvent.keyDown(screen.getByTestId("balance-editor-2"), { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$1,250.00");
    });

    // Undo via Ctrl+Z restores previous $100.00
    grid.focus();
    fireEvent.keyDown(grid, { key: "z", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$100.00");
    });

    // Retry a stale version silently when the saved balance is unchanged.
    backend.setForceNextConflict(true);
    await user.dblClick(screen.getByTestId("balance-cell-2"));
    const editorConflict = await screen.findByTestId("balance-editor-2");
    await user.clear(editorConflict);
    await user.type(editorConflict, "200.00");
    fireEvent.keyDown(editorConflict, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$200.00");
      expect(screen.getByTestId("register-banner")).toHaveTextContent(/Updated balance/i);
    });

    await user.dblClick(screen.getByTestId("balance-cell-2"));
    const simultaneousEdit = await screen.findByTestId("balance-editor-2");
    fireEvent.change(simultaneousEdit, { target: { value: "300.00" } });
    backend.mutateAccountExternal(2, { version: 500, balance_minor: "25000" });
    fireEvent.keyDown(simultaneousEdit, { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$300.00");
      expect(screen.getByTestId("register-banner")).toHaveTextContent(/Updated balance/i);
    });
    expect(screen.queryByText(/Conflict/i)).not.toBeInTheDocument();
  });

  it("shows visible total, unfiltered household total, and person attributed share when person chip filter is active, and hides secret columns from filters", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-joint-cash",
          kind: "checking",
          bucket: "cash",
          balance_minor: "100000", // $1,000 joint -> $500 each
          converted_balance_minor: "100000",
          staleness: "fresh",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          is_joint: true,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-solo-adult2",
          kind: "savings",
          bucket: "cash",
          balance_minor: "40000", // $400 solo for adult 2
          converted_balance_minor: "40000",
          staleness: "fresh",
          owner_ids: [2],
          owner_names: ["qa-verify-adult-2"],
          primary_owner_color: "#00A878",
          is_joint: false,
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Verify secret columns are absent from column filter dropdown
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const filterSelect = screen.getByLabelText("Filter column") as HTMLSelectElement;
    const filterFields = Array.from(filterSelect.options).map((o) => o.value);
    for (const secret of ["dob", "tax_id", "password", "secret", "secret_note"]) {
      expect(filterFields).not.toContain(secret);
    }

    // Joint row displays explicit "Joint" badge + owner names
    const jointRowEl = screen.getByTestId("balance-cell-1").closest("[role='row']")!;
    expect(within(jointRowEl as HTMLElement).getByText("Joint")).toBeInTheDocument();
    expect(
      within(jointRowEl as HTMLElement).getByText("qa-verify-adult-1, qa-verify-adult-2"),
    ).toBeInTheDocument();

    // Activate person chip for qa-verify-adult-1
    await selectGlobalPerson(user, 1);
    await user.click(screen.getByRole("button", { name: "Expand register summary" }));

    await waitFor(() => {
      // Visible full balance of adult-1's visible row ($1,000)
      expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$1,000.00");
      // Unfiltered household total ($1,400) stays visible so filter isn't mistaken for household total
      expect(screen.getByTestId("footer-household-total")).toHaveTextContent("$1,400.00");
      // Attributed share for adult-1 ($500)
      expect(screen.getByTestId("footer-person-share")).toHaveTextContent("$500.00");
    });

    // Customize column layout (hide notes, reorder) and verify persisted via save_device_settings
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.click(screen.getByRole("button", { name: "Columns" }));
    const panel = await screen.findByTestId("column-layout-panel");
    const notesToggle = within(panel).getByLabelText("Notes");
    await user.click(notesToggle);

    await waitFor(() => {
      expect(backend.getSettings().register_layouts["register:all"]?.hidden).toContain("notes");
    });
  });
});

const KEYBOARD_FOOTER: FooterDto = {
  visible_total_minor: "0",
  person_share_minor: null,
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
  open_card_balance_total_minor: null,
};

const SORT_COLLATOR = new Intl.Collator("en");

function appliedBalance(row: AccountRowDto, minor: string | null): SaveBalanceResponseDto {
  return {
    outcome: "applied",
    row: {
      ...row,
      balance_minor: minor,
      converted_balance_minor: minor,
      version: row.version + 1,
    },
    footer: KEYBOARD_FOOTER,
  };
}

function balanceIds(): string[] {
  return screen
    .getAllByTestId(/^balance-cell-/)
    .map((el) => el.getAttribute("data-testid")!.replace("balance-cell-", ""));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

interface GridHarnessProps {
  rows: AccountRowDto[];
  client: CaiShenClient;
  filter?: RegisterFilterDto;
  onFilterChange?: (next: RegisterFilterDto) => void;
  enterAdvancesRow?: boolean;
  readOnly?: boolean;
  lockEpoch?: number;
  maskAmounts?: boolean;
  footerCollapsed?: boolean;
  onFooterCollapsedChange?: (next: boolean) => void;
  customColumnDefs?: CustomColumnDefDto[];
  customColumnValues?: CustomColumnValueDto[];
  onDataUpdated?: () => Promise<void>;
  onBalanceSaved?: (res: SaveBalanceResponseDto) => void;
  onCustomValueSaved?: (
    defId: number,
    recordId: number,
    saved: CustomColumnValueDto | null,
    nextRowVersion: number,
  ) => void;
}

function GridHarness({
  rows,
  client,
  filter,
  onFilterChange = () => {},
  enterAdvancesRow,
  readOnly = false,
  lockEpoch = 0,
  maskAmounts = false,
  footerCollapsed,
  onFooterCollapsedChange,
  customColumnDefs,
  customColumnValues,
  onDataUpdated = async () => {},
  onBalanceSaved,
  onCustomValueSaved,
}: GridHarnessProps) {
  const [localFilter, setLocalFilter] = useState<RegisterFilterDto>(
    filter ?? {
      include_entities: true,
      include_closed: false,
      sort_by: "name",
      sort_desc: false,
    },
  );
  const activeFilter = filter ?? localFilter;
  return (
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <RegisterGrid
          client={client}
          view={{
            rows,
            footer: KEYBOARD_FOOTER,
            snapshot: null,
            filterable_fields: ["name", "kind"],
          }}
          people={[]}
          filter={activeFilter}
          registerTab="all"
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-11-28"
          density="normal"
          savedLayout={{ order: ["name", "owners", "balance"], hidden: [], widths: {} }}
          readOnly={readOnly}
          maskAmounts={maskAmounts}
          enterAdvancesRow={enterAdvancesRow}
          lockEpoch={lockEpoch}
          footerCollapsed={footerCollapsed}
          onFooterCollapsedChange={onFooterCollapsedChange}
          customColumnDefs={customColumnDefs}
          customColumnValues={customColumnValues}
          onFilterChange={(next) => {
            if (!filter) {
              setLocalFilter(next);
            }
            onFilterChange(next);
          }}
          onRegisterTabChange={() => {}}
          onSaveLayout={() => {}}
          onSelectRow={() => {}}
          onDataUpdated={onDataUpdated}
          onBalanceSaved={onBalanceSaved}
          onCustomValueSaved={onCustomValueSaved}
          onLockedError={() => {}}
        />
      </ContextMenuProvider>
    </I18nProvider>
  );
}

describe("Register balance, staleness, and exact utilization sort", () => {
  const bigLo = "9007199254740992";
  const bigHi = "9007199254740993";

  function ids(rows: AccountRowDto[], field: string, desc: boolean): number[] {
    return [...rows]
      .sort((a, b) => compareByField(a, b, field, desc, SORT_COLLATOR))
      .map((row) => row.id);
  }

  const rows: AccountRowDto[] = [
    makeQaRow({
      id: 10,
      name: "qa-verify-third",
      balance_minor: "100",
      converted_balance_minor: "100",
      credit_limit_minor: "300",
      utilization: 9,
      staleness: "fresh",
    }),
    makeQaRow({
      id: 11,
      name: "qa-verify-two-fifths",
      balance_minor: "200",
      converted_balance_minor: "200",
      credit_limit_minor: "500",
      utilization: 0,
      staleness: "aging",
    }),
    makeQaRow({
      id: 12,
      name: "qa-verify-negative",
      balance_minor: "-200",
      converted_balance_minor: "-200",
      credit_limit_minor: "100",
      utilization: 1,
      staleness: "stale",
    }),
    makeQaRow({
      id: 3,
      name: "qa-verify-missing",
      balance_minor: null,
      converted_balance_minor: null,
      credit_limit_minor: null,
      utilization: 0.5,
      staleness: "unknown",
    }),
    makeQaRow({
      id: 4,
      name: "qa-verify-zero",
      balance_minor: "0",
      converted_balance_minor: "0",
      credit_limit_minor: "100",
      utilization: null,
      staleness: "stale",
    }),
    makeQaRow({
      id: 1,
      name: "qa-verify-a-smaller",
      balance_minor: bigLo,
      converted_balance_minor: "50",
      credit_limit_minor: "10",
      currency: "JPY",
      currency_scale: 0,
      staleness: "fresh",
    }),
    makeQaRow({
      id: 2,
      name: "qa-verify-z-larger",
      balance_minor: bigHi,
      converted_balance_minor: null,
      credit_limit_minor: "10",
      currency: "JPY",
      currency_scale: 0,
      staleness: "fresh",
    }),
    makeQaRow({
      id: 20,
      name: "qa-verify-m-half",
      balance_minor: "50",
      converted_balance_minor: "100",
      credit_limit_minor: "100",
      staleness: "aging",
    }),
    makeQaRow({
      id: 21,
      name: "qa-verify-a-half",
      balance_minor: "200",
      converted_balance_minor: "100",
      credit_limit_minor: "400",
      staleness: "aging",
    }),
    makeQaRow({
      id: 30,
      name: "qa-verify-usd",
      currency: "USD",
      balance_minor: "500",
      converted_balance_minor: "1",
      credit_limit_minor: "1000",
      staleness: "fresh",
    }),
    makeQaRow({
      id: 31,
      name: "qa-verify-jpy",
      currency: "JPY",
      currency_scale: 0,
      balance_minor: "100",
      converted_balance_minor: "999999",
      credit_limit_minor: "1000",
      staleness: "fresh",
    }),
  ];

  it("sorts utilization with exact BigInt ratios, missing operands, and stable name ties", () => {
    const ratioRows = rows.filter((row) => [10, 11, 12, 3].includes(row.id));
    expect(ids(ratioRows, "utilization", false)).toEqual([3, 12, 10, 11]);
    expect(ids(ratioRows, "utilization", true)).toEqual([11, 10, 12, 3]);

    const i64Rows = rows.filter((row) => row.id === 1 || row.id === 2);
    expect(Number(bigHi)).toBe(Number(bigLo));
    expect(ids(i64Rows, "utilization", true)).toEqual([2, 1]);
    expect(ids(i64Rows, "utilization", false)).toEqual([1, 2]);

    const equalRows = rows.filter((row) => row.id === 20 || row.id === 21);
    expect(ids(equalRows, "utilization", false)).toEqual([21, 20]);
    expect(ids(equalRows, "utilization", true)).toEqual([21, 20]);

    const nativeRows = rows.filter((row) => row.id === 30 || row.id === 31);
    expect(ids(nativeRows, "utilization", true)).toEqual([30, 31]);

    const zeroLimit = [
      makeQaRow({
        id: 40,
        name: "qa-verify-zero-limit",
        balance_minor: "10",
        credit_limit_minor: "0",
      }),
      makeQaRow({
        id: 41,
        name: "qa-verify-real-limit",
        balance_minor: "10",
        credit_limit_minor: "100",
      }),
    ];
    expect(ids(zeroLimit, "utilization", false)).toEqual([40, 41]);
    expect(ids(zeroLimit, "utilization", true)).toEqual([41, 40]);
  });

  it("sorts balance from converted minor units, keeping unknown distinct from zero and missing FX", () => {
    const money = rows.filter((row) => [10, 3, 4, 2].includes(row.id));
    expect(ids(money, "balance", false)).toEqual([3, 2, 4, 10]);
    expect(ids(money, "balance", true)).toEqual([10, 4, 3, 2]);

    const fx = rows.filter((row) => row.id === 30 || row.id === 31);
    expect(ids(fx, "balance", true)).toEqual([31, 30]);

    const ties = rows.filter((row) => row.id === 20 || row.id === 21);
    expect(ids(ties, "balance", false)).toEqual([21, 20]);
    expect(ids(ties, "balance", true)).toEqual([21, 20]);
  });

  it("sorts staleness by rank and does not flip equal-rank names when descending", () => {
    const statusRows = rows.filter((row) => [10, 11, 12, 3, 4].includes(row.id));
    expect(ids(statusRows, "staleness", false)).toEqual([3, 12, 4, 11, 10]);
    expect(ids(statusRows, "staleness", true)).toEqual([10, 11, 12, 4, 3]);
  });
});

describe("Register header clicks for balance, status, and utilization", () => {
  it("uses descending first click for balance and utilization, ascending for status and limit", () => {
    const bigLo = "9007199254740992";
    const bigHi = "9007199254740993";
    const rows = [
      makeQaRow({
        id: 1,
        name: "qa-verify-fresh",
        staleness: "fresh",
        balance_minor: "100",
        converted_balance_minor: "100",
        credit_limit_minor: "1000",
      }),
      makeQaRow({
        id: 2,
        name: "qa-verify-unknown",
        staleness: "unknown",
        balance_minor: null,
        converted_balance_minor: null,
        credit_limit_minor: null,
      }),
      makeQaRow({
        id: 3,
        name: "qa-verify-z-larger",
        staleness: "stale",
        balance_minor: bigHi,
        converted_balance_minor: null,
        credit_limit_minor: "10",
      }),
      makeQaRow({
        id: 4,
        name: "qa-verify-a-smaller",
        staleness: "aging",
        balance_minor: bigLo,
        converted_balance_minor: "20",
        credit_limit_minor: "10",
      }),
      makeQaRow({
        id: 5,
        name: "qa-verify-zero",
        staleness: "stale",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: "100",
      }),
    ];
    const onFilterChange = vi.fn();
    render(
      <GridHarness
        rows={rows}
        client={{ saveBalance: vi.fn() } as unknown as CaiShenClient}
        onFilterChange={onFilterChange}
      />,
    );

    const header = (name: RegExp) =>
      screen.getByRole("columnheader", { name });

    expect(header(/^Account/)).toHaveAttribute("aria-sort", "ascending");
    expect(header(/^Balance/)).toHaveAttribute("aria-sort", "none");
    expect(header(/^Status/)).toHaveAttribute("aria-sort", "none");
    expect(header(/^Utilization/)).toHaveAttribute("aria-sort", "none");

    fireEvent.click(within(header(/^Balance/)).getByRole("button", { name: /Balance/ }));
    expect(onFilterChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort_by: "balance", sort_desc: true }),
    );
    expect(header(/^Balance/)).toHaveAttribute("aria-sort", "descending");
    expect(header(/^Account/)).toHaveAttribute("aria-sort", "none");
    expect(balanceIds()).toEqual(["1", "4", "5", "2", "3"]);

    fireEvent.click(within(header(/^Balance/)).getByRole("button", { name: /Balance/ }));
    expect(onFilterChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort_by: "balance", sort_desc: false }),
    );
    expect(header(/^Balance/)).toHaveAttribute("aria-sort", "ascending");
    expect(balanceIds()).toEqual(["2", "3", "5", "4", "1"]);

    fireEvent.click(within(header(/^Status/)).getByRole("button", { name: /Status/ }));
    expect(onFilterChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort_by: "staleness", sort_desc: false }),
    );
    expect(header(/^Status/)).toHaveAttribute("aria-sort", "ascending");
    expect(header(/^Balance/)).toHaveAttribute("aria-sort", "none");

    fireEvent.click(within(header(/^Utilization/)).getByRole("button", { name: /Utilization/ }));
    expect(onFilterChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort_by: "utilization", sort_desc: true }),
    );
    expect(header(/^Utilization/)).toHaveAttribute("aria-sort", "descending");
    expect(balanceIds()[0]).toBe("3");
    expect(balanceIds()[1]).toBe("4");
    expect(balanceIds().at(-1)).toBe("2");

    fireEvent.click(within(header(/^Utilization/)).getByRole("button", { name: /Utilization/ }));
    expect(header(/^Utilization/)).toHaveAttribute("aria-sort", "ascending");
    expect(balanceIds()[0]).toBe("2");

    fireEvent.click(within(header(/^Limit/)).getByRole("button", { name: /Limit/ }));
    expect(onFilterChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort_by: "credit_limit", sort_desc: false }),
    );
    expect(header(/^Limit/)).toHaveAttribute("aria-sort", "ascending");
  });
});

describe("Register PageUp, PageDown, F2, and directional Enter", () => {
  function rowsOf(count: number): AccountRowDto[] {
    return Array.from({ length: count }, (_, index) =>
      makeQaRow({
        id: index + 1,
        name: `qa-verify-${String(index + 1).padStart(2, "0")}`,
        kind: "checking",
        bucket: "cash",
        balance_minor: String((index + 1) * 10000),
        converted_balance_minor: String((index + 1) * 10000),
        staleness: "fresh",
        last_checked: "2026-11-26",
        version: 3,
      }),
    );
  }

  it("jumps 10 rows with PageDown and PageUp, clamps, and scrolls the target into view", () => {
    const { container } = render(
      <GridHarness
        rows={rowsOf(25)}
        client={{ saveBalance: vi.fn() } as unknown as CaiShenClient}
      />,
    );
    const grid = screen.getByTestId("register-grid");
    const scroller = container.querySelector(".grid-scroll") as HTMLElement;
    // jsdom reports a 0px scroller, so virtualizer clamps every scrollToIndex to 0.
    Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 600 });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => 1600 });
    Object.defineProperty(scroller, "scrollTo", {
      configurable: true,
      value: (options?: ScrollToOptions | number, y?: number) => {
        const top = typeof options === "number" ? y : options?.top;
        if (typeof top === "number") {
          scroller.scrollTop = top;
        }
      },
    });

    fireEvent.keyDown(grid, { key: "PageUp" });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-name");

    fireEvent.keyDown(grid, { key: "PageDown" });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-11-name");

    fireEvent.keyDown(grid, { key: "PageDown" });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-21-name");
    expect(scroller.scrollTop).toBeGreaterThan(0);

    fireEvent.keyDown(grid, { key: "PageDown" });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-25-name");

    fireEvent.keyDown(grid, { key: "PageUp" });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-15-name");
  });

  it("F2 preserves balance and custom text, and does nothing on non-editable or read-only cells", () => {
    const textDef: CustomColumnDefDto = {
      id: 7,
      register: "account",
      name: "qa-verify-tag",
      col_type: "text",
      sort_order: 1,
      version: 1,
    };
    const boolDef: CustomColumnDefDto = {
      id: 8,
      register: "account",
      name: "qa-verify-flag",
      col_type: "boolean",
      sort_order: 2,
      version: 1,
    };
    const rows = rowsOf(2);
    const values: CustomColumnValueDto[] = [
      { id: 1, column_def_id: 7, record_id: 1, value_text: "keep-me", version: 1 },
      { id: 2, column_def_id: 8, record_id: 1, value_text: "true", version: 1 },
    ];
    const client = { saveBalance: vi.fn(), setCustomColumnValue: vi.fn() } as unknown as CaiShenClient;
    const { rerender } = render(
      <GridHarness
        rows={rows}
        client={client}
        customColumnDefs={[textDef, boolDef]}
        customColumnValues={values}
      />,
    );
    const grid = screen.getByTestId("register-grid");

    fireEvent.keyDown(grid, { key: "F2" });
    expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("custom-cell-editor-7-1")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("balance-cell-1"));
    fireEvent.keyDown(grid, { key: "F2" });
    expect(screen.getByTestId("balance-editor-1")).toHaveValue("100.00");

    fireEvent.keyDown(screen.getByTestId("balance-editor-1"), { key: "Escape" });
    fireEvent.click(screen.getByTestId("custom-cell-7-1"));
    fireEvent.keyDown(grid, { key: "F2" });
    expect(screen.getByTestId("custom-cell-editor-7-1")).toHaveValue("keep-me");

    fireEvent.keyDown(screen.getByTestId("custom-cell-editor-7-1"), { key: "Escape" });
    const boolCell = screen.getByTestId("custom-cell-bool-8-1").closest("[role='gridcell']")!;
    fireEvent.click(boolCell);
    fireEvent.keyDown(grid, { key: "F2" });
    expect(screen.queryByTestId("custom-cell-editor-8-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("custom-cell-bool-8-1")).toBeInTheDocument();

    rerender(
      <GridHarness
        rows={rows}
        client={client}
        readOnly
        customColumnDefs={[textDef, boolDef]}
        customColumnValues={values}
      />,
    );
    fireEvent.click(screen.getByTestId("balance-cell-1"));
    fireEvent.keyDown(screen.getByTestId("register-grid"), { key: "F2" });
    expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
  });

  it("advances down on Enter and up on Shift+Enter for balance and custom cells, including boundaries", async () => {
    const rows = rowsOf(3);
    const textDef: CustomColumnDefDto = {
      id: 7,
      register: "account",
      name: "qa-verify-tag",
      col_type: "text",
      sort_order: 1,
      version: 1,
    };
    const values: CustomColumnValueDto[] = [
      { id: 1, column_def_id: 7, record_id: 1, value_text: "alpha", version: 1 },
      { id: 2, column_def_id: 7, record_id: 2, value_text: "beta", version: 1 },
      { id: 3, column_def_id: 7, record_id: 3, value_text: "gamma", version: 1 },
    ];
    const saveBalance = vi.fn(async (req: SaveBalanceReq) => {
      const row = rows.find((candidate) => candidate.id === req.account_id)!;
      const minor = req.edit.kind === "set" ? req.edit.amount_minor ?? null : row.balance_minor ?? null;
      return appliedBalance(row, minor);
    });
    const setCustomColumnValue = vi.fn(async (req: { record_id: number; value_text?: string | null }) => ({
      id: 9,
      column_def_id: 7,
      record_id: req.record_id,
      value_text: req.value_text ?? null,
      version: 2,
    }));
    render(
      <GridHarness
        rows={rows}
        client={{ saveBalance, setCustomColumnValue } as unknown as CaiShenClient}
        customColumnDefs={[textDef]}
        customColumnValues={values}
      />,
    );
    const grid = screen.getByTestId("register-grid");

    fireEvent.click(screen.getByTestId("balance-cell-2"));
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.change(await screen.findByTestId("balance-editor-2"), { target: { value: "80.00" } });
    fireEvent.keyDown(screen.getByTestId("balance-editor-2"), { key: "Enter", shiftKey: true });
    await waitFor(() => {
      expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-balance");
    });
    expect(screen.queryByTestId("balance-editor-2")).not.toBeInTheDocument();

    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.keyDown(await screen.findByTestId("balance-editor-1"), { key: "Enter", shiftKey: true });
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-balance");

    fireEvent.click(screen.getByTestId("balance-cell-3"));
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.keyDown(await screen.findByTestId("balance-editor-3"), { key: "Enter" });
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-3")).not.toBeInTheDocument();
    });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-3-balance");

    fireEvent.click(screen.getByTestId("custom-cell-7-1"));
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.change(await screen.findByTestId("custom-cell-editor-7-1"), { target: { value: "next" } });
    fireEvent.keyDown(screen.getByTestId("custom-cell-editor-7-1"), { key: "Enter" });
    await waitFor(() => {
      expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-2-custom_7");
    });

    fireEvent.keyDown(grid, { key: "F2" });
    fireEvent.keyDown(await screen.findByTestId("custom-cell-editor-7-2"), { key: "Enter", shiftKey: true });
    await waitFor(() => {
      expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-custom_7");
    });
  });

  it("stays on the same cell when enterAdvancesRow is false", async () => {
    const rows = rowsOf(2);
    const saveBalance = vi.fn(async (req: SaveBalanceReq) =>
      appliedBalance(rows[0]!, req.edit.kind === "set" ? req.edit.amount_minor ?? null : null),
    );
    render(
      <GridHarness
        rows={rows}
        client={{ saveBalance } as unknown as CaiShenClient}
        enterAdvancesRow={false}
      />,
    );
    const grid = screen.getByTestId("register-grid");
    fireEvent.click(screen.getByTestId("balance-cell-1"));
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.change(await screen.findByTestId("balance-editor-1"), { target: { value: "12.00" } });
    fireEvent.keyDown(screen.getByTestId("balance-editor-1"), { key: "Enter" });
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    });
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-balance");
    expect(grid).toHaveFocus();
  });

  it("does not advance on an invalid draft, a conflict, a lock, or an unmount during commit", async () => {
    const rows = rowsOf(3);
    const onDataUpdated = vi.fn(async () => {});
    const saveBalance = vi.fn(async (req: SaveBalanceReq) => {
      if (req.edit.kind === "set" && req.edit.amount_minor === "20000") {
        return {
          outcome: "conflict" as const,
          current_version: 9,
          row: { ...rows.find((row) => row.id === req.account_id)!, version: 9 },
          footer: KEYBOARD_FOOTER,
        };
      }
      const nextMinor = req.edit.kind === "set" ? (req.edit.amount_minor ?? null) : null;
      return appliedBalance(rows.find((row) => row.id === req.account_id)!, nextMinor);
    });
    const { rerender, unmount } = render(
      <GridHarness
        rows={rows}
        client={{ saveBalance } as unknown as CaiShenClient}
        onDataUpdated={onDataUpdated}
        lockEpoch={1}
      />,
    );
    const grid = () => screen.getByTestId("register-grid");

    fireEvent.click(screen.getByTestId("balance-cell-1"));
    fireEvent.keyDown(grid(), { key: "Enter" });
    fireEvent.change(await screen.findByTestId("balance-editor-1"), { target: { value: "abc" } });
    fireEvent.keyDown(screen.getByTestId("balance-editor-1"), { key: "Enter" });
    expect(await screen.findByTestId("balance-editor-1")).toHaveValue("abc");
    expect(saveBalance).not.toHaveBeenCalled();
    expect(grid()).toHaveAttribute("aria-activedescendant", "register-cell-1-balance");

    fireEvent.change(screen.getByTestId("balance-editor-1"), { target: { value: "200.00" } });
    fireEvent.keyDown(screen.getByTestId("balance-editor-1"), { key: "Enter" });
    await waitFor(() => {
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("register-banner")).not.toBeInTheDocument();
    expect(grid()).toHaveAttribute("aria-activedescendant", "register-cell-1-balance");
    expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    onDataUpdated.mockClear();

    const gate = deferred<SaveBalanceResponseDto>();
    saveBalance.mockImplementationOnce(() => gate.promise);
    fireEvent.click(screen.getByTestId("balance-cell-2"));
    fireEvent.keyDown(grid(), { key: "Enter" });
    fireEvent.change(await screen.findByTestId("balance-editor-2"), { target: { value: "15.00" } });
    fireEvent.keyDown(screen.getByTestId("balance-editor-2"), { key: "Enter" });
    await waitFor(() => {
      expect(saveBalance).toHaveBeenCalledTimes(2);
    });
    rerender(
      <GridHarness
        rows={rows}
        client={{ saveBalance } as unknown as CaiShenClient}
        onDataUpdated={onDataUpdated}
        lockEpoch={2}
      />,
    );
    gate.resolve(appliedBalance(rows[1]!, "1500"));
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-2")).not.toBeInTheDocument();
    });
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(grid()).toHaveAttribute("aria-activedescendant", "register-cell-2-balance");

    const gate2 = deferred<SaveBalanceResponseDto>();
    saveBalance.mockImplementationOnce(() => gate2.promise);
    fireEvent.click(screen.getByTestId("balance-cell-3"));
    fireEvent.keyDown(grid(), { key: "Enter" });
    fireEvent.keyDown(await screen.findByTestId("balance-editor-3"), { key: "Enter" });
    await waitFor(() => {
      expect(saveBalance).toHaveBeenCalledTimes(3);
    });
    unmount();
    gate2.resolve(appliedBalance(rows[2]!, "30000"));
    await Promise.resolve();
    expect(onDataUpdated).not.toHaveBeenCalled();
  });

  it("follows the pre-commit neighbor after the saved row changes sort position", async () => {
    const initial = [
      makeQaRow({
        id: 1,
        name: "qa-verify-a",
        balance_minor: "10000",
        converted_balance_minor: "10000",
        version: 1,
      }),
      makeQaRow({
        id: 2,
        name: "qa-verify-b",
        balance_minor: "20000",
        converted_balance_minor: "20000",
        version: 1,
      }),
      makeQaRow({
        id: 3,
        name: "qa-verify-c",
        balance_minor: "30000",
        converted_balance_minor: "30000",
        version: 1,
      }),
    ];
    function ReorderHarness() {
      const [rows, setRows] = useState(initial);
      const saveBalance = vi.fn(async (req: SaveBalanceReq) => {
        const current = rows.find((row) => row.id === req.account_id)!;
        const minor = req.edit.kind === "set" ? req.edit.amount_minor ?? null : current.balance_minor ?? null;
        return appliedBalance(current, minor);
      });
      return (
        <GridHarness
          rows={rows}
          client={{ saveBalance } as unknown as CaiShenClient}
          filter={{
            include_entities: true,
            include_closed: false,
            sort_by: "balance",
            sort_desc: true,
          }}
          onBalanceSaved={(res) => {
            setRows((prev) => prev.map((row) => (row.id === res.row.id ? res.row : row)));
          }}
        />
      );
    }
    render(<ReorderHarness />);
    expect(balanceIds()).toEqual(["3", "2", "1"]);
    const grid = screen.getByTestId("register-grid");
    fireEvent.click(screen.getByTestId("balance-cell-2"));
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.change(await screen.findByTestId("balance-editor-2"), { target: { value: "50.00" } });
    fireEvent.keyDown(screen.getByTestId("balance-editor-2"), { key: "Enter" });
    await waitFor(() => {
      expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-balance");
    });
    expect(balanceIds()).toEqual(["3", "1", "2"]);
  });

  it("Tab still commits a balance edit and moves to the next column", async () => {
    const rows = rowsOf(1);
    const saveBalance = vi.fn(async () => appliedBalance(rows[0]!, "10000"));
    render(<GridHarness rows={rows} client={{ saveBalance } as unknown as CaiShenClient} />);
    const grid = screen.getByTestId("register-grid");
    fireEvent.click(screen.getByTestId("balance-cell-1"));
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.keyDown(await screen.findByTestId("balance-editor-1"), { key: "Tab" });
    await waitFor(() => {
      expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-staleness");
    });
  });

  it("forwards footerCollapsed and reports toggle changes without leaving controlled mode", () => {
    const onFooterCollapsedChange = vi.fn();
    const rows = rowsOf(1);
    const client = { saveBalance: vi.fn() } as unknown as CaiShenClient;
    const { rerender } = render(
      <GridHarness rows={rows} client={client} footerCollapsed={false} onFooterCollapsedChange={onFooterCollapsedChange} />,
    );
    const footer = screen.getByTestId("ledger-footer");
    expect(footer).not.toHaveClass("footer-strip--compact");
    fireEvent.click(screen.getByRole("button", { name: "Collapse register summary" }));
    expect(onFooterCollapsedChange).toHaveBeenCalledWith(true);
    expect(footer).not.toHaveClass("footer-strip--compact");

    rerender(
      <GridHarness rows={rows} client={client} footerCollapsed onFooterCollapsedChange={onFooterCollapsedChange} />,
    );
    expect(screen.getByTestId("ledger-footer")).toHaveClass("footer-strip--compact");
    fireEvent.click(screen.getByRole("button", { name: "Expand register summary" }));
    expect(onFooterCollapsedChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId("ledger-footer")).toHaveClass("footer-strip--compact");

    rerender(<GridHarness rows={rows} client={client} />);
    expect(screen.getByRole("button", { name: "Expand register summary" })).toBeInTheDocument();
    expect(screen.getByTestId("ledger-footer")).toHaveClass("footer-strip--compact");
  });

  it("does not advance a custom cell on invalid input, conflict, or lock during commit", async () => {
    const rows = rowsOf(2);
    const moneyDef: CustomColumnDefDto = {
      id: 6,
      register: "account",
      name: "qa-verify-money",
      col_type: "money",
      sort_order: 1,
      version: 1,
    };
    const values: CustomColumnValueDto[] = [
      { id: 1, column_def_id: 6, record_id: 1, value_text: "1500", version: 4 },
    ];
    const onDataUpdated = vi.fn(async () => {});
    const setCustomColumnValue = vi.fn<() => Promise<CustomColumnValueDto>>(async () => {
      throw new IpcClientError("conflict");
    });
    const { rerender } = render(
      <GridHarness
        rows={rows}
        client={{ saveBalance: vi.fn(), setCustomColumnValue } as unknown as CaiShenClient}
        customColumnDefs={[moneyDef]}
        customColumnValues={values}
        onDataUpdated={onDataUpdated}
        lockEpoch={1}
      />,
    );
    const grid = screen.getByTestId("register-grid");
    fireEvent.click(screen.getByTestId("custom-cell-6-1"));
    fireEvent.keyDown(grid, { key: "F2" });
    const editor = await screen.findByTestId("custom-cell-editor-6-1");
    expect(editor).toHaveValue("15.00");
    fireEvent.change(editor, { target: { value: "not-money" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(screen.getByTestId("custom-cell-editor-6-1")).toHaveValue("not-money");
    expect(setCustomColumnValue).not.toHaveBeenCalled();
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-custom_6");

    fireEvent.change(screen.getByTestId("custom-cell-editor-6-1"), { target: { value: "20.00" } });
    fireEvent.keyDown(screen.getByTestId("custom-cell-editor-6-1"), { key: "Enter" });
    await waitFor(() => {
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("register-banner")).not.toBeInTheDocument();
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-custom_6");
    expect(screen.queryByTestId("custom-cell-editor-6-1")).not.toBeInTheDocument();
    onDataUpdated.mockClear();

    const gate = deferred<CustomColumnValueDto>();
    setCustomColumnValue.mockImplementationOnce(() => gate.promise);
    fireEvent.click(screen.getByTestId("custom-cell-6-1"));
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.keyDown(await screen.findByTestId("custom-cell-editor-6-1"), { key: "Enter" });
    await waitFor(() => {
      expect(setCustomColumnValue).toHaveBeenCalledTimes(2);
    });
    rerender(
      <GridHarness
        rows={rows}
        client={{ saveBalance: vi.fn(), setCustomColumnValue } as unknown as CaiShenClient}
        customColumnDefs={[moneyDef]}
        customColumnValues={values}
        onDataUpdated={onDataUpdated}
        lockEpoch={4}
      />,
    );
    gate.resolve({ id: 1, column_def_id: 6, record_id: 1, value_text: "1500", version: 5 });
    await waitFor(() => {
      expect(screen.queryByTestId("custom-cell-editor-6-1")).not.toBeInTheDocument();
    });
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(grid).toHaveAttribute("aria-activedescendant", "register-cell-1-custom_6");
  });
});
