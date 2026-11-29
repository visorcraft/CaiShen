// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { RegisterGrid } from "@/components/RegisterGrid";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, FooterDto, RegisterFilterDto } from "@/ipc/types";
import { makeQaRow } from "./mockTransport";
import {
  InlineIntegerCell,
  InlineMoneyCell,
  InlineNotesCell,
  QuickConfirmCell,
  SortableHeader,
  SpreadsheetScrollFrame,
  useSheetSort,
} from "@/components/spreadsheet/SpreadsheetPrimitives";

type SortCol = "name" | "balance" | "notes";

const ROW_COUNT = 15;

function MultiRowSpreadsheetHarness({
  onSaveBalance = vi.fn(async () => undefined),
  onSaveNotes = vi.fn(async () => undefined),
}: {
  onSaveBalance?: (rowId: string, nextMinor: string | null) => Promise<void>;
  onSaveNotes?: (rowId: string, nextNotes: string | null) => Promise<void>;
}) {
  const sort = useSheetSort<SortCol>("name", "asc");
  const [balances, setBalances] = useState<Record<string, string | null>>(() => {
    const initial: Record<string, string | null> = {};
    for (let i = 0; i < ROW_COUNT; i += 1) {
      initial[`qa-row-${i}`] = String((i + 1) * 10000);
    }
    return initial;
  });
  const [notes, setNotes] = useState<Record<string, string | null>>(() => {
    const initial: Record<string, string | null> = {};
    for (let i = 0; i < ROW_COUNT; i += 1) {
      initial[`qa-row-${i}`] = `Note ${i}`;
    }
    return initial;
  });

  const rows = Array.from({ length: ROW_COUNT }, (_, idx) => ({
    id: `qa-row-${idx}`,
    name: `Account ${idx}`,
  }));

  return (
    <I18nProvider>
      <SpreadsheetScrollFrame data-testid="qa-nav-sheet-scroll">
        <table className="spreadsheet-table" data-spreadsheet-table="true">
          <thead>
            <tr>
              <SortableHeader<SortCol>
                column="name"
                label="Account"
                activeCol={sort.sortCol}
                direction={sort.sortDir}
                onSort={sort.toggleSort}
                className="spreadsheet-col-sticky"
              />
              <SortableHeader<SortCol>
                column="balance"
                label="Balance"
                activeCol={sort.sortCol}
                direction={sort.sortDir}
                onSort={sort.toggleSort}
                numeric
              />
              <SortableHeader<SortCol>
                column="notes"
                label="Notes"
                activeCol={sort.sortCol}
                direction={sort.sortDir}
                onSort={sort.toggleSort}
              />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={row.id} className="spreadsheet-row">
                <td className="spreadsheet-col-sticky spreadsheet-cell-name">{row.name}</td>
                <td className="spreadsheet-td--editable spreadsheet-td--num">
                  <InlineMoneyCell
                    valueMinor={balances[row.id]}
                    currency="USD"
                    scale={2}
                    ariaLabel={`${row.name} balance`}
                    sheetCol="balance"
                    rowIndex={rowIndex}
                    testId={`qa-balance-${rowIndex}`}
                    onSave={async (nextMinor) => {
                      await onSaveBalance(row.id, nextMinor);
                      setBalances((prev) => ({ ...prev, [row.id]: nextMinor }));
                    }}
                  />
                </td>
                <td className="spreadsheet-td--editable">
                  <InlineNotesCell
                    value={notes[row.id]}
                    ariaLabel={`${row.name} notes`}
                    sheetCol="notes"
                    rowIndex={rowIndex}
                    testId={`qa-notes-${rowIndex}`}
                    onSave={async (nextNotes) => {
                      await onSaveNotes(row.id, nextNotes);
                      setNotes((prev) => ({ ...prev, [row.id]: nextNotes }));
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </SpreadsheetScrollFrame>
    </I18nProvider>
  );
}

describe("SpreadsheetPrimitives SortableHeader accent and power-user column navigation", () => {
  it("applies .spreadsheet-th--sorted, .spreadsheet-sort-arrow--active, and aria-sort only on the active column and switches cleanly on click", () => {
    render(<MultiRowSpreadsheetHarness />);

    const headers = screen.getAllByRole("columnheader");
    expect(headers).toHaveLength(3);

    const nameTh = headers[0]!;
    const balanceTh = headers[1]!;
    const notesTh = headers[2]!;

    // Initial state: Account sorted ascending
    expect(nameTh.classList.contains("spreadsheet-th--sorted")).toBe(true);
    expect(nameTh.getAttribute("aria-sort")).toBe("ascending");
    expect(nameTh.querySelector(".spreadsheet-sort-arrow--active")?.textContent).toBe("▲");

    expect(balanceTh.classList.contains("spreadsheet-th--sorted")).toBe(false);
    expect(balanceTh.getAttribute("aria-sort")).toBe("none");
    expect(balanceTh.querySelector(".spreadsheet-sort-arrow--active")).toBeNull();

    expect(notesTh.classList.contains("spreadsheet-th--sorted")).toBe(false);
    expect(notesTh.getAttribute("aria-sort")).toBe("none");
    expect(notesTh.querySelector(".spreadsheet-sort-arrow--active")).toBeNull();

    // Click active header -> toggles to descending
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(nameTh.classList.contains("spreadsheet-th--sorted")).toBe(true);
    expect(nameTh.getAttribute("aria-sort")).toBe("descending");
    expect(nameTh.querySelector(".spreadsheet-sort-arrow--active")?.textContent).toBe("▼");

    // Click Balance header -> moves active accent & aria-sort to Balance
    fireEvent.click(screen.getByRole("button", { name: "Balance" }));
    expect(nameTh.classList.contains("spreadsheet-th--sorted")).toBe(false);
    expect(nameTh.getAttribute("aria-sort")).toBe("none");
    expect(nameTh.querySelector(".spreadsheet-sort-arrow--active")).toBeNull();

    expect(balanceTh.classList.contains("spreadsheet-th--sorted")).toBe(true);
    expect(balanceTh.getAttribute("aria-sort")).toBe("ascending");
    expect(balanceTh.querySelector(".spreadsheet-sort-arrow--active")?.textContent).toBe("▲");

    // Click Balance again -> descending
    fireEvent.click(screen.getByRole("button", { name: "Balance" }));
    expect(balanceTh.classList.contains("spreadsheet-th--sorted")).toBe(true);
    expect(balanceTh.getAttribute("aria-sort")).toBe("descending");
    expect(balanceTh.querySelector(".spreadsheet-sort-arrow--active")?.textContent).toBe("▼");
  });

  it("navigates InlineMoneyCell column with Ctrl+End, Ctrl+Home, PageDown, PageUp and preserves plain Home/End", async () => {
    render(<MultiRowSpreadsheetHarness />);

    // Enter edit mode on row 0 balance
    fireEvent.click(screen.getByTestId("qa-balance-0"));
    const input0 = screen.getByTestId("qa-balance-0-input");
    expect(document.activeElement).toBe(input0);

    // Plain End and Home must NOT jump focus away from the text input
    expect(fireEvent.keyDown(input0, { key: "End" })).toBe(true);
    expect(document.activeElement).toBe(input0);
    expect(fireEvent.keyDown(input0, { key: "Home" })).toBe(true);
    expect(document.activeElement).toBe(input0);

    // Ctrl+Home on the current first row stays in the editor
    fireEvent.keyDown(input0, { key: "Home", ctrlKey: true });
    expect(document.activeElement).toBe(input0);

    // Ctrl+End jumps to the last row (row 14) in the same column
    fireEvent.keyDown(input0, { key: "End", ctrlKey: true });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-balance-14-input"));
    });

    // Ctrl+Home jumps back to the first row (row 0) in the same column
    fireEvent.keyDown(screen.getByTestId("qa-balance-14-input"), { key: "Home", ctrlKey: true });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-balance-0-input"));
    });

    // PageDown jumps down by 10 rows (0 -> 10)
    fireEvent.keyDown(screen.getByTestId("qa-balance-0-input"), { key: "PageDown" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-balance-10-input"));
    });

    // PageDown again clamps cleanly to last row (10 -> 14)
    fireEvent.keyDown(screen.getByTestId("qa-balance-10-input"), { key: "PageDown" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-balance-14-input"));
    });

    // PageUp jumps up by 10 rows (14 -> 4)
    fireEvent.keyDown(screen.getByTestId("qa-balance-14-input"), { key: "PageUp" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-balance-4-input"));
    });

    // PageUp again clamps cleanly to first row (4 -> 0)
    fireEvent.keyDown(screen.getByTestId("qa-balance-4-input"), { key: "PageUp" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-balance-0-input"));
    });
  });

  it("navigates InlineNotesCell column with Cmd/Ctrl+End, Cmd/Ctrl+Home, PageDown, PageUp and preserves plain Home/End", async () => {
    render(<MultiRowSpreadsheetHarness />);

    // Enter edit mode on row 0 notes
    fireEvent.click(screen.getByTestId("qa-notes-0"));
    const notesInput0 = screen.getByTestId("qa-notes-0-input");
    expect(document.activeElement).toBe(notesInput0);

    // Plain Home / End do not move focus away from the notes input
    expect(fireEvent.keyDown(notesInput0, { key: "End" })).toBe(true);
    expect(document.activeElement).toBe(notesInput0);
    expect(fireEvent.keyDown(notesInput0, { key: "Home" })).toBe(true);
    expect(document.activeElement).toBe(notesInput0);

    fireEvent.keyDown(notesInput0, { key: "Home", metaKey: true });
    expect(document.activeElement).toBe(notesInput0);

    // Cmd+End jumps to last row in the notes column (not balance column)
    fireEvent.keyDown(notesInput0, { key: "End", metaKey: true });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-notes-14-input"));
    });

    // Cmd+Home jumps back to first row in the notes column
    fireEvent.keyDown(screen.getByTestId("qa-notes-14-input"), { key: "Home", metaKey: true });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-notes-0-input"));
    });

    // PageDown jumps 10 rows down (0 -> 10)
    fireEvent.keyDown(screen.getByTestId("qa-notes-0-input"), { key: "PageDown" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-notes-10-input"));
    });

    // PageUp jumps back to row 0 (10 -> 0)
    fireEvent.keyDown(screen.getByTestId("qa-notes-10-input"), { key: "PageUp" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("qa-notes-0-input"));
    });
  });
});

