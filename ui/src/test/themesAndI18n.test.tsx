import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  formatCivilDate,
  formatMoneyExact,
  minorUnitsToDecimalString,
  sanitizeMoneyInputForParse,
} from "@/i18n/format";
import { applyVisualPreferences, GREXA_THEMES, THEME_IDS } from "@/themes/themes";
import { createMockBackend } from "./mockTransport";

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

function mixHex(hexA: string, hexB: string, weightA: number): string {
  const cleanA = hexA.replace("#", "");
  const cleanB = hexB.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const a = parseInt(cleanA.slice(offset, offset + 2), 16);
    const b = parseInt(cleanB.slice(offset, offset + 2), 16);
    return Math.round(a * weightA + b * (1 - weightA))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

function parseThemeCssTokens(css: string): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  const blockRe = /:root\[data-theme="([^"]+)"\]\s*\{([^}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(css)) !== null) {
    const themeId = match[1]!;
    const body = match[2]!;
    const tokens = result[themeId] ?? {};
    const propRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = propRe.exec(body)) !== null) {
      tokens[pMatch[1]!] = pMatch[2]!.trim();
    }
    result[themeId] = tokens;
  }
  return result;
}

describe("All 13 Grexa themes and WCAG contrast safeguards", () => {
  it("defines all 13 Grexa themes in exact dropdown selector order", () => {
    expect(THEME_IDS).toEqual([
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
    ]);
    expect(GREXA_THEMES).toHaveLength(13);
  });

  it("achieves WCAG 2.1 AA across all 13 themes for text, buttons, button hover, sidebar, and focus rings", () => {
    const tokensCss = readFileSync(
      path.resolve(__dirname, "../styles/tokens.css"),
      "utf-8",
    );
    const parsedCss = parseThemeCssTokens(tokensCss);

    for (const theme of GREXA_THEMES) {
      const cssVars = parsedCss[theme.id] ?? {};
      const accent = cssVars["--accent"] ?? theme.swatch.accent;
      const onAccent = cssVars["--color-on-accent"] ?? theme.swatch.onAccent;
      const accentHover =
        cssVars["--accent-hover"] ??
        theme.swatch.accentHover ??
        mixHex(accent, "#FFFFFF", 0.85);
      const surface0 = cssVars["--surface-0"] ?? theme.swatch.surface0;
      const surfaceSidebar = cssVars["--surface-sidebar"] ?? theme.swatch.surfaceSidebar;
      const textPrimary = cssVars["--text-primary"] ?? theme.swatch.textPrimary;
      const focusRing = cssVars["--focus-ring"] ?? theme.swatch.focusRing ?? accent;

      expect(contrastRatio(accent, onAccent), `${theme.id} btn-primary`).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(accentHover, onAccent),
        `${theme.id} btn-primary:hover`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(textPrimary, surface0),
        `${theme.id} text on surface-0`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(textPrimary, surfaceSidebar),
        `${theme.id} text on sidebar`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(focusRing, surface0),
        `${theme.id} focus ring on surface-0`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(focusRing, surfaceSidebar),
        `${theme.id} focus ring on sidebar`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("removes data-contrast when highContrast toggle is off so OS prefers-contrast: more activates", () => {
    applyVisualPreferences({
      theme: "dark",
      highContrast: true,
      reducedMotion: false,
      density: "normal",
    });
    expect(document.documentElement.getAttribute("data-contrast")).toBe("high");

    applyVisualPreferences({
      theme: "dark",
      highContrast: false,
      reducedMotion: false,
      density: "normal",
    });
    expect(document.documentElement.hasAttribute("data-contrast")).toBe(false);

    // Ensure default `system` theme under OS Light + high-contrast / prefers-contrast: more
    // overrides dark-mode white text with black text (>= 4.5:1 on #F5F5F5 / #FFFFFF).
    const tokensCss = readFileSync(
      path.resolve(__dirname, "../styles/tokens.css"),
      "utf-8",
    );
    expect(tokensCss).toMatch(
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{[\s\S]*?:root\[data-theme="system"\]\[data-contrast="high"\][\s\S]*?--text-primary:\s*#000000;/i,
    );
    expect(tokensCss).toMatch(
      /@media\s*\(prefers-contrast:\s*more\)\s*and\s*\(prefers-color-scheme:\s*light\)\s*\{[\s\S]*?:root\[data-theme="system"\]:not\(\[data-contrast="normal"\]\)[\s\S]*?--text-primary:\s*#000000;/i,
    );
    expect(contrastRatio("#000000", "#F5F5F5")).toBeGreaterThanOrEqual(4.5);
  });

  it("switches all 13 themes, high-contrast, reduced-motion, and density LIVE without restart", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    const themeSelect = await screen.findByLabelText("Theme");
    const options = Array.from((themeSelect as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual([...THEME_IDS]);

    for (const themeId of THEME_IDS) {
      await user.selectOptions(themeSelect, themeId);
      expect(document.documentElement.dataset.theme).toBe(themeId);
    }

    // Open full settings modal and toggle High Contrast, Reduced Motion, and Density.
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByLabelText(/High contrast/i));
    await user.click(screen.getByLabelText(/Reduced motion/i));
    await user.selectOptions(screen.getByLabelText("Row density"), "compact");

    expect(document.documentElement.dataset.contrast).toBe("high");
    expect(document.documentElement.dataset.motion).toBe("reduced");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(backend.getSettings().theme).toBe("vibes");
    expect(backend.getSettings().high_contrast).toBe(true);
    expect(backend.getSettings().reduced_motion).toBe(true);
    expect(backend.getSettings().density).toBe("compact");
  });
});

describe("Day-one Fluent i18n, live en/th switching, and exact BigInt formatting", () => {
  it("switches live between English and Thai and updates <html lang dir>", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    expect(await screen.findByText("Cai Shen")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");

    const langSelect = screen.getByLabelText("Language");
    await user.selectOptions(langSelect, "th");

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("th");
    });
    expect(document.documentElement.dir).toBe("ltr");
    expect(screen.getByText("ไฉ่ซิงเอี๊ย (Cai Shen)")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "สร้างสมุดบัญชีใหม่" })).toBeInTheDocument();

    // Switch back to English live
    await user.selectOptions(screen.getByLabelText("ภาษา"), "en");
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("en");
    });
    expect(screen.getByRole("tab", { name: "Create new book" })).toBeInTheDocument();
  });

  it("formats exact BigInt minor units above MAX_SAFE_INTEGER without float rounding", () => {
    expect(minorUnitsToDecimalString("100000", 2)).toBe("1000.00");
    expect(minorUnitsToDecimalString("-5", 2)).toBe("-0.05");
    expect(minorUnitsToDecimalString("900719925474099312", 2)).toBe("9007199254740993.12");

    const formatted = formatMoneyExact("900719925474099312", "USD", 2, "en");
    expect(formatted).toContain("9,007,199,254,740,993.12");

    expect(formatMoneyExact(null, "USD", 2, "en")).toBe("—");
    expect(formatMoneyExact("50000", "CUSTOMUNIT", 2, "en")).toBe("500.00 CUSTOMUNIT");
  });

  it("sanitizes pasted currency symbols and thousands separators cleanly", () => {
    expect(sanitizeMoneyInputForParse("$1,000.00", "en")).toBe("1000.00");
    expect(sanitizeMoneyInputForParse("฿12,500.50", "th")).toBe("12500.50");
    expect(sanitizeMoneyInputForParse("($1,234.56)", "en")).toBe("-1234.56");
    expect(sanitizeMoneyInputForParse("EUR 1.234,56", "de-DE")).toBe("1234.56");
    expect(sanitizeMoneyInputForParse("USD 10 000.00", "en")).toBe("10000.00");
  });

  it("formats civil dates in UTC so local time zones never shift the calendar day", () => {
    const formatted = formatCivilDate("2026-01-01", "en-US");
    expect(formatted).toContain("2026");
    expect(formatted).toContain("Jan");
    expect(formatted).toContain("1");
  });
});
