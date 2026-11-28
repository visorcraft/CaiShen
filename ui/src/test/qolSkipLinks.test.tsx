// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");

describe("WCAG 2.1 AA Keyboard Skip-Links (Wave 19)", () => {
  it("renders skip links as the first landmark in the unlocked shell and moves DOM focus cleanly", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [makeQaRow({ id: 10, name: "QA Checking", balance_minor: "500000" })],
    });

    const { container } = render(<App client={backend.client} />);

    await waitFor(() => {
      expect(screen.getByTestId("main-sidebar")).toBeInTheDocument();
    });

    // Skip links container must be the very first child of .app-shell.
    const appShell = container.querySelector(".app-shell");
    expect(appShell).not.toBeNull();
    const skipLinksNav = screen.getByTestId("skip-links");
    expect(appShell?.firstElementChild).toBe(skipLinksNav);
    expect(skipLinksNav.tagName).toBe("NAV");
    expect(skipLinksNav).toHaveAttribute("aria-label", "Skip links");

    const skipMain = screen.getByTestId("skip-link-main");
    const skipSearch = screen.getByTestId("skip-link-search");
    const skipNav = screen.getByTestId("skip-link-nav");

    expect(skipMain).toHaveAttribute("href", "#main-content");
    expect(skipSearch).toHaveAttribute("href", "#global-search-input");
    expect(skipNav).toHaveAttribute("href", "#primary-nav");

    // 1. Activate "Skip to main content" -> focuses <main id="main-content" tabIndex={-1}>
    const mainEl = document.getElementById("main-content");
    expect(mainEl).not.toBeNull();
    expect(mainEl?.tagName).toBe("MAIN");
    expect(mainEl).toHaveAttribute("tabindex", "-1");

    fireEvent.click(skipMain);
    expect(document.activeElement).toBe(mainEl);

    // 2. Activate "Skip to search" -> focuses #global-search-input
    const searchInput = document.getElementById("global-search-input");
    expect(searchInput).not.toBeNull();
    expect(searchInput?.tagName).toBe("INPUT");

    fireEvent.click(skipSearch);
    expect(document.activeElement).toBe(searchInput);

    // 3. Activate "Skip to navigation" -> focuses active .nav-item inside #primary-nav
    const primaryNav = document.getElementById("primary-nav");
    expect(primaryNav).not.toBeNull();
    expect(primaryNav?.tagName).toBe("NAV");

    fireEvent.click(skipNav);
    expect(primaryNav?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toHaveClass("nav-item");
    expect(document.activeElement).toHaveAttribute("aria-current", "page");
  });

  it("omits skip links on UnlockScreen and removes them immediately when locked behind LockCurtain", async () => {
    const lockedBackend = createMockBackend({
      unlocked: false,
      today: "2026-11-28",
    });

    const { unmount } = render(<App client={lockedBackend.client} />);

    await waitFor(() => {
      expect(screen.queryByTestId("main-sidebar")).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId("skip-links")).not.toBeInTheDocument();
    unmount();

    // Unlock then lock via Ctrl+Shift+L -> skip links must vanish behind LockCurtain.
    const unlockedBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [makeQaRow({ id: 11, name: "QA Savings", balance_minor: "250000" })],
    });

    render(<App client={unlockedBackend.client} />);

    await waitFor(() => {
      expect(screen.getByTestId("skip-links")).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("skip-links")).not.toBeInTheDocument();
  });

  it("enforces CSS z-index < 950, theme contrast tokens, reduced-motion, high-contrast, forced-colors, and print hide", () => {
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");

    // Extract .skip-links and .skip-link rules
    const skipLinksBlock = appCss.match(/\.skip-links\s*\{([^}]+)\}/);
    const skipLinkBlock = appCss.match(/\.skip-link\s*\{([^}]+)\}/);
    expect(skipLinksBlock, "Expected .skip-links rule in app.css").not.toBeNull();
    expect(skipLinkBlock, "Expected .skip-link rule in app.css").not.toBeNull();

    // z-index strictly below .context-menu (950) and .lock-curtain (1000)
    const linksZ = Number(skipLinksBlock?.[1]?.match(/z-index:\s*(\d+)/)?.[1]);
    const linkZ = Number(skipLinkBlock?.[1]?.match(/z-index:\s*(\d+)/)?.[1]);
    expect(linksZ).toBeGreaterThan(0);
    expect(linksZ).toBeLessThan(950);
    expect(linkZ).toBeGreaterThan(0);
    expect(linkZ).toBeLessThan(950);

    // High-contrast pill styling using defined accent tokens
    expect(skipLinkBlock?.[1]).toContain("background: var(--accent)");
    expect(skipLinkBlock?.[1]).toContain("color: var(--color-on-accent)");

    // Reduced-motion, high-contrast, and forced-colors overrides
    expect(appCss).toMatch(/:root\[data-motion="reduced"\]\s*\.skip-link\s*\{[^}]*transition:\s*none\s*!important;/);
    expect(appCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.skip-link\s*\{[^}]*transition:\s*none\s*!important;/);
    expect(appCss).toMatch(/:root\[data-contrast="high"\]\s*\.skip-link\s*\{[^}]*border-color:\s*var\(--text-primary\)/);
    expect(appCss).toMatch(/@media\s*\(forced-colors:\s*active\)\s*\{\s*\.skip-link\s*\{/);

    // Final @media print block hides .skip-links and .skip-link
    const lastPrintIdx = appCss.lastIndexOf("@media print");
    expect(lastPrintIdx).toBeGreaterThan(-1);
    const finalPrintBlock = appCss.slice(lastPrintIdx);
    expect(finalPrintBlock).toContain(".skip-links");
    expect(finalPrintBlock).toContain(".skip-link");
    expect(finalPrintBlock).toContain("display: none !important;");
  });
});
