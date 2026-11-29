// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");
const SPREADSHEET_ACTION_HEADER_FILES = [
  "../components/spreadsheet/NetWorthSpreadsheet.tsx",
  "../components/spreadsheet/BankAccountsSpreadsheet.tsx",
  "../components/spreadsheet/CreditCardsSpreadsheet.tsx",
  "../components/spreadsheet/InvestmentsSpreadsheet.tsx",
  "../components/spreadsheet/RetirementSpreadsheet.tsx",
  "../components/spreadsheet/AssetsPropertySpreadsheet.tsx",
  "../components/IdentityScoresScreen.tsx",
  "../components/NeedsReviewScreen.tsx",
  "../components/AgendaScreen.tsx",
  "../components/BenefitsScreen.tsx",
  "../components/ContributionsScreen.tsx",
];

function extractPrintBlock(css: string): string {
  const start = css.indexOf("@media print");
  expect(start, "Expected @media print block in app.css").toBeGreaterThan(-1);

  const openBrace = css.indexOf("{", start);
  expect(openBrace).toBeGreaterThan(start);

  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    if (css[i] === "{") {
      depth += 1;
    } else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return css.slice(start, i + 1);
      }
    }
  }
  throw new Error("Unterminated @media print block in app.css");
}

describe("Clean @media print ledger stylesheet contracts", () => {
  it("defines @page margins, black-on-white paper palette, and zero U+2014 em-dashes", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    expect(appCss).not.toContain("\u2014");

    const printBlock = extractPrintBlock(appCss);

    // Clean paper margins.
    expect(printBlock).toMatch(/@page\s*\{\s*margin:\s*12mm;\s*\}/);

    // Paper-safe light palette overriding all theme and contrast selectors.
    expect(printBlock).toMatch(/color-scheme:\s*light\s*!important;/);
    expect(printBlock).toMatch(/--surface-0:\s*#ffffff\s*!important;/i);
    expect(printBlock).toMatch(/--surface-card:\s*#ffffff\s*!important;/i);
    expect(printBlock).toMatch(/--text-primary:\s*#111111\s*!important;/i);
    expect(printBlock).toMatch(/--text-muted:\s*#444444\s*!important;/i);
    expect(printBlock).toMatch(/--separator:\s*#cccccc\s*!important;/i);
    expect(printBlock).toMatch(/print-color-adjust:\s*exact/);
  });

  it("hides non-printable interactive chrome, filters, and action controls", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const printBlock = extractPrintBlock(appCss);

    const hiddenRuleMatch = printBlock.match(/([^{}]+)\{\s*display:\s*none\s*!important;\s*\}/);
    expect(hiddenRuleMatch, "Expected a display: none !important chrome-hiding rule").not.toBeNull();
    const hiddenSelectors = hiddenRuleMatch?.[1] ?? "";

    const requiredHidden = [
      ".sidebar",
      ".topbar",
      ".mobile-bottom-nav",
      ".toast-stack",
      ".context-menu",
      ".spreadsheet-toolbar",
      ".screen-filter-bar",
      ".person-filter-bar",
      ".status-filter-bar",
      ".nw-timeframe-bar",
      ".budget-bills-filter-bar",
      ".sub-filter-bar",
      ".ag-horizon-bar",
      ".audit-filter-bar",
      ".view-mode-toggle",
      ".register-row-actions",
      ".spreadsheet-td--actions",
      ".spreadsheet-th--actions",
      ".inline-edit-sticky-footer",
      ".att-dropzone",
      ".skeleton-screen",
      ".btn-row",
    ];

    for (const selector of requiredHidden) {
      expect(hiddenSelectors, `Expected ${selector} to be hidden on print`).toContain(selector);
    }

    // Security invariant: .lock-curtain must NEVER be inside the display: none rule.
    expect(hiddenSelectors).not.toContain(".lock-curtain");
  });

  it("preserves .lock-curtain as full-page opaque and solidly redacts .amount-masked on print", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const printBlock = extractPrintBlock(appCss);

    // Lock curtain stays visible and opaque on paper so Ctrl+P on a locked book never leaks DOM.
    const lockCurtainRule = printBlock.match(/\.lock-curtain\s*\{([^}]+)\}/);
    expect(lockCurtainRule, "Expected explicit .lock-curtain print preservation rule").not.toBeNull();
    const lockBody = lockCurtainRule?.[1] ?? "";
    expect(lockBody).toMatch(/display:\s*flex\s*!important;/);
    expect(lockBody).toMatch(/background:\s*#ffffff\s*!important;/i);
    expect(lockBody).toMatch(/color:\s*#111111\s*!important;/i);

    // Privacy Mask balances are solidly redacted so printouts/PDFs never reveal masked values.
    const maskedRule = printBlock.match(/\.amount-masked[\s\S]*?\{([^}]+)\}/);
    expect(maskedRule, "Expected explicit .amount-masked print redaction rule").not.toBeNull();
    const maskedBody = maskedRule?.[1] ?? "";
    expect(maskedBody).toMatch(/color:\s*transparent\s*!important;/);
    expect(maskedBody).toMatch(/background:\s*#222222\s*!important;/i);
    expect(maskedBody).toMatch(/print-color-adjust:\s*exact\s*!important;/);
  });

  it("expands scrolling containers, repeats table headers, and avoids mid-row/card page breaks", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const printBlock = extractPrintBlock(appCss);

    // Expand scrollable containers.
    const expandRuleMatch = printBlock.match(
      /([^{}]+)\{[^}]*overflow:\s*visible\s*!important;[^}]*height:\s*auto\s*!important;[^}]*max-height:\s*none\s*!important;[^}]*width:\s*100%\s*!important;[^}]*\}/,
    );
    expect(expandRuleMatch, "Expected container expansion rule in @media print").not.toBeNull();
    const expandSelectors = expandRuleMatch?.[1] ?? "";

    for (const selector of [
      ".app-shell",
      ".main-content",
      ".spreadsheet-wrap",
      ".spreadsheet-scroll-frame",
      ".grid-shell",
    ]) {
      expect(expandSelectors, `Expected ${selector} to expand on print`).toContain(selector);
    }

    // Repeat table headers on every printed page.
    expect(printBlock).toMatch(/thead\s*\{\s*display:\s*table-header-group;\s*\}/);

    // Prevent awkward mid-row and mid-card splits.
    const breakAvoidMatch = printBlock.match(
      /([^{}]+)\{[^}]*break-inside:\s*avoid;[^}]*page-break-inside:\s*avoid;[^}]*\}/,
    );
    expect(breakAvoidMatch, "Expected break-inside: avoid rule in @media print").not.toBeNull();
    const breakSelectors = breakAvoidMatch?.[1] ?? "";
    for (const selector of ["tr", ".kpi-card", ".card", ".backup-guided-card"]) {
      expect(breakSelectors, `Expected ${selector} to avoid page breaks`).toContain(selector);
    }
  });

  it("keeps one @media print block at EOF and covers settings panes, accent text, masked amounts, and the reminders panel", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    expect(appCss).not.toContain("\u2014");
    expect(appCss.match(/@media print/g)).toHaveLength(1);

    const printStart = appCss.indexOf("@media print");
    const printBlock = extractPrintBlock(appCss);
    const trailing = appCss
      .slice(printStart + printBlock.length)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .trim();
    expect(trailing, "Expected zero non-comment CSS after the sole @media print block").toBe("");
    expect(appCss.indexOf(".budget-timeline-card")).toBeGreaterThan(-1);
    expect(appCss.indexOf(".tax-jurisdiction-chip")).toBeGreaterThan(-1);
    expect(printStart).toBeGreaterThan(appCss.indexOf(".budget-timeline-card"));
    expect(printStart).toBeGreaterThan(appCss.indexOf(".tax-jurisdiction-chip"));
    expect(printBlock).toMatch(/--accent-text:\s*#111111\s*!important;/i);

    const expandRuleMatch = printBlock.match(
      /([^{}]+)\{[^}]*overflow:\s*visible\s*!important;[^}]*height:\s*auto\s*!important;[^}]*max-height:\s*none\s*!important;[^}]*width:\s*100%\s*!important;[^}]*\}/,
    );
    expect(expandRuleMatch, "Expected container expansion rule in @media print").not.toBeNull();
    const expandSelectors = expandRuleMatch?.[1] ?? "";
    expect(expandSelectors).toContain(".settings-subpage");
    expect(expandSelectors).toContain(".settings-pane-scroll");

    const hiddenRuleMatch = printBlock.match(/([^{}]+)\{\s*display:\s*none\s*!important;\s*\}/);
    expect(hiddenRuleMatch, "Expected chrome-hiding display: none !important rule").not.toBeNull();
    const hiddenSelectors = hiddenRuleMatch?.[1] ?? "";
    expect(hiddenSelectors).toContain(".ag-row-nav-cell");
    expect(hiddenSelectors).not.toContain(".settings-pane-header");
    expect(hiddenSelectors).not.toContain(".settings-pane-title");
    expect(hiddenSelectors).not.toContain(".settings-pane-subtitle");
    expect(hiddenSelectors).not.toContain(".lock-curtain");

    let maskedSelectors = "";
    let maskedBody = "";
    for (const match of printBlock.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = match[1] ?? "";
      const body = match[2] ?? "";
      if (selector.includes(".amount-masked") && /color:\s*transparent\s*!important;/.test(body)) {
        maskedSelectors = selector;
        maskedBody = body;
        break;
      }
    }
    expect(maskedSelectors, "Expected .amount-masked print redaction rule").not.toBe("");
    const maskedParts = maskedSelectors.split(",").map((part) => part.trim());
    for (const selector of [
      ".amount-masked:hover",
      ".amount-masked:focus",
      ".amount-masked:focus-visible",
      ".amount-masked:focus-within",
      '.amount-masked[data-mask-dots="true"]',
    ]) {
      expect(maskedParts, `Expected ${selector} in the print redaction rule`).toContain(selector);
    }
    expect(maskedBody).toMatch(/color:\s*transparent\s*!important;/);
    expect(maskedBody).toMatch(/background:\s*#222222\s*!important;/i);
    expect(maskedBody).toMatch(/print-color-adjust:\s*exact\s*!important;/);

    const panel = appCss.match(/\.reminders-info-panel\s*\{([^}]+)\}/);
    expect(panel, "Expected .reminders-info-panel screen rule").not.toBeNull();
    const panelZ = Number(/z-index:\s*(\d+)/.exec(panel?.[1] ?? "")?.[1]);
    const backToTopZ = Number(
      /z-index:\s*(\d+)/.exec(appCss.match(/\.back-to-top-btn\s*\{([^}]+)\}/)?.[1] ?? "")?.[1],
    );
    expect(panelZ).toBeGreaterThan(10);
    expect(panelZ).toBeLessThan(120);
    expect(panelZ).toBeLessThan(backToTopZ);
    expect(panel?.[1]).toContain("width: min(22rem, calc(100vw - 16px));");
    expect(panel?.[1]).toContain("max-width: calc(100vw - 16px);");
    expect(panel?.[1]).toContain("max-height: calc(100vh - 24px);");
    expect(panel?.[1]).toContain("overflow-y: auto;");
  });

  it("explicitly tags all spreadsheet action column headers with .spreadsheet-th--actions", () => {
    for (const relPath of SPREADSHEET_ACTION_HEADER_FILES) {
      const fullPath = path.resolve(__dirname, relPath);
      const src = readFileSync(fullPath, "utf-8");
      expect(src, `Expected zero em-dashes in ${relPath}`).not.toContain("\u2014");
      expect(
        src,
        `Expected no unclassed Actions <th> in ${relPath}`,
      ).not.toMatch(/<th\s+scope="col">\{t\("sheet-col-actions"\)\}<\/th>/);
      expect(src, `Expected .spreadsheet-th--actions in ${relPath}`).toContain(
        "spreadsheet-th--actions",
      );
    }
  });
});
