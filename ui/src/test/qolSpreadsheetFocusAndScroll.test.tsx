// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  InlineIntegerCell,
  InlineMoneyCell,
  InlineNotesCell,
  QuickConfirmCell,
  SpreadsheetScrollFrame,
  useSpreadsheetScrollShadow,
} from "@/components/spreadsheet/SpreadsheetPrimitives";

function ScrollAndFocusHarness({
  onSave,
}: {
  onSave: (rowId: string, nextMinor: string | null) => Promise<void>;
}) {
  const [balances, setBalances] = useState<Record<string, string | null>>({
    "acct-1": "12500",
    "acct-2": "45000",
  });

  const rows = [
    { id: "acct-1", name: "Checking Alpha" },
    { id: "acct-2", name: "Savings Beta" },
  ];

  return (
    <I18nProvider>
      <SpreadsheetScrollFrame data-testid="qa-sheet-scroll">
        <table className="spreadsheet-table" data-spreadsheet-table="true">
          <thead>
            <tr>
              <th scope="col" className="spreadsheet-col-sticky">
                Account
              </th>
              <th scope="col" className="spreadsheet-th--num">
                Balance
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr
                key={row.id}
                className="spreadsheet-row"
                data-testid={`qa-row-${rowIndex}`}
              >
                <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                  {row.name}
                </td>
                <td
                  className="spreadsheet-td--editable spreadsheet-td--num"
                  data-testid={`qa-editable-cell-${rowIndex}`}
                >
                  <InlineMoneyCell
                    valueMinor={balances[row.id]}
                    currency="USD"
                    scale={2}
                    ariaLabel={`${row.name} balance`}
                    sheetCol="balance"
                    rowIndex={rowIndex}
                    testId={`qa-balance-${rowIndex}`}
                    onSave={async (nextMinor) => {
                      await onSave(row.id, nextMinor);
                      setBalances((prev) => ({ ...prev, [row.id]: nextMinor }));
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

function HookDirectHarness() {
  const { ref, scrolledX, scrolledY } = useSpreadsheetScrollShadow<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className="spreadsheet-wrap"
      data-testid="qa-hook-scroll"
      data-scrolled-x={scrolledX ? "true" : "false"}
      data-scrolled-y={scrolledY ? "true" : "false"}
    />
  );
}

describe("Spreadsheet focus rings and sticky scroll shadows", () => {
  it("sets data-scrolled-x when scrolling horizontally and clears it at 0", () => {
    render(<ScrollAndFocusHarness onSave={vi.fn(async () => undefined)} />);

    const frame = screen.getByTestId("qa-sheet-scroll");
    expect(frame.classList.contains("spreadsheet-wrap")).toBe(true);
    expect(frame.getAttribute("data-scrolled-x")).toBe("false");
    expect(frame.getAttribute("data-scrolled-y")).toBe("false");

    Object.defineProperty(frame, "scrollLeft", { value: 48, configurable: true, writable: true });
    fireEvent.scroll(frame);

    expect(frame.getAttribute("data-scrolled-x")).toBe("true");
    expect(frame.getAttribute("data-scrolled-y")).toBe("false");

    Object.defineProperty(frame, "scrollLeft", { value: 0, configurable: true, writable: true });
    fireEvent.scroll(frame);

    expect(frame.getAttribute("data-scrolled-x")).toBe("false");
  });

  it("sets data-scrolled-y when scrolling vertically and clears it at 0", () => {
    render(<ScrollAndFocusHarness onSave={vi.fn(async () => undefined)} />);

    const frame = screen.getByTestId("qa-sheet-scroll");
    expect(frame.getAttribute("data-scrolled-y")).toBe("false");

    Object.defineProperty(frame, "scrollTop", { value: 64, configurable: true, writable: true });
    fireEvent.scroll(frame);

    expect(frame.getAttribute("data-scrolled-y")).toBe("true");
    expect(frame.getAttribute("data-scrolled-x")).toBe("false");

    Object.defineProperty(frame, "scrollTop", { value: 0, configurable: true, writable: true });
    fireEvent.scroll(frame);

    expect(frame.getAttribute("data-scrolled-y")).toBe("false");
  });

  it("tracks simultaneous horizontal and vertical scroll with passive listener cleanup", () => {
    const addSpy = vi.spyOn(HTMLDivElement.prototype, "addEventListener");
    const removeSpy = vi.spyOn(HTMLDivElement.prototype, "removeEventListener");

    const { unmount } = render(<HookDirectHarness />);
    const el = screen.getByTestId("qa-hook-scroll");

    const scrollIdx = addSpy.mock.calls.findIndex(
      ([type], idx) => type === "scroll" && addSpy.mock.contexts[idx] === el,
    );
    expect(scrollIdx).toBeGreaterThanOrEqual(0);
    expect(addSpy.mock.calls[scrollIdx]?.[2]).toEqual({ passive: true });

    Object.defineProperty(el, "scrollLeft", { value: 20, configurable: true, writable: true });
    Object.defineProperty(el, "scrollTop", { value: 30, configurable: true, writable: true });
    fireEvent.scroll(el);

    expect(el.getAttribute("data-scrolled-x")).toBe("true");
    expect(el.getAttribute("data-scrolled-y")).toBe("true");

    unmount();
    expect(removeSpy.mock.calls.some(([type]) => type === "scroll")).toBe(true);

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("preserves clean inline cell focus, active classes, and vertical navigation", async () => {
    const onSave = vi.fn(async () => undefined);
    render(<ScrollAndFocusHarness onSave={onSave} />);

    const row0 = screen.getByTestId("qa-row-0");
    const cell0 = screen.getByTestId("qa-editable-cell-0");
    const trigger0 = screen.getByTestId("qa-balance-0");

    expect(row0.classList.contains("spreadsheet-row")).toBe(true);
    expect(cell0.classList.contains("spreadsheet-td--editable")).toBe(true);
    expect(row0.querySelector("td.spreadsheet-col-sticky")).toBeTruthy();

    trigger0.focus();
    expect(document.activeElement).toBe(trigger0);
    expect(trigger0.getAttribute("data-sheet-col")).toBe("balance");
    expect(trigger0.getAttribute("data-sheet-row")).toBe("0");

    // Enter edit mode on row 0, edit value, press Enter -> saves and advances to row 1
    fireEvent.click(trigger0);
    const input0 = screen.getByTestId("qa-balance-0-input") as HTMLInputElement;
    expect(document.activeElement).toBe(input0);

    fireEvent.change(input0, { target: { value: "200.00" } });
    fireEvent.keyDown(input0, { key: "Enter" });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith("acct-1", "20000");
    });

    await waitFor(() => {
      const input1 = screen.getByTestId("qa-balance-1-input");
      expect(document.activeElement).toBe(input1);
      expect(input1.getAttribute("data-sheet-row")).toBe("1");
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
  enterAdvancesRow = true,
  disabledRows = [],
  onSave,
}: {
  kind: CellKind;
  count: number;
  enterAdvancesRow?: boolean;
  disabledRows?: number[];
  onSave?: (row: number, value: string | null) => Promise<void | boolean> | void | boolean;
}) {
  const initial = kind === "money" ? "100" : kind === "integer" ? "4" : "note";
  return (
    <I18nProvider>
      <button type="button" data-testid="qa-outside">
        Outside
      </button>
      <table data-spreadsheet-table="true">
        <tbody>
          {Array.from({ length: count }, (_, rowIndex) => {
            const disabled = disabledRows.includes(rowIndex);
            const save = async (next: string | null) => onSave?.(rowIndex, next);
            if (kind === "money") {
              return (
                <tr key={rowIndex}>
                  <td>
                    <InlineMoneyCell
                      valueMinor={initial}
                      currency="USD"
                      scale={2}
                      ariaLabel={`money ${rowIndex}`}
                      sheetCol="balance"
                      rowIndex={rowIndex}
                      testId={`qa-cell-${rowIndex}`}
                      enterAdvancesRow={enterAdvancesRow}
                      disabled={disabled}
                      onSave={save}
                    />
                  </td>
                </tr>
              );
            }
            if (kind === "integer") {
              return (
                <tr key={rowIndex}>
                  <td>
                    <InlineIntegerCell
                      value={initial}
                      ariaLabel={`integer ${rowIndex}`}
                      sheetCol="points"
                      rowIndex={rowIndex}
                      testId={`qa-cell-${rowIndex}`}
                      enterAdvancesRow={enterAdvancesRow}
                      disabled={disabled}
                      onSave={save}
                    />
                  </td>
                </tr>
              );
            }
            return (
              <tr key={rowIndex}>
                <td>
                  <InlineNotesCell
                    value={initial}
                    ariaLabel={`notes ${rowIndex}`}
                    sheetCol="notes"
                    rowIndex={rowIndex}
                    testId={`qa-cell-${rowIndex}`}
                    enterAdvancesRow={enterAdvancesRow}
                    disabled={disabled}
                    onSave={save}
                  />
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

describe("Inline editor keyboard focus restoration", () => {
  it.each(CELL_KINDS)("Escape on %s restores the trigger without saving", (kind) => {
    const onSave = vi.fn(async () => undefined);
    render(<CellColumn kind={kind} count={2} onSave={onSave} />);
    const input = editCell(0);
    fireEvent.change(input, { target: { value: draftFor(kind) } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByTestId("qa-cell-0-input")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("qa-cell-0"));
  });

  it.each(CELL_KINDS)("Enter on the last %s row restores the trigger", async (kind) => {
    const onSave = vi.fn(async () => undefined);
    render(<CellColumn kind={kind} count={2} onSave={onSave} />);
    const input = editCell(1);
    fireEvent.change(input, { target: { value: draftFor(kind) } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(1, savedFor(kind));
      expect(document.activeElement).toBe(screen.getByTestId("qa-cell-1"));
    });
    expect(screen.queryByTestId("qa-cell-0-input")).toBeNull();
    expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();
  });

  it.each(CELL_KINDS)(
    "Shift+Enter and ArrowUp on the first %s row restore the trigger",
    async (kind) => {
      const onSave = vi.fn(async () => undefined);
      const view = render(<CellColumn kind={kind} count={2} onSave={onSave} />);
      fireEvent.change(editCell(0), { target: { value: draftFor(kind) } });
      fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "Enter", shiftKey: true });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-0"));
      });
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();

      view.unmount();
      onSave.mockClear();
      render(<CellColumn kind={kind} count={2} onSave={onSave} />);
      fireEvent.change(editCell(0), { target: { value: draftFor(kind) } });
      fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "ArrowUp" });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-0"));
      });
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();
    },
  );

  it.each(CELL_KINDS)(
    "%s Enter and Shift+Enter with enterAdvancesRow false restore the trigger",
    async (kind) => {
      const onSave = vi.fn(async () => undefined);
      render(<CellColumn kind={kind} count={2} enterAdvancesRow={false} onSave={onSave} />);
      fireEvent.change(editCell(0), { target: { value: draftFor(kind) } });
      fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "Enter" });
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith(0, savedFor(kind));
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-0"));
      });
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();

      fireEvent.keyDown(editCell(0), { key: "Enter", shiftKey: true });
      expect(document.activeElement).toBe(screen.getByTestId("qa-cell-0"));
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("qa-cell-0-input")).toBeNull();
    },
  );

  it.each(CELL_KINDS)(
    "unchanged %s Enter activates the next editor, and a dead end restores the trigger",
    async (kind) => {
      const onSave = vi.fn(async () => undefined);
      render(<CellColumn kind={kind} count={2} onSave={onSave} />);
      fireEvent.keyDown(editCell(0), { key: "Enter" });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-1-input"));
      });
      expect(onSave).not.toHaveBeenCalled();

      fireEvent.keyDown(screen.getByTestId("qa-cell-1-input"), { key: "Enter" });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-1"));
      });
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();
    },
  );

  it.each(CELL_KINDS)(
    "%s keyboard onSave false restores the trigger and does not advance",
    async (kind) => {
      const onSave = vi.fn(async () => false as const);
      render(<CellColumn kind={kind} count={2} onSave={onSave} />);
      fireEvent.change(editCell(0), { target: { value: draftFor(kind) } });
      fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "Enter" });
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith(0, savedFor(kind));
        expect(document.activeElement).toBe(screen.getByTestId("qa-cell-0"));
      });
      expect(screen.queryByTestId("qa-cell-0-input")).toBeNull();
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();
    },
  );

  it.each(CELL_KINDS)(
    "%s does not steal focus when async onSave false finishes after focus moved",
    async (kind) => {
      let resolveSave: (value: boolean) => void = () => undefined;
      const onSave = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveSave = resolve;
          }),
      );
      render(<CellColumn kind={kind} count={2} onSave={onSave} />);
      fireEvent.change(editCell(0), { target: { value: draftFor(kind) } });
      fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "Enter" });
      await waitFor(() => expect(onSave).toHaveBeenCalled());
      const outside = screen.getByTestId("qa-outside");
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(async () => {
        resolveSave(false);
      });
      expect(document.activeElement).toBe(outside);
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();
    },
  );

  it.each(CELL_KINDS)("blur save on %s does not pull focus back to the trigger", async (kind) => {
    const onSave = vi.fn(async () => undefined);
    render(<CellColumn kind={kind} count={2} onSave={onSave} />);
    const input = editCell(0);
    fireEvent.change(input, { target: { value: draftFor(kind) } });
    const outside = screen.getByTestId("qa-outside");
    outside.focus();
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(0, savedFor(kind));
    });
    expect(document.activeElement).toBe(outside);
    expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();
  });

  it("saves against the balance shown when editing began, even after a refresh", async () => {
    const originalSave = vi.fn(async () => undefined);
    const refreshedSave = vi.fn(async () => undefined);
    const cell = (valueMinor: string, onSave: typeof originalSave) => (
      <I18nProvider>
        <InlineMoneyCell
          valueMinor={valueMinor}
          currency="USD"
          scale={2}
          ariaLabel="Balance"
          onSave={onSave}
          testId="qa-refreshed-balance"
        />
        <button type="button">Outside</button>
      </I18nProvider>
    );
    const { rerender } = render(cell("10000", originalSave));
    fireEvent.click(await screen.findByTestId("qa-refreshed-balance"));
    const input = screen.getByTestId("qa-refreshed-balance-input");
    fireEvent.change(input, { target: { value: "150" } });
    rerender(cell("15000", refreshedSave));
    screen.getByRole("button", { name: "Outside" }).focus();

    await waitFor(() => expect(originalSave).toHaveBeenCalledWith("15000"));
    expect(refreshedSave).not.toHaveBeenCalled();
  });

  it.each(CELL_KINDS)(
    "%s stays in edit mode and shows an error when onSave throws",
    async (kind) => {
      const onSave = vi.fn(async () => {
        throw new Error("save failed");
      });
      render(<CellColumn kind={kind} count={2} onSave={onSave} />);
      fireEvent.change(editCell(0), { target: { value: draftFor(kind) } });
      fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "Enter" });
      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent(
          "An unexpected internal error occurred.",
        );
      });
      expect(screen.getByTestId("qa-cell-0-input")).toBeTruthy();
      expect(screen.queryByTestId("qa-cell-1-input")).toBeNull();
    },
  );

  it.each(CELL_KINDS)("%s does not restore focus onto a disabled trigger", (kind) => {
    const onSave = vi.fn(async () => undefined);
    const { rerender } = render(<CellColumn kind={kind} count={1} onSave={onSave} />);
    editCell(0);
    rerender(<CellColumn kind={kind} count={1} disabledRows={[0]} onSave={onSave} />);
    fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "Escape" });
    const trigger = screen.getByTestId("qa-cell-0") as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    expect(document.activeElement).not.toBe(trigger);
  });

  it.each(CELL_KINDS)(
    "%s does not restore focus after the row unmounts during save",
    async (kind) => {
      function Removable() {
        const [show, setShow] = useState(true);
        if (!show) {
          return (
            <button type="button" data-testid="qa-gone">
              Gone
            </button>
          );
        }
        return (
          <CellColumn
            kind={kind}
            count={1}
            onSave={() => {
              setShow(false);
              return false;
            }}
          />
        );
      }
      render(<Removable />);
      fireEvent.change(editCell(0), { target: { value: draftFor(kind) } });
      fireEvent.keyDown(screen.getByTestId("qa-cell-0-input"), { key: "Enter" });
      await waitFor(() => {
        expect(screen.getByTestId("qa-gone")).toBeTruthy();
      });
      expect(screen.queryByTestId("qa-cell-0")).toBeNull();
    },
  );
});