type CellKind = "money" | "integer" | "notes";

const CELL_KINDS = ["money", "integer", "notes"] as const;

function draftFor(kind: CellKind): string {
  if (kind === "money") return "2.00";
  if (kind === "integer") return "9";
  return "edited";
}

function savedFor(kind: CellKind): string {
  if (kind === "money") return "200";
  if (kind === "integer") return "9";
  return "edited";
}

function CellColumn({
  kind,
  count,
  disabledRows = [],
  onSave,
}: {
  kind: CellKind;
  count: number;
  disabledRows?: number[];
  onSave?: (row: number, value: string | null) => Promise<void | boolean> | void | boolean;
}) {
  const initial = kind === "money" ? "100" : kind === "integer" ? "4" : "note";
  return (
    <I18nProvider>
      <table data-spreadsheet-table="true">
        <tbody>
          {Array.from({ length: count }, (_, rowIndex) => {
            const disabled = disabledRows.includes(rowIndex);
            const save = async (next: string | null) => onSave?.(rowIndex, next);
            const common = {
              rowIndex,
              testId: `qa-cell-${rowIndex}`,
              disabled,
              enterAdvancesRow: true,
            };
            return (
              <tr key={rowIndex}>
                <td>
                  {kind === "money" ? (
                    <InlineMoneyCell
                      {...common}
                      valueMinor={initial}
                      currency="USD"
                      scale={2}
                      ariaLabel={`money ${rowIndex}`}
                      sheetCol="balance"
                      onSave={save}
                    />
                  ) : kind === "integer" ? (
                    <InlineIntegerCell
                      {...common}
                      value={initial}
                      ariaLabel={`integer ${rowIndex}`}
                      sheetCol="points"
                      onSave={save}
                    />
                  ) : (
                    <InlineNotesCell
                      {...common}
                      value={initial}
                      ariaLabel={`notes ${rowIndex}`}
                      sheetCol="notes"
                      onSave={save}
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </I18nProvider>
  );
}

function editCell(row: number): HTMLInputElement {
  fireEvent.click(screen.getByTestId(`qa-cell-${row}`));
  return screen.getByTestId(`qa-cell-${row}-input`) as HTMLInputElement;
}

describe("Trigger focus versus edit activation", () => {
  it.each(CELL_KINDS)(
    "%s trigger arrows, page jumps, and Home/End move focus without entering edit mode",
    (kind) => {
      render(<CellColumn kind={kind} count={15} />);
      const first = screen.getByTestId("qa-cell-0");
      first.focus();

      expect(fireEvent.keyDown(first, { key: "Home" })).toBe(true);
      expect(fireEvent.keyDown(first, { key: "End" })).toBe(true);
      expect(document.activeElement).toBe(first);

      expect(fireEvent.keyDown(first, { key: "ArrowDown" })).toBe(false);
      expect(document.activeElement).toBe(screen.getByTestId("qa-cell-1"));
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();

      fireEvent.keyDown(screen.getByTestId("qa-cell-1"), { key: "ArrowUp" });
      expect(document.activeElement).toBe(first);

      fireEvent.keyDown(first, { key: "PageDown" });
      expect(document.activeElement).toBe(screen.getByTestId("qa-cell-10"));
      expect(screen.queryByTestId("qa-cell-10-input")).toBeNull();

      fireEvent.keyDown(screen.getByTestId("qa-cell-10"), { key: "PageUp" });
      expect(document.activeElement).toBe(first);

      fireEvent.keyDown(first, { key: "End", ctrlKey: true });
      expect(document.activeElement).toBe(screen.getByTestId("qa-cell-14"));
      expect(screen.queryByTestId("qa-cell-14-input")).toBeNull();

      fireEvent.keyDown(screen.getByTestId("qa-cell-14"), { key: "Home", metaKey: true });
      expect(document.activeElement).toBe(first);
      expect(screen.queryByTestId("qa-cell-0-input")).toBeNull();

      fireEvent.keyDown(first, { key: "ArrowUp" });
      expect(document.activeElement).toBe(first);

      const last = screen.getByTestId("qa-cell-14");
      last.focus();
      fireEvent.keyDown(last, { key: "ArrowDown" });
      expect(document.activeElement).toBe(last);

      first.focus();
      fireEvent.keyDown(first, { key: "F2" });
      expect(document.activeElement).toBe(screen.getByTestId("qa-cell-0-input"));
    },
  );

  it.each(CELL_KINDS)("%s trigger navigation skips disabled cells", (kind) => {
    render(<CellColumn kind={kind} count={3} disabledRows={[1]} />);
    const first = screen.getByTestId("qa-cell-0");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByTestId("qa-cell-2"));
    expect(screen.queryByTestId("qa-cell-2-input")).toBeNull();
    expect((screen.getByTestId("qa-cell-1") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(screen.getByTestId("qa-cell-2"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: "End", ctrlKey: true });
    expect(document.activeElement).toBe(screen.getByTestId("qa-cell-2"));
    expect(screen.queryByTestId("qa-cell-2-input")).toBeNull();
  });

  it.each(CELL_KINDS)(
    "editing %s still commits into the destination editor and skips disabled cells",
    async (kind) => {
      const onSave = vi.fn(async () => true as const);
      render(<CellColumn kind={kind} count={12} onSave={onSave} />);
      const input = editCell(0);
      expect(fireEvent.keyDown(input, { key: "Home" })).toBe(true);
      expect(fireEvent.keyDown(input, { key: "End" })).toBe(true);
      expect(document.activeElement).toBe(input);

      fireEvent.change(input, { target: { value: draftFor(kind) } });
      fireEvent.keyDown(input, { key: "End", ctrlKey: true });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-11-input"));
      });
      expect(onSave).toHaveBeenCalledWith(0, savedFor(kind));

      fireEvent.keyDown(screen.getByTestId("qa-cell-11-input"), { key: "PageUp" });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-1-input"));
      });
    },
  );

  it.each(CELL_KINDS)(
    "editing %s ArrowDown skips a disabled cell and Shift+Enter commits upward",
    async (kind) => {
      const onSave = vi.fn(async () => undefined);
      const view = render(<CellColumn kind={kind} count={3} disabledRows={[1]} onSave={onSave} />);
      fireEvent.keyDown(editCell(0), { key: "ArrowDown" });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-2-input"));
      });
      expect(onSave).not.toHaveBeenCalled();

      view.unmount();
      onSave.mockClear();
      render(<CellColumn kind={kind} count={3} onSave={onSave} />);
      const input = editCell(2);
      fireEvent.change(input, { target: { value: draftFor(kind) } });
      expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(false);
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-1-input"));
      });
      expect(onSave).toHaveBeenCalledWith(2, savedFor(kind));
      expect(fireEvent.keyDown(screen.getByTestId("qa-cell-1-input"), { key: "End" })).toBe(true);
      expect(document.activeElement).toBe(screen.getByTestId("qa-cell-1-input"));
    },
  );
});

