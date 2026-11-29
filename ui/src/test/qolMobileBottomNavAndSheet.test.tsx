// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  MOBILE_PRIMARY_SCREEN_SET,
  MobileBottomNav,
  type MobileNavSection,
} from "@/components/MobileBottomNav";
import {
  NAV_GROUP_ORDER,
  SCREEN_NAV_SPECS,
  buildNavItems,
  type NavGroupId,
  type NavItem,
} from "@/hooks/appNav";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

function buildTestNavSections(overrides?: Partial<Parameters<typeof buildNavItems>[0]>): MobileNavSection[] {
  const items = buildNavItems({
    reviewCount: 3,
    agendaCount: 4,
    registerCount: 12,
    netWorthCount: 2,
    creditCardsCount: 5,
    bankAccountsCount: 4,
    investmentsCount: 3,
    retirementCount: 2,
    educationCount: 1,
    benefitsCount: 2,
    assetsPropertyCount: 3,
    insuranceCount: 2,
    budgetCount: 6,
    contributionsCount: 2,
    taxCount: 1,
    loyaltyCount: 3,
    identityCount: 4,
    ...overrides,
  });
  const grouped: Record<NavGroupId, NavItem[]> = {
    overview: [],
    accounts: [],
    wealth: [],
    planning: [],
  };
  for (const item of items) {
    grouped[item.group].push(item);
  }
  return NAV_GROUP_ORDER.map((id) => ({ id, items: grouped[id] }));
}

