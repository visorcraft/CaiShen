// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { SpreadsheetToolbar } from "@/components/spreadsheet/SpreadsheetPrimitives";

const SAMPLE_ROWS = [
  "Checking Alpha",
  "Savings Beta",
  "Travel Card Gamma",
  "Brokerage Delta",
  "Checking Epsilon",
];

function ToolbarHarness({
  includeTotalCount = true,
  onOuterKeyDown,
}: {
  includeTotalCount?: boolean;
  onOuterKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matching = q
    ? SAMPLE_ROWS.filter((name) => name.toLowerCase().includes(q))
    : SAMPLE_ROWS;

  return (
    <I18nProvider>
      <div onKeyDown={onOuterKeyDown}>
        <SpreadsheetToolbar
          query={query}
          onQueryChange={setQuery}
          rowCount={matching.length}
          totalCount={includeTotalCount ? SAMPLE_ROWS.length : undefined}
          testId="qa-sheet-toolbar"
        />
      </div>
    </I18nProvider>
  );
}

describe("SpreadsheetToolbar filter ergonomics", () => {
  it("shows the inline clear button and filtered match counter when typing a filter", () => {
    render(<ToolbarHarness />);

    const input = screen.getByTestId("qa-sheet-toolbar-search") as HTMLInputElement;
    const count = screen.getByTestId("qa-sheet-toolbar-count");

    expect(count.textContent).toBe("5 rows");
    expect(screen.queryByTestId("sheet-filter-clear-btn")).toBeNull();

    fireEvent.change(input, { target: { value: "checking" } });

    const clearBtn = screen.getByTestId("sheet-filter-clear-btn");
    expect(clearBtn).toBeTruthy();
    expect(clearBtn.getAttribute("aria-label")).toBe("Clear filters");
    expect(count.textContent).toBe("Showing 2 of 5");
  });

  it("clears the filter and refocuses the input when clicking the inline clear button", () => {
    render(<ToolbarHarness />);

    const input = screen.getByTestId("qa-sheet-toolbar-search") as HTMLInputElement;
    const count = screen.getByTestId("qa-sheet-toolbar-count");

    fireEvent.change(input, { target: { value: "delta" } });
    expect(count.textContent).toBe("Showing 1 of 5");

    const clearBtn = screen.getByTestId("sheet-filter-clear-btn");
    clearBtn.focus();
    expect(document.activeElement).toBe(clearBtn);

    fireEvent.click(clearBtn);

    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(screen.queryByTestId("sheet-filter-clear-btn")).toBeNull();
    expect(count.textContent).toBe("5 rows");
  });

  it("clears the filter immediately on Escape and stops propagation", () => {
    const outerKeyDown = vi.fn();
    render(<ToolbarHarness onOuterKeyDown={outerKeyDown} />);

    const input = screen.getByTestId("qa-sheet-toolbar-search") as HTMLInputElement;
    const count = screen.getByTestId("qa-sheet-toolbar-count");

    fireEvent.change(input, { target: { value: "gamma" } });
    expect(count.textContent).toBe("Showing 1 of 5");

    input.focus();
    fireEvent.keyDown(input, { key: "Escape" });

    expect(input.value).toBe("");
    expect(screen.queryByTestId("sheet-filter-clear-btn")).toBeNull();
    expect(count.textContent).toBe("5 rows");
    expect(outerKeyDown).not.toHaveBeenCalled();

    // When already empty, Escape propagates normally.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(outerKeyDown).toHaveBeenCalledTimes(1);
  });

  it("remains backward-compatible when totalCount is omitted", () => {
    render(<ToolbarHarness includeTotalCount={false} />);

    const input = screen.getByTestId("qa-sheet-toolbar-search") as HTMLInputElement;
    const count = screen.getByTestId("qa-sheet-toolbar-count");

    fireEvent.change(input, { target: { value: "checking" } });
    expect(count.textContent).toBe("2 rows");
    expect(screen.getByTestId("sheet-filter-clear-btn")).toBeTruthy();
  });
});
