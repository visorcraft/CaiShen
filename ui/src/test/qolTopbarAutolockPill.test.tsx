// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

describe("Auto-lock status in the unified book pill", () => {
  it("formats >= 60 minute timeouts cleanly as 1h and 1h 30m", async () => {
    const hourBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      idleMinutes: 60,
    });

    const { unmount } = render(<App client={hourBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const hourPill = screen.getByTestId("topbar-book-context");
    expect(hourPill).toHaveTextContent("1h");
    expect(hourPill).not.toHaveClass("topbar-book-pill--autolock-off");
    unmount();

    const ninetyMinBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      idleMinutes: 90,
    });

    render(<App client={ninetyMinBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const ninetyPill = screen.getByTestId("topbar-book-context");
    expect(ninetyPill).toHaveTextContent("1h 30m");
    expect(ninetyPill).not.toHaveClass("topbar-book-pill--autolock-off");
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

    const pill = screen.getByTestId("topbar-book-context");
    expect(pill).toHaveTextContent("Auto-lock: Off");
    expect(pill).toHaveClass("topbar-book-pill");
    expect(pill).toHaveClass("topbar-book-pill--autolock-off");
    expect(pill.getAttribute("title")).toContain("Never");
    expect(pill.getAttribute("title")).toContain("Ctrl+Shift+L");
  });
});