describe("Mobile bottom navigation bar & More screens touch sheet", () => {
  it("renders primary tabs with live badge counts, overdue urgency, and active-overflow indicator on More", () => {
    const onNavigate = vi.fn();
    const sections = buildTestNavSections();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <MobileBottomNav
          activeScreen="needs-review"
          navSections={sections}
          overdueAgendaCount={2}
          lockEpoch={0}
          onNavigate={onNavigate}
        />
      </I18nProvider>,
    );

    const nav = screen.getByTestId("mobile-bottom-nav");
    expect(within(nav).getByTestId("mobile-nav-tab-needs-review")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByTestId("mobile-nav-badge-needs-review")).toHaveTextContent("3");
    expect(within(nav).getByTestId("mobile-nav-badge-register")).toHaveTextContent("12");
    const agendaBadge = within(nav).getByTestId("mobile-nav-badge-agenda");
    expect(agendaBadge).toHaveTextContent("4");
    expect(agendaBadge).toHaveAttribute("data-urgent", "true");

    const moreBtn = within(nav).getByTestId("mobile-nav-more-btn");
    expect(moreBtn).toHaveAttribute("data-active-overflow", "false");
    expect(screen.queryByTestId("mobile-nav-more-active-dot")).not.toBeInTheDocument();

    // Switch activeScreen to an overflow screen ("credit-cards") -> More highlights as active with dot
    rerender(
      <I18nProvider initialLocale="en">
        <MobileBottomNav
          activeScreen="credit-cards"
          navSections={sections}
          overdueAgendaCount={2}
          lockEpoch={0}
          onNavigate={onNavigate}
        />
      </I18nProvider>,
    );

    const updatedMoreBtn = screen.getByTestId("mobile-nav-more-btn");
    expect(updatedMoreBtn).toHaveAttribute("data-active-overflow", "true");
    expect(updatedMoreBtn.className).toContain("mobile-bottom-nav-tab--active");
    expect(screen.getByTestId("mobile-nav-more-active-dot")).toBeInTheDocument();
  });

  it("opens grouped More screens sheet with all overflow screens, navigates on tap, and closes on Escape, backdrop click, or lockEpoch change", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const sections = buildTestNavSections();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <MobileBottomNav
          activeScreen="tax"
          navSections={sections}
          lockEpoch={1}
          onNavigate={onNavigate}
        />
      </I18nProvider>,
    );

    const moreBtn = screen.getByTestId("mobile-nav-more-btn");
    await user.click(moreBtn);

    const sheet = screen.getByTestId("mobile-more-sheet");
    expect(sheet).toHaveAttribute("role", "dialog");
    expect(sheet).toHaveAttribute("aria-modal", "true");

    // Grouped sections for overflow screens (Accounts, Wealth & Protection, Planning & Records)
    expect(within(sheet).getByTestId("mobile-more-section-accounts")).toBeInTheDocument();
    expect(within(sheet).getByTestId("mobile-more-section-wealth")).toBeInTheDocument();
    expect(within(sheet).getByTestId("mobile-more-section-planning")).toBeInTheDocument();

    // Every non-primary screen from SCREEN_NAV_SPECS is present in the sheet with its count
    const overflowSpecs = SCREEN_NAV_SPECS.filter((s) => !MOBILE_PRIMARY_SCREEN_SET.has(s.id));
    expect(overflowSpecs.length).toBe(13);
    for (const spec of overflowSpecs) {
      expect(within(sheet).getByTestId(`mobile-more-item-${spec.id}`)).toBeInTheDocument();
      expect(within(sheet).getByTestId(`mobile-more-count-${spec.id}`)).toBeInTheDocument();
    }

    // Active overflow screen has aria-current="page"
    expect(within(sheet).getByTestId("mobile-more-item-tax")).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Escape closes the sheet
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();

    // Re-open and close via backdrop click
    await user.click(moreBtn);
    expect(screen.getByTestId("mobile-more-sheet")).toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-more-backdrop"));
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();

    // Re-open and select an overflow screen -> navigates and closes sheet
    await user.click(moreBtn);
    await user.click(screen.getByTestId("mobile-more-item-investments"));
    expect(onNavigate).toHaveBeenCalledWith("investments");
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();

    // Re-open and advance lockEpoch -> sheet dismisses synchronously
    await user.click(moreBtn);
    expect(screen.getByTestId("mobile-more-sheet")).toBeInTheDocument();
    rerender(
      <I18nProvider initialLocale="en">
        <MobileBottomNav
          activeScreen="tax"
          navSections={sections}
          lockEpoch={2}
          onNavigate={onNavigate}
        />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
  });

  it("traps Tab inside the More sheet and restores focus on Escape, Close, and backdrop", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const sections = buildTestNavSections();

    render(
      <I18nProvider initialLocale="en">
        <MobileBottomNav
          activeScreen="tax"
          navSections={sections}
          lockEpoch={1}
          onNavigate={onNavigate}
        />
      </I18nProvider>,
    );

    const moreBtn = screen.getByTestId("mobile-nav-more-btn");
    moreBtn.focus();
    await user.click(moreBtn);

    const sheet = screen.getByTestId("mobile-more-sheet");
    expect(sheet).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(screen.getByTestId("mobile-more-item-tax"));

    const focusables = within(sheet).getAllByRole("button");
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    expect(first).toBe(screen.getByTestId("mobile-more-sheet-close"));

    last.focus();
    await user.tab();
    expect(document.activeElement).toBe(first);

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);

    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(moreBtn);

    await user.click(moreBtn);
    await user.click(screen.getByTestId("mobile-more-sheet-close"));
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(moreBtn);

    await user.click(moreBtn);
    await user.click(screen.getByTestId("mobile-more-backdrop"));
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(moreBtn);

    await user.click(moreBtn);
    await user.click(screen.getByTestId("mobile-more-item-investments"));
    expect(onNavigate).toHaveBeenCalledWith("investments");
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
  });

  it("integrates with App in mobile mode and dismisses the More sheet synchronously on lock", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      isMobile: true,
      mode: "hosted",
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-mobile-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "45000",
          converted_balance_minor: "45000",
          staleness: "stale",
          last_checked: "2026-10-01",
        }),
      ],
    });

    render(<App client={backend.client} />);

    const bottomNav = await screen.findByTestId("mobile-bottom-nav");
    await waitFor(() => {
      expect(within(bottomNav).getByTestId("mobile-nav-badge-register")).toHaveTextContent("1");
    });

    // Open More sheet and jump to Credit cards
    await user.click(within(bottomNav).getByTestId("mobile-nav-more-btn"));
    expect(screen.getByTestId("mobile-more-sheet")).toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-more-item-credit-cards"));
    await screen.findByRole("heading", { name: /Credit cards/i });
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
    expect(screen.getByTestId("mobile-nav-more-btn")).toHaveAttribute(
      "data-active-overflow",
      "true",
    );

    // Open More sheet again, then trigger mobile background lock -> sheet dismisses immediately
    await user.click(screen.getByTestId("mobile-nav-more-btn"));
    expect(screen.getByTestId("mobile-more-sheet")).toBeInTheDocument();
    fireEvent(window, new Event("pagehide"));

    const curtain = await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
    expect(curtain.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(screen.queryByTestId("mobile-nav-more-btn"));
  });

  it("enforces CSS z-index < 1000, >= 44px touch targets, and safe-area-inset-bottom padding in app.css", () => {
    const appCss = fs.readFileSync(
      path.resolve(__dirname, "../styles/app.css"),
      "utf-8",
    );

    const navZ = appCss.match(/\.mobile-bottom-nav\s*\{[^}]*z-index:\s*(\d+)/);
    const sheetZ = appCss.match(/\.mobile-more-backdrop\s*\{[^}]*z-index:\s*(\d+)/);
    expect(navZ).not.toBeNull();
    expect(sheetZ).not.toBeNull();
    expect(Number(navZ![1])).toBeLessThan(900);
    expect(Number(sheetZ![1])).toBeLessThan(900);
    expect(Number(sheetZ![1])).toBeLessThan(1000);

    expect(appCss).toMatch(/\.mobile-bottom-nav\s*\{[^}]*env\(safe-area-inset-bottom\)/);
    expect(appCss).toMatch(/\.mobile-more-sheet\s*\{[^}]*env\(safe-area-inset-bottom\)/);
    expect(appCss).toMatch(/\.mobile-bottom-nav-tab\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.mobile-more-item\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.mobile-more-close-btn\s*\{[^}]*min-height:\s*44px/);
  });
});
