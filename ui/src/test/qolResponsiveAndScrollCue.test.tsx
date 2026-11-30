// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SpreadsheetScrollFrame } from "@/components/spreadsheet/SpreadsheetPrimitives";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");
const PRIMITIVES_PATH = path.resolve(
  __dirname,
  "../components/spreadsheet/SpreadsheetPrimitives.tsx",
);

function mockHorizontalMetrics(
  el: HTMLElement,
  {
    scrollWidth,
    clientWidth,
    scrollLeft,
  }: { scrollWidth: number; clientWidth: number; scrollLeft: number },
): void {
  Object.defineProperty(el, "scrollWidth", {
    value: scrollWidth,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(el, "clientWidth", {
    value: clientWidth,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(el, "scrollLeft", {
    value: scrollLeft,
    configurable: true,
    writable: true,
  });
}

describe("Spreadsheet right-edge scroll cue and responsive CSS contracts", () => {
  it("sets data-has-more-x=true when overflowing horizontally and clears it at the right edge", () => {
    render(
      <SpreadsheetScrollFrame data-testid="qa-responsive-sheet">
        <table className="spreadsheet-table">
          <thead>
            <tr>
              <th className="spreadsheet-col-sticky">Account</th>
              <th>Balance</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="spreadsheet-col-sticky">Checking Alpha</td>
              <td>$1,250.00</td>
              <td>Primary household account</td>
            </tr>
          </tbody>
        </table>
      </SpreadsheetScrollFrame>,
    );

    const frame = screen.getByTestId("qa-responsive-sheet");
    expect(frame.classList.contains("spreadsheet-wrap")).toBe(true);
    expect(frame.classList.contains("spreadsheet-scroll-frame")).toBe(true);
    expect(frame.getAttribute("data-has-more-x")).toBe("false");

    // Simulate horizontal overflow at scrollLeft = 0 (600px remaining to the right).
    mockHorizontalMetrics(frame, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 });
    fireEvent.scroll(frame);
    expect(frame.getAttribute("data-has-more-x")).toBe("true");
    expect(frame.getAttribute("data-scrolled-x")).toBe("false");

    // Partially scrolled: still more columns to the right.
    mockHorizontalMetrics(frame, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 250 });
    fireEvent.scroll(frame);
    expect(frame.getAttribute("data-has-more-x")).toBe("true");
    expect(frame.getAttribute("data-scrolled-x")).toBe("true");

    // Scrolled all the way to the right edge (scrollLeft = scrollWidth - clientWidth).
    mockHorizontalMetrics(frame, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 600 });
    fireEvent.scroll(frame);
    expect(frame.getAttribute("data-has-more-x")).toBe("false");
    expect(frame.getAttribute("data-scrolled-x")).toBe("true");
  });

  it("re-evaluates data-has-more-x when ResizeObserver fires and disconnects on unmount", () => {
    const callbacks: ResizeObserverCallback[] = [];
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class MockResizeObserver implements ResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    const originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = MockResizeObserver;

    try {
      const { unmount } = render(
        <SpreadsheetScrollFrame data-testid="qa-ro-sheet">
          <table className="spreadsheet-table">
            <tbody>
              <tr>
                <td>Row</td>
              </tr>
            </tbody>
          </table>
        </SpreadsheetScrollFrame>,
      );

      const frame = screen.getByTestId("qa-ro-sheet");
      expect(observeSpy).toHaveBeenCalledWith(frame);
      expect(frame.getAttribute("data-has-more-x")).toBe("false");

      // Simulate window narrowing so the table now overflows horizontally.
      mockHorizontalMetrics(frame, { scrollWidth: 900, clientWidth: 360, scrollLeft: 0 });
      act(() => {
        for (const cb of callbacks) {
          cb([], {} as ResizeObserver);
        }
      });
      expect(frame.getAttribute("data-has-more-x")).toBe("true");

      unmount();
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it("defines responsive breakpoints, right-edge scroll cue themes, and touch targets with zero em-dashes", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const primitivesSrc = readFileSync(PRIMITIVES_PATH, "utf-8");

    expect(appCss).not.toContain("\u2014");
    expect(primitivesSrc).not.toContain("\u2014");

    // Right-edge scroll cue across default, light, OLED Black, high-contrast, and forced-colors.
    expect(appCss).toMatch(/\.spreadsheet-scroll-frame\[data-has-more-x="true"\]\s*\{/);
    expect(appCss).toMatch(
      /:root\[data-theme="light"\]\s+\.spreadsheet-scroll-frame\[data-has-more-x="true"\]\s*\{/,
    );
    expect(appCss).toMatch(
      /:root\[data-theme="oled-black"\]\s+\.spreadsheet-scroll-frame\[data-has-more-x="true"\]\s*\{/,
    );
    expect(appCss).toMatch(
      /:root\[data-contrast="high"\]\s+\.spreadsheet-scroll-frame\[data-has-more-x="true"\]\s*\{/,
    );
    expect(appCss).toMatch(
      /@media\s*\(forced-colors:\s*active\)[\s\S]*?\.spreadsheet-scroll-frame\[data-has-more-x="true"\]/,
    );

    // Tablet and narrow/mobile responsive breakpoints.
    expect(appCss).toMatch(/@media\s*\(max-width:\s*1024px\)[\s\S]*?\.topbar\s*\{/);
    expect(appCss).toMatch(/@media\s*\(max-width:\s*960px\)[\s\S]*?\.kpi-strip/);
    expect(appCss).toMatch(/@media\s*\(max-width:\s*900px\)[\s\S]*?\.backup-guided-grid\s*\{/);
    expect(appCss).toMatch(
      /@media\s*\(max-width:\s*720px\)[\s\S]*?\.month-stepper[\s\S]*?\.nw-timeframe-bar[\s\S]*?\.tax-quarter-pills[\s\S]*?\.ag-horizon-bar[\s\S]*?\.budget-bills-filter-bar[\s\S]*?\.sub-filter-bar[\s\S]*?\.audit-filter-bar/,
    );
    expect(appCss).toMatch(
      /@media\s*\(max-width:\s*720px\)[\s\S]*?\.drawer-quick-balance-controls[\s\S]*?\.quotes-converter-row/,
    );
    expect(appCss).toMatch(/@media\s*\(max-width:\s*560px\)[\s\S]*?\.kpi-strip/);

    // Coarse-pointer touch hit targets for filter pills and stepper buttons.
    expect(appCss).toMatch(
      /@media\s*\(pointer:\s*coarse\)[\s\S]*?\.sub-filter-pill[\s\S]*?\.month-stepper-btn[\s\S]*?min-height:\s*36px;/,
    );

    // Mobile shell un-collapses inner flex scroll regions so Cards/Cash/Needs Review/Spreadsheets
    // never shrink to 0px below stacked KPI strips and filters on phone screens.
    expect(appCss).toMatch(/\.app-shell--mobile\s+\.content-area\s*\{[^}]*overflow-y:\s*auto/);
    expect(appCss).toMatch(
      /\.app-shell--mobile\s+\.screen-shell[\s\S]*?\.app-shell--mobile\s+\.nw-scroll[\s\S]*?overflow:\s*visible/,
    );
    expect(appCss).toMatch(
      /\.app-shell--mobile\s+\.spreadsheet-wrap[\s\S]*?max-height:\s*none/,
    );
    expect(appCss).toMatch(
      /\.app-shell--mobile\s+\.grid-shell\s*\{[^}]*min-height:\s*360px/,
    );
  });
});
