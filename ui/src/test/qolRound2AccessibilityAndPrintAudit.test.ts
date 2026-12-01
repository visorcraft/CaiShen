// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");
const TOKENS_CSS_PATH = path.resolve(__dirname, "../styles/tokens.css");

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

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

function extractFirstPrintBlock(css: string): string {
  const blocks = extractAllMediaBlocks(css, "@media print");
  expect(blocks.length, "Expected exactly one @media print block").toBe(1);
  return blocks[0]!;
}

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractScreenZIndex(css: string, selector: string): number {
  const cleaned = stripCssComments(css);
  // Strip @media print so print-only overrides (like .lock-curtain 9999) do not shadow screen z-index.
  let withoutPrint = cleaned;
  for (const block of extractAllMediaBlocks(cleaned, "@media print")) {
    withoutPrint = withoutPrint.replace(block, "");
  }

  const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
  let found: number | null = null;
  for (const match of withoutPrint.matchAll(ruleRe)) {
    const selectors = (match[1] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!selectors.includes(selector)) {
      continue;
    }
    const zMatch = /\bz-index\s*:\s*(\d+)/.exec(match[2] ?? "");
    if (zMatch?.[1]) {
      found = Number(zMatch[1]);
    }
  }
  expect(found, `Expected screen z-index for ${selector}`).not.toBeNull();
  return found!;
}

