// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UnlockScreen } from "@/components/UnlockScreen";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { BookStatusDto, DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const RECENT_LEDGER_PATHS = [
  "/tmp/qa-verify-alpha/CaiShen",
  "/tmp/qa-verify-beta/household.caishen",
  "/tmp/qa-verify-gamma/retirement.caishen",
];

function renderUnlockScreen(opts?: {
  recentBooks?: string[];
  wrongPassphrase?: boolean;
  nonEmptyPaths?: string[];
}) {
  const backend = createMockBackend({
    unlocked: false,
    nonEmptyPaths: opts?.nonEmptyPaths,
    settings: {
      recent_books: opts?.recentBooks ?? RECENT_LEDGER_PATHS,
    },
  });
  const settings: DeviceSettingsDto = {
    ...DEFAULT_SETTINGS,
    recent_books: opts?.recentBooks ?? RECENT_LEDGER_PATHS,
  };
  const onUnlocked = vi.fn();

  const client = opts?.wrongPassphrase
    ? {
        ...backend.client,
        openBook: vi.fn().mockRejectedValue({
          code: "invalid_passphrase",
          message: "Wrong passphrase",
        }),
      }
    : backend.client;

  render(
    <I18nProvider initialLocale="en">
      <UnlockScreen
        client={client}
        settings={settings}
        onUpdateSettings={vi.fn()}
        onOpenSettings={vi.fn()}
        onUnlocked={onUnlocked}
      />
    </I18nProvider>,
  );

  return { backend, client, onUnlocked };
}

