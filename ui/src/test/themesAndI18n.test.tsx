import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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

function parseRgba(raw: string): [number, number, number, number] {
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    const clean = trimmed.slice(1);
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
      1,
    ];
  }
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(
    trimmed,
  );
  if (!match) {
    throw new Error(`Unsupported color format: ${raw}`);
  }
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    match[4] !== undefined ? Number(match[4]) : 1,
  ];
}

function mixRgbaOverHex(rawA: string, weightA: number, rawB: string, bgHex: string): string {
  const [r1, g1, b1, a1] = parseRgba(rawA);
  const [r2, g2, b2, a2] = parseRgba(rawB);
  const w1 = weightA;
  const w2 = 1 - weightA;
  const aOut = a1 * w1 + a2 * w2;
  const rOut = aOut > 0 ? (r1 * a1 * w1 + r2 * a2 * w2) / aOut : 0;
  const gOut = aOut > 0 ? (g1 * a1 * w1 + g2 * a2 * w2) / aOut : 0;
  const bOut = aOut > 0 ? (b1 * a1 * w1 + b2 * a2 * w2) / aOut : 0;
  return blendRgbaOverHex(`rgba(${rOut}, ${gOut}, ${bOut}, ${aOut})`, bgHex);
}

function blendRgbaOverHex(rgba: string, bgHex: string): string {
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(
    rgba.trim(),
  );
  if (!match) {
    return rgba.trim();
  }
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const a = match[4] !== undefined ? Number(match[4]) : 1;
  const cleanBg = bgHex.replace("#", "");
  const br = parseInt(cleanBg.slice(0, 2), 16);
  const bg = parseInt(cleanBg.slice(2, 4), 16);
  const bb = parseInt(cleanBg.slice(4, 6), 16);
  const out = [
    Math.round(r * a + br * (1 - a)),
    Math.round(g * a + bg * (1 - a)),
    Math.round(b * a + bb * (1 - a)),
  ]
    .map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, "0"))
    .join("");
  return `#${out}`;
}

function parseProps(body: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  const propRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = propRe.exec(body)) !== null) {
    tokens[pMatch[1]!] = pMatch[2]!.trim();
  }
  return tokens;
}

function extractCssBlock(css: string, selectorRegex: RegExp): Record<string, string> {
  const match = selectorRegex.exec(css);
  return match?.[1] ? parseProps(match[1]) : {};
}

function resolveColorToken(
  raw: string,
  tokens: Record<string, string>,
  fallbackBg?: string,
): string {
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed;
  }
  const varMatch = /^var\((--[a-z0-9-]+)\)$/i.exec(trimmed);
  const resolvedVar = varMatch ? tokens[varMatch[1]!] : undefined;
  if (resolvedVar !== undefined) {
    return resolveColorToken(resolvedVar, tokens, fallbackBg);
  }
  if (/^rgba?\(/i.test(trimmed) && fallbackBg) {
    return blendRgbaOverHex(trimmed, fallbackBg);
  }
  return trimmed;
}