describe("Round 2 (Waves 11-19) accessibility, focus-visible, reduced-motion, contrast, forced-colors, print & z-index audit", () => {
  it("contains zero U+2014 em-dashes and zero undefined CSS custom properties", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const selfSrc = readFileSync(__filename, "utf-8");

    expect(tokensCss).not.toContain("\u2014");
    expect(appCss).not.toContain("\u2014");
    expect(selfSrc).not.toContain("\u2014");

    const combined = `${stripCssComments(tokensCss)}\n${stripCssComments(appCss)}`;
    const defined = new Set<string>([
      // Dynamic per-row inline CSS custom properties set via JSX style attributes.
      "--owner-accent",
      "--row-owner-accent",
    ]);
    for (const match of combined.matchAll(/(?:^|[;{\n])\s*(--[a-zA-Z0-9_-]+)\s*:/g)) {
      if (match[1]) {
        defined.add(match[1]);
      }
    }

    const undefinedVars: string[] = [];
    for (const match of combined.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
      if (match[1] && !defined.has(match[1])) {
        undefinedVars.push(match[1]);
      }
    }
    expect(undefinedVars).toEqual([]);
  });

  it("ensures every Round 2 interactive control has explicit :focus-visible coverage and zero unapproved outline: none rules", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));

    const round2InteractiveControls = [
      ".topbar-book-pill",
      ".nw-series-pill",
      ".nw-bucket-pill",
      ".nw-bucket-seg",
      ".nw-compare-select",
      ".inv-currency-pill",
      ".inv-currency-seg",
      ".ret-tax-mix-pill",
      ".ret-tax-mix-seg",
      ".tax-jurisdiction-chip",
      ".budget-timeline-card",
      ".budget-period-toggle",
      ".edu-funding-mix-pill",
      ".edu-funding-mix-seg",
      ".collapsible-form-card__toggle",
      ".mobile-bottom-nav-tab",
      ".mobile-more-item",
      ".mobile-more-close-btn",
      ".path-picker-copy-btn",
      ".back-to-top-btn",
      ".skip-link",
      ".shortcuts-filter-input",
      ".beneficiary-fill-remaining-btn",
      ".hide-zero-chip",
      ".footer-review-gap-btn",
      ".date-today-btn",
      ".owner-color-swatch",
      ".additional-owner-chip",
      ".att-sort-btn",
      ".backup-csv-preset-btn",
      ".backup-csv-popular-chip",
      ".settings-security-tester-toggle",
      ".sub-quick-spend-input",
      ".loy-quick-adjust-input",
    ] as const;

    for (const selector of round2InteractiveControls) {
      const pattern = new RegExp(`${escapeRegex(selector)}[^\\n{]*:focus-visible`);
      expect(
        appCss,
        `Expected explicit :focus-visible rule for Round 2 interactive control ${selector}`,
      ).toMatch(pattern);
    }

    // Verify zero outline: none / outline: 0 without an explicit visible replacement across the entire stylesheet.
    const approvedOutlineNoneSelectors = [
      /\.path-picker-input:focus-visible/,
      /\.password-input:focus-visible/,
      /\.command-palette-input\b/,
      /\.wizard-step-heading:focus\b/,
      /\.settings-search-input:focus\b/,
      /\.spreadsheet-td--editable:focus-within\s+\.spreadsheet-inline-trigger:focus-visible/,
      /\.spreadsheet-table td\[data-sheet-cell-selected="true"\]/,
      /\.spreadsheet-inline-input:focus-visible/,
      /\.context-menu:focus\b/,
      /\.context-menu-item:focus-visible:not\(:disabled\)/,
    ];

    const unapproved: string[] = [];
    for (const match of appCss.matchAll(/([^{}]+)\{([^{}]*outline\s*:\s*(?:none|0)\b[^{}]*)\}/g)) {
      const sel = (match[1] ?? "").trim();
      if (!approvedOutlineNoneSelectors.some((re) => re.test(sel))) {
        unapproved.push(sel);
      }
    }
    expect(
      unapproved,
      `Found unapproved outline: none/0 rules without :focus-visible replacement:\n${unapproved.join("\n")}`,
    ).toEqual([]);
  });

  it("suppresses transitions and animations on all Round 2 animated components under BOTH :root[data-motion='reduced'] and @media (prefers-reduced-motion: reduce)", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));
    const reducedMedia = extractAllMediaBlocks(appCss, "@media (prefers-reduced-motion: reduce)").join("\n");
    expect(reducedMedia.length).toBeGreaterThan(0);

    const round2AnimatedSelectors = [
      ".hide-zero-chip",
      ".passphrase-meter-seg",
      ".footer-stale-seg",
      ".footer-review-gap-btn",
      ".date-today-btn",
      ".owner-color-swatch",
      ".additional-owner-chip",
      ".nw-bucket-seg",
      ".nw-bucket-pill",
      ".inv-currency-seg",
      ".inv-currency-pill",
      ".ret-tax-mix-seg",
      ".ret-tax-mix-pill",
      ".prop-equity-seg",
      ".collapsible-form-card__chevron",
      ".budget-timeline-card",
      ".edu-degree-progress-seg",
      ".edu-funding-mix-seg",
      ".edu-funding-mix-pill",
      ".att-sort-btn",
      ".settings-reminders-preview-bar-fill",
      ".mobile-bottom-nav-tab",
      ".mobile-more-sheet",
      ".mobile-more-item",
      ".path-picker-copy-btn",
      ".back-to-top-btn",
      ".skip-link",
      ".beneficiary-tier-progress-fill",
      ".toast-progress-bar",
    ] as const;

    for (const selector of round2AnimatedSelectors) {
      const attrPattern = new RegExp(`:root\\[data-motion="reduced"\\][^\\n{]*${escapeRegex(selector)}`);
      expect(
        appCss,
        `Expected :root[data-motion="reduced"] override for ${selector}`,
      ).toMatch(attrPattern);
      expect(
        reducedMedia,
        `Expected @media (prefers-reduced-motion: reduce) override for ${selector}`,
      ).toContain(selector);
    }
  });

  it("keeps Round 2 segmented bars, pills, and cards distinguishable in BOTH :root[data-contrast='high'] and @media (forced-colors: active)", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));
    const forcedMedia = extractAllMediaBlocks(appCss, "@media (forced-colors: active)").join("\n");
    expect(forcedMedia.length).toBeGreaterThan(0);

    const round2HighContrastAndForcedSelectors = [
      ".nw-bucket-bar",
      ".nw-bucket-seg",
      ".nw-bucket-pill",
      ".nw-bucket-debt-pill",
      ".nw-series-pill",
      ".nw-compare-panel",
      ".inv-currency-seg",
      ".inv-currency-pill",
      ".inv-currency-warn-pill",
      ".inv-currency-unknown-pill",
      ".ret-tax-mix-bar",
      ".ret-tax-mix-seg",
      ".ret-tax-mix-pill",
      ".prop-equity-bar",
      ".prop-equity-seg",
      ".prop-equity-pill",
      ".edu-degree-progress-seg",
      ".edu-degree-progress-pill",
      ".edu-funding-mix-bar",
      ".edu-funding-mix-seg",
      ".edu-funding-mix-pill",
      ".beneficiary-tier-progress",
      ".beneficiary-tier-progress-track",
      ".beneficiary-tier-progress-fill",
      ".tax-jurisdiction-chip",
      ".budget-timeline-card",
      ".collapsible-form-card",
      ".footer-stale-seg",
      ".passphrase-meter-seg",
      ".topbar-book-pill",
      ".shortcuts-filter-input",
      ".credit-sparkline-card",
      ".ag-urgency-group-header",
      ".backup-freshness-card",
      ".att-storage-summary",
      ".settings-reminders-preview-bar-track",
      ".settings-reminders-preview-bar-fill",
      ".mobile-bottom-nav",
      ".mobile-more-sheet",
      ".back-to-top-btn",
      ".skip-link",
      ".toast-progress-bar",
    ] as const;

    for (const selector of round2HighContrastAndForcedSelectors) {
      const hcPattern = new RegExp(`:root\\[data-contrast="high"\\][^\\n{]*${escapeRegex(selector)}`);
      expect(
        appCss,
        `Expected :root[data-contrast="high"] coverage for ${selector}`,
      ).toMatch(hcPattern);
      expect(
        forcedMedia,
        `Expected @media (forced-colors: active) coverage for ${selector}`,
      ).toContain(selector);
    }

    // Verify segmented bars use forced-color-adjust: none and CanvasText borders in forced-colors mode.
    expect(forcedMedia).toMatch(/border-right:\s*1px solid CanvasText;/);
    expect(forcedMedia).toMatch(/forced-color-adjust:\s*none;/);
  });

  it("hides all Round 2 non-printable interactive chrome inside the master @media print block while preserving .lock-curtain and .amount-masked", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const masterPrint = extractFirstPrintBlock(appCss);

    // Master @media print must remain the first @media print block with @page margins.
    expect(masterPrint).toMatch(/@page\s*\{\s*margin:\s*12mm;\s*\}/);

    const hiddenRuleMatch = masterPrint.match(/([^{}]+)\{\s*display:\s*none\s*!important;\s*\}/);
    expect(hiddenRuleMatch, "Expected chrome-hiding display: none !important rule in master @media print").not.toBeNull();
    const hiddenSelectors = hiddenRuleMatch?.[1] ?? "";

    const requiredRound2HiddenOnPrint = [
      ".mobile-bottom-nav",
      ".mobile-more-backdrop",
      ".back-to-top-btn",
      ".skip-links",
      ".skip-link",
      ".budget-period-toggle",
      ".nw-series-toggle-bar",
      ".nw-compare-toggle-row",
      ".nw-compare-controls",
      ".att-filter-toolbar",
      ".audit-pagination-controls",
      ".path-picker-copy-btn",
      ".sub-quick-spend-row",
      ".loy-quick-adjust-row",
      ".collapsible-esc-hint",
      ".beneficiary-fill-remaining-btn",
      ".notes-dirty-pill",
      ".notes-char-count",
      ".review-kbd-hint",
      ".hide-zero-chip",
      ".footer-review-gap-btn",
      ".date-today-btn",
      ".settings-security-tester-toggle",
      ".settings-reset-layout-box",
    ] as const;

    for (const selector of requiredRound2HiddenOnPrint) {
      expect(
        hiddenSelectors,
        `Expected ${selector} to be hidden in master @media print`,
      ).toContain(selector);
    }

    // Security & privacy invariants in master @media print.
    expect(hiddenSelectors).not.toContain(".lock-curtain");
    expect(hiddenSelectors).not.toContain(".settings-pane-header");
    expect(hiddenSelectors).not.toContain(".settings-pane-title");
    expect(hiddenSelectors).not.toContain(".settings-pane-subtitle");
    expect(hiddenSelectors).toContain(".ag-row-nav-cell");
    expect(masterPrint).toMatch(/\.lock-curtain\s*\{[^}]*z-index:\s*9999\s*!important;/);
    expect(masterPrint).toMatch(/\.amount-masked[\s\S]*?\{[^}]*color:\s*transparent\s*!important;/);
    expect(masterPrint).toMatch(/--accent-text:\s*#111111\s*!important;/i);
  });

  it("places the sole @media print block at EOF and keeps settings panes, masked amounts, and the reminders panel in contract", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const printBlocks = extractAllMediaBlocks(appCss, "@media print");
    expect(printBlocks).toHaveLength(1);
    const masterPrint = printBlocks[0]!;
    const printStart = appCss.indexOf("@media print");
    const trailing = appCss
      .slice(printStart + masterPrint.length)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .trim();
    expect(trailing, "Expected zero non-comment CSS after the sole @media print block").toBe("");
    expect(appCss.indexOf(".budget-timeline-card")).toBeGreaterThan(-1);
    expect(appCss.indexOf(".tax-jurisdiction-chip")).toBeGreaterThan(-1);
    expect(printStart).toBeGreaterThan(appCss.indexOf(".budget-timeline-card"));
    expect(printStart).toBeGreaterThan(appCss.indexOf(".tax-jurisdiction-chip"));

    const expandRuleMatch = masterPrint.match(
      /([^{}]+)\{[^}]*overflow:\s*visible\s*!important;[^}]*height:\s*auto\s*!important;[^}]*max-height:\s*none\s*!important;[^}]*width:\s*100%\s*!important;[^}]*\}/,
    );
    expect(expandRuleMatch, "Expected container expansion rule in @media print").not.toBeNull();
    const expandSelectors = expandRuleMatch?.[1] ?? "";
    expect(expandSelectors).toContain(".settings-subpage");
    expect(expandSelectors).toContain(".settings-pane-scroll");

    const hiddenRuleMatch = masterPrint.match(/([^{}]+)\{\s*display:\s*none\s*!important;\s*\}/);
    const hiddenSelectors = hiddenRuleMatch?.[1] ?? "";
    expect(hiddenSelectors).not.toContain(".settings-pane-header");

    let maskedSelectors = "";
    for (const match of masterPrint.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = match[1] ?? "";
      const body = match[2] ?? "";
      if (selector.includes(".amount-masked") && /color:\s*transparent\s*!important;/.test(body)) {
        maskedSelectors = selector;
        break;
      }
    }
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

    const panelZ = extractScreenZIndex(appCss, ".reminders-info-panel");
    const backToTopZ = extractScreenZIndex(appCss, ".back-to-top-btn");
    expect(panelZ).toBeGreaterThan(10);
    expect(panelZ).toBeLessThan(120);
    expect(panelZ).toBeLessThan(backToTopZ);
  });

  it("enforces the strict z-index layering hierarchy across lock curtain, menus, skip links, toasts, sheets, modals, drawers, bottom nav, and back-to-top", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");

    const zLockCurtain = extractScreenZIndex(appCss, ".lock-curtain");
    const zContextMenu = extractScreenZIndex(appCss, ".context-menu");
    const zSkipLinks = extractScreenZIndex(appCss, ".skip-links");
    const zToastStack = extractScreenZIndex(appCss, ".toast-stack");
    const zMobileMore = extractScreenZIndex(appCss, ".mobile-more-backdrop");
    const zModal = extractScreenZIndex(appCss, ".modal-backdrop");
    const zDrawer = extractScreenZIndex(appCss, ".drawer-backdrop");
    const zMobileNav = extractScreenZIndex(appCss, ".mobile-bottom-nav");
    const zBackToTop = extractScreenZIndex(appCss, ".back-to-top-btn");

    expect(zLockCurtain).toBe(1000);
    expect(zContextMenu).toBe(950);
    expect(zSkipLinks).toBe(940);
    expect(zToastStack).toBe(900);
    expect(zMobileMore).toBe(220);
    expect(zModal).toBe(200);
    expect(zDrawer).toBe(180);
    expect(zMobileNav).toBe(150);
    expect(zBackToTop).toBe(120);

    expect(zLockCurtain).toBeGreaterThan(zContextMenu);
    expect(zContextMenu).toBeGreaterThan(zSkipLinks);
    expect(zSkipLinks).toBeGreaterThan(zToastStack);
    expect(zToastStack).toBeGreaterThan(zMobileMore);
    expect(zMobileMore).toBeGreaterThan(zModal);
    expect(zModal).toBeGreaterThan(zDrawer);
    expect(zDrawer).toBeGreaterThan(zMobileNav);
    expect(zMobileNav).toBeGreaterThan(zBackToTop);
  });
});
