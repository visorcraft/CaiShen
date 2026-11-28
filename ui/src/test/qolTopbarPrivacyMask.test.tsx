// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Global Topbar Privacy Mask Toggle", () => {
  it("toggles mask_amounts via topbar button and Ctrl+Shift+M, updates amount-masked on balances, ignores plain M in inputs, and persists via save_device_settings", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "QA Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "123456",
          staleness: "stale",
        }),
      ],
    });

    const { container } = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    await screen.findByText("QA Checking");

    const toggleBtn = screen.getByTestId("topbar-mask-amounts-btn");
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    expect(toggleBtn).toHaveAttribute("aria-label", "Hide amounts (Ctrl+Shift+M)");
    expect(toggleBtn).toHaveAttribute("title", "Hide amounts (Ctrl+Shift+M)");
    expect(toggleBtn).not.toHaveClass("utility-icon-btn--active");
    expect(container.querySelectorAll(".amount-masked").length).toBe(0);

    // 1. Clicking topbar button masks amounts and persists save_device_settings.
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
      expect(toggleBtn).toHaveAttribute("aria-label", "Show amounts (Ctrl+Shift+M)");
      expect(toggleBtn).toHaveAttribute("title", "Show amounts (Ctrl+Shift+M)");
      expect(toggleBtn).toHaveClass("utility-icon-btn--active");
      expect(document.documentElement.dataset.maskAmounts).toBe("true");
      expect(container.querySelectorAll(".amount-masked").length).toBeGreaterThan(0);
    });

    const saveCallsAfterEnable = backend.calls.filter(
      (call) => call.command === "save_device_settings",
    );
    expect(saveCallsAfterEnable.length).toBeGreaterThan(0);
    const lastEnableArgs = saveCallsAfterEnable[saveCallsAfterEnable.length - 1]
      ?.args as { settings?: { mask_amounts?: boolean } } | undefined;
    expect(lastEnableArgs?.settings?.mask_amounts).toBe(true);

    // 2. Typing plain 'm' or 'M' in an input must NOT toggle privacy masking.
    const searchInput = screen.getByRole("textbox", { name: /Search book/i });
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "m" });
    fireEvent.keyDown(searchInput, { key: "M", shiftKey: true });
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    searchInput.blur();

    // 3. Pressing Ctrl+Shift+M toggles masking back off and persists.
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });

    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
      expect(toggleBtn).toHaveAttribute("aria-label", "Hide amounts (Ctrl+Shift+M)");
      expect(toggleBtn).not.toHaveClass("utility-icon-btn--active");
      expect(document.documentElement.dataset.maskAmounts).toBe("false");
      expect(container.querySelectorAll(".amount-masked").length).toBe(0);
    });

    const saveCallsAfterDisable = backend.calls.filter(
      (call) => call.command === "save_device_settings",
    );
    const lastDisableArgs = saveCallsAfterDisable[saveCallsAfterDisable.length - 1]
      ?.args as { settings?: { mask_amounts?: boolean } } | undefined;
    expect(lastDisableArgs?.settings?.mask_amounts).toBe(false);

    // 4. Cmd+Shift+M also toggles masking on.
    fireEvent.keyDown(window, { key: "M", metaKey: true, shiftKey: true });
    await waitFor(() => {
      expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
      expect(container.querySelectorAll(".amount-masked").length).toBeGreaterThan(0);
    });
  });

  it("toggles privacy mask from the page right-click context menu and hides the topbar toggle while locked", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "QA Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          staleness: "stale",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Toggle on via page right-click context menu.
    fireEvent.contextMenu(document.body, { clientX: 120, clientY: 120 });
    const menu = await screen.findByRole("menu");
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Hide amounts (privacy mode)" }),
    );

    await waitFor(() => {
      expect(screen.getByTestId("topbar-mask-amounts-btn")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    // Lock the book via Ctrl+Shift+L: topbar privacy mask button is not rendered while locked.
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
      expect(screen.queryByTestId("topbar-mask-amounts-btn")).not.toBeInTheDocument();
    });
  });
});
