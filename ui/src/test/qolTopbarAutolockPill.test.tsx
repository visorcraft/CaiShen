// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

describe("QoL Iteration 108: Topbar Auto-Lock Status Indicator Pill", () => {
  it("shows Auto-lock: 5m when idle_minutes is 5 and opens Settings -> Ledger & Security on click", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      idleMinutes: 5,
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const pill = screen.getByTestId("topbar-autolock-pill");
    expect(pill).toHaveTextContent("Auto-lock: 5m");
    expect(pill).toHaveClass("topbar-autolock-pill");
    expect(pill).not.toHaveClass("topbar-autolock-pill--off");
    expect(pill.getAttribute("title")).toContain("5 min");

    await user.click(pill);

    const ledgerPanel = await screen.findByTestId("settings-panel-ledger-security");
    expect(ledgerPanel).toBeInTheDocument();
    expect(within(ledgerPanel).getByTestId("settings-book-status-unlocked")).toBeInTheDocument();
  });

  it("formats >= 60 minute timeouts cleanly as 1h and 1h 30m", async () => {
    const hourBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      idleMinutes: 60,
    });

    const { unmount } = render(<App client={hourBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const hourPill = screen.getByTestId("topbar-autolock-pill");
    expect(hourPill).toHaveTextContent("Auto-lock: 1h");
    expect(hourPill).not.toHaveClass("topbar-autolock-pill--off");
    unmount();

    const ninetyMinBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      idleMinutes: 90,
    });

    render(<App client={ninetyMinBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const ninetyPill = screen.getByTestId("topbar-autolock-pill");
    expect(ninetyPill).toHaveTextContent("Auto-lock: 1h 30m");
    expect(ninetyPill).not.toHaveClass("topbar-autolock-pill--off");
    expect(ninetyPill.getAttribute("title")).toContain("90 min");
  });

  it("shows Auto-lock: Off with --off modifier when idle_minutes is 0 (never coerced to 5m)", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      idleMinutes: 0,
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const pill = screen.getByTestId("topbar-autolock-pill");
    expect(pill).toHaveTextContent("Auto-lock: Off");
    expect(pill).toHaveClass("topbar-autolock-pill");
    expect(pill).toHaveClass("topbar-autolock-pill--off");
    expect(pill.getAttribute("title")).toContain("Never");
    expect(pill.getAttribute("title")).toContain("Ctrl+Shift+L");
  });
});
