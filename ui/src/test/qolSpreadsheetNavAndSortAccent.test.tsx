// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  InlineMoneyCell,
  InlineNotesCell,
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
    fireEvent.keyDown(input0, { key: "End" });
    expect(document.activeElement).toBe(input0);
    fireEvent.keyDown(input0, { key: "Home" });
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
    fireEvent.keyDown(notesInput0, { key: "End" });
    expect(document.activeElement).toBe(notesInput0);
    fireEvent.keyDown(notesInput0, { key: "Home" });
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