describe("QuickConfirmCell staleness label", () => {
  it.each([
    ["en", "fresh", "fresh", "Fresh"],
    ["en", "aging", "aging", "Aging"],
    ["en", "stale", "stale", "Stale"],
    ["en", "unknown", "unknown", "Unknown"],
    ["th", "fresh", "fresh", "ล่าสุด"],
    ["th", "aging", "aging", "เริ่มเก่า"],
    ["th", "stale", "stale", "เก่าแล้ว"],
    ["th", "unknown", "unknown", "ไม่ทราบยอด"],
  ] as const)("shows %s %s as a visible staleness label", (locale, raw, code, label) => {
    render(
      <I18nProvider initialLocale={locale}>
        <QuickConfirmCell
          lastChecked={raw === "unknown" ? null : "2026-03-15"}
          staleness={raw}
          itemLabel="qa-verify-item"
          testId="qa-confirm"
          onConfirm={async () => true}
        />
      </I18nProvider>,
    );
    const button = screen.getByTestId("qa-confirm");
    const cell = button.closest(".spreadsheet-confirm-cell") as HTMLElement;
    expect(cell.getAttribute("data-staleness")).toBe(code);
    expect(cell.querySelector(".spreadsheet-staleness-dot")).toHaveAttribute("aria-hidden", "true");
    expect(cell.querySelector(".spreadsheet-staleness-label")).toHaveTextContent(label);
    const date = cell.querySelector(".spreadsheet-checked-date");
    expect(date).toHaveTextContent(raw === "unknown" ? (locale === "th" ? "ไม่เคย" : "Never") : /.+/);
    expect(button).toHaveTextContent("✓");
  });
});

