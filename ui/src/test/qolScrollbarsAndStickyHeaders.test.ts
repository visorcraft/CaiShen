// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SpreadsheetScrollFrame } from "@/components/spreadsheet/SpreadsheetPrimitives";

const TOKENS_CSS_PATH = path.resolve(__dirname, "../styles/tokens.css");
const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");

function readCss(filePath: string): string {
  return readFileSync(filePath, "utf-8");
}

function extractRuleBlock(css: string, selectorRegex: RegExp): string {
  const match = css.match(selectorRegex);
  expect(match, `Expected CSS rule matching ${selectorRegex}`).not.toBeNull();
  return match?.[1] ?? "";
}

describe("Theme-aware thin scrollbars and sticky table header elevation", () => {
  it("defines theme-aware scrollbar and sticky-header elevation tokens in tokens.css with zero em-dashes", () => {
    const tokensCss = readCss(TOKENS_CSS_PATH);
    expect(tokensCss).not.toContain("\u2014");

    const rootBlock = extractRuleBlock(tokensCss, /:root\s*\{([^}]+)\}/);
    expect(rootBlock).toMatch(/--scrollbar-size:\s*\d+px;/);
    expect(rootBlock).toMatch(/--scrollbar-track:/);
    expect(rootBlock).toMatch(/--scrollbar-thumb:\s*color-mix\(/);
    expect(rootBlock).toMatch(/--scrollbar-thumb-hover:\s*color-mix\(/);
    expect(rootBlock).toMatch(/--scrollbar-thumb-active:\s*color-mix\(/);
    expect(rootBlock).toMatch(/--sticky-header-bg:\s*var\(--surface-1\);/);
    expect(rootBlock).toMatch(/--sticky-header-border:\s*var\(--separator-strong\);/);
    expect(rootBlock).toMatch(/--sticky-shadow-y:/);
    expect(rootBlock).toMatch(/--sticky-shadow-x:/);

    // OLED Black uses subtle accent/border hairline elevation visible on #000000.
    const oledBlock = extractRuleBlock(
      tokensCss,
      /:root\[data-theme="oled-black"\]\s*\{([^}]+)\}/,
    );
    expect(oledBlock).toMatch(/--sticky-shadow-y:/);
    expect(oledBlock).toMatch(/--sticky-shadow-x:/);
    expect(oledBlock).toMatch(/--scrollbar-thumb:/);

    // High-contrast elevates scrollbar size, thumb contrast, and sticky header borders.
    const hcBlock = extractRuleBlock(
      tokensCss,
      /:root\[data-contrast="high"\]\s*\{([^}]+)\}/,
    );
    expect(hcBlock).toMatch(/--scrollbar-size:\s*12px;/);
    expect(hcBlock).toMatch(/--scrollbar-thumb:\s*var\(--text-secondary\);/);
    expect(hcBlock).toMatch(/--sticky-header-border:\s*var\(--text-primary\);/);
  });

  it("styles scrollbars across standard and WebKit engines with high-contrast and forced-colors safeguards", () => {
    const appCss = readCss(APP_CSS_PATH);
    expect(appCss).not.toContain("\u2014");

    // Standard CSS scrollbar properties backed by theme tokens.
    expect(appCss).toMatch(/scrollbar-width:\s*thin;/);
    expect(appCss).toMatch(/scrollbar-color:\s*var\(--scrollbar-thumb\)\s+var\(--scrollbar-track\);/);

    // WebKit / Chromium / WebKitGTK scrollbar pseudo-elements backed by theme tokens.
    expect(appCss).toMatch(/::-webkit-scrollbar\s*\{[^}]*width:\s*var\(--scrollbar-size\);/);
    expect(appCss).toMatch(/::-webkit-scrollbar-track\s*\{[^}]*background:\s*var\(--scrollbar-track\);/);
    expect(appCss).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*background-color:\s*var\(--scrollbar-thumb\);/);
    expect(appCss).toMatch(/::-webkit-scrollbar-thumb:hover\s*\{[^}]*background-color:\s*var\(--scrollbar-thumb-hover\);/);
    expect(appCss).toMatch(/::-webkit-scrollbar-corner\s*\{[^}]*background:\s*transparent;/);

    // No hardcoded clashing white/black hex colors inside scrollbar rules.
    const scrollbarSection = appCss.slice(
      appCss.indexOf("/* ---- Theme-Aware Thin Scrollbars"),
      appCss.indexOf("html,\nbody,\n#root"),
    );
    expect(scrollbarSection).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

    // High-contrast mode elevates scrollbar width and contrast.
    expect(scrollbarSection).toMatch(/:root\[data-contrast="high"\][\s\S]*?scrollbar-width:\s*auto;/);

    // Forced-colors mode defers cleanly to OS system scrollbars.
    expect(scrollbarSection).toMatch(/@media\s*\(forced-colors:\s*active\)[\s\S]*?scrollbar-color:\s*auto;/);
  });

  it("applies opaque sticky thead styling and scrolled-state elevation across data and spreadsheet tables", () => {
    const appCss = readCss(APP_CSS_PATH);

    // Standard non-spreadsheet tables have opaque sticky headers at z-index >= 2.
    const dataTableTh = extractRuleBlock(appCss, /^\.data-table th\s*\{([^}]+)\}/m);
    expect(dataTableTh).toMatch(/position:\s*sticky;/);
    expect(dataTableTh).toMatch(/top:\s*0;/);
    expect(dataTableTh).toMatch(/z-index:\s*2;/);
    expect(dataTableTh).toMatch(/background:\s*var\(--sticky-header-bg,\s*var\(--surface-1\)\);/);

    const drawerHistoryTh = extractRuleBlock(appCss, /^\.drawer-history-table th\s*\{([^}]+)\}/m);
    expect(drawerHistoryTh).toMatch(/position:\s*sticky;/);
    expect(drawerHistoryTh).toMatch(/top:\s*0;/);
    expect(drawerHistoryTh).toMatch(/z-index:\s*2;/);
    expect(drawerHistoryTh).toMatch(/background:\s*var\(--sticky-header-bg,\s*var\(--surface-1\)\);/);

    const mcpToolsetTh = extractRuleBlock(appCss, /^\.mcp-toolset-table thead th\s*\{([^}]+)\}/m);
    expect(mcpToolsetTh).toMatch(/position:\s*sticky;/);
    expect(mcpToolsetTh).toMatch(/top:\s*0;/);
    expect(mcpToolsetTh).toMatch(/z-index:\s*2;/);
    expect(mcpToolsetTh).toMatch(/background:\s*var\(--sticky-header-bg,\s*var\(--surface-1\)\);/);

    const healthTablesTh = extractRuleBlock(appCss, /^\.health-tables-grid th\s*\{([^}]+)\}/m);
    expect(healthTablesTh).toMatch(/position:\s*sticky;/);
    expect(healthTablesTh).toMatch(/top:\s*0;/);
    expect(healthTablesTh).toMatch(/z-index:\s*2;/);
    expect(healthTablesTh).toMatch(/background:\s*var\(--sticky-header-bg,\s*var\(--surface-1\)\);/);

    // Spreadsheet and grid scrolled-state elevation uses theme-aware shadow tokens.
    expect(appCss).toMatch(
      /\.spreadsheet-wrap\[data-scrolled-y="true"\]\s+\.spreadsheet-table thead th[\s\S]*?box-shadow:\s*var\(--sticky-shadow-y\);/,
    );
    expect(appCss).toMatch(
      /\.spreadsheet-scroll-frame\[data-scrolled-y="true"\]\s+\.spreadsheet-table thead th[\s\S]*?box-shadow:\s*var\(--sticky-shadow-y\);/,
    );
    expect(appCss).toMatch(
      /\.spreadsheet-scroll-frame\[data-scrolled-x="true"\]\s+\.spreadsheet-td--sticky[\s\S]*?box-shadow:\s*var\(--sticky-shadow-x\);/,
    );
    expect(appCss).toMatch(
      /\.grid-shell\[data-scrolled-y="true"\]\s+\.grid-header\s*\{[^}]*box-shadow:\s*var\(--sticky-shadow-y\);/,
    );
  });

  it("toggles data-scrolled-x and data-scrolled-y cleanly on SpreadsheetScrollFrame", () => {
    render(
      createElement(
        SpreadsheetScrollFrame,
        { "data-testid": "qa-scroll-elevation-frame" } as Record<string, string>,
        createElement(
          "table",
          { className: "spreadsheet-table" },
          createElement(
            "thead",
            null,
            createElement(
              "tr",
              null,
              createElement("th", { className: "spreadsheet-col-sticky" }, "Account"),
              createElement("th", null, "Balance"),
            ),
          ),
          createElement(
            "tbody",
            null,
            createElement(
              "tr",
              null,
              createElement("td", { className: "spreadsheet-col-sticky" }, "Checking"),
              createElement("td", null, "$1,250.00"),
            ),
          ),
        ),
      ),
    );

    const frame = screen.getByTestId("qa-scroll-elevation-frame");
    expect(frame.getAttribute("data-scrolled-x")).toBe("false");
    expect(frame.getAttribute("data-scrolled-y")).toBe("false");

    Object.defineProperty(frame, "scrollTop", { value: 24, configurable: true, writable: true });
    Object.defineProperty(frame, "scrollLeft", { value: 36, configurable: true, writable: true });
    fireEvent.scroll(frame);

    expect(frame.getAttribute("data-scrolled-y")).toBe("true");
    expect(frame.getAttribute("data-scrolled-x")).toBe("true");

    Object.defineProperty(frame, "scrollTop", { value: 0, configurable: true, writable: true });
    Object.defineProperty(frame, "scrollLeft", { value: 0, configurable: true, writable: true });
    fireEvent.scroll(frame);

    expect(frame.getAttribute("data-scrolled-y")).toBe("false");
    expect(frame.getAttribute("data-scrolled-x")).toBe("false");
  });
});
