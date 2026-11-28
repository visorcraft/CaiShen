// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { AboutPages, FALLBACK_ABOUT_INFO } from "@/components/AboutPages";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend } from "./mockTransport";

describe("AboutPages Highlights & Essential Keyboard Shortcuts Summary", () => {
  it("renders about-highlights-card and about-shortcuts-summary with all key shortcuts", () => {
    const backend = createMockBackend({ unlocked: true });

    render(
      <I18nProvider>
        <AboutPages
          client={backend.client}
          info={FALLBACK_ABOUT_INFO}
          subView="about"
          onChangeSubView={vi.fn()}
          unlocked={true}
          bookMode="embedded"
        />
      </I18nProvider>,
    );

    const highlightsCard = screen.getByTestId("about-highlights-card");
    expect(highlightsCard).toBeInTheDocument();
    expect(within(highlightsCard).getByText("Highlights & Power-User Tips")).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Boxes & Spreadsheet views/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Argon2id \+ AES-256-GCM/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Net Worth delta KPIs/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/13 WCAG 2\.1 AA Grexa themes/i)).toBeInTheDocument();

    const shortcutsCard = screen.getByTestId("about-shortcuts-summary");
    expect(shortcutsCard).toBeInTheDocument();
    expect(within(shortcutsCard).getByText("Essential Keyboard Shortcuts")).toBeInTheDocument();

    const expectedShortcuts = [
      "Ctrl+J",
      "?",
      "Ctrl+Shift+M",
      "Ctrl+B",
      "Alt+1..9",
      "Ctrl+Z",
      "Ctrl+Shift+L",
    ];
    for (const shortcut of expectedShortcuts) {
      expect(within(shortcutsCard).getByText(shortcut)).toBeInTheDocument();
    }

    // Button is hidden when onOpenShortcuts is not provided
    expect(screen.queryByTestId("about-open-shortcuts-btn")).not.toBeInTheDocument();
  });

  it("renders about-open-shortcuts-btn and invokes onOpenShortcuts when clicked", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });
    const onOpenShortcuts = vi.fn();

    render(
      <I18nProvider>
        <AboutPages
          client={backend.client}
          info={FALLBACK_ABOUT_INFO}
          subView="about"
          onChangeSubView={vi.fn()}
          unlocked={true}
          bookMode="embedded"
          onOpenShortcuts={onOpenShortcuts}
        />
      </I18nProvider>,
    );

    const openBtn = screen.getByTestId("about-open-shortcuts-btn");
    expect(openBtn).toHaveTextContent("View all keyboard shortcuts");
    await user.click(openBtn);
    expect(onOpenShortcuts).toHaveBeenCalledTimes(1);
  });

  it("preserves version, license tabs, credits, and opens ShortcutsModal from Settings -> About", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-about"));

    const aboutPage = await screen.findByTestId("about-page");
    expect(within(aboutPage).getByTestId("about-version")).toHaveTextContent("v1.0.0");
    expect(within(aboutPage).getByTestId("about-license")).toHaveTextContent("GPL-3.0-only");
    expect(within(aboutPage).getByTestId("about-schema-version")).toHaveTextContent("Schema v18");
    expect(within(aboutPage).getByTestId("about-highlights-card")).toBeInTheDocument();
    expect(within(aboutPage).getByTestId("about-shortcuts-summary")).toBeInTheDocument();

    // Clicking "View all keyboard shortcuts" opens ShortcutsModal cleanly
    await user.click(within(aboutPage).getByTestId("about-open-shortcuts-btn"));
    const modal = await screen.findByTestId("shortcuts-modal");
    expect(modal).toBeInTheDocument();
    await user.click(within(modal).getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();

    // Licenses and Credits sub-views remain intact
    await user.click(within(aboutPage).getByTestId("about-open-licenses-btn"));
    expect(await screen.findByTestId("licenses-page")).toBeInTheDocument();
    await user.click(screen.getByTestId("licenses-back-btn"));

    await user.click(await screen.findByTestId("about-open-credits-btn"));
    expect(await screen.findByTestId("credits-page")).toBeInTheDocument();
  });
});
