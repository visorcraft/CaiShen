// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RowDetailDrawer, type RowDetailDrawerProps } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto } from "@/ipc/types";

function makeRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 101,
    name: "qa-verify-checking",
    kind: "checking",
    bucket: "cash",
    currency: "USD",
    currency_scale: 2,
    balance_minor: "123456",
    converted_balance_minor: "123456",
    last_checked: "2026-04-01",
    staleness: "fresh",
    version: 3,
    is_joint: false,
    business: false,
    counts_toward_net_worth: true,
    owner_names: ["Alex"],
    owner_ids: [1],
    primary_owner_color: "#2563eb",
    last4: "4242",
    login_username: "qa.user@example.com",
    login_url: "https://bank.example.com/login",
    notes: null,
    has_secret_note: false,
    ...overrides,
  };
}

function renderDrawer(props: Partial<RowDetailDrawerProps> = {}) {
  const client = {} as unknown as CaiShenClient;
  const defaultProps: RowDetailDrawerProps = {
    client,
    row: makeRow(),
    today: "2026-04-15",
    lockEpoch: 1,
    onClose: vi.fn(),
    onLockedError: vi.fn(),
    ...props,
  };
  return render(
    <I18nProvider>
      <ToastProvider>
        <RowDetailDrawer {...defaultProps} />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("RowDetailDrawer 1-click copy buttons for non-secret handles", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
      writable: true,
    });
  });

  it("renders copy buttons when last4, login_username, and login_url are present and omits them when absent", () => {
    const { rerender } = renderDrawer();

    expect(screen.getByTestId("drawer-copy-last4-btn")).toBeInTheDocument();
    expect(screen.getByTestId("drawer-copy-username-btn")).toBeInTheDocument();
    expect(screen.getByTestId("drawer-copy-url-btn")).toBeInTheDocument();

    const emptyRow = makeRow({
      last4: null,
      login_username: "   ",
      login_url: null,
    });
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={{} as unknown as CaiShenClient}
            row={emptyRow}
            today="2026-04-15"
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("drawer-copy-last4-btn")).toBeNull();
    expect(screen.queryByTestId("drawer-copy-username-btn")).toBeNull();
    expect(screen.queryByTestId("drawer-copy-url-btn")).toBeNull();
  });

  it("copies raw last4, login_username, and login_url, shows inline Copied feedback, pushes toast, and resets after 1600ms", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    });

    renderDrawer();

    const last4Btn = screen.getByTestId("drawer-copy-last4-btn");
    const usernameBtn = screen.getByTestId("drawer-copy-username-btn");
    const urlBtn = screen.getByTestId("drawer-copy-url-btn");

    // 1. Copy last4
    await act(async () => {
      fireEvent.click(last4Btn);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("4242");
    expect(last4Btn).toHaveAttribute("data-copied", "true");
    expect(last4Btn).toHaveTextContent("Copied");
    expect(usernameBtn).toHaveAttribute("data-copied", "false");
    expect(screen.getByText("Copied last 4 digits.")).toBeInTheDocument();

    // Reverts after 1600ms
    act(() => {
      vi.advanceTimersByTime(1600);
    });
    expect(last4Btn).toHaveAttribute("data-copied", "false");
    expect(last4Btn).toHaveTextContent("Copy");

    // 2. Copy username
    await act(async () => {
      fireEvent.click(usernameBtn);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("qa.user@example.com");
    expect(usernameBtn).toHaveAttribute("data-copied", "true");
    expect(usernameBtn).toHaveTextContent("Copied");
    expect(screen.getByText("Copied login username.")).toBeInTheDocument();

    // 3. Copy login URL
    await act(async () => {
      fireEvent.click(urlBtn);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("https://bank.example.com/login");
    expect(urlBtn).toHaveAttribute("data-copied", "true");
    expect(usernameBtn).toHaveAttribute("data-copied", "false");
    expect(screen.getByText("Copied login URL.")).toBeInTheDocument();
  });

  it("immediately clears inline Copied feedback when switching rows or bumping lockEpoch", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    });

    const client = {} as unknown as CaiShenClient;
    const rowA = makeRow({ id: 101, last4: "4242", login_username: "alpha@example.com" });
    const rowB = makeRow({ id: 202, last4: "9876", login_username: "beta@example.com" });

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowA}
            today="2026-04-15"
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("drawer-copy-last4-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("drawer-copy-last4-btn")).toHaveAttribute("data-copied", "true");

    // Switch to rowB
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowB}
            today="2026-04-15"
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("drawer-copy-last4-btn")).toHaveAttribute("data-copied", "false");
    expect(screen.getByTestId("drawer-copy-last4-btn")).toHaveTextContent("Copy");

    // Copy username on rowB, then bump lockEpoch
    await act(async () => {
      fireEvent.click(screen.getByTestId("drawer-copy-username-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("drawer-copy-username-btn")).toHaveAttribute("data-copied", "true");

    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowB}
            today="2026-04-15"
            lockEpoch={2}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("drawer-copy-username-btn")).toHaveAttribute("data-copied", "false");
    expect(screen.getByTestId("drawer-copy-username-btn")).toHaveTextContent("Copy");
  });

  it("shows an error toast and keeps button uncopied when clipboard write fails", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn(async () => {
          throw new Error("clipboard denied");
        }),
      },
      configurable: true,
      writable: true,
    });

    renderDrawer();

    const last4Btn = screen.getByTestId("drawer-copy-last4-btn");
    await act(async () => {
      fireEvent.click(last4Btn);
      await Promise.resolve();
    });

    expect(last4Btn).toHaveAttribute("data-copied", "false");
    expect(screen.getByText("Could not copy to clipboard.")).toBeInTheDocument();
  });
});
