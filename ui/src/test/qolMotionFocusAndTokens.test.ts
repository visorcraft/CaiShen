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

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("Reduced-motion, :focus-visible, and CSS custom property contracts", () => {
  it("contains zero U+2014 em-dashes in tokens.css, app.css, and this test file", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const selfSrc = readFileSync(__filename, "utf-8");

    expect(tokensCss).not.toContain("\u2014");
    expect(appCss).not.toContain("\u2014");
    expect(selfSrc).not.toContain("\u2014");
  });

  it("has zero undefined CSS custom properties (without fallback) in app.css and tokens.css", () => {
    const tokensCss = stripCssComments(readFileSync(TOKENS_CSS_PATH, "utf-8"));
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));
    const combined = `${tokensCss}\n${appCss}`;

    const defined = new Set<string>();
    for (const match of combined.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
      if (match[1]) {
        defined.add(match[1]);
      }
    }

    const undefinedWithoutFallback: string[] = [];
    const undefinedNestedFallback: string[] = [];

    for (const [fileName, css] of [
      ["tokens.css", tokensCss],
      ["app.css", appCss],
    ] as const) {
      const lines = css.split("\n");
      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx] ?? "";
        // Match var(--name) without a comma fallback
        for (const m of line.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g)) {
          const name = m[1];
          if (name && !defined.has(name)) {
            undefinedWithoutFallback.push(`${fileName}:${idx + 1} ${name}`);
          }
        }
        // Match nested fallback var(--name) inside var(..., var(--name))
        for (const m of line.matchAll(/,\s*var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g)) {
          const name = m[1];
          if (name && !defined.has(name)) {
            undefinedNestedFallback.push(`${fileName}:${idx + 1} ${name}`);
          }
        }
      }
    }

    expect(
      undefinedWithoutFallback,
      `Found undefined CSS var() references without fallback:\n${undefinedWithoutFallback.join("\n")}`,
    ).toEqual([]);
    expect(
      undefinedNestedFallback,
      `Found undefined nested fallback CSS var() references:\n${undefinedNestedFallback.join("\n")}`,
    ).toEqual([]);
  });

  it("suppresses animations, transitions, and smooth scroll under both :root[data-motion='reduced'] and @media (prefers-reduced-motion: reduce)", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");

    // 1. Design tokens zero out duration variables in both reduced-motion paths.
    expect(tokensCss).toMatch(/:root\[data-motion="reduced"\][\s\S]*--duration-snap:\s*0ms;/);
    expect(tokensCss).toMatch(/:root\[data-motion="reduced"\][\s\S]*--duration-normal:\s*0ms;/);
    expect(tokensCss).toMatch(/:root\[data-motion="reduced"\][\s\S]*--duration-slow:\s*0ms;/);
    expect(tokensCss).toMatch(/:root\[data-motion="reduced"\][\s\S]*--duration-decorative:\s*0ms;/);

    const tokenMediaBlocks = extractAllMediaBlocks(tokensCss, "@media (prefers-reduced-motion: reduce)");
    expect(tokenMediaBlocks.length).toBeGreaterThan(0);
    expect(tokenMediaBlocks.join("\n")).toMatch(/--duration-snap:\s*0ms;/);
    expect(tokenMediaBlocks.join("\n")).toMatch(/--duration-normal:\s*0ms;/);

    // 2. Global reduced-motion suppression under :root[data-motion="reduced"] in app.css.
    expect(appCss).toMatch(/:root\[data-motion="reduced"\]\s*\*,[\s\S]*animation-duration:\s*0\.01ms !important;/);
    expect(appCss).toMatch(/:root\[data-motion="reduced"\]\s*\*,[\s\S]*animation-iteration-count:\s*1 !important;/);
    expect(appCss).toMatch(/:root\[data-motion="reduced"\]\s*\*,[\s\S]*transition-duration:\s*0\.01ms !important;/);
    expect(appCss).toMatch(/:root\[data-motion="reduced"\][\s\S]*scroll-behavior:\s*auto !important;/);

    // 3. Global reduced-motion suppression under @media (prefers-reduced-motion: reduce) in app.css.
    const appMotionBlocks = extractAllMediaBlocks(appCss, "@media (prefers-reduced-motion: reduce)");
    expect(appMotionBlocks.length).toBeGreaterThan(0);
    const combinedMotionMedia = appMotionBlocks.join("\n");
    expect(combinedMotionMedia).toMatch(/scroll-behavior:\s*auto !important;/);
    expect(combinedMotionMedia).toMatch(/animation-duration:\s*0\.01ms !important;/);
    expect(combinedMotionMedia).toMatch(/animation-iteration-count:\s*1 !important;/);
    expect(combinedMotionMedia).toMatch(/transition-duration:\s*0\.01ms !important;/);

    // 4. Key animated components have explicit static overrides in both reduced-motion paths.
    const requiredReducedMotionComponents = [
      ".toast-card",
      ".skeleton-block",
      ".spreadsheet-cell--saved",
      ".spreadsheet-saved-mark",
      ".sidebar",
      ".drawer-panel",
      ".context-menu",
      ".review-progress-fill",
      ".sub-progress-fill",
      ".util-meter-fill",
      ".contrib-progress-fill",
      ".loan-payoff-fill",
      ".wizard-progress-bar-fill",
      ".asset-mix-seg",
    ];
    for (const selector of requiredReducedMotionComponents) {
      expect(
        appCss,
        `Expected :root[data-motion="reduced"] rule for ${selector}`,
      ).toContain(`:root[data-motion="reduced"] ${selector}`);
      expect(
        combinedMotionMedia,
        `Expected @media (prefers-reduced-motion: reduce) rule for ${selector}`,
      ).toContain(selector);
    }

    // 5. Static save confirmation stays visible without motion.
    expect(appCss).toMatch(
      /:root\[data-motion="reduced"\]\s*\.spreadsheet-cell--saved\s*\{[^}]*box-shadow:\s*inset 0 0 0 1\.5px var\(--status-fresh-border\);/,
    );
    expect(appCss).toMatch(
      /:root\[data-motion="reduced"\]\s*\.spreadsheet-saved-mark\s*\{[^}]*opacity:\s*1;/,
    );
    expect(combinedMotionMedia).toMatch(
      /\.spreadsheet-cell--saved\s*\{[^}]*box-shadow:\s*inset 0 0 0 1\.5px var\(--status-fresh-border\);/,
    );
    expect(combinedMotionMedia).toMatch(/\.spreadsheet-saved-mark\s*\{[^}]*opacity:\s*1;/);
  });

  it("provides crisp :focus-visible rules across interactive controls and ensures no outline: none strips focus without replacement", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));

    // 1. Global base interactive :focus-visible ring.
    expect(appCss).toMatch(
      /a:focus-visible,\s*button:focus-visible,\s*input:focus-visible,\s*select:focus-visible,\s*textarea:focus-visible,\s*\[tabindex\]:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus-ring,\s*var\(--accent\)\);/,
    );

    // 2. Explicit :focus-visible coverage for key interactive controls.
    const requiredFocusVisibleSelectors = [
      ".tab-btn:focus-visible",
      ".person-chip:focus-visible",
      ".status-filter-btn:focus-visible",
      ".wizard-step-pill:focus-visible",
      ".ag-row--navigable:focus-visible",
      ".nw-chart-svg:focus-visible",
      ".last4-copy-pill:focus-visible",
      ".tax-ref-copy-pill:focus-visible",
      ".drawer-copy-btn:focus-visible",
      ".theme-card:focus-visible",
      ".settings-blade-item:focus-visible",
      ".command-palette-item:focus-visible",
      ".context-menu-item:focus-visible:not(:disabled)",
      ".spreadsheet-action-btn:focus-visible",
      ".register-undo-btn:focus-visible",
      ".month-stepper-btn:focus-visible",
      ".nw-timeframe-btn:focus-visible",
      ".tax-quarter-pill:focus-visible",
      ".ag-horizon-pill:focus-visible",
      ".sub-filter-pill:focus-visible",
    ];
    for (const selector of requiredFocusVisibleSelectors) {
      expect(
        appCss,
        `Expected explicit :focus-visible rule for ${selector}`,
      ).toContain(selector);
    }

    // 3. Every outline: none / outline: 0 rule in app.css must be on a known control that has an explicit visible replacement.
    const allowedOutlineNoneContexts: Array<{
      selectorPattern: RegExp;
      replacementPattern: RegExp;
      description: string;
    }> = [
      {
        selectorPattern: /\.path-picker-input:focus-visible/,
        replacementPattern: /\.path-picker:focus-within\s*\{/,
        description: "path-picker wrapper :focus-within ring",
      },
      {
        selectorPattern: /\.password-input:focus-visible/,
        replacementPattern: /\.password-input-wrap:focus-within\s*\{/,
        description: "password-input-wrap :focus-within ring",
      },
      {
        selectorPattern: /\.command-palette-input\b/,
        replacementPattern: /\.command-palette-header:focus-within\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px/,
        description: "command-palette-header :focus-within inset ring",
      },
      {
        selectorPattern: /\.wizard-step-heading:focus\b/,
        replacementPattern: /\.wizard-step-heading:focus-visible\s*\{[^}]*outline:\s*2px solid/,
        description: "wizard-step-heading :focus-visible ring",
      },
      {
        selectorPattern: /\.settings-search-input:focus\b/,
        replacementPattern: /\.settings-search-input:focus-visible\s*\{[^}]*outline:\s*2px solid/,
        description: "settings-search-input :focus-visible ring",
      },
      {
        selectorPattern: /\.spreadsheet-td--editable:focus-within\s+\.spreadsheet-inline-trigger:focus-visible/,
        replacementPattern: /\.spreadsheet-td--editable:focus-within\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px/,
        description: "spreadsheet-td--editable :focus-within inset ring",
      },
      {
        selectorPattern: /\.spreadsheet-table td\[data-sheet-cell-selected="true"\]/,
        replacementPattern: /\.spreadsheet-table td\[data-sheet-cell-selected="true"\]\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px/,
        description: "selected spreadsheet cell inset ring",
      },
      {
        selectorPattern: /\.spreadsheet-inline-input:focus-visible/,
        replacementPattern: /\.spreadsheet-td--editable:focus-within\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px/,
        description: "spreadsheet-td--editable :focus-within inset ring",
      },
      {
        selectorPattern: /\.context-menu:focus\b/,
        replacementPattern: /\.context-menu:focus-visible\s*\{[^}]*outline:\s*2px solid/,
        description: "context-menu :focus-visible ring",
      },
      {
        selectorPattern: /\.context-menu-item:focus-visible:not\(:disabled\)/,
        replacementPattern: /\.context-menu-item:focus-visible:not\(:disabled\)\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px/,
        description: "context-menu-item :focus-visible inset ring",
      },
    ];

    const ruleMatches = appCss.matchAll(/([^{}]+)\{([^{}]*outline\s*:\s*(?:none|0)\b[^{}]*)\}/g);
    const auditedRules: string[] = [];

    for (const match of ruleMatches) {
      const selector = (match[1] ?? "").trim();
      auditedRules.push(selector);

      const allowed = allowedOutlineNoneContexts.find((entry) => entry.selectorPattern.test(selector));
      expect(
        allowed,
        `Unapproved outline: none/0 rule found on selector "${selector}". Add a visible focus replacement and register it if intentional.`,
      ).toBeDefined();

      if (allowed) {
        expect(
          appCss,
          `Expected visible focus replacement (${allowed.description}) for "${selector}"`,
        ).toMatch(allowed.replacementPattern);
      }
    }

    expect(auditedRules.length).toBeGreaterThan(0);
  });

  it("toggles data-motion='reduced' cleanly on document.documentElement in DOM", () => {
    const prev = document.documentElement.getAttribute("data-motion");
    try {
      document.documentElement.setAttribute("data-motion", "reduced");
      expect(document.documentElement.getAttribute("data-motion")).toBe("reduced");
      expect(document.documentElement.matches(':root[data-motion="reduced"]')).toBe(true);

      document.documentElement.setAttribute("data-motion", "normal");
      expect(document.documentElement.matches(':root[data-motion="reduced"]')).toBe(false);
    } finally {
      if (prev === null) {
        document.documentElement.removeAttribute("data-motion");
      } else {
        document.documentElement.setAttribute("data-motion", prev);
      }
    }
  });
});
