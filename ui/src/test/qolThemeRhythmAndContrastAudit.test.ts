// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GREXA_THEMES, THEME_IDS } from "@/themes/themes";

const TOKENS_CSS_PATH = path.resolve(__dirname, "../styles/tokens.css");
const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");

const EXPECTED_GREXA_ORDER = [
  "system",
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
] as const;

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseProps(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of body.matchAll(/([a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
    const key = match[1]?.trim();
    const val = match[2]?.trim();
    if (key && val) {
      out[key] = val;
    }
  }
  return out;
}

function extractThemeBlock(css: string, selectorRegex: RegExp): Record<string, string> {
  const match = selectorRegex.exec(css);
  return match?.[1] ? parseProps(match[1]) : {};
}

function resolveHexToken(raw: string, tokens: Record<string, string>): string {
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed;
  }
  const varMatch = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/.exec(trimmed);
  if (varMatch?.[1] && tokens[varMatch[1]]) {
    return resolveHexToken(tokens[varMatch[1]]!, tokens);
  }
  throw new Error(`Expected resolvable hex token, got "${raw}"`);
}

function collectSelectorProps(css: string, targetSelector: string): Record<string, string> {
  const cleaned = stripCssComments(css);
  // Remove @media print blocks so display: none !important in print does not clobber screen rules.
  const withoutPrint = removeAtRuleBlocks(cleaned, "@media print");
  const props: Record<string, string> = {};
  const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;

  for (const match of withoutPrint.matchAll(ruleRe)) {
    const selectorList = (match[1] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (selectorList.includes(targetSelector)) {
      Object.assign(props, parseProps(match[2] ?? ""));
    }
  }
  return props;
}

function removeAtRuleBlocks(css: string, prefix: string): string {
  let out = "";
  let cursor = 0;
  while (cursor < css.length) {
    const start = css.indexOf(prefix, cursor);
    if (start === -1) {
      out += css.slice(cursor);
      break;
    }
    out += css.slice(cursor, start);
    const openBrace = css.indexOf("{", start);
    if (openBrace === -1) {
      break;
    }
    let depth = 0;
    let end = css.length;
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
    cursor = end;
  }
  return out;
}

function extractAtRuleSpans(css: string, prefix: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  while (cursor < css.length) {
    const start = css.indexOf(prefix, cursor);
    if (start === -1) {
      break;
    }
    const openBrace = css.indexOf("{", start);
    if (openBrace === -1) {
      break;
    }
    let depth = 0;
    let end = css.length;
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
    spans.push({ start, end });
    cursor = end;
  }
  return spans;
}

function mixSrgb(accentHex: string, percent: number, surfaceHex: string): string {
  const channel = (hex: string, offset: number): number =>
    parseInt(hex.replace("#", "").slice(offset, offset + 2), 16);
  const weight = percent / 100;
  const mixed = [0, 2, 4].map((offset) =>
    Math.round(channel(accentHex, offset) * weight + channel(surfaceHex, offset) * (1 - weight)),
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function collectBaseThemeVariants(tokensCss: string): Array<{ name: string; tokens: Record<string, string> }> {
  const rootDefaults = extractThemeBlock(tokensCss, /:root\s*\{([^}]+)\}/);
  const systemLight = extractThemeBlock(
    tokensCss,
    /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\s*\{([^}]+)\}/,
  );
  const variants: Array<{ name: string; tokens: Record<string, string> }> = [
    { name: "system-dark", tokens: { ...rootDefaults } },
    { name: "system-light", tokens: { ...rootDefaults, ...systemLight } },
  ];
  for (const id of EXPECTED_GREXA_ORDER) {
    if (id === "system") {
      continue;
    }
    const escaped = id.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
    const block = extractThemeBlock(
      tokensCss,
      new RegExp(`:root\\[data-theme="${escaped}"\\]\\s*\\{([^}]+)\\}`),
    );
    variants.push({ name: id, tokens: { ...rootDefaults, ...block } });
  }
  return variants;
}

function assertAccentTextContrast(
  name: string,
  tokens: Record<string, string>,
  minimum: number,
): void {
  const accentText = resolveHexToken(tokens["--accent-text"] ?? "", tokens);
  const accent = resolveHexToken(tokens["--accent"] ?? "", tokens);
  const surface0 = resolveHexToken(tokens["--surface-0"] ?? "", tokens);
  const surface1 = resolveHexToken(tokens["--surface-1"] ?? "", tokens);
  const surfaceCard = resolveHexToken(tokens["--surface-card"] ?? "", tokens);
  const surface2 = resolveHexToken(tokens["--surface-2"] ?? "", tokens);
  const surfaceSidebar = resolveHexToken(tokens["--surface-sidebar"] ?? "", tokens);
  const backgrounds: Array<[string, string]> = [
    ["--surface-0", surface0],
    ["--surface-1", surface1],
    ["--surface-card", surfaceCard],
    ["--surface-2", surface2],
    ["--surface-sidebar", surfaceSidebar],
    ["color-mix accent 12% / --surface-card", mixSrgb(accent, 12, surfaceCard)],
    ["color-mix accent 14% / --surface-1", mixSrgb(accent, 14, surface1)],
    ["--accent-mute 18% / --surface-1", mixSrgb(accent, 18, surface1)],
    ["--accent-mute 18% / --surface-card", mixSrgb(accent, 18, surfaceCard)],
    ["--accent-mute-strong 26% / --surface-1", mixSrgb(accent, 26, surface1)],
  ];
  for (const [label, background] of backgrounds) {
    expect(
      contrastRatio(accentText, background),
      `${name}: --accent-text ${accentText} on ${label} (${background})`,
    ).toBeGreaterThanOrEqual(minimum);
  }
}

function parseFontSizePx(raw: string, rootTokens: Record<string, string>): number {
  const trimmed = raw.trim();
  const varMatch = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/.exec(trimmed);
  if (varMatch?.[1] && rootTokens[varMatch[1]]) {
    return parseFontSizePx(rootTokens[varMatch[1]]!, rootTokens);
  }
  const pxMatch = /^([\d.]+)px$/.exec(trimmed);
  if (pxMatch?.[1]) {
    return Number(pxMatch[1]);
  }
  const remMatch = /^([\d.]+)rem$/.exec(trimmed);
  if (remMatch?.[1]) {
    return Number(remMatch[1]) * 16;
  }
  throw new Error(`Unsupported font-size value "${raw}"`);
}

describe("Round 2 badge/pill/chip rhythm, typography, compact density & 13-Grexa-theme contrast audit", () => {
  it("preserves exact 13 Grexa theme selector order in themes.ts and tokens.css", () => {
    expect(THEME_IDS).toEqual([...EXPECTED_GREXA_ORDER]);
    expect(GREXA_THEMES.map((t) => t.id)).toEqual([...EXPECTED_GREXA_ORDER]);

    const tokensCss = stripCssComments(readFileSync(TOKENS_CSS_PATH, "utf-8"));
    const firstPositions = EXPECTED_GREXA_ORDER.map((id) => {
      const idx = tokensCss.indexOf(`:root[data-theme="${id}"]`);
      expect(idx, `Expected :root[data-theme="${id}"] in tokens.css`).toBeGreaterThan(-1);
      return idx;
    });

    for (let i = 1; i < firstPositions.length; i += 1) {
      expect(
        firstPositions[i]!,
        `Expected theme "${EXPECTED_GREXA_ORDER[i]}" after "${EXPECTED_GREXA_ORDER[i - 1]}" in tokens.css`,
      ).toBeGreaterThan(firstPositions[i - 1]!);
    }
  });

  it("enforces WCAG 2.1 AA (>= 4.5:1) contrast for --text-primary on --surface-0/--surface-1 and --color-on-accent on --accent across all 13 Grexa themes (incl. system light & dark)", () => {
    const tokensCss = stripCssComments(readFileSync(TOKENS_CSS_PATH, "utf-8"));
    const rootDefaults = extractThemeBlock(tokensCss, /:root\s*\{([^}]+)\}/);
    const systemLight = extractThemeBlock(
      tokensCss,
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\s*\{([^}]+)\}/,
    );

    const variants: Array<{ name: string; tokens: Record<string, string> }> = [
      { name: "system-dark", tokens: { ...rootDefaults } },
      { name: "system-light", tokens: { ...rootDefaults, ...systemLight } },
    ];

    for (const id of EXPECTED_GREXA_ORDER) {
      if (id === "system") continue;
      const escaped = id.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
      const block = extractThemeBlock(
        tokensCss,
        new RegExp(`:root\\[data-theme="${escaped}"\\]\\s*\\{([^}]+)\\}`),
      );
      variants.push({ name: id, tokens: { ...rootDefaults, ...block } });
    }

    expect(variants).toHaveLength(14);

    for (const { name, tokens } of variants) {
      const textPrimary = resolveHexToken(tokens["--text-primary"]!, tokens);
      const surface0 = resolveHexToken(tokens["--surface-0"]!, tokens);
      const surface1 = resolveHexToken(tokens["--surface-1"]!, tokens);
      const accent = resolveHexToken(tokens["--accent"]!, tokens);
      const onAccent = resolveHexToken(tokens["--color-on-accent"]!, tokens);

      expect(
        contrastRatio(textPrimary, surface0),
        `${name}: --text-primary on --surface-0`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(textPrimary, surface1),
        `${name}: --text-primary on --surface-1`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(onAccent, accent),
        `${name}: --color-on-accent on --accent`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("enforces consistent inline-flex alignment, vertical rhythm (line-height 1.2..1.35), readable font-size (>= 11px), and tabular-nums on Round 2 pills, badges, and chips", () => {
    const tokensCss = stripCssComments(readFileSync(TOKENS_CSS_PATH, "utf-8"));
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const rootTokens = extractThemeBlock(tokensCss, /:root\s*\{([^}]+)\}/);

    const round2BadgePillChipSelectors = [
      ".annual-fee-countdown-pill",
      ".card-autopay-badge",
      ".card-close-countdown-pill",
      ".bank-est-interest-pill",
      ".ins-renewal-countdown-pill",
      ".loy-expiry-countdown-pill",
      ".contrib-deadline-pill",
      ".tax-jurisdiction-chip",
      ".nw-series-pill",
      ".nw-bucket-pill",
      ".nw-bucket-debt-pill",
      ".inv-currency-pill",
      ".inv-currency-warn-pill",
      ".inv-currency-unknown-pill",
      ".ret-tax-mix-pill",
      ".prop-equity-pill",
      ".edu-funding-mix-pill",
      ".edu-degree-progress-pill",
      ".folder-path-status-pill",
      ".audit-end-pill",
      ".toast-repeat-badge",
      ".collapsible-form-card__badge",
      ".collapsible-esc-hint",
      ".budget-timeline-count-pill",
      ".budget-timeline-chip",
      ".custom-cols-count-pill",
      ".custom-col-type-badge",
      ".settings-person-usage-badge",
      ".settings-security-pill",
      ".settings-hosted-status-badge",
      ".additional-owner-chip",
      ".mobile-bottom-nav-badge",
      ".back-to-top-btn",
      ".skip-link",
    ] as const;

    for (const selector of round2BadgePillChipSelectors) {
      const props = collectSelectorProps(appCss, selector);
      expect(props.display, `${selector} must use display: inline-flex`).toBe("inline-flex");
      expect(props["align-items"], `${selector} must use align-items: center`).toBe("center");

      const lh = Number(props["line-height"]);
      expect(
        Number.isFinite(lh) && lh >= 1.2 && lh <= 1.35,
        `${selector} line-height (${props["line-height"]}) must be within 1.2..1.35`,
      ).toBe(true);

      const fontSizePx = parseFontSizePx(props["font-size"] ?? "", rootTokens);
      expect(
        fontSizePx,
        `${selector} font-size (${props["font-size"]}) must be >= 11px`,
      ).toBeGreaterThanOrEqual(11);
    }

    const numericRound2Pills = [
      ".annual-fee-countdown-pill",
      ".card-close-countdown-pill",
      ".bank-est-interest-pill",
      ".ins-renewal-countdown-pill",
      ".loy-expiry-countdown-pill",
      ".contrib-deadline-pill",
      ".tax-jurisdiction-chip",
      ".nw-bucket-pill",
      ".nw-bucket-debt-pill",
      ".inv-currency-pill",
      ".inv-currency-warn-pill",
      ".inv-currency-unknown-pill",
      ".ret-tax-mix-pill",
      ".prop-equity-pill",
      ".edu-funding-mix-pill",
      ".edu-degree-progress-pill",
      ".audit-end-pill",
      ".toast-repeat-badge",
      ".collapsible-form-card__badge",
      ".budget-timeline-count-pill",
      ".budget-timeline-chip",
      ".custom-cols-count-pill",
      ".settings-person-usage-badge",
      ".mobile-bottom-nav-badge",
    ] as const;

    for (const selector of numericRound2Pills) {
      const props = collectSelectorProps(appCss, selector);
      expect(
        props["font-variant-numeric"],
        `${selector} must declare font-variant-numeric: tabular-nums`,
      ).toBe("tabular-nums");
    }
  });

  it("enforces --accent-text contrast on base surfaces, tinted surfaces, high contrast, OS contrast, and print ink", () => {
    const tokensCss = stripCssComments(readFileSync(TOKENS_CSS_PATH, "utf-8"));
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    expect(appCss).not.toContain("\u2014");
    expect(tokensCss).not.toContain("\u2014");

    const variants = collectBaseThemeVariants(tokensCss);
    expect(variants).toHaveLength(14);
    for (const variant of variants) {
      expect(variant.tokens["--accent-text"], `${variant.name} defines --accent-text`).toBeTruthy();
      assertAccentTextContrast(variant.name, variant.tokens, 4.5);
    }

    const rootDefaults = extractThemeBlock(tokensCss, /:root\s*\{([^}]+)\}/);
    const systemLight = extractThemeBlock(
      tokensCss,
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\s*\{([^}]+)\}/,
    );
    const lightTheme = extractThemeBlock(tokensCss, /:root\[data-theme="light"\]\s*\{([^}]+)\}/);
    const manualDark = extractThemeBlock(tokensCss, /:root\[data-contrast="high"\]\s*\{([^}]+)\}/);
    const manualLight = extractThemeBlock(
      tokensCss,
      /:root\[data-theme="light"\]\[data-contrast="high"\]\s*\{([^}]+)\}/,
    );
    const manualSystemLight = extractThemeBlock(
      tokensCss,
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\[data-contrast="high"\]\s*\{([^}]+)\}/,
    );
    const osDark = extractThemeBlock(
      tokensCss,
      /@media\s*\(prefers-contrast:\s*more\)\s*\{\s*:root:not\(\[data-contrast="normal"\]\)\s*\{([^}]+)\}/,
    );
    const osLight = extractThemeBlock(
      tokensCss,
      /:root\[data-theme="light"\]:not\(\[data-contrast="normal"\]\)\s*\{([^}]+)\}/,
    );
    const osSystemLight = extractThemeBlock(
      tokensCss,
      /@media\s*\(prefers-contrast:\s*more\)\s*and\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]:not\(\[data-contrast="normal"\]\)\s*\{([^}]+)\}/,
    );
    const highContrastVariants = [
      { name: "manual-dark", tokens: { ...rootDefaults, ...manualDark } },
      { name: "os-dark", tokens: { ...rootDefaults, ...osDark } },
      { name: "manual-light", tokens: { ...rootDefaults, ...lightTheme, ...manualLight } },
      { name: "os-light", tokens: { ...rootDefaults, ...lightTheme, ...osLight } },
      {
        name: "manual-system-light",
        tokens: { ...rootDefaults, ...systemLight, ...manualSystemLight },
      },
      { name: "os-system-light", tokens: { ...rootDefaults, ...systemLight, ...osSystemLight } },
    ];
    expect(highContrastVariants).toHaveLength(6);
    for (const variant of highContrastVariants) {
      expect(variant.tokens["--accent-text"], `${variant.name} defines --accent-text`).toBeTruthy();
      expect(variant.tokens["--surface-0"], `${variant.name} defines --surface-0`).toBeTruthy();
      assertAccentTextContrast(variant.name, variant.tokens, 7);
    }

    const printSpans = extractAtRuleSpans(appCss, "@media print");
    expect(printSpans).toHaveLength(1);
    const printSpan = printSpans[0]!;
    expect(stripCssComments(appCss.slice(printSpan.end)).trim()).toBe("");
    const printBlock = appCss.slice(printSpan.start, printSpan.end);
    const inkMatch = /--accent-text:\s*(#[0-9a-fA-F]{6})\s*!important;/i.exec(printBlock);
    expect(inkMatch?.[1], "print palette overrides --accent-text").toBeTruthy();
    const ink = (inkMatch?.[1] ?? "").toLowerCase();
    expect(contrastRatio(ink, "#ffffff"), "print --accent-text on #ffffff").toBeGreaterThanOrEqual(7);
    expect(contrastRatio(ink, "#f4f4f4"), "print --accent-text on #f4f4f4").toBeGreaterThanOrEqual(7);

    const screenCss = removeAtRuleBlocks(appCss, "@media print");
    expect(screenCss.match(/(?:^|[;{\s])color\s*:\s*var\(\s*--accent\s*\)/g) ?? []).toEqual([]);
  });

  it("has zero stray hardcoded colors in Round 2 screen rules (outside @media print, shadows, and swatch icons) and covers [data-density='compact'] + [data-contrast='high']", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const selfSrc = readFileSync(__filename, "utf-8");

    // Zero U+2014 em-dashes.
    expect(appCss).not.toContain("\u2014");
    expect(tokensCss).not.toContain("\u2014");
    expect(selfSrc).not.toContain("\u2014");

    const printSpans = extractAtRuleSpans(appCss, "@media print");
    expect(printSpans, "Expected exactly one @media print block").toHaveLength(1);
    const printSpan = printSpans[0]!;
    expect(appCss.slice(printSpan.start, printSpan.start + 240)).toContain("@page");
    expect(
      stripCssComments(appCss.slice(printSpan.end)).trim(),
      "Expected zero non-comment CSS after the sole @media print block",
    ).toBe("");
    expect(appCss.indexOf(".budget-timeline-card")).toBeLessThan(printSpan.start);
    expect(appCss.indexOf(".tax-jurisdiction-chip")).toBeLessThan(printSpan.start);

    // Round 2 screen rules (from .hide-zero-chip, with @media print removed) must not hardcode raw hex/rgb colors outside shadows or .owner-color-swatch.
    const round2Anchor = appCss.indexOf(".hide-zero-chip");
    expect(round2Anchor, "Expected Round 2 .hide-zero-chip screen rule").toBeGreaterThan(-1);
    expect(round2Anchor).toBeLessThan(printSpan.start);
    const round2Screen = removeAtRuleBlocks(stripCssComments(appCss.slice(round2Anchor)), "@media print");
    const strayHardcoded: string[] = [];
    let scannedRuleCount = 0;
    for (const match of round2Screen.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      scannedRuleCount += 1;
      const sel = (match[1] ?? "").trim();
      if (sel.includes(".owner-color-swatch")) {
        continue;
      }
      const body = match[2] ?? "";
      for (const decl of body.split(";")) {
        const trimmed = decl.trim();
        if (!trimmed || trimmed.startsWith("box-shadow") || trimmed.startsWith("text-shadow") || trimmed.startsWith("filter")) {
          continue;
        }
        if (/#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(trimmed)) {
          strayHardcoded.push(`${sel} -> ${trimmed}`);
        }
      }
    }
    expect(scannedRuleCount).toBeGreaterThan(100);
    expect(
      strayHardcoded,
      `Found stray hardcoded color literals in Round 2 rules:\n${strayHardcoded.join("\n")}`,
    ).toEqual([]);

    // Compact density harmony coverage for Round 2 pills, breakdown cards, and collapsible forms.
    const requiredCompactSelectors = [
      ".annual-fee-countdown-pill",
      ".bank-est-interest-pill",
      ".tax-jurisdiction-chip",
      ".nw-series-pill",
      ".nw-bucket-pill",
      ".inv-currency-pill",
      ".ret-tax-mix-pill",
      ".prop-equity-pill",
      ".edu-funding-mix-pill",
      ".edu-degree-progress-pill",
      ".folder-path-status-pill",
      ".collapsible-form-card",
    ];
    for (const sel of requiredCompactSelectors) {
      expect(
        appCss,
        `Expected :root[data-density="compact"] rule for ${sel}`,
      ).toContain(`:root[data-density="compact"] ${sel}`);
    }

    // High-contrast coverage for Round 2 pills & badges.
    const requiredHighContrastRound2 = [
      ".annual-fee-countdown-pill",
      ".bank-est-interest-pill",
      ".inv-currency-warn-pill",
      ".inv-currency-unknown-pill",
      ".folder-path-status-pill",
      ".back-to-top-btn",
      ".skip-link",
      ".settings-security-pill",
      ".settings-hosted-status-badge",
      ".mobile-bottom-nav-badge",
    ];
    for (const sel of requiredHighContrastRound2) {
      expect(
        appCss,
        `Expected :root[data-contrast="high"] rule for ${sel}`,
      ).toContain(`:root[data-contrast="high"] ${sel}`);
    }
  });

  it("prevents base input/button specificity clashes and active option-card contrast regressions", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));
    const settingsTsx = readFileSync(
      path.resolve(__dirname, "../components/SettingsPage.tsx"),
      "utf-8",
    );

    // Display mode cards in Settings -> Appearance use dedicated .view-mode-option-card
    // instead of combining .secret-box with .chip--active (which leaked --color-on-accent onto --surface-0).
    expect(settingsTsx).not.toContain("secret-box chip--active");
    expect(settingsTsx).toContain('className="view-mode-option-card"');
    expect(appCss).toContain(".view-mode-option-card[aria-pressed=\"true\"]");

    // Base form-control defaults stay zero-specificity inside :where(...) so single-class
    // specialized inputs (.settings-search-input, .command-palette-input, .register-quick-search-input,
    // .audit-search-input, .att-search-input, etc.) keep their custom padding, border, and background.
    expect(appCss).toMatch(
      /:where\(\s*input\[type="text"\],\s*input\[type="password"\][\s\S]*?textarea\s*\)\s*\{/,
    );

    // Base button hover excludes active toggle/nav states so active chips/pills/cards keep their styling on hover.
    expect(appCss).toContain(
      'button:not([aria-pressed="true"]):not([aria-selected="true"]):not([aria-current="page"]):not([aria-current="step"])',
    );
  });
});
