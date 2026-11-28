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

  it("has zero stray hardcoded colors in Round 2 screen rules (outside @media print, shadows, and swatch icons) and covers [data-density='compact'] + [data-contrast='high']", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const selfSrc = readFileSync(__filename, "utf-8");

    // Zero U+2014 em-dashes.
    expect(appCss).not.toContain("\u2014");
    expect(tokensCss).not.toContain("\u2014");
    expect(selfSrc).not.toContain("\u2014");

    // Master @media print must remain the first @media print block.
    const firstPrintIdx = appCss.indexOf("@media print");
    expect(firstPrintIdx).toBeGreaterThan(-1);
    const firstPrintSlice = appCss.slice(firstPrintIdx, firstPrintIdx + 240);
    expect(firstPrintSlice).toContain("@page");

    // Round 2 rules (after master @media print) must not hardcode raw hex/rgb colors outside @media print, shadows, or .owner-color-swatch.
    const postMaster = removeAtRuleBlocks(stripCssComments(appCss.slice(firstPrintIdx)), "@media print");
    const strayHardcoded: string[] = [];
    for (const match of postMaster.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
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
});