function collectFilesRecursive(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFilesRecursive(full, exts));
    } else if (exts.some((ext) => entry.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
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

  it("achieves WCAG 2.1 AA across all 14 palette variants (13 themes incl. System light & dark) + High Contrast for normal, hover, active, active+hover, pressed, disabled, sidebar, surfaces, focus rings, and badges", () => {
    const tokensCss = readFileSync(
      path.resolve(__dirname, "../styles/tokens.css"),
      "utf-8",
    );

    const rootDefaults = extractCssBlock(tokensCss, /:root\s*\{([^}]+)\}/);
    const systemLightOverrides = extractCssBlock(
      tokensCss,
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\s*\{([^}]+)\}/,
    );
    const hcDarkOverrides = extractCssBlock(
      tokensCss,
      /:root\[data-contrast="high"\]\s*\{([^}]+)\}/,
    );
    const hcLightOverrides = extractCssBlock(
      tokensCss,
      /:root\[data-theme="light"\]\[data-contrast="high"\]\s*\{([^}]+)\}/,
    );
    const hcSystemLightOverrides = extractCssBlock(
      tokensCss,
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\[data-contrast="high"\]\s*\{([^}]+)\}/,
    );

    const variants: Array<{ name: string; tokens: Record<string, string> }> = [
      { name: "system-dark", tokens: { ...rootDefaults } },
      { name: "system-light", tokens: { ...rootDefaults, ...systemLightOverrides } },
    ];

    for (const theme of GREXA_THEMES) {
      if (theme.id === "system") {
        continue;
      }
      const escaped = theme.id.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
      const block = extractCssBlock(
        tokensCss,
        new RegExp(`:root\\[data-theme="${escaped}"\\]\\s*\\{([^}]+)\\}`),
      );
      variants.push({
        name: theme.id,
        tokens: { ...rootDefaults, ...block },
      });
    }

    // Also audit High Contrast Dark, High Contrast Light, and High Contrast System Light.
    variants.push(
      { name: "high-contrast-dark", tokens: { ...rootDefaults, ...hcDarkOverrides } },
      {
        name: "high-contrast-light",
        tokens: {
          ...rootDefaults,
          ...extractCssBlock(tokensCss, /:root\[data-theme="light"\]\s*\{([^}]+)\}/),
          ...hcLightOverrides,
        },
      },
      {
        name: "high-contrast-system-light",
        tokens: {
          ...rootDefaults,
          ...systemLightOverrides,
          ...hcSystemLightOverrides,
        },
      },
    );

    // 14 base variants + 3 high-contrast variants = 17 variants audited!
    expect(variants).toHaveLength(17);

    for (const { name, tokens } of variants) {
      const surface0 = resolveColorToken(tokens["--surface-0"]!, tokens);
      const surfaceSidebar = resolveColorToken(tokens["--surface-sidebar"]!, tokens);
      const surface1 = resolveColorToken(tokens["--surface-1"]!, tokens);
      const surfaceCard = resolveColorToken(tokens["--surface-card"]!, tokens);
      const surfaceInput = resolveColorToken(tokens["--surface-input"]!, tokens);
      const surfaceDisabled = resolveColorToken(tokens["--surface-disabled"]!, tokens);

      const textPrimary = resolveColorToken(tokens["--text-primary"]!, tokens);
      const textSecondary = resolveColorToken(tokens["--text-secondary"]!, tokens);
      const textMuted = resolveColorToken(tokens["--text-muted"]!, tokens);
      const textDisabled = resolveColorToken(tokens["--text-disabled"]!, tokens);

      const accent = resolveColorToken(tokens["--accent"]!, tokens);
      const onAccent = resolveColorToken(tokens["--color-on-accent"]!, tokens);
      const accentHover = resolveColorToken(tokens["--accent-hover"]!, tokens);
      const accentPressed = resolveColorToken(tokens["--accent-pressed"]!, tokens);
      const focusRing = resolveColorToken(tokens["--focus-ring"] ?? accent, tokens);

      const rowHover = mixHex(accent, surface0, 0.12);
      const navActive = mixHex(accent, surfaceSidebar, 0.18);
      const navActiveHover = mixHex(accent, surfaceSidebar, 0.26);

      // Normal surfaces
      expect(contrastRatio(textPrimary, surface0), `${name} text/surface-0`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textPrimary, surfaceSidebar), `${name} text/sidebar`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textPrimary, surface1), `${name} text/surface-1`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textPrimary, surfaceCard), `${name} text/card`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textPrimary, surfaceInput), `${name} text/input`).toBeGreaterThanOrEqual(4.5);

      // Secondary & muted text on surfaces
      expect(contrastRatio(textSecondary, surface0), `${name} text-secondary/surface-0`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textSecondary, surface1), `${name} text-secondary/surface-1`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textSecondary, surfaceCard), `${name} text-secondary/card`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textMuted, surface0), `${name} text-muted/surface-0`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textMuted, surfaceCard), `${name} text-muted/card`).toBeGreaterThanOrEqual(4.5);

      // Hover & active sidebar nav states
      expect(contrastRatio(textPrimary, rowHover), `${name} text/row-hover`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textPrimary, navActive), `${name} text/nav-active`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textPrimary, navActiveHover), `${name} text/nav-active-hover`).toBeGreaterThanOrEqual(4.5);

      // Active tabs, chips, and primary buttons (default, hover, pressed)
      expect(contrastRatio(accent, onAccent), `${name} active/btn-primary`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(accentHover, onAccent), `${name} active+hover/btn-primary:hover`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(accentPressed, onAccent), `${name} active+pressed/btn-primary:active`).toBeGreaterThanOrEqual(4.5);

      // Disabled buttons (incl. disabled primary submit button)
      expect(contrastRatio(textDisabled, surfaceDisabled), `${name} disabled button`).toBeGreaterThanOrEqual(4.5);

      // Focus rings (WCAG 2.1 non-text UI component contrast >= 3.0:1)
      expect(contrastRatio(focusRing, surface0), `${name} focus-ring/surface-0`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(focusRing, surfaceSidebar), `${name} focus-ring/sidebar`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(focusRing, surface1), `${name} focus-ring/surface-1`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(focusRing, surfaceCard), `${name} focus-ring/card`).toBeGreaterThanOrEqual(3.0);

      // Status / staleness badges over both surface-0 and surface-card
      for (const kind of ["fresh", "aging", "stale", "unknown"] as const) {
        const fg = resolveColorToken(tokens[`--status-${kind}-text`]!, tokens);
        const bgOnS0 = resolveColorToken(tokens[`--status-${kind}-bg`]!, tokens, surface0);
        const bgOnCard = resolveColorToken(tokens[`--status-${kind}-bg`]!, tokens, surfaceCard);
        expect(contrastRatio(fg, bgOnS0), `${name} badge-${kind}/surface-0`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(fg, bgOnCard), `${name} badge-${kind}/card`).toBeGreaterThanOrEqual(4.5);
      }

      // Danger button hover (`color-mix(in srgb, var(--status-stale-border) 18%, var(--status-stale-bg))`)
      const staleText = resolveColorToken(tokens["--status-stale-text"]!, tokens);
      const staleBorder = tokens["--status-stale-border"]!;
      const staleBg = tokens["--status-stale-bg"]!;
      const dangerHoverS0 = mixRgbaOverHex(staleBorder, 0.18, staleBg, surface0);
      const dangerHoverCard = mixRgbaOverHex(staleBorder, 0.18, staleBg, surfaceCard);
      expect(
        contrastRatio(staleText, dangerHoverS0),
        `${name} btn-danger:hover/surface-0`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(staleText, dangerHoverCard),
        `${name} btn-danger:hover/card`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("prevents base button:hover from overriding active tabs, chips, or primary buttons and keeps disabled, danger, and sort-header buttons legible", () => {
    const appCss = readFileSync(
      path.resolve(__dirname, "../styles/app.css"),
      "utf-8",
    );

    // Base button hover must use low-specificity :where(button...) excluding active states so it can never clobber active controls.
    expect(appCss).not.toMatch(/(?:^|\n)button:hover:not\(:disabled\)\s*\{/);
    expect(appCss).toMatch(
      /:where\(\s*button:not\(\[aria-pressed="true"\]\):not\(\[aria-selected="true"\]\):not\(\[aria-current="page"\]\):not\(\[aria-current="step"\]\)\s*\):hover:not\(:disabled\)\s*\{/,
    );

    // Active controls must explicitly preserve var(--color-on-accent) on var(--accent-hover) / var(--accent-pressed).
    expect(appCss).toMatch(/\.btn-primary:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--accent-hover\);[^}]*color:\s*var\(--color-on-accent\);/);
    expect(appCss).toMatch(/\.auth-tab\[aria-selected="true"\]:hover:not\(:disabled\)[\s\S]*?background:\s*var\(--accent-hover\);[\s\S]*?color:\s*var\(--color-on-accent\);/);
    expect(appCss).toMatch(/\.tab-btn\[aria-selected="true"\]:hover:not\(:disabled\)[\s\S]*?background:\s*var\(--accent-hover\);[\s\S]*?color:\s*var\(--color-on-accent\);/);
    expect(appCss).toMatch(/\.chip\[aria-pressed="true"\]:hover:not\(:disabled\)[\s\S]*?background:\s*var\(--accent-hover\);[\s\S]*?color:\s*var\(--color-on-accent\);/);

    // Sort header button hover must preserve var(--text-primary) (never low-contrast var(--accent) on sidebar).
    expect(appCss).toMatch(
      /\.grid-header-sort-btn:hover:not\(:disabled\)\s*\{[^}]*color:\s*var\(--text-primary\);[^}]*text-decoration:\s*underline;/,
    );
    expect(appCss).not.toMatch(
      /\.grid-header-sort-btn:hover:not\(:disabled\)\s*\{[^}]*color:\s*var\(--accent\)/,
    );

    // Danger button hover must blend stale border over stale bg (never card surface) to keep >= 4.5:1 in all themes.
    expect(appCss).toMatch(
      /\.btn-danger:hover:not\(:disabled\)\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--status-stale-border\)\s*18%,\s*var\(--status-stale-bg\)\);/,
    );

    // Disabled primary button must use solid accessible tokens instead of low-contrast opacity: 0.45.
    expect(appCss).toMatch(/\.btn-primary:disabled\s*\{[^}]*background:\s*var\(--surface-disabled\);[^}]*color:\s*var\(--text-disabled\);/);
    expect(appCss).not.toMatch(/button:disabled\s*\{[^}]*opacity:\s*0\.45/);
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

    await user.click(await screen.findByRole("button", { name: "Settings" }));
    const themeSelect = await screen.findByRole("combobox", { name: "Theme" });
    const options = Array.from((themeSelect as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual([...THEME_IDS]);

    for (const themeId of THEME_IDS) {
      await user.selectOptions(themeSelect, themeId);
      expect(document.documentElement.dataset.theme).toBe(themeId);
    }

    // Toggle High Contrast, Reduced Motion, and Density in Appearance.
    await user.click(screen.getByLabelText(/High contrast/i));
    await user.click(screen.getByLabelText(/Reduced motion/i));
    await user.selectOptions(screen.getByRole("combobox", { name: "Row density" }), "compact");

    expect(document.documentElement.dataset.contrast).toBe("high");
    expect(document.documentElement.dataset.motion).toBe("reduced");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(backend.getSettings().theme).toBe("vibes");
    expect(backend.getSettings().high_contrast).toBe(true);
    expect(backend.getSettings().reduced_motion).toBe(true);
    expect(backend.getSettings().density).toBe("compact");
  });
});

