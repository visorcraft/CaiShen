// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { TabBar, type TabOption } from "@/components/TabBar";
import { createMockBackend, makeQaRow } from "./mockTransport";

type DemoTabId = "first" | "second" | "third" | "fourth";

function ControlledTabBarHarness({
  tabs,
  initialTab = "first",
  onSelectSpy,
}: {
  tabs: readonly TabOption<DemoTabId>[];
  initialTab?: DemoTabId;
  onSelectSpy?: (tab: DemoTabId) => void;
}) {
  const [active, setActive] = useState<DemoTabId>(initialTab);
  return (
    <TabBar
      ariaLabel="Demo tabs"
      tabs={tabs}
      activeTab={active}
      onSelect={(next) => {
        setActive(next);
        onSelectSpy?.(next);
      }}
    />
  );
}

describe("TabBar WAI-ARIA keyboard navigation and active indicator polish", () => {
  it("enforces roving tabIndex and aria-selected across active and inactive tabs", () => {
    const tabs: readonly TabOption<DemoTabId>[] = [
      { id: "first", label: "First", count: 3, testId: "demo-tab-first" },
      { id: "second", label: "Second", count: 1, testId: "demo-tab-second" },
      { id: "third", label: "Third", testId: "demo-tab-third" },
    ];
    render(<ControlledTabBarHarness tabs={tabs} initialTab="second" />);

    const first = screen.getByTestId("demo-tab-first");
    const second = screen.getByTestId("demo-tab-second");
    const third = screen.getByTestId("demo-tab-third");

    expect(first).toHaveAttribute("aria-selected", "false");
    expect(first).toHaveAttribute("tabindex", "-1");
    expect(first).toHaveTextContent("First (3)");

    expect(second).toHaveAttribute("aria-selected", "true");
    expect(second).toHaveAttribute("tabindex", "0");
    expect(second).toHaveTextContent("Second (1)");

    expect(third).toHaveAttribute("aria-selected", "false");
    expect(third).toHaveAttribute("tabindex", "-1");
  });

  it("navigates with ArrowRight, ArrowLeft, Home, and End with wrap-around and focus management", () => {
    const onSelectSpy = vi.fn();
    const tabs: readonly TabOption<DemoTabId>[] = [
      { id: "first", label: "First", testId: "demo-tab-first" },
      { id: "second", label: "Second", testId: "demo-tab-second" },
      { id: "third", label: "Third", testId: "demo-tab-third" },
    ];
    render(<ControlledTabBarHarness tabs={tabs} onSelectSpy={onSelectSpy} />);

    const first = screen.getByTestId("demo-tab-first");
    const second = screen.getByTestId("demo-tab-second");
    const third = screen.getByTestId("demo-tab-third");

    first.focus();
    expect(document.activeElement).toBe(first);

    // ArrowRight: first -> second -> third -> wraps to first
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(second).toHaveAttribute("tabindex", "0");
    expect(first).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(second);

    fireEvent.keyDown(second, { key: "ArrowRight" });
    expect(third).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(third);

    fireEvent.keyDown(third, { key: "ArrowRight" });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(first);

    // ArrowLeft: first -> wraps to third -> second
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(third).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(third);

    fireEvent.keyDown(third, { key: "ArrowLeft" });
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(second);

    // Home -> first; End -> third
    fireEvent.keyDown(second, { key: "Home" });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: "End" });
    expect(third).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(third);

    expect(onSelectSpy.mock.calls.map((c) => c[0])).toEqual([
      "second",
      "third",
      "first",
      "third",
      "second",
      "first",
      "third",
    ]);
  });

  it("skips disabled tabs cleanly during ArrowRight, ArrowLeft, Home, and End traversal", () => {
    const onSelectSpy = vi.fn();
    const tabs: readonly TabOption<DemoTabId>[] = [
      { id: "first", label: "First", disabled: true, testId: "demo-tab-first" },
      { id: "second", label: "Second", testId: "demo-tab-second" },
      { id: "third", label: "Third", disabled: true, testId: "demo-tab-third" },
      { id: "fourth", label: "Fourth", testId: "demo-tab-fourth" },
    ];
    render(
      <ControlledTabBarHarness
        tabs={tabs}
        initialTab="second"
        onSelectSpy={onSelectSpy}
      />,
    );

    const first = screen.getByTestId("demo-tab-first");
    const second = screen.getByTestId("demo-tab-second");
    const third = screen.getByTestId("demo-tab-third");
    const fourth = screen.getByTestId("demo-tab-fourth");

    expect(first).toBeDisabled();
    expect(first).toHaveAttribute("tabindex", "-1");
    expect(third).toBeDisabled();
    expect(third).toHaveAttribute("tabindex", "-1");

    second.focus();
    // ArrowRight skips disabled third -> lands on fourth
    fireEvent.keyDown(second, { key: "ArrowRight" });
    expect(fourth).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(fourth);

    // ArrowRight wraps past disabled first -> lands on second
    fireEvent.keyDown(fourth, { key: "ArrowRight" });
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(second);

    // ArrowLeft wraps past disabled first -> lands on fourth
    fireEvent.keyDown(second, { key: "ArrowLeft" });
    expect(fourth).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(fourth);

    // Home jumps to first enabled (second); End jumps to last enabled (fourth)
    fireEvent.keyDown(fourth, { key: "Home" });
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(second);

    fireEvent.keyDown(second, { key: "End" });
    expect(fourth).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(fourth);

    expect(onSelectSpy.mock.calls.map((c) => c[0])).toEqual([
      "fourth",
      "second",
      "fourth",
      "second",
      "fourth",
    ]);
  });

  it("supports end-to-end keyboard tab switching on InvestmentsQuotesScreen", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 10,
          name: "qa-verify-brokerage",
          kind: "brokerage",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "150000",
          converted_balance_minor: "150000",
          staleness: "fresh",
          last_checked: "2026-11-26",
        }),
      ],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Investments/i }));

    const accountsTab = await screen.findByTestId("inv-tab-accounts");
    const quotesTab = screen.getByTestId("inv-tab-quotes");

    expect(accountsTab).toHaveAttribute("aria-selected", "true");
    expect(accountsTab).toHaveAttribute("tabindex", "0");
    expect(quotesTab).toHaveAttribute("aria-selected", "false");
    expect(quotesTab).toHaveAttribute("tabindex", "-1");

    accountsTab.focus();
    fireEvent.keyDown(accountsTab, { key: "ArrowRight" });
    expect(quotesTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(quotesTab);
    expect(screen.getByLabelText("Unit / currency code")).toBeInTheDocument();

    fireEvent.keyDown(quotesTab, { key: "Home" });
    expect(accountsTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(accountsTab);
    expect(screen.getByTestId("inv-row-10")).toBeInTheDocument();
  });

  it("includes bottom accent indicator, focus-visible ring, high-contrast, forced-colors, and reduced-motion styles in app.css", () => {
    const appCss = readFileSync(
      path.resolve(__dirname, "../styles/app.css"),
      "utf-8",
    );

    expect(appCss).toMatch(/\.tab-btn\[aria-selected="true"\]::after/);
    expect(appCss).toMatch(/\.tab-btn:focus-visible\s*\{/);
    expect(appCss).toMatch(/:root\[data-contrast="high"\]\s+\.tab-btn\[aria-selected="true"\]/);
    expect(appCss).toMatch(/:root\[data-motion="reduced"\]\s+\.tab-btn/);
    expect(appCss).toMatch(/@media\s*\(forced-colors:\s*active\)[\s\S]*?\.tab-btn\[aria-selected="true"\]::after/);
  });
});
