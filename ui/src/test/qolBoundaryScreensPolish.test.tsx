// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { LockCurtain } from "@/components/LockCurtain";
import { DisconnectedScreen } from "@/components/DisconnectedScreen";
import { ScreenErrorBoundary } from "@/hooks/ScreenErrorBoundary";
import type { DeviceSettingsDto } from "@/ipc/types";

const BASE_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  language: "en",
  high_contrast: false,
  reduced_motion: false,
  density: "normal",
  register_layouts: {},
  recent_books: [],
};

describe("Iteration 109: LockCurtain, DisconnectedScreen, and ScreenErrorBoundary UX Polish", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("LockCurtain autofocuses the unlock button, shows desktop Enter hint (hides on mobile), and activates on Enter", async () => {
    const user = userEvent.setup();
    const onProceed = vi.fn();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <LockCurtain
          reason="manual"
          idleMinutes={5}
          isMobile={false}
          onProceedToUnlock={onProceed}
        />
      </I18nProvider>,
    );

    const unlockBtn = screen.getByRole("button", { name: /Enter passphrase to unlock/i });
    expect(unlockBtn).toHaveAttribute("data-autofocus", "true");
    expect(document.activeElement).toBe(unlockBtn);
    expect(screen.getByTestId("lock-curtain-enter-hint")).toHaveTextContent(
      "Press Enter to unlock",
    );

    // Pressing Enter immediately triggers onProceedToUnlock without grabbing the mouse
    await user.keyboard("{Enter}");
    expect(onProceed).toHaveBeenCalledTimes(1);

    // Escape must remain blocked on LockCurtain
    await user.keyboard("{Escape}");
    expect(onProceed).toHaveBeenCalledTimes(1);

    // On mobile, keyboard Enter hint is hidden
    rerender(
      <I18nProvider initialLocale="en">
        <LockCurtain
          reason="background"
          idleMinutes={5}
          isMobile={true}
          onProceedToUnlock={onProceed}
        />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("lock-curtain-enter-hint")).not.toBeInTheDocument();
  });

  it("DisconnectedScreen copies host URL with 1500ms inline feedback and shows error alert + retry attempt counter on failure", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const onRetry = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("network down"))
      .mockRejectedValueOnce(new Error("still down"));

    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <DisconnectedScreen
          hostUrl="https://ledger.example.com:8443"
          settings={BASE_SETTINGS}
          onUpdateSettings={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAbout={vi.fn()}
          onRetry={onRetry}
          onChangeHost={vi.fn().mockResolvedValue(undefined)}
        />
      </I18nProvider>,
    );

    // Host URL pill and 1-click Copy button work with inline Copied feedback
    expect(screen.getByText(/https:\/\/ledger\.example\.com:8443/)).toBeInTheDocument();
    const copyBtn = screen.getByTestId("disconnected-copy-host-btn");
    expect(copyBtn).toHaveTextContent("Copy host URL");

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(copyBtn);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("https://ledger.example.com:8443");
    expect(copyBtn).toHaveTextContent("✓ Copied");

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(copyBtn).toHaveTextContent("Copy host URL");
    vi.useRealTimers();

    // 1st failed retry displays inline error alert; counter only appears on multiple retries
    const retryBtn = screen.getByTestId("disconnected-retry-btn");
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(screen.getByTestId("disconnected-retry-error")).toHaveAttribute("role", "alert");
    });
    expect(screen.getByTestId("disconnected-retry-error")).toHaveTextContent(
      /Still unable to reach the server/i,
    );
    expect(screen.queryByTestId("disconnected-retry-count")).not.toBeInTheDocument();

    // 2nd failed retry displays retry attempt counter ("Retry attempt #2")
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(screen.getByTestId("disconnected-retry-count")).toHaveTextContent(
        "Retry attempt #2",
      );
    });
    expect(onRetry).toHaveBeenCalledTimes(2);

    // Unmount cleanly clears any pending copy timer without errors
    unmount();
  });

  it("ScreenErrorBoundary catches a throwing child, renders Retry and Go to Register, and recovers cleanly", async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onRetry = vi.fn();
    const onReturnHome = vi.fn();

    let shouldThrow = true;
    function BrokenScreen() {
      if (shouldThrow) {
        throw new Error("simulated boundary crash");
      }
      return <div data-testid="healthy-register">Register restored</div>;
    }

    try {
      render(
        <I18nProvider initialLocale="en">
          <ScreenErrorBoundary
            resetKey="budget:0"
            onRetry={onRetry}
            onReturnHome={onReturnHome}
          >
            <BrokenScreen />
          </ScreenErrorBoundary>
        </I18nProvider>,
      );

      const fallback = screen.getByTestId("screen-error-boundary");
      expect(fallback).toHaveAttribute("role", "alert");
      expect(fallback).toHaveTextContent("Something went wrong on this screen");
      expect(fallback).not.toHaveTextContent("simulated boundary crash");

      const retryBtn = screen.getByTestId("screen-error-retry-btn");
      const goHomeBtn = screen.getByTestId("screen-error-go-home");
      expect(retryBtn).toHaveTextContent("Reload screen");
      expect(goHomeBtn).toHaveTextContent("Go to Register");

      // Clicking "Go to Register" resets error state and calls onReturnHome
      shouldThrow = false;
      await user.click(goHomeBtn);
      expect(onReturnHome).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("healthy-register")).toBeInTheDocument();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
