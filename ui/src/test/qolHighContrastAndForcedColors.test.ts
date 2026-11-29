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

const DARK_HIGH_CONTRAST_TOKENS: Record<string, string> = {
  "--text-primary": "#FFFFFF",
  "--text-secondary": "#F2F5FA",
  "--text-muted": "#DCE4F0",
  "--text-disabled": "#CBD5E1",
  "--surface-0": "#050508",
  "--surface-sidebar": "#0A0C12",
  "--surface-1": "#121520",
  "--surface-2": "#1D2233",
  "--surface-card": "#10121A",
  "--surface-input": "#090A10",
  "--surface-disabled": "#161926",
  "--accent-text": "#C2E6FF",
  "--focus-ring": "#66BFFF",
  "--match-tint": "rgba(255, 214, 70, 0.42)",
  "--match-tint-strong": "#FFD646",
  "--match-underline": "#FFD646",
  "--separator": "rgba(255, 255, 255, 0.36)",
  "--separator-strong": "rgba(255, 255, 255, 0.62)",
  "--scrollbar-size": "12px",
  "--scrollbar-track": "var(--surface-1)",
  "--scrollbar-thumb": "var(--text-secondary)",
  "--scrollbar-thumb-hover": "var(--text-primary)",
  "--scrollbar-thumb-active": "var(--accent)",
  "--sticky-header-border": "var(--text-primary)",
  "--sticky-shadow-y": "0 2px 0 var(--text-primary)",
  "--sticky-shadow-x": "2px 0 0 var(--text-primary)",
};

const LIGHT_HIGH_CONTRAST_TOKENS: Record<string, string> = {
  "--text-primary": "#000000",
  "--text-secondary": "#111111",
  "--text-muted": "#222222",
  "--text-disabled": "#2A2A2A",
  "--surface-0": "#FFFFFF",
  "--surface-sidebar": "#F0F2F5",
  "--surface-1": "#F2F2F2",
  "--surface-2": "#E4E7EC",
  "--surface-card": "#FFFFFF",
  "--surface-input": "#FFFFFF",
  "--surface-disabled": "#EAECEF",
  "--accent-text": "#002E7A",
  "--focus-ring": "#0052CC",
  "--match-tint": "rgba(255, 212, 0, 0.45)",
  "--match-tint-strong": "#FFD400",
  "--match-underline": "#000000",
  "--separator": "rgba(0, 0, 0, 0.32)",
  "--separator-strong": "rgba(0, 0, 0, 0.56)",
};

const THEME_ACCENT_TEXT: Record<string, string> = {
  light: "#0E47A1",
  dark: "#8AB8FF",
  "oled-black": "#8AB8FF",
  "gentle-gecko": "#6EE7B7",
  "black-knight": "#80C8FF",
  diamond: "#E6F4FA",
  dreams: "#FFA8D4",
  paranoid: "#D4D4FF",
  "red-velvet": "#FFA3A3",
  subspace: "#EEC4EE",
  tiefling: "#FFC2D6",
  vibes: "var(--accent)",
};

const OS_CONTRAST_SELECTORS = [
  {
    label: "default",
    os: ':root:not([data-contrast="normal"])',
    manual: ':root[data-contrast="high"]',
    theme: null,
  },
  {
    label: "light",
    os: ':root[data-theme="light"]:not([data-contrast="normal"])',
    manual: ':root[data-theme="light"][data-contrast="high"]',
    theme: "light",
  },
  {
    label: "system",
    os: ':root[data-theme="system"]:not([data-contrast="normal"])',
    manual: ':root[data-theme="system"][data-contrast="high"]',
    theme: "system",
  },
] as const;

function extractExactRuleBody(css: string, selector: string): string {
  let searchFrom = 0;
  while (searchFrom < css.length) {
    const start = css.indexOf(selector, searchFrom);
    if (start === -1) {
      break;
    }
    const prev = start === 0 ? "\n" : css.charAt(start - 1);
    const after = css.slice(start + selector.length);
    const brace = /^\s*\{/.exec(after);
    if (brace && /[\s{}>]/.test(prev)) {
      const open = start + selector.length + brace[0].length - 1;
      let depth = 0;
      for (let i = open; i < css.length; i += 1) {
        if (css[i] === "{") {
          depth += 1;
        } else if (css[i] === "}") {
          depth -= 1;
          if (depth === 0) {
            return css.slice(open + 1, i);
          }
        }
      }
      break;
    }
    searchFrom = start + selector.length;
  }
  throw new Error(`Selector is not a standalone rule: ${selector}`);
}

function parseDeclarations(body: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    const key = match[1];
    const value = match[2]?.trim() ?? "";
    if (!key) {
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(tokens, key)) {
      throw new Error(`Duplicate custom property ${key}`);
    }
    tokens[key] = value;
  }
  if (Object.keys(tokens).length === 0) {
    throw new Error("Rule body has no custom properties");
  }
  return tokens;
}