const REGISTER_FOOTER: FooterDto = {
  visible_total_minor: "0",
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
};

function RegisterSortHarness({ rows }: { rows: AccountRowDto[] }) {
  const [filter, setFilter] = useState<RegisterFilterDto>({
    include_entities: true,
    include_closed: false,
    sort_by: "name",
    sort_desc: false,
  });
  return (
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <RegisterGrid
          client={{ saveBalance: vi.fn() } as unknown as CaiShenClient}
          view={{
            rows,
            footer: REGISTER_FOOTER,
            snapshot: null,
            filterable_fields: ["name"],
          }}
          people={[]}
          filter={filter}
          registerTab="all"
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-11-28"
          density="normal"
          savedLayout={{ order: ["name", "balance", "staleness", "utilization"], hidden: [], widths: {} }}
          onFilterChange={setFilter}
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

describe("RegisterGrid balance, status, and utilization header sort", () => {
  it("sorts balance and utilization descending on the first click and keeps exact row order", () => {
    const bigLo = "9007199254740992";
    const bigHi = "9007199254740993";
    const rows = [
      makeQaRow({
        id: 1,
        name: "qa-verify-a-equal",
        staleness: "aging",
        balance_minor: "200",
        converted_balance_minor: "100",
        credit_limit_minor: "400",
      }),
      makeQaRow({
        id: 2,
        name: "qa-verify-m-equal",
        staleness: "aging",
        balance_minor: "50",
        converted_balance_minor: "100",
        credit_limit_minor: "100",
      }),
      makeQaRow({
        id: 3,
        name: "qa-verify-unknown",
        staleness: "unknown",
        balance_minor: null,
        converted_balance_minor: null,
        credit_limit_minor: null,
      }),
      makeQaRow({
        id: 4,
        name: "qa-verify-zero",
        staleness: "stale",
        balance_minor: "0",
        converted_balance_minor: "0",
        credit_limit_minor: "100",
      }),
      makeQaRow({
        id: 5,
        name: "qa-verify-z-larger",
        staleness: "fresh",
        balance_minor: bigHi,
        converted_balance_minor: null,
        credit_limit_minor: "10",
        currency: "JPY",
        currency_scale: 0,
      }),
      makeQaRow({
        id: 6,
        name: "qa-verify-a-smaller",
        staleness: "fresh",
        balance_minor: bigLo,
        converted_balance_minor: "20",
        credit_limit_minor: "10",
        currency: "USD",
      }),
      makeQaRow({
        id: 7,
        name: "qa-verify-usd-native",
        staleness: "stale",
        currency: "USD",
        balance_minor: "500",
        converted_balance_minor: "5",
        credit_limit_minor: "1000",
      }),
      makeQaRow({
        id: 8,
        name: "qa-verify-jpy-native",
        staleness: "stale",
        currency: "JPY",
        currency_scale: 0,
        balance_minor: "100",
        converted_balance_minor: "800",
        credit_limit_minor: "1000",
      }),
    ];
    render(<RegisterSortHarness rows={rows} />);

    const header = (name: RegExp) => screen.getByRole("columnheader", { name });
    const ids = () =>
      screen.getAllByTestId(/^balance-cell-/).map((el) => el.getAttribute("data-testid")!.slice("balance-cell-".length));

    expect(header(/^Account/)).toHaveAttribute("aria-sort", "ascending");
    expect(header(/^Balance/)).toHaveAttribute("aria-sort", "none");
    expect(header(/^Status/)).toHaveAttribute("aria-sort", "none");
    expect(header(/^Utilization/)).toHaveAttribute("aria-sort", "none");

    fireEvent.click(within(header(/^Status/)).getByRole("button", { name: /Status/ }));
    expect(header(/^Status/)).toHaveAttribute("aria-sort", "ascending");
    expect(header(/^Account/)).toHaveAttribute("aria-sort", "none");

    fireEvent.click(within(header(/^Balance/)).getByRole("button", { name: /Balance/ }));
    expect(header(/^Balance/)).toHaveAttribute("aria-sort", "descending");
    expect(header(/^Status/)).toHaveAttribute("aria-sort", "none");
    // Converted units: 800, 100, 100, 20, 5, 0, then missing FX / unknown by name.
    expect(ids()).toEqual(["8", "1", "2", "6", "7", "4", "3", "5"]);

    fireEvent.click(within(header(/^Balance/)).getByRole("button", { name: /Balance/ }));
    expect(header(/^Balance/)).toHaveAttribute("aria-sort", "ascending");
    expect(ids().slice(0, 2)).toEqual(["3", "5"]);
    expect(ids().at(-1)).toBe("8");

    fireEvent.click(within(header(/^Utilization/)).getByRole("button", { name: /Utilization/ }));
    expect(header(/^Utilization/)).toHaveAttribute("aria-sort", "descending");
    const descIds = ids();
    expect(descIds[0]).toBe("5");
    expect(descIds[1]).toBe("6");
    expect(descIds.indexOf("7")).toBeLessThan(descIds.indexOf("8"));
    expect(descIds.indexOf("1")).toBe(descIds.indexOf("2") - 1);
    expect(descIds.at(-1)).toBe("3");

    fireEvent.click(within(header(/^Utilization/)).getByRole("button", { name: /Utilization/ }));
    expect(header(/^Utilization/)).toHaveAttribute("aria-sort", "ascending");
    expect(ids()[0]).toBe("3");
    expect(Number(bigHi)).toBe(Number(bigLo));
  });
});