describe("Iteration 177: UnlockScreen Keyboard Ergonomics & Passphrase Entry QoL", () => {
  it("supports ArrowDown, ArrowUp, Home, and End focus navigation across Recent Ledgers", () => {
    renderUnlockScreen();

    const btn0 = screen.getByTestId("recent-book-select-0");
    const btn1 = screen.getByTestId("recent-book-select-1");
    const btn2 = screen.getByTestId("recent-book-select-2");

    btn0.focus();
    expect(document.activeElement).toBe(btn0);

    fireEvent.keyDown(btn0, { key: "ArrowDown" });
    expect(document.activeElement).toBe(btn1);

    fireEvent.keyDown(btn1, { key: "ArrowDown" });
    expect(document.activeElement).toBe(btn2);

    // Wraps from last back to first
    fireEvent.keyDown(btn2, { key: "ArrowDown" });
    expect(document.activeElement).toBe(btn0);

    // Wraps from first back to last
    fireEvent.keyDown(btn0, { key: "ArrowUp" });
    expect(document.activeElement).toBe(btn2);

    // Home jumps to first, End jumps to last
    fireEvent.keyDown(btn2, { key: "Home" });
    expect(document.activeElement).toBe(btn0);

    fireEvent.keyDown(btn0, { key: "End" });
    expect(document.activeElement).toBe(btn2);
  });

  it("sets the selected book path and focuses the passphrase input on click, Enter, or Space", async () => {
    const user = userEvent.setup();
    renderUnlockScreen();

    const unlockPathInput = screen.getByTestId("unlock-path-input") as HTMLInputElement;
    const passphraseInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    const btn1 = screen.getByTestId("recent-book-select-1");
    const btn2 = screen.getByTestId("recent-book-select-2");

    // Pressing Enter on recent ledger 1 selects it and focuses passphrase input
    btn1.focus();
    fireEvent.keyDown(btn1, { key: "Enter" });
    expect(unlockPathInput.value).toBe("/tmp/qa-verify-beta/household.caishen");
    expect(document.activeElement).toBe(passphraseInput);

    // Pressing Space on recent ledger 2 selects it and focuses passphrase input
    btn2.focus();
    fireEvent.keyDown(btn2, { key: " " });
    expect(unlockPathInput.value).toBe("/tmp/qa-verify-gamma/retirement.caishen");
    expect(document.activeElement).toBe(passphraseInput);

    // Clicking recent ledger 0 selects it and focuses passphrase input
    await user.click(screen.getByTestId("recent-book-select-0"));
    expect(unlockPathInput.value).toBe("/tmp/qa-verify-alpha/CaiShen");
    expect(document.activeElement).toBe(passphraseInput);
  });

  it("clears a displayed unlock or create error banner immediately when editing path, passphrase, confirm passphrase, or switching tabs", async () => {
    const user = userEvent.setup();
    renderUnlockScreen({
      wrongPassphrase: true,
      nonEmptyPaths: ["/tmp/qa-verify-occupied"],
    });

    // Trigger an unlock error
    const passphraseInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    await user.type(passphraseInput, "qa-verify-wrong-secret");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));

    expect(await screen.findByTestId("auth-error-banner")).toBeInTheDocument();

    // Editing passphrase clears the error immediately
    await user.type(passphraseInput, "a");
    expect(screen.queryByTestId("auth-error-banner")).not.toBeInTheDocument();

    // Trigger unlock error again, then clear by editing book path
    await user.click(screen.getByRole("button", { name: "Unlock book" }));
    expect(await screen.findByTestId("auth-error-banner")).toBeInTheDocument();

    const pathInput = screen.getByTestId("unlock-path-input") as HTMLInputElement;
    await user.type(pathInput, "-next");
    expect(screen.queryByTestId("auth-error-banner")).not.toBeInTheDocument();

    // Switch to Create tab and trigger a directory_not_empty error
    await user.click(screen.getByRole("tab", { name: "Create new book" }));
    const createPathInput = screen.getByTestId("create-path-input") as HTMLInputElement;
    const createPassInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    const createConfirmInput = screen.getByLabelText("Confirm passphrase") as HTMLInputElement;

    await user.type(createPathInput, "/tmp/qa-verify-occupied");
    await user.type(createPassInput, "qa-verify-passphrase");
    await user.type(createConfirmInput, "qa-verify-passphrase");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Create encrypted book" }));

    expect(await screen.findByTestId("auth-error-banner")).toBeInTheDocument();

    // Editing confirm passphrase clears the error immediately
    await user.type(createConfirmInput, "x");
    expect(screen.queryByTestId("auth-error-banner")).not.toBeInTheDocument();

    // Trigger create error again, then verify switching tabs clears it
    await user.clear(createConfirmInput);
    await user.type(createPassInput, "qa-verify-passphrase");
    await user.type(createConfirmInput, "qa-verify-passphrase");
    await user.click(screen.getByRole("button", { name: "Create encrypted book" }));
    expect(await screen.findByTestId("auth-error-banner")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Unlock book" }));
    await waitFor(() => {
      expect(screen.queryByTestId("auth-error-banner")).not.toBeInTheDocument();
    });
  });

  it("shows unlock-capslock-warning pill on Unlock and Create passphrase inputs and clears on off, blur, or tab switch", async () => {
    const user = userEvent.setup();
    renderUnlockScreen();

    // 1. Unlock tab passphrase input
    const unlockPassInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    expect(screen.queryByTestId("unlock-capslock-warning")).not.toBeInTheDocument();

    fireEvent.keyDown(unlockPassInput, { key: "A", modifierCapsLock: true });
    const unlockPill = screen.getByTestId("unlock-capslock-warning");
    expect(unlockPill).toBeInTheDocument();
    expect(unlockPill).toHaveTextContent("Caps Lock is on");
    expect(unlockPill).toHaveAttribute("role", "status");
    expect(unlockPill).toHaveAttribute("aria-live", "polite");

    // Turning Caps Lock off hides the pill
    fireEvent.keyUp(unlockPassInput, { key: "CapsLock", modifierCapsLock: false });
    expect(screen.queryByTestId("unlock-capslock-warning")).not.toBeInTheDocument();

    // Re-enable Caps Lock and verify blur clears it
    fireEvent.keyUp(unlockPassInput, { key: "CapsLock", modifierCapsLock: true });
    expect(screen.getByTestId("unlock-capslock-warning")).toBeInTheDocument();
    fireEvent.blur(unlockPassInput);
    expect(screen.queryByTestId("unlock-capslock-warning")).not.toBeInTheDocument();

    // Re-enable Caps Lock and verify tab switch clears it
    fireEvent.keyDown(unlockPassInput, { key: "A", modifierCapsLock: true });
    expect(screen.getByTestId("unlock-capslock-warning")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Create new book" }));
    expect(screen.queryByTestId("unlock-capslock-warning")).not.toBeInTheDocument();

    // 2. Create tab passphrase input
    const createPassInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    fireEvent.keyDown(createPassInput, { key: "A", modifierCapsLock: true });
    expect(screen.getByTestId("unlock-capslock-warning")).toHaveTextContent("Caps Lock is on");
    fireEvent.blur(createPassInput);
    expect(screen.queryByTestId("unlock-capslock-warning")).not.toBeInTheDocument();

    // 3. Create tab confirm passphrase input
    const createConfirmInput = screen.getByLabelText("Confirm passphrase") as HTMLInputElement;
    fireEvent.keyDown(createConfirmInput, { key: "A", modifierCapsLock: true });
    const confirmPill = screen.getByTestId("create-confirm-capslock-warning");
    expect(confirmPill).toHaveTextContent("Caps Lock is on");
    expect(confirmPill).toHaveAttribute("role", "status");
    expect(confirmPill).toHaveAttribute("aria-live", "polite");
    expect(confirmPill).toHaveAttribute("id", "create-passphrase-confirm-caps-lock");
    expect(createConfirmInput.getAttribute("aria-describedby")).toContain(
      "create-passphrase-confirm-caps-lock",
    );

    fireEvent.blur(createConfirmInput);
    expect(screen.queryByTestId("create-confirm-capslock-warning")).not.toBeInTheDocument();
    expect(screen.queryByTestId("unlock-capslock-warning")).not.toBeInTheDocument();
  });

  it("restores focus to the unlock passphrase after a failed Open while still on the Open tab", async () => {
    const user = userEvent.setup();
    renderUnlockScreen({ wrongPassphrase: true });

    const passphraseInput = document.getElementById("unlock-passphrase") as HTMLInputElement;
    expect(passphraseInput).toBeTruthy();
    await user.type(passphraseInput, "qa-verify-wrong-secret");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));

    expect(await screen.findByTestId("auth-error-banner")).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toBe(document.getElementById("unlock-passphrase"));
    });
  });

  it("does not steal focus back to Open when Create is selected while Open is still pending", async () => {
    const user = userEvent.setup();
    let rejectOpen: (reason?: unknown) => void = () => {};
    const backend = createMockBackend({
      unlocked: false,
      settings: {
        recent_books: RECENT_LEDGER_PATHS,
      },
    });
    const openBook = vi.fn(
      () =>
        new Promise<BookStatusDto>((_resolve, reject) => {
          rejectOpen = reject;
        }),
    );
    const client = { ...backend.client, openBook };
    const settings: DeviceSettingsDto = {
      ...DEFAULT_SETTINGS,
      recent_books: RECENT_LEDGER_PATHS,
    };

    render(
      <I18nProvider initialLocale="en">
        <UnlockScreen
          client={client}
          settings={settings}
          onUpdateSettings={vi.fn()}
          onOpenSettings={vi.fn()}
          onUnlocked={vi.fn()}
        />
      </I18nProvider>,
    );

    const passphraseInput = document.getElementById("unlock-passphrase") as HTMLInputElement;
    await user.type(passphraseInput, "qa-verify-pending-secret");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));

    const createTab = screen.getByRole("tab", { name: "Create new book" });
    await user.click(createTab);
    expect(document.activeElement).toBe(createTab);
    expect(screen.getByTestId("create-path-input")).toBeInTheDocument();

    await act(async () => {
      rejectOpen({
        code: "invalid_passphrase",
        message: "Wrong passphrase",
      });
    });

    expect(screen.queryByTestId("auth-error-banner")).not.toBeInTheDocument();
    expect(document.getElementById("unlock-passphrase")).toBeNull();
    expect(document.activeElement).toBe(createTab);
    expect(screen.getByTestId("create-path-input")).toBeInTheDocument();
  });

  it("keeps data-password-input and autoComplete when unlock and create passphrase fields are revealed", async () => {
    const user = userEvent.setup();
    renderUnlockScreen();

    const unlockInput = document.getElementById("unlock-passphrase") as HTMLInputElement;
    expect(unlockInput).toHaveAttribute("type", "password");
    expect(unlockInput).toHaveAttribute("data-password-input", "true");
    expect(unlockInput).toHaveAttribute("autocomplete", "current-password");

    await user.click(screen.getByTestId("unlock-passphrase-toggle-btn"));
    expect(unlockInput).toHaveAttribute("type", "text");
    expect(unlockInput).toHaveAttribute("data-password-input", "true");
    expect(unlockInput).toHaveAttribute("autocomplete", "current-password");

    await user.click(screen.getByRole("tab", { name: "Create new book" }));
    const createInput = document.getElementById("create-passphrase") as HTMLInputElement;
    const confirmInput = document.getElementById("create-passphrase-confirm") as HTMLInputElement;
    expect(createInput).toHaveAttribute("type", "password");
    expect(createInput).toHaveAttribute("data-password-input", "true");
    expect(createInput).toHaveAttribute("autocomplete", "new-password");
    expect(confirmInput).toHaveAttribute("type", "password");
    expect(confirmInput).toHaveAttribute("data-password-input", "true");
    expect(confirmInput).toHaveAttribute("autocomplete", "new-password");

    await user.click(screen.getByTestId("create-passphrase-toggle-btn"));
    expect(createInput).toHaveAttribute("type", "text");
    expect(createInput).toHaveAttribute("data-password-input", "true");
    expect(createInput).toHaveAttribute("autocomplete", "new-password");
    expect(confirmInput).toHaveAttribute("type", "text");
    expect(confirmInput).toHaveAttribute("data-password-input", "true");
    expect(confirmInput).toHaveAttribute("autocomplete", "new-password");
  });
});