function tokensForSelector(css: string, selector: string): Record<string, string> {
  return parseDeclarations(extractExactRuleBody(css, selector));
}

function withRootAttrs(
  attrs: Record<string, string | null>,
  run: (root: HTMLElement) => void,
): void {
  const root = document.documentElement;
  const previous = new Map<string, string | null>();
  for (const name of Object.keys(attrs)) {
    previous.set(name, root.getAttribute(name));
    const value = attrs[name];
    if (value === null) {
      root.removeAttribute(name);
    } else if (value !== undefined) {
      root.setAttribute(name, value);
    }
  }
  try {
    run(root);
  } finally {
    for (const [name, value] of previous) {
      if (value === null) {
        root.removeAttribute(name);
      } else {
        root.setAttribute(name, value);
      }
    }
  }
}

describe("OS prefers-contrast: more parity with manual high contrast", () => {
  it("defines --accent-text for the default palette, system light, and every named Grexa theme", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    expect(tokensCss).not.toContain("\u2014");

    const rootTokens = tokensForSelector(tokensCss, ":root");
    expect(rootTokens["--accent-text"]).toBe("#8AB8FF");

    const systemLight = tokensCss.match(
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\s*\{([^}]+)\}/,
    );
    expect(systemLight?.[1], "system light theme block").toBeTruthy();
    expect(parseDeclarations(systemLight?.[1] ?? "")["--accent-text"]).toBe("#0E47A1");

    const themeOrder = [
      "light",
      "dark",
      "oled-black",
      "gentle-gecko",
      "black-knight",
      "diamond",
      "dreams",
      "paranoid",
      "red-velvet",
      "subspace",
      "tiefling",
      "vibes",
    ];
    let cursor = 0;
    for (const themeId of themeOrder) {
      const selector = `:root[data-theme="${themeId}"]`;
      const at = tokensCss.indexOf(selector, cursor);
      expect(at, selector).toBeGreaterThan(cursor === 0 ? -1 : cursor);
      cursor = at + selector.length;
      expect(tokensForSelector(tokensCss, selector)["--accent-text"]).toBe(THEME_ACCENT_TEXT[themeId]);
    }
  });

  it("keeps default high-contrast tokens in exact parity with prefers-contrast: more", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const manual = tokensForSelector(tokensCss, ':root[data-contrast="high"]');
    const osBlocks = extractAllMediaBlocks(tokensCss, "@media (prefers-contrast: more)");
    expect(osBlocks).toHaveLength(2);
    expect(osBlocks[0]).toMatch(/^@media \(prefers-contrast: more\) \{\s*:root:not\(\[data-contrast="normal"\]\)/);

    const os = tokensForSelector(osBlocks[0] ?? "", ':root:not([data-contrast="normal"])');
    expect(manual).toEqual(DARK_HIGH_CONTRAST_TOKENS);
    expect(os).toEqual(manual);

    for (const key of [
      "--surface-0",
      "--surface-sidebar",
      "--surface-1",
      "--surface-2",
      "--surface-card",
      "--surface-input",
      "--surface-disabled",
      "--accent-text",
      "--focus-ring",
      "--match-tint",
      "--match-tint-strong",
      "--match-underline",
      "--separator",
      "--separator-strong",
      "--scrollbar-size",
      "--scrollbar-track",
      "--scrollbar-thumb",
      "--scrollbar-thumb-hover",
      "--scrollbar-thumb-active",
      "--sticky-header-border",
      "--sticky-shadow-y",
      "--sticky-shadow-x",
    ]) {
      expect(os[key], key).toBe(manual[key]);
    }
  });

  it("keeps light high-contrast tokens in exact parity with prefers-contrast: more", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const manual = tokensForSelector(tokensCss, ':root[data-theme="light"][data-contrast="high"]');
    const osBlocks = extractAllMediaBlocks(tokensCss, "@media (prefers-contrast: more)");
    const os = tokensForSelector(
      osBlocks[0] ?? "",
      ':root[data-theme="light"]:not([data-contrast="normal"])',
    );

    expect(manual).toEqual(LIGHT_HIGH_CONTRAST_TOKENS);
    expect(os).toEqual(manual);
    expect(os["--accent-text"]).toBe("#002E7A");
    expect(os["--focus-ring"]).toBe("#0052CC");
    expect(os).not.toHaveProperty("--scrollbar-size");
    expect(os).not.toHaveProperty("--sticky-shadow-y");
  });

  it("keeps system-light high-contrast tokens in exact parity with prefers-contrast: more and prefers-color-scheme: light", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const manual = tokensForSelector(tokensCss, ':root[data-theme="system"][data-contrast="high"]');
    const osBlocks = extractAllMediaBlocks(
      tokensCss,
      "@media (prefers-contrast: more) and (prefers-color-scheme: light)",
    );
    expect(osBlocks).toHaveLength(1);
    expect(osBlocks[0]).toMatch(
      /^@media \(prefers-contrast: more\) and \(prefers-color-scheme: light\) \{\s*:root\[data-theme="system"\]:not\(\[data-contrast="normal"\]\)/,
    );

    const os = tokensForSelector(
      osBlocks[0] ?? "",
      ':root[data-theme="system"]:not([data-contrast="normal"])',
    );
    expect(manual).toEqual(LIGHT_HIGH_CONTRAST_TOKENS);
    expect(os).toEqual(manual);
    expect(os["--accent-text"]).toBe("#002E7A");
    expect(os["--focus-ring"]).toBe("#0052CC");
  });

  it("opts out of OS high contrast only when data-contrast is normal, and stays active when unset or high", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const exclusions = tokensCss.match(/:not\(\[data-contrast="normal"\]\)/g) ?? [];
    expect(exclusions).toHaveLength(3);

    const osBlocks = extractAllMediaBlocks(tokensCss, "@media (prefers-contrast: more)");
    expect(osBlocks).toHaveLength(2);
    for (const block of osBlocks) {
      const selectors = block.match(/:root[^{]*/g) ?? [];
      expect(selectors.length).toBeGreaterThan(0);
      for (const selector of selectors) {
        expect(selector).toContain(':not([data-contrast="normal"])');
      }
      expect(block).not.toMatch(/:root\s*\{/);
    }

    for (const entry of OS_CONTRAST_SELECTORS) {
      expect(tokensCss).toContain(entry.os);
      const themeAttrs: Record<string, string | null> =
        entry.theme === null ? { "data-theme": null } : { "data-theme": entry.theme };

      withRootAttrs({ ...themeAttrs, "data-contrast": null }, (root) => {
        expect(root.matches(entry.os), `${entry.label} unset OS`).toBe(true);
        expect(root.matches(entry.manual), `${entry.label} unset manual`).toBe(false);
      });

      withRootAttrs({ ...themeAttrs, "data-contrast": "high" }, (root) => {
        expect(root.matches(entry.os), `${entry.label} both-active OS`).toBe(true);
        expect(root.matches(entry.manual), `${entry.label} both-active manual`).toBe(true);
      });

      withRootAttrs({ ...themeAttrs, "data-contrast": "normal" }, (root) => {
        expect(root.matches(entry.os), `${entry.label} normal OS`).toBe(false);
        expect(root.matches(entry.manual), `${entry.label} normal manual`).toBe(false);
      });
    }

    withRootAttrs({ "data-theme": "dark", "data-contrast": null }, (root) => {
      expect(root.matches(':root[data-theme="light"]:not([data-contrast="normal"])')).toBe(false);
      expect(root.matches(':root[data-theme="system"]:not([data-contrast="normal"])')).toBe(false);
      expect(root.matches(':root:not([data-contrast="normal"])')).toBe(true);
    });

    withRootAttrs({ "data-theme": "light", "data-contrast": "high" }, (root) => {
      expect(root.matches(':root:not([data-contrast="normal"])')).toBe(true);
      expect(root.matches(':root[data-theme="light"]:not([data-contrast="normal"])')).toBe(true);
      expect(root.matches(':root[data-theme="light"][data-contrast="high"]')).toBe(true);
    });
  });
});
