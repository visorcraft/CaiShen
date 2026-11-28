// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { ToastProvider, useToast } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

function ToastHarness({ onAction }: { onAction?: () => void }) {
  const { pushToast, clearToasts } = useToast();
  return (
    <div>
      <button
        type="button"
        data-testid="push-info"
        onClick={() => pushToast({ kind: "info", text: "Toast message" })}
      >
        Push info
      </button>
      <button
        type="button"
        data-testid="push-four"
        onClick={() => {
          pushToast({ kind: "info", text: "Toast 1" });
          pushToast({ kind: "success", text: "Toast 2" });
          pushToast({ kind: "warning", text: "Toast 3" });
          pushToast({ kind: "error", text: "Toast 4" });
        }}
      >
        Push four
      </button>
      <button
        type="button"
        data-testid="push-action"
        onClick={() =>
          pushToast({
            kind: "success",
            text: "Account closed",
            actionLabel: "Reopen",
            onAction,
          })
        }
      >
        Push action
      </button>
      <button type="button" data-testid="clear-all" onClick={clearToasts}>
        Clear all
      </button>
    </div>
  );
}

describe("Iteration 009: Non-blocking In-App Toast Feedback Stack", () => {
  it("caps visible stack at 3, supports manual dismiss, auto-dismisses after 3500ms, and pauses on hover", () => {
    vi.useFakeTimers();
    try {
      render(
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <ToastHarness />
          </ToastProvider>
        </I18nProvider>,
      );

      // Push 4 toasts -> oldest ("Toast 1") is dropped, max 3 remain.
      fireEvent.click(screen.getByTestId("push-four"));
      const stack = screen.getByTestId("toast-stack");
      const cards = within(stack).getAllByTestId("toast-card");
      expect(cards).toHaveLength(3);
      expect(within(stack).queryByText("Toast 1")).not.toBeInTheDocument();
      expect(within(stack).getByText("Toast 2")).toBeInTheDocument();
      expect(within(stack).getByText("Toast 3")).toBeInTheDocument();
      expect(within(stack).getByText("Toast 4")).toBeInTheDocument();
      expect(cards[2]).toHaveAttribute("role", "alert");
      expect(cards[0]).toHaveAttribute("role", "status");

      // Manual dismiss removes the clicked toast immediately.
      const firstDismiss = within(cards[0]!).getByRole("button", { name: "Dismiss notification" });
      fireEvent.click(firstDismiss);
      expect(within(stack).queryByText("Toast 2")).not.toBeInTheDocument();
      expect(within(stack).getAllByTestId("toast-card")).toHaveLength(2);

      // Hover pauses auto-dismiss on Toast 3 while Toast 4 expires after 3500ms.
      const toast3Card = within(stack).getByText("Toast 3").closest('[data-testid="toast-card"]')!;
      fireEvent.mouseEnter(toast3Card);

      act(() => {
        vi.advanceTimersByTime(3600);
      });
      expect(within(stack).queryByText("Toast 4")).not.toBeInTheDocument();
      expect(within(stack).getByText("Toast 3")).toBeInTheDocument();

      // Leaving hover resumes auto-dismiss and clears Toast 3.
      fireEvent.mouseLeave(toast3Card);
      act(() => {
        vi.advanceTimersByTime(3600);
      });
      expect(within(stack).queryByText("Toast 3")).not.toBeInTheDocument();
      expect(within(stack).queryAllByTestId("toast-card")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("invokes action callback and dismisses the toast when action button is clicked", () => {
    const onAction = vi.fn();
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ToastHarness onAction={onAction} />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("push-action"));
    const actionBtn = screen.getByRole("button", { name: "Reopen" });
    fireEvent.click(actionBtn);

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryAllByTestId("toast-card")).toHaveLength(0);
  });

  it("fires NeedsReview toasts including 1-click Reopen on Mark closed, and fires Copied toast from ContextMenu", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const row = makeQaRow({
      id: 41,
      name: "qa-verify-toast-checking",
      balance_minor: "25000",
      staleness: "stale",
      version: 3,
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [row],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const rowCard = await screen.findByTestId("review-row-41");

    // Context menu "Copy account name" fires "Copied" toast.
    fireEvent.contextMenu(rowCard);
    const copyNameItem = await screen.findByTestId("ctx-item-copy-account-name");
    await user.click(copyNameItem);
    const stack = screen.getByTestId("toast-stack");
    await waitFor(() => {
      expect(within(stack).getByText("Copied")).toBeInTheDocument();
    });
    expect(writeText).toHaveBeenCalledWith("qa-verify-toast-checking");

    // Mark closed fires toast with 1-click "Reopen" action button.
    await user.click(screen.getByTestId("review-close-account-41"));
    const reopenBtn = await within(stack).findByRole("button", { name: "Reopen" });
    await user.click(reopenBtn);

    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "reopen_account" &&
            (c.args as { account_id?: number; expected_version?: number })?.account_id === 41 &&
            (c.args as { account_id?: number; expected_version?: number })?.expected_version === 4,
        ),
      ).toBe(true);
    });
  });

  it("synchronously clears all active toasts when locking the book via Ctrl+Shift+L", async () => {
    const user = userEvent.setup();
    const row = makeQaRow({
      id: 52,
      name: "qa-verify-secret-account",
      balance_minor: "99900",
      staleness: "stale",
      version: 1,
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [row],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Trigger a toast containing the account name via Confirm unchanged.
    const rowCard = await screen.findByTestId("review-row-52");
    await user.click(within(rowCard).getByRole("button", { name: "Confirm unchanged" }));

    const stack = screen.getByTestId("toast-stack");
    await waitFor(() => {
      expect(within(stack).getAllByTestId("toast-card").length).toBeGreaterThan(0);
    });
    expect(stack.textContent).toContain("qa-verify-secret-account");

    // Lock via Ctrl+Shift+L -> all active toasts MUST clear immediately!
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });

    await waitFor(() => {
      expect(within(screen.getByTestId("toast-stack")).queryAllByTestId("toast-card")).toHaveLength(
        0,
      );
    });
    expect(screen.getByTestId("toast-stack").textContent).not.toContain("qa-verify-secret-account");
  });
});