describe("Branding, zero em-dashes, and Browse folder picker polish", () => {
  it("contains ZERO U+2014 em-dashes in locales/, ui/index.html, and ui/src/ and ZERO spaced brand names in locales/ or ui/index.html", () => {
    const repoRoot = path.resolve(__dirname, "../../..");
    const localeFiles = collectFilesRecursive(path.join(repoRoot, "locales"), [".ftl"]);
    expect(localeFiles.length).toBeGreaterThanOrEqual(2);

    const indexHtmlPath = path.join(repoRoot, "ui/index.html");
    const uiSrcFiles = collectFilesRecursive(path.join(repoRoot, "ui/src"), [
      ".ts",
      ".tsx",
      ".css",
    ]);
    const spacedBrand = ["Cai", "Shen"].join(" ");

    for (const filePath of [...localeFiles, indexHtmlPath, ...uiSrcFiles]) {
      const content = readFileSync(filePath, "utf-8");
      expect(content.includes("\u2014"), `${filePath} must not contain U+2014 em-dash`).toBe(false);
    }

    for (const filePath of [...localeFiles, indexHtmlPath, ...uiSrcFiles]) {
      const content = readFileSync(filePath, "utf-8");
      expect(content.includes(spacedBrand), `${filePath} must use 'CaiShen' without a space`).toBe(
        false,
      );
    }
  });

  it("supports Browse... folder picker on Unlock book, Create new book, and Backup while keeping paths 100% editable", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      pickDirectoryResult: (mode) => {
        if (mode === "open") return "/home/user/Books/existing.caishen";
        if (mode === "create") return "/home/user/Documents";
        return "/mnt/backups/caishen-2026";
      },
    });

    render(<App client={backend.client} />);

    // 1. Unlock book: Browse populates path and remains editable
    const unlockBrowse = await screen.findByTestId("unlock-browse-btn");
    const unlockInput = screen.getByTestId("unlock-path-input") as HTMLInputElement;
    await user.click(unlockBrowse);

    await waitFor(() => {
      expect(unlockInput.value).toBe("/home/user/Books/existing.caishen");
    });
    expect(
      backend.calls.some(
        (c) => c.command === "pick_book_directory" && c.args?.mode === "open",
      ),
    ).toBe(true);

    // Cancel returns null and preserves the current value
    backend.setPickDirectoryResult(null);
    await user.click(unlockBrowse);
    expect(unlockInput.value).toBe("/home/user/Books/existing.caishen");

    // Still 100% editable by typing
    await user.type(unlockInput, "-v2");
    expect(unlockInput.value).toBe("/home/user/Books/existing.caishen-v2");

    // 2. Create new book: Browse picks parent directory and auto-appends /CaiShen subfolder, remaining editable
    backend.setPickDirectoryResult((mode) =>
      mode === "create" ? "/home/user/Documents" : "/mnt/backups/caishen-2026",
    );
    await user.click(screen.getByRole("tab", { name: "Create new book" }));
    const createBrowse = screen.getByTestId("create-browse-btn");
    const createInput = screen.getByTestId("create-path-input") as HTMLInputElement;
    await user.click(createBrowse);

    await waitFor(() => {
      expect(createInput.value).toBe("/home/user/Documents/CaiShen");
    });
    expect(
      backend.calls.some(
        (c) => c.command === "pick_book_directory" && c.args?.mode === "create",
      ),
    ).toBe(true);

    await user.type(createInput, "-household");
    expect(createInput.value).toBe("/home/user/Documents/CaiShen-household");

    // Create book opens Setup Wizard -> add required first person, skip remaining to Budget
    await user.type(screen.getByLabelText("Passphrase"), "qa-verify-passphrase-1234");
    await user.type(screen.getByLabelText("Confirm passphrase"), "qa-verify-passphrase-1234");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Create encrypted book" }));

    await screen.findByTestId("setup-wizard");
    await user.type(screen.getByLabelText("Legal name"), "Alice Ledger");
    await user.type(screen.getByLabelText("Preferred name"), "Alice");
    await user.click(screen.getByTestId("wizard-add-person-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("wizard-next-btn")).toBeEnabled();
    });
    await user.click(screen.getByTestId("wizard-next-btn"));
    await user.click(await screen.findByTestId("wizard-skip-all-btn"));

    await screen.findByRole("heading", { name: "Budget" });
    // Unlocked topbar also renders the unified header utility cluster
    expect(screen.getByTestId("header-utility-cluster")).toBeInTheDocument();

    // 3. Encrypted Backup destination Browse... button inside Settings populates & stays editable
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-backup-export"));
    const backupForm = await screen.findByTestId("bk-backup-form");
    const bkBrowse = within(backupForm).getByTestId("bk-dest-browse-btn");
    const bkInput = within(backupForm).getByTestId("bk-dest-path-input") as HTMLInputElement;

    await user.click(bkBrowse);
    await waitFor(() => {
      expect(bkInput.value).toBe("/mnt/backups/caishen-2026");
    });
    expect(
      backend.calls.some(
        (c) => c.command === "pick_book_directory" && c.args?.mode === "backup",
      ),
    ).toBe(true);

    await user.type(bkInput, "/november");
    expect(bkInput.value).toBe("/mnt/backups/caishen-2026/november");
    expect(within(backupForm).getByTestId("bk-run-backup-btn")).toBeEnabled();
  });
});