describe("QuickConfirmCell staleness label", () => {
  it.each([
    ["en", "fresh", "fresh", "Fresh", "2026-03-15"],
    ["en", "aging", "aging", "Aging", "2026-03-15"],
    ["en", "stale", "stale", "Stale", "2026-03-15"],
    ["en", "unknown", "unknown", "Unknown", null],
    ["en", "nope", "unknown", "Unknown", null],
    ["th", "fresh", "fresh", "ล่าสุด", "2026-03-15"],
    ["th", "aging", "aging", "เริ่มเก่า", "2026-03-15"],
    ["th", "stale", "stale", "เก่าแล้ว", "2026-03-15"],
    ["th", "unknown", "unknown", "ไม่ทราบยอด", null],
    ["th", "nope", "unknown", "ไม่ทราบยอด", null],
  ] as const)(
    "shows the %s %s staleness label beside the dot and date",
    (locale, raw, code, label, lastChecked) => {
      render(
        <I18nProvider initialLocale={locale}>
          <QuickConfirmCell
            lastChecked={lastChecked}
            staleness={raw}
            itemLabel="qa-verify-item"
            testId="qa-confirm"
            onConfirm={async () => undefined}
          />
        </I18nProvider>,
      );
      const button = screen.getByTestId("qa-confirm");
      const cell = button.closest(".spreadsheet-confirm-cell") as HTMLElement;
      expect(cell.getAttribute("data-staleness")).toBe(code);
      expect(cell.hasAttribute("data-cell-saved")).toBe(false);
      expect(cell.querySelector(".spreadsheet-staleness-dot")?.getAttribute("aria-hidden")).toBe(
        "true",
      );
      const visible = cell.querySelector(".spreadsheet-staleness-label");
      expect(visible).toHaveTextContent(label);
      const date = cell.querySelector(".spreadsheet-checked-date");
      expect(date?.textContent?.trim().length).toBeGreaterThan(0);
      if (lastChecked === null) {
        expect(date).toHaveTextContent(locale === "th" ? "ไม่เคย" : "Never");
      } else {
        expect(date?.textContent).not.toBe(label);
      }
      expect(button).toHaveTextContent("✓");
    },
  );
});
