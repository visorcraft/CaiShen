// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");
const TOKENS_CSS_PATH = path.resolve(__dirname, "../styles/tokens.css");

function extractAllMediaBlocks(css: string, mediaQuery: string): string[] {
  const blocks: string[] = [];
  let searchFrom = 0;

  while (searchFrom < css.length) {
    const start = css.indexOf(mediaQuery, searchFrom);
    if (start === -1) {
      break;
    }

    const openBrace = css.indexOf("{", start);
    expect(openBrace, `Expected opening brace for ${mediaQuery}`).toBeGreaterThan(start);

    let depth = 0;
    let end = -1;
    for (let i = openBrace; i < css.length; i += 1) {
      if (css[i] === "{") {
        depth += 1;
      } else if (css[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    expect(end, `Unterminated ${mediaQuery} block`).toBeGreaterThan(openBrace);
    blocks.push(css.slice(start, end));
    searchFrom = end;
  }

  return blocks;
}

describe("High-contrast ([data-contrast='high']) and @media (forced-colors: active) contracts", () => {
  it("contains zero U+2014 em-dashes in tokens.css, app.css, and this test file", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const selfSrc = readFileSync(__filename, "utf-8");

    expect(tokensCss).not.toContain("\u2014");
    expect(appCss).not.toContain("\u2014");
    expect(selfSrc).not.toContain("\u2014");
  });

  it("defines high-contrast tokens for dark and light modes in tokens.css", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");

    expect(tokensCss).toContain(':root[data-contrast="high"]');
    expect(tokensCss).toContain(':root[data-theme="light"][data-contrast="high"]');
    expect(tokensCss).toContain(':root[data-theme="system"][data-contrast="high"]');
    expect(tokensCss).toMatch(/:root\[data-contrast="high"\][\s\S]*--match-tint-strong:/);
    expect(tokensCss).toMatch(/:root\[data-contrast="high"\][\s\S]*--match-underline:/);
  });

  it("covers all Wave 1-8 overlays, registers, drawers, KPIs, progress tracks, charts, and settings under :root[data-contrast='high']", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");

    const requiredHighContrastSelectors = [
      // Shell & Overlays
      ".command-palette",
      ".command-palette-item--active",
      ".modal-panel--shortcuts",
      ".shortcuts-section",
      ".toast-card",
      ".context-menu",
      ".app-shell--sidebar-collapsed",
      ".topbar-book-pill",
      ".search-group-header",
      ".search-highlight",
      // Spreadsheets & Register
      ".spreadsheet-scroll-frame",
      ".register-quick-search-wrap",
      ".filter-chip-removable",
      ".register-undo-btn",
      ".grid-header-cell--sorted",
      ".review-bulk-bar",
      ".review-progress-track",
      // Drawers & Inline Editors
      ".drawer-quick-balance",
      ".drawer-notes-editor",
      ".drawer-sparkline-line",
      ".drawer-sparkline-dot",
      ".drawer-copy-btn",
      ".att-dropzone",
      ".inline-edit-sticky-footer",
      ".inline-edit-form-highlight",
      // KPI Strips, Progress Bars & Charts
      ".kpi-card",
      ".kpi-tone-badge",
      ".util-meter-track",
      ".sub-progress-track",
      ".contrib-progress-track",
      ".asset-mix-track",
      ".asset-mix-seg",
      ".budget-cat-breakdown",
      ".loan-payoff-track",
      ".health-table-bar-track",
      ".wizard-progress-bar",
      ".nw-chart-crosshair",
      ".nw-chart-point-halo",
      ".nw-chart-readout",
      ".loans-summary-chip",
      ".tax-quarter-pill",
      ".tax-ref-copy-pill",
      ".last4-copy-pill",
      ".due-countdown-pill",
      ".promo-countdown-pill",
      ".loy-redemptions-summary",
      // Settings & Wizard
      ".settings-search-input",
      ".theme-card",
      ".density-preview-card",
      ".health-status-card",
      ".audit-filter-bar",
      ".mcp-toolset-table",
      ".wizard-step-pill",
      ".empty-state",
      ".skeleton-block",
    ];

    for (const selector of requiredHighContrastSelectors) {
      const pattern = new RegExp(`:root\\[data-contrast="high"\\][^\\n{]*${selector.replace(".", "\\.")}`);
      expect(
        appCss,
        `Expected :root[data-contrast="high"] coverage for ${selector}`,
      ).toMatch(pattern);
    }

    // Ensure no high-contrast rule uses undefined var(--text) instead of var(--text-primary).
    expect(appCss).not.toMatch(/color:\s*var\(--text\);/);
  });

  it("preserves progress fills, stacked bar segments, active filters, overlays, search highlights, and masked amounts in @media (forced-colors: active)", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const forcedBlocks = extractAllMediaBlocks(appCss, "@media (forced-colors: active)");
    expect(forcedBlocks.length).toBeGreaterThan(0);

    const combined = forcedBlocks.join("\n");

    // 1. Progress bar fills & stacked segments must force Highlight fill so OS forced-colors does not erase them.
    const requiredProgressFills = [
      ".util-meter-fill",
      ".sub-progress-fill",
      ".contrib-progress-fill",
      ".review-progress-fill",
      ".loan-payoff-fill",
      ".wizard-progress-bar-fill",
      ".health-table-bar-fill",
      ".asset-mix-seg",
      ".budget-cat-seg--0",
      ".budget-cat-seg--5",
    ];
    for (const selector of requiredProgressFills) {
      expect(
        combined,
        `Expected ${selector} inside @media (forced-colors: active)`,
      ).toContain(selector);
    }
    expect(combined).toMatch(/background-color:\s*Highlight;[\s\S]*forced-color-adjust:\s*none;/);

    // 2. Active filter pills, tabs, and overlays must use Highlight / HighlightText.
    const requiredActiveControls = [
      '.status-filter-btn[aria-pressed="true"]',
      '.view-mode-btn[aria-pressed="true"]',
      ".sub-filter-pill--active",
      ".nw-timeframe-btn--active",
      ".ag-horizon-pill--active",
      ".audit-filter-chip--active",
      ".density-segmented-btn--active",
      ".tax-quarter-pill--selected",
      ".command-palette-item--active",
      ".context-menu-item:focus-visible:not(:disabled)",
    ];
    for (const selector of requiredActiveControls) {
      expect(
        combined,
        `Expected active control ${selector} inside @media (forced-colors: active)`,
      ).toContain(selector);
    }

    // 3. Search highlight uses Highlight / HighlightText.
    expect(combined).toMatch(
      /mark\.search-highlight\s*\{[^}]*background-color:\s*Highlight;[^}]*color:\s*HighlightText;[^}]*forced-color-adjust:\s*none;/,
    );

    // 4. Overlays, toasts, and menus keep explicit Canvas / CanvasText surfaces and borders.
    for (const overlay of [".toast-card", ".context-menu", ".command-palette", ".modal-panel--shortcuts"]) {
      expect(combined, `Expected overlay ${overlay} in forced-colors`).toContain(overlay);
    }
    expect(combined).toMatch(/background-color:\s*Canvas;[\s\S]*color:\s*CanvasText;[\s\S]*border:\s*2px solid CanvasText;/);

    // 5. Privacy invariant: .amount-masked stays solidly redacted in forced-colors mode.
    const maskedMatch = combined.match(/\.amount-masked\s*\{([^}]+)\}/);
    expect(maskedMatch, "Expected .amount-masked rule in @media (forced-colors: active)").not.toBeNull();
    const maskedBody = maskedMatch?.[1] ?? "";
    expect(maskedBody).toMatch(/color:\s*transparent;/);
    expect(maskedBody).toMatch(/background-color:\s*CanvasText;/);
    expect(maskedBody).toMatch(/forced-color-adjust:\s*none;/);
  });
});