describe("Day-one Fluent i18n, live en/th switching, and exact BigInt formatting", () => {
  it("switches live between English and Thai and updates <html lang dir>", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    expect(await screen.findByText("CaiShen")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");

    // Language selector is removed from the top-right utility bar and lives in Settings -> Language
    expect(screen.queryByLabelText("Language")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-language"));
    const langSelect = within(await screen.findByTestId("settings-panel-language")).getByLabelText(
      "Language",
    );
    await user.selectOptions(langSelect, "th");

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("th");
    });
    expect(document.documentElement.dir).toBe("ltr");

    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByText("ไฉ่ซิงเอี๊ย (CaiShen)")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "สร้างสมุดบัญชีใหม่" })).toBeInTheDocument();

    // Switch back to English live via Settings -> Language
    const settingsBtnTh = screen.getByTestId("topbar-settings-btn");
    expect(settingsBtnTh).toHaveAccessibleName("ตั้งค่า");
    await user.click(settingsBtnTh);
    await user.click(await screen.findByTestId("settings-blade-language"));
    await user.selectOptions(
      within(await screen.findByTestId("settings-panel-language")).getByLabelText("ภาษา"),
      "en",
    );
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("en");
    });
    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByRole("tab", { name: "Create new book" })).toBeInTheDocument();
  });

  it("formats exact BigInt minor units above MAX_SAFE_INTEGER without float rounding", () => {
    expect(minorUnitsToDecimalString("100000", 2)).toBe("1000.00");
    expect(minorUnitsToDecimalString("-5", 2)).toBe("-0.05");
    expect(minorUnitsToDecimalString("900719925474099312", 2)).toBe("9007199254740993.12");

    const formatted = formatMoneyExact("900719925474099312", "USD", 2, "en");
    expect(formatted).toContain("9,007,199,254,740,993.12");

    expect(formatMoneyExact(null, "USD", 2, "en")).toBe("-");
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
