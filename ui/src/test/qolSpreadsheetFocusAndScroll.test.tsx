// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  InlineMoneyCell,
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
