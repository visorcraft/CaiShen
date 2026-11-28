// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { Last4CopyPill } from "@/components/Last4CopyPill";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

function installClipboardMock(impl?: (text: string) => Promise<void>) {
  const writeText = vi.fn(impl ?? (async () => {}));
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

describe("Click-to-copy Last4CopyPill component and Credit Cards / Bank Accounts integration", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not render when last4 is null, undefined, or whitespace", () => {
    const { container } = render(
      <I18nProvider>
        <ToastProvider>
          <Last4CopyPill last4={null} testId="pill-null" />
          <Last4CopyPill last4={undefined} testId="pill-undef" />
          <Last4CopyPill last4="   " testId="pill-blank" />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(container.querySelector('[data-testid="pill-null"]')).toBeNull();
    expect(container.querySelector('[data-testid="pill-undef"]')).toBeNull();
    expect(container.querySelector('[data-testid="pill-blank"]')).toBeNull();
  });

  it("copies exact 4 digits, stops propagation, shows inline Copied feedback + toast, and resets after 1500ms", async () => {
    vi.useFakeTimers();
    const writeText = installClipboardMock();
    const onParentClick = vi.fn();

    render(
      <I18nProvider>
        <ToastProvider>
          <div onClick={onParentClick}>
            <Last4CopyPill
              last4=" 4242 "
              accountName="qa-verify-card"
              lockEpoch={1}
              testId="pill-4242"
            />
          </div>
        </ToastProvider>
      </I18nProvider>,
    );

    const pill = screen.getByTestId("pill-4242");
    expect(pill).toHaveTextContent("••••4242");
    expect(pill).toHaveAttribute("data-copied", "false");
    expect(pill).toHaveAttribute("title", "Copy last 4 digits (4242)");

    await act(async () => {
      fireEvent.click(pill);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("4242");
    expect(onParentClick).not.toHaveBeenCalled();
    expect(pill).toHaveAttribute("data-copied", "true");
    expect(pill).toHaveClass("last4-copy-pill--copied");
    expect(pill).toHaveTextContent("✓ Copied");
    expect(screen.getByText("Copied last 4 digits.")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    expect(pill).toHaveAttribute("data-copied", "false");
    expect(pill).not.toHaveClass("last4-copy-pill--copied");
    expect(pill).toHaveTextContent("••••4242");
  });

  it("clears inline copied feedback immediately when lockEpoch increments", async () => {
    vi.useFakeTimers();
    installClipboardMock();

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <Last4CopyPill last4="9876" lockEpoch={1} testId="pill-lock" />
        </ToastProvider>
      </I18nProvider>,
    );

    const pill = screen.getByTestId("pill-lock");
    await act(async () => {
      fireEvent.click(pill);
      await Promise.resolve();
    });
    expect(pill).toHaveAttribute("data-copied", "true");
    expect(pill).toHaveTextContent("✓ Copied");

    rerender(
      <I18nProvider>
        <ToastProvider>
          <Last4CopyPill last4="9876" lockEpoch={2} testId="pill-lock" />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(pill).toHaveAttribute("data-copied", "false");
    expect(pill).toHaveTextContent("••••9876");
  });

  it("shows failure toast when clipboard write fails", async () => {
    installClipboardMock(async () => {
      throw new Error("clipboard denied");
    });
    const origExecCommand = document.execCommand;
    document.execCommand = vi.fn(() => false);

    try {
      render(
        <I18nProvider>
          <ToastProvider>
            <Last4CopyPill last4="1111" lockEpoch={1} testId="pill-fail" />
          </ToastProvider>
        </I18nProvider>,
      );

      const pill = screen.getByTestId("pill-fail");
      await act(async () => {
        fireEvent.click(pill);
        await Promise.resolve();
      });

      expect(pill).toHaveAttribute("data-copied", "false");
      expect(screen.getByText("Could not copy to clipboard.")).toBeInTheDocument();
    } finally {
      document.execCommand = origExecCommand;
    }
  });

  it("renders and copies cleanly on Credit Cards and Bank Accounts in both Boxes and Spreadsheet views", async () => {
    const user = userEvent.setup();
    const writeText = installClipboardMock();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-card-with-last4",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "125000",
          converted_balance_minor: "125000",
          credit_limit_minor: "500000",
          last4: "4242",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card-no-last4",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          credit_limit_minor: "300000",
          last4: null,
        }),
        makeQaRow({
          id: 10,
          name: "qa-verify-bank-with-last4",
          kind: "checking",
          bucket: "cash",
          balance_minor: "400000",
          converted_balance_minor: "400000",
          last4: "7890",
        }),
        makeQaRow({
          id: 11,
          name: "qa-verify-bank-no-last4",
          kind: "savings",
          bucket: "cash",
          balance_minor: "900000",
          converted_balance_minor: "900000",
          last4: null,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // 1. Credit Cards Boxes view
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    const cardPill = screen.getByTestId("card-last4-pill-1");
    expect(cardPill).toHaveTextContent("••••4242");
    expect(screen.queryByTestId("card-last4-pill-2")).not.toBeInTheDocument();

    await user.click(cardPill);
    expect(writeText).toHaveBeenLastCalledWith("4242");
    expect(cardPill).toHaveTextContent("✓ Copied");

    // 2. Credit Cards Spreadsheet view
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    const ccSheet = await screen.findByTestId("credit-cards-spreadsheet");
    const ccSheetPill = within(ccSheet).getByTestId("sheet-last4-pill-1");
    expect(ccSheetPill).toHaveClass("last4-copy-pill--compact");
    expect(ccSheetPill).toHaveTextContent("••••4242");
    expect(within(ccSheet).queryByTestId("sheet-last4-pill-2")).not.toBeInTheDocument();

    await user.click(ccSheetPill);
    expect(writeText).toHaveBeenLastCalledWith("4242");
    expect(ccSheetPill).toHaveTextContent("✓ Copied");
    // Clicking the pill inside the card name cell must not open the detail drawer
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();

    // 3. Bank Accounts Boxes view (switch back to Boxes since viewMode persists across screens)
    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");
    await user.click(screen.getByTestId("bank-accounts-view-mode-boxes"));

    const bankPill = await screen.findByTestId("bank-last4-pill-10");
    expect(bankPill).toHaveTextContent("••••7890");
    expect(screen.queryByTestId("bank-last4-pill-11")).not.toBeInTheDocument();

    await user.click(bankPill);
    expect(writeText).toHaveBeenLastCalledWith("7890");
    expect(bankPill).toHaveTextContent("✓ Copied");

    // 4. Bank Accounts Spreadsheet view
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    const bankSheet = await screen.findByTestId("bank-accounts-spreadsheet");
    const bankSheetPill = within(bankSheet).getByTestId("sheet-last4-pill-10");
    expect(bankSheetPill).toHaveClass("last4-copy-pill--compact");
    expect(bankSheetPill).toHaveTextContent("••••7890");
    expect(within(bankSheet).queryByTestId("sheet-last4-pill-11")).not.toBeInTheDocument();

    await user.click(bankSheetPill);
    expect(writeText).toHaveBeenLastCalledWith("7890");
    expect(bankSheetPill).toHaveTextContent("✓ Copied");
  });
});
