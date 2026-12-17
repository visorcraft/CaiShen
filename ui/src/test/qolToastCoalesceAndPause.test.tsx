// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ToastProvider, useToast } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";

describe("Iteration 182: ToastProvider Coalescing, Hover/Focus Pause, Progress Hairline & Escape Dismiss", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces duplicate toasts in place with x2/x3 badge and resets auto-dismiss timer", () => {
    vi.useFakeTimers();

    const pushedIds: number[] = [];

    function Harness() {
      const { pushToast } = useToast();
      return (
        <div>
          <button
            type="button"
            data-testid="push-dup"
            onClick={() => {
              pushedIds.push(pushToast({ kind: "info", text: "Copied", durationMs: 3000 }));
            }}
          >
            Push dup
          </button>
          <button
            type="button"
            data-testid="push-diff-tone"
            onClick={() => {
              pushedIds.push(pushToast({ kind: "success", text: "Copied", durationMs: 3000 }));
            }}
          >
            Push diff tone
          </button>
          <button
            type="button"
            data-testid="push-with-action"
            onClick={() => {
              pushedIds.push(
                pushToast({
                  kind: "info",
                  text: "Copied",
                  actionLabel: "Undo",
                  onAction: () => {},
                  durationMs: 3000,
                }),
              );
            }}
          >
            Push with action
          </button>
        </div>
      );
    }

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <Harness />
        </ToastProvider>
      </I18nProvider>,
    );

    // First push: 1 card, no repeat badge.
    fireEvent.click(screen.getByTestId("push-dup"));
    expect(screen.getAllByTestId("toast-card")).toHaveLength(1);
    expect(screen.queryByTestId("toast-repeat-badge")).toBeNull();

    // Advance 2000ms (1000ms left), then push duplicate -> coalesces to x2 and resets timer to full 3000ms!
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.click(screen.getByTestId("push-dup"));

    expect(screen.getAllByTestId("toast-card")).toHaveLength(1);
    expect(pushedIds[1]).toBe(pushedIds[0]);
    const badge2 = screen.getByTestId("toast-repeat-badge");
    expect(badge2).toHaveTextContent("x2");
    expect(badge2).toHaveAttribute("aria-label", "Repeated 2 times");

    // Advance 2000ms again (would have expired without reset) -> still present!
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getAllByTestId("toast-card")).toHaveLength(1);

    // Push a third time -> x3 badge, still single card.
    fireEvent.click(screen.getByTestId("push-dup"));
    expect(screen.getAllByTestId("toast-card")).toHaveLength(1);
    expect(pushedIds[2]).toBe(pushedIds[0]);
    const badge3 = screen.getByTestId("toast-repeat-badge");
    expect(badge3).toHaveTextContent("x3");
    expect(badge3).toHaveAttribute("aria-label", "Repeated 3 times");

    // Different tone or different actionLabel does NOT coalesce into the same card.
    fireEvent.click(screen.getByTestId("push-diff-tone"));
    fireEvent.click(screen.getByTestId("push-with-action"));
    expect(screen.getAllByTestId("toast-card")).toHaveLength(3);

    // After full 3000ms from last push, all auto-dismiss cleanly.
    act(() => {
      vi.advanceTimersByTime(3100);
    });
    expect(screen.queryAllByTestId("toast-card")).toHaveLength(0);
  });

  it("pauses auto-dismiss on hover and focus-within, preserves remaining ms, and renders synced progress hairline", () => {
    vi.useFakeTimers();

    function Harness() {
      const { pushToast } = useToast();
      return (
        <div>
          <button
            type="button"
            data-testid="push-timed"
            onClick={() => pushToast({ kind: "success", text: "Balance updated", durationMs: 4000 })}
          >
            Push timed
          </button>
          <button
            type="button"
            data-testid="push-persistent"
            onClick={() => pushToast({ kind: "warning", text: "Sticky warning", durationMs: 0 })}
          >
            Push persistent
          </button>
        </div>
      );
    }

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <Harness />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("push-timed"));
    const card = screen.getByTestId("toast-card");
    const bar = within(card).getByTestId("toast-progress-bar");
    // jsdom 31 does not surface animation-duration through getComputedStyle, so assert the
    // inline style the progress hairline sets.
    expect(bar.style.animationDuration).toBe("4000ms");
    expect(card).not.toHaveAttribute("data-paused");

    // Advance 1500ms (2500ms remaining), then hover -> pauses timer.
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    fireEvent.mouseEnter(card);
    expect(screen.getByTestId("toast-card")).toHaveAttribute("data-paused", "true");

    // Advance 10000ms while hovered -> must NOT auto-dismiss.
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByTestId("toast-card")).toBeInTheDocument();

    // Focus inside dismiss button while still hovered, then leave hover -> STILL paused by focus!
    const dismissBtn = within(screen.getByTestId("toast-card")).getByTestId("toast-dismiss-btn");
    fireEvent.focus(dismissBtn);
    fireEvent.mouseLeave(screen.getByTestId("toast-card"));
    expect(screen.getByTestId("toast-card")).toHaveAttribute("data-paused", "true");

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByTestId("toast-card")).toBeInTheDocument();

    // Blur out of toast card -> resumes remaining ~2500ms!
    fireEvent.blur(dismissBtn, { relatedTarget: document.body });
    expect(screen.getByTestId("toast-card")).not.toHaveAttribute("data-paused");

    // After 2000ms (500ms still left) -> still visible.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("toast-card")).toBeInTheDocument();

    // After another 600ms -> auto-dismissed!
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByTestId("toast-card")).toBeNull();

    // Persistent toast (durationMs: 0) renders NO progress hairline.
    fireEvent.click(screen.getByTestId("push-persistent"));
    const stickyCard = screen.getByTestId("toast-card");
    expect(within(stickyCard).queryByTestId("toast-progress-bar")).toBeNull();
  });

  it("dismisses focused toast on Escape without propagating to outer window Escape handlers", () => {
    const outerEscapeSpy = vi.fn();
    window.addEventListener("keydown", outerEscapeSpy);

    function Harness() {
      const { pushToast } = useToast();
      return (
        <button
          type="button"
          data-testid="push-two"
          onClick={() => {
            pushToast({ kind: "info", text: "First toast", durationMs: 0 });
            pushToast({ kind: "warning", text: "Second toast", durationMs: 0 });
          }}
        >
          Push two
        </button>
      );
    }

    try {
      render(
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <Harness />
          </ToastProvider>
        </I18nProvider>,
      );

      fireEvent.click(screen.getByTestId("push-two"));
      const cards = screen.getAllByTestId("toast-card");
      expect(cards).toHaveLength(2);

      // Focus the dismiss button inside the first toast and press Escape.
      const firstDismiss = within(cards[0]!).getByTestId("toast-dismiss-btn");
      firstDismiss.focus();
      fireEvent.keyDown(firstDismiss, { key: "Escape" });

      // Only the first toast is dismissed; second remains; outer window handler did NOT fire!
      const remaining = screen.getAllByTestId("toast-card");
      expect(remaining).toHaveLength(1);
      expect(remaining[0]).toHaveTextContent("Second toast");
      expect(outerEscapeSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", outerEscapeSpy);
    }
  });

  it("preserves strict useSyncExternalStore render isolation across push, coalesce, pause, resume, Escape dismiss, and clear", () => {
    vi.useFakeTimers();

    let triggerRenders = 0;
    let siblingRenders = 0;

    function Trigger() {
      triggerRenders += 1;
      const { pushToast, clearToasts } = useToast();
      return (
        <div>
          <button
            type="button"
            data-testid="push-btn"
            onClick={() => pushToast({ kind: "info", text: "Isolated toast", durationMs: 3000 })}
          >
            Push
          </button>
          <button type="button" data-testid="clear-btn" onClick={() => clearToasts()}>
            Clear
          </button>
        </div>
      );
    }

    function SiblingConsumer() {
      siblingRenders += 1;
      const controller = useToast();
      return <div data-testid="sibling" data-ready={typeof controller.pushToast === "function"} />;
    }

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <Trigger />
          <SiblingConsumer />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Push + coalesce twice (x2, x3)
    fireEvent.click(screen.getByTestId("push-btn"));
    fireEvent.click(screen.getByTestId("push-btn"));
    fireEvent.click(screen.getByTestId("push-btn"));
    expect(screen.getByTestId("toast-repeat-badge")).toHaveTextContent("x3");

    // Hover pause & resume
    const card = screen.getByTestId("toast-card");
    fireEvent.mouseEnter(card);
    fireEvent.mouseLeave(card);

    // Focus pause & Escape dismiss
    const dismissBtn = within(card).getByTestId("toast-dismiss-btn");
    fireEvent.focus(dismissBtn);
    fireEvent.keyDown(dismissBtn, { key: "Escape" });
    expect(screen.queryAllByTestId("toast-card")).toHaveLength(0);

    // Push + clear
    fireEvent.click(screen.getByTestId("push-btn"));
    fireEvent.click(screen.getByTestId("clear-btn"));
    expect(screen.queryAllByTestId("toast-card")).toHaveLength(0);

    // Strict render isolation: ZERO re-renders in Trigger or SiblingConsumer!
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);
  });
});
