// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "@/App";
import {
  LiveAnnouncerProvider,
  LiveAnnouncerRegion,
  announcePolite,
  clearAnnouncement,
  useLiveAnnouncer,
} from "@/components/LiveAnnouncer";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Live ARIA Announcer (Wave 19)", () => {
  afterEach(() => {
    act(() => {
      clearAnnouncement();
    });
  });

  it("announces polite messages, handles consecutive identical announcements, and clears cleanly", () => {
    render(<LiveAnnouncerRegion />);

    const region = screen.getByTestId("live-announcer");
    expect(region).toHaveClass("sr-only");
    expect(region).toHaveAttribute("role", "status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveAttribute("aria-atomic", "true");
    expect(region.textContent).toBe("");

    act(() => {
      announcePolite("Amounts masked");
    });
    expect(region.textContent).toBe("Amounts masked");
    const firstRev = Number(region.getAttribute("data-announcement-revision"));

    // Repeating the exact same message mutates textContent (trailing ZWSP) & revision
    // so assistive technology re-announces without unmounting the live region.
    act(() => {
      announcePolite("Amounts masked");
    });
    const secondRev = Number(region.getAttribute("data-announcement-revision"));
    expect(secondRev).toBe(firstRev + 1);
    expect(region.textContent).toBe("Amounts masked\u200B");

    // Repeating a third time toggles back cleanly.
    act(() => {
      announcePolite("Amounts masked");
    });
    expect(region.textContent).toBe("Amounts masked");

    // Whitespace-only messages are ignored.
    const beforeBlankRev = Number(region.getAttribute("data-announcement-revision"));
    act(() => {
      announcePolite("   ");
    });
    expect(Number(region.getAttribute("data-announcement-revision"))).toBe(beforeBlankRev);

    // Clearing synchronously empties the live region.
    act(() => {
      clearAnnouncement();
    });
    expect(region.textContent).toBe("");
  });

  it("triggers ZERO re-renders in sibling consumers when announcements fire or clear", () => {
    let triggerRenders = 0;
    let siblingRenders = 0;

    function AnnouncerTrigger() {
      triggerRenders += 1;
      const { announce, clear } = useLiveAnnouncer();
      return (
        <div>
          <button
            type="button"
            data-testid="announce-btn"
            onClick={() => announce("Switched to Spreadsheet view")}
          >
            Announce
          </button>
          <button
            type="button"
            data-testid="clear-btn"
            onClick={() => clear()}
          >
            Clear
          </button>
        </div>
      );
    }

    function SiblingConsumer() {
      siblingRenders += 1;
      const controller = useLiveAnnouncer();
      return (
        <div
          data-testid="announcer-sibling"
          data-has-announce={typeof controller.announce === "function" ? "true" : "false"}
        />
      );
    }

    render(
      <LiveAnnouncerProvider>
        <AnnouncerTrigger />
        <SiblingConsumer />
      </LiveAnnouncerProvider>,
    );

    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    fireEvent.click(screen.getByTestId("announce-btn"));
    expect(screen.getByTestId("live-announcer").textContent).toBe("Switched to Spreadsheet view");
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    fireEvent.click(screen.getByTestId("announce-btn"));
    expect(screen.getByTestId("live-announcer").textContent).toBe("Switched to Spreadsheet view\u200B");
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    fireEvent.click(screen.getByTestId("clear-btn"));
    expect(screen.getByTestId("live-announcer").textContent).toBe("");
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);
  });

  it("announces screen switches, maskAmounts toggle, and clears synchronously on lock in App", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [makeQaRow({ id: 10, name: "QA Checking", balance_minor: "500000" })],
    });

    render(<App client={backend.client} />);

    // Wait for unlocked shell to load; initial mount must NOT spam the live region.
    await waitFor(() => {
      expect(screen.getByTestId("main-sidebar")).toBeInTheDocument();
    });
    const region = screen.getByTestId("live-announcer");
    expect(region.textContent).toBe("");

    // Switch screen via sidebar navigation -> announces destination screen name.
    const netWorthNav = screen.getByRole("button", { name: /Net worth/i });
    fireEvent.click(netWorthNav);
    await waitFor(() => {
      expect(region.textContent).toContain("Net worth");
    });

    // Toggle privacy mode via Ctrl+Shift+M -> announces enabled then disabled (never dollar amounts).
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(region.textContent).toBe("Privacy mode enabled");
    });
    expect(region.textContent).not.toContain("5,000");

    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(region.textContent).toBe("Privacy mode disabled");
    });

    // Toggle language via the Command Palette and announce the switch.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.click(await screen.findByTestId("palette-item-action-locale"));
    await waitFor(() => {
      expect(region.textContent).toBe("Language switched to Thai");
    });

    // Lock ledger via Ctrl+Shift+L -> synchronously clears the live announcer so no unlocked state lingers.
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    });
    expect(screen.getByTestId("live-announcer").textContent).toBe("");
  });
});
