// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { AboutModal } from "@/components/AboutModal";
import { AboutPages, ABOUT_ESSENTIAL_SHORTCUTS, FALLBACK_ABOUT_INFO } from "@/components/AboutPages";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend } from "./mockTransport";

const EXPECTED_SHORTCUTS = [
  "Ctrl+J",
  "Ctrl+K",
  "Ctrl+F",
  "Ctrl+B",
  "Ctrl+Shift+H",
  "Ctrl+Shift+Z",
  "Alt+1..9",
  "Alt+Up/Down",
  "Ctrl+Z",
  "Ctrl+Shift+M",
  "Ctrl+Shift+L",
  "? / Ctrl+/",
] as const;

describe("AboutPages & AboutModal Round 2 Highlights and Keyboard Reference", () => {
  it("renders about-highlights-card and about-shortcuts-summary with Round 2 highlights and synced shortcuts", () => {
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
    expect(within(highlightsCard).getByText(/Command Palette & Global Search/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/MRU history cleared on lock/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Boxes & Spreadsheet views/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Copy TSV/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Ctrl\+Home\/End/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Net Worth delta KPIs/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Bucket Breakdown/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Snapshot Comparison/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/strict-UTC countdowns/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Argon2id \+ AES-256-GCM/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/30s reveal auto-hide/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/Live ARIA Announcer/i)).toBeInTheDocument();
    expect(within(highlightsCard).getByText(/13 WCAG 2\.1 AA Grexa themes/i)).toBeInTheDocument();

    const shortcutsCard = screen.getByTestId("about-shortcuts-summary");
    expect(shortcutsCard).toBeInTheDocument();
    expect(within(shortcutsCard).getByText("Essential Keyboard Shortcuts")).toBeInTheDocument();

    for (const shortcut of EXPECTED_SHORTCUTS) {
      expect(within(shortcutsCard).getByText(shortcut)).toBeInTheDocument();
    }
    expect(within(shortcutsCard).getByText("Toggle page header & summary")).toBeInTheDocument();
    expect(within(shortcutsCard).getByText("Toggle full-sheet focus mode")).toBeInTheDocument();

    const sidebarIndex = ABOUT_ESSENTIAL_SHORTCUTS.findIndex((item) => item.id === "sidebar");
    expect(ABOUT_ESSENTIAL_SHORTCUTS[sidebarIndex + 1]).toEqual({
      id: "header",
      shortcut: "Ctrl+Shift+H",
      labelKey: "screen-header-toggle",
    });
    expect(ABOUT_ESSENTIAL_SHORTCUTS[sidebarIndex + 2]).toEqual({
      id: "full-sheet-focus",
      shortcut: "Ctrl+Shift+Z",
      labelKey: "full-sheet-focus-toggle",
    });

    // Button is hidden when onOpenShortcuts is not provided
    expect(screen.queryByTestId("about-open-shortcuts-btn")).not.toBeInTheDocument();
  });

  it("renders Round 2 highlights, synced shortcuts, and preserved version in AboutModal", async () => {
    const backend = createMockBackend({ unlocked: true });

    render(
      <I18nProvider initialLocale="en">
        <AboutModal open={true} client={backend.client} onClose={vi.fn()} />
      </I18nProvider>,
    );

    const modal = await screen.findByTestId("about-modal");
    expect(within(modal).getByTestId("about-version")).toHaveTextContent("1.10.0");
    expect(within(modal).getByTestId("about-license")).toHaveTextContent("GPL-3.0-only");

    const highlights = within(modal).getByTestId("about-modal-highlights");
    expect(within(highlights).getByText(/Command Palette & Global Search/i)).toBeInTheDocument();
    expect(within(highlights).getByText(/Spreadsheet Mastery & Export/i)).toBeInTheDocument();
    expect(
      within(highlights).getByText(/Financial Insights & Strict-UTC Countdowns/i),
    ).toBeInTheDocument();
    expect(
      within(highlights).getByText(/Security, Accessibility & Ergonomics/i),
    ).toBeInTheDocument();

    const shortcuts = within(modal).getByTestId("about-modal-shortcuts");
    for (const shortcut of EXPECTED_SHORTCUTS) {
      expect(within(shortcuts).getByText(shortcut)).toBeInTheDocument();
    }
    expect(within(shortcuts).getByText("Toggle page header & summary")).toBeInTheDocument();
    expect(within(shortcuts).getByText("Toggle full-sheet focus mode")).toBeInTheDocument();
  });

  it("renders Round 2 highlights and keyboard reference cleanly in Thai in both AboutPages and AboutModal", async () => {
    const backend = createMockBackend({ unlocked: true });

    const { unmount } = render(
      <I18nProvider initialLocale="th">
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

    const thHighlights = screen.getByTestId("about-highlights-card");
    expect(thHighlights.textContent).toMatch(/[\u0E00-\u0E7F]/);
    expect(within(thHighlights).getByText(/แผงคำสั่งด่วนและค้นหาทั้งระบบ/)).toBeInTheDocument();
    expect(within(thHighlights).getByText(/สเปรดชีตและการส่งออกขั้นสูง/)).toBeInTheDocument();
    expect(within(thHighlights).getByText(/ข้อมูลเชิงลึกทางการเงิน/)).toBeInTheDocument();
    expect(within(thHighlights).getByText(/ความปลอดภัย การเข้าถึง/)).toBeInTheDocument();

    const thShortcuts = screen.getByTestId("about-shortcuts-summary");
    expect(within(thShortcuts).getByText("ค้นหาทั้งสมุดบัญชี")).toBeInTheDocument();
    expect(within(thShortcuts).getByText("โฟกัสช่องกรองของหน้าจอปัจจุบัน")).toBeInTheDocument();
    expect(within(thShortcuts).getByText("บัญชีก่อนหน้า / ถัดไปในแถบรายละเอียด")).toBeInTheDocument();
    expect(within(thShortcuts).getByText("สลับส่วนหัวหน้าและสรุป")).toBeInTheDocument();
    expect(within(thShortcuts).getByText("สลับโหมดโฟกัสเต็มแผ่นงาน")).toBeInTheDocument();
    for (const shortcut of EXPECTED_SHORTCUTS) {
      expect(within(thShortcuts).getByText(shortcut)).toBeInTheDocument();
    }
    unmount();

    render(
      <I18nProvider initialLocale="th">
        <AboutModal open={true} client={backend.client} onClose={vi.fn()} />
      </I18nProvider>,
    );

    const modal = await screen.findByTestId("about-modal");
    const modalHighlights = within(modal).getByTestId("about-modal-highlights");
    expect(within(modalHighlights).getByText(/แผงคำสั่งด่วนและค้นหาทั้งระบบ/)).toBeInTheDocument();
    const modalShortcuts = within(modal).getByTestId("about-modal-shortcuts");
    expect(within(modalShortcuts).getByText("ค้นหาทั้งสมุดบัญชี")).toBeInTheDocument();
    expect(within(modalShortcuts).getByText("สลับส่วนหัวหน้าและสรุป")).toBeInTheDocument();
    expect(within(modalShortcuts).getByText("สลับโหมดโฟกัสเต็มแผ่นงาน")).toBeInTheDocument();
    for (const shortcut of EXPECTED_SHORTCUTS) {
      expect(within(modalShortcuts).getByText(shortcut)).toBeInTheDocument();
    }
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
    expect(within(aboutPage).getByTestId("about-version")).toHaveTextContent("v1.10.0");
    expect(within(aboutPage).getByTestId("about-license")).toHaveTextContent("GPL-3.0-only");
    expect(within(aboutPage).getByTestId("about-schema-version")).toHaveTextContent("Schema v20");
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
