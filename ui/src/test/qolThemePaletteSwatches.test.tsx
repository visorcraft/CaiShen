// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { GREXA_THEMES, THEME_IDS } from "@/themes/themes";
import { createMockBackend } from "./mockTransport";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function extractCssBlock(css: string, selectorRegex: RegExp): Record<string, string> {
  const match = selectorRegex.exec(css);
  if (!match?.[1]) {
    return {};
  }
  const tokens: Record<string, string> = {};
  const propRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = propRe.exec(match[1])) !== null) {
    tokens[propMatch[1]!] = propMatch[2]!.trim();
  }
  return tokens;
}

async function openAppearanceSettings(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { name: "Needs review" });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const settingsPage = await screen.findByTestId("settings-page");
  return within(settingsPage).getByTestId("settings-panel-appearance");
}

describe("Settings Appearance 4-Dot Live Palette Swatches", () => {
  it("keeps all 13 Grexa themes in exact Grexa order with valid 4-color palettes matching CSS tokens", () => {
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

    const tokensCss = readFileSync(
      path.resolve(__dirname, "../styles/tokens.css"),
      "utf-8",
    );
    const rootTokens = extractCssBlock(tokensCss, /:root\s*\{([^}]+)\}/);
    const systemLightTokens = extractCssBlock(
      tokensCss,
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\[data-theme="system"\]\s*\{([^}]+)\}/,
    );

    for (const theme of GREXA_THEMES) {
      expect(theme.palette).toHaveLength(4);
      for (const hex of theme.palette) {
        expect(hex).toMatch(HEX_COLOR_RE);
      }

      if (theme.id === "system") {
        expect(theme.palette[0]).toBe(systemLightTokens["--surface-0"]);
        expect(theme.palette[1]).toBe(rootTokens["--surface-0"]);
        expect(theme.palette[2]).toBe(rootTokens["--text-muted"]);
        expect(theme.palette[3]).toBe(rootTokens["--accent"]);
      } else {
        const escaped = theme.id.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
        const block = extractCssBlock(
          tokensCss,
          new RegExp(`:root\\[data-theme="${escaped}"\\]\\s*\\{([^}]+)\\}`),
        );
        expect(theme.palette).toEqual([
          block["--surface-0"],
          block["--surface-1"],
          block["--text-primary"],
          block["--accent"],
        ]);
      }
    }
  });

  it("renders 4-dot palette strips on all 13 theme cards and updates the active checkmark when switching themes", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const appearancePanel = await openAppearanceSettings(user);

    for (const theme of GREXA_THEMES) {
      const strip = within(appearancePanel).getByTestId(`theme-palette-${theme.id}`);
      expect(strip).toHaveAttribute("aria-hidden", "true");
      const dots = strip.querySelectorAll(".theme-palette-dot");
      expect(dots).toHaveLength(4);
    }

    // Default active theme in mock backend is "system"
    expect(within(appearancePanel).getByTestId("theme-active-check-system")).toBeInTheDocument();
    expect(within(appearancePanel).queryByTestId("theme-active-check-oled-black")).not.toBeInTheDocument();
    expect(within(appearancePanel).queryByTestId("theme-active-check-vibes")).not.toBeInTheDocument();

    // Click "OLED Black" card -> active check moves cleanly to oled-black
    const oledCard = appearancePanel.querySelector<HTMLButtonElement>(
      '[data-theme-choice="oled-black"]',
    );
    expect(oledCard).not.toBeNull();
    await user.click(oledCard!);

    expect(within(appearancePanel).getByTestId("theme-active-check-oled-black")).toBeInTheDocument();
    expect(within(appearancePanel).queryByTestId("theme-active-check-system")).not.toBeInTheDocument();
    expect(oledCard).toHaveAttribute("aria-pressed", "true");

    // Click "Vibes" card -> active check moves cleanly to vibes
    const vibesCard = appearancePanel.querySelector<HTMLButtonElement>(
      '[data-theme-choice="vibes"]',
    );
    expect(vibesCard).not.toBeNull();
    await user.click(vibesCard!);

    expect(within(appearancePanel).getByTestId("theme-active-check-vibes")).toBeInTheDocument();
    expect(within(appearancePanel).queryByTestId("theme-active-check-oled-black")).not.toBeInTheDocument();
    expect(vibesCard).toHaveAttribute("aria-pressed", "true");
  });
});
