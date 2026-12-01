// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialogProvider, useConfirmDialog } from "@/components/ConfirmDialog";
import { OwnerColorPicker, OWNER_COLOR_SWATCHES } from "@/components/OwnerColorPicker";
import { PasswordInput } from "@/components/PasswordInput";
import { RowDetailDrawer } from "@/components/RowDetailDrawer";
import { SettingsPage } from "@/components/SettingsPage";
import { ToastProvider, useToast } from "@/components/ToastProvider";
import { UnlockScreen } from "@/components/UnlockScreen";
import { useGlobalShortcuts } from "@/hooks/useGlobalShortcuts";
import {
  getMoneyExpressionPreview,
  parseOptionalMoneyMinor,
  parseRequiredMoneyMinor,
} from "@/components/formHelpers";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

function ConfirmProbe({
  respectDeleteSetting = true,
  confirmBeforeDelete,
  onResult,
}: {
  respectDeleteSetting?: boolean;
  confirmBeforeDelete?: boolean;
  onResult: (value: boolean) => void;
}) {
  const { confirm } = useConfirmDialog();
  return (
    <button
      type="button"
      data-testid="probe-trigger"
      onClick={() => {
        void confirm({
          title: "Confirm test action",
          message: "Proceed with test action?",
          warning: "Extra caution note.",
          confirmLabel: "Yes, proceed",
          cancelLabel: "Keep item",
          respectDeleteSetting,
          confirmBeforeDelete,
        }).then(onResult);
      }}
    >
      Trigger
    </button>
  );
}

describe("Wave 3: ConfirmDialog, reversible Close Undo, PasswordInput, OwnerColorPicker, and Boxes inline math", () => {
  it("renders themed ConfirmDialog with Cancel LEFT / Confirm RIGHT, handles Escape/backdrop/confirm/cancel, respects confirmBeforeDelete, and dismisses on lockEpoch", async () => {
    const user = userEvent.setup();
    const results: boolean[] = [];

    const renderProbe = (lockEpoch: number, confirmBeforeDelete = true) => (
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={confirmBeforeDelete} lockEpoch={lockEpoch}>
          <ConfirmProbe onResult={(v) => results.push(v)} />
        </ConfirmDialogProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderProbe(1, true));

    // Open -> verify role="alertdialog", Cancel LEFT / Confirm RIGHT order
    await user.click(screen.getByTestId("probe-trigger"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByTestId("confirm-dialog-warning")).toHaveTextContent(
      "Extra caution note.",
    );
    const footer = dialog.querySelector(".confirm-dialog-footer")!;
    const footerBtns = within(footer as HTMLElement).getAllByRole("button");
    expect(footerBtns[0]).toHaveTextContent("Keep item");
    expect(footerBtns[1]).toHaveTextContent("Yes, proceed");

    // Cancel resolves false
    await user.click(screen.getByTestId("confirm-dialog-cancel"));
    await waitFor(() => expect(results).toEqual([false]));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    // Confirm resolves true
    await user.click(screen.getByTestId("probe-trigger"));
    await user.click(await screen.findByTestId("confirm-dialog-confirm"));
    await waitFor(() => expect(results).toEqual([false, true]));

    // Backdrop click cancels cleanly ONLY when mousedown started on the backdrop (prevents drag-off ghost-cancel)
    await user.click(screen.getByTestId("probe-trigger"));
    const backdrop = await screen.findByTestId("confirm-dialog-backdrop");
    const activeDialog = screen.getByRole("alertdialog");
    expect(activeDialog.getAttribute("aria-describedby")).toContain(
      within(activeDialog).getByTestId("confirm-dialog-warning").id,
    );
    fireEvent.mouseDown(activeDialog);
    fireEvent.click(backdrop);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    await waitFor(() => expect(results).toEqual([false, true, false]));

    // Synchronous lockEpoch dismissal cancels pending dialog immediately
    await user.click(screen.getByTestId("probe-trigger"));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    rerender(renderProbe(2, true));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(results).toEqual([false, true, false, false]));

    // When confirmBeforeDelete=false and respectDeleteSetting=true, skips dialog and resolves true
    rerender(renderProbe(2, false));
    await user.click(screen.getByTestId("probe-trigger"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(results).toEqual([false, true, false, false, true]));
  });

  it("executes reversible Close in RowDetailDrawer with a timed Undo toast that reopens the account", async () => {
    const user = userEvent.setup();
    const row = makeQaRow({
      id: 42,
      name: "qa-verify-close-undo",
      kind: "checking",
      balance_minor: "0",
      converted_balance_minor: "0",
      version: 3,
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [row],
    });
    const closeSpy = vi.spyOn(backend.client, "closeAccount");
    const reopenSpy = vi.spyOn(backend.client, "reopenAccount");
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);

    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={true} lockEpoch={1}>
          <ToastProvider>
            <RowDetailDrawer
              client={backend.client}
              row={row}
              lockEpoch={1}
              today="2026-11-26"
              onClose={vi.fn()}
              onDataUpdated={onDataUpdated}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByTestId("detail-close-account-btn"));
    await waitFor(() => expect(closeSpy).toHaveBeenCalledWith(42, "2026-11-26", 3));
    const undoBtn = await screen.findByRole("button", { name: "Undo" });
    await user.click(undoBtn);
    await waitFor(() => expect(reopenSpy).toHaveBeenCalledTimes(1));
  });

  it("supports uncontrolled reveal/hide and synchronous lockEpoch re-hide in PasswordInput", async () => {
    const user = userEvent.setup();
    function Harness({ lockEpoch }: { lockEpoch: number }) {
      const [val, setVal] = useState("qa-verify-secret-123");
      return (
        <I18nProvider initialLocale="en">
          <PasswordInput
            id="qa-secret-input"
            value={val}
            onChange={setVal}
            showCapsLock={false}
            lockEpoch={lockEpoch}
            inputTestId="qa-pw-input"
            toggleTestId="qa-pw-toggle"
          />
        </I18nProvider>
      );
    }

    const { rerender } = render(<Harness lockEpoch={1} />);
    const input = screen.getByTestId("qa-pw-input") as HTMLInputElement;
    const toggle = screen.getByTestId("qa-pw-toggle");
    expect(input.type).toBe("password");
    expect(input).toHaveAttribute("data-password-input", "true");
    expect(input).toHaveAttribute("spellcheck", "false");
    expect(input).toHaveAttribute("autocorrect", "off");
    expect(input).toHaveAttribute("autocapitalize", "none");

    await user.click(toggle);
    expect(input.type).toBe("text");
    expect(toggle).toHaveTextContent("Hide");

    // Lock-epoch bump synchronously re-masks revealed value
    rerender(<Harness lockEpoch={2} />);
    expect(input.type).toBe("password");
    expect(toggle).toHaveTextContent("Reveal");
  });

  it("navigates OwnerColorPicker with keyboard arrows and announces localized color names", async () => {
    const user = userEvent.setup();
    function ColorHarness() {
      const [color, setColor] = useState<string>(OWNER_COLOR_SWATCHES[0]!);
      return (
        <I18nProvider initialLocale="en">
          <OwnerColorPicker
            value={color}
            onChange={setColor}
            showSelectedName
            showPreview
            previewName="QA Owner"
            swatchesTestId="picker-swatches"
            selectedNameTestId="picker-color-name"
            previewTestId="picker-preview"
          />
        </I18nProvider>
      );
    }

    render(<ColorHarness />);
    expect(screen.getByTestId("picker-color-name")).toHaveTextContent("Blue");
    const blue = screen.getByRole("radio", { name: "Blue" });
    blue.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByTestId("picker-color-name")).toHaveTextContent("Emerald");
    expect(screen.getByRole("radio", { name: "Emerald" })).toHaveAttribute("aria-checked", "true");
  });

  it("evaluates exact BigInt inline balance math expressions in Boxes form helpers without JS floats", () => {
    expect(parseOptionalMoneyMinor("1000 + 250.50 - 50.50", 2, "en-US")).toBe("120000");
    expect(parseRequiredMoneyMinor("0.10 + 0.20", 2, "en-US")).toBe("30");
    expect(parseOptionalMoneyMinor("", 2, "en-US")).toBeNull();
    expect(() => parseRequiredMoneyMinor("100 * 2", 2, "en-US")).toThrow();
    expect(
      getMoneyExpressionPreview(
        "1000 + 250.50",
        2,
        "USD",
        "en-US",
        (minor) => `$${(Number(minor) / 100).toFixed(2)}`,
      ),
    ).toBe("= $1250.50");
    expect(
      getMoneyExpressionPreview("1250.50", 2, "USD", "en-US", () => "$1250.50"),
    ).toBeNull();
  });

  it("shows an Unsaved pill on Settings -> Book & Security when book settings are edited", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider lockEpoch={1}>
          <ToastProvider>
            <SettingsPage
              client={backend.client}
              settings={DEFAULT_SETTINGS}
              onUpdateSettings={vi.fn()}
              unlocked={true}
              bookStatus={{
                unlocked: true,
                mode: "embedded",
                path: "/books/qa.caishen",
                host_url: null,
                reporting_currency: "USD",
                time_zone: "UTC",
                idle_minutes: 5,
                fresh_days: 30,
                aging_days: 60,
                include_entities: false,
              }}
              initialBlade="ledger-security"
              onBack={vi.fn()}
              lockEpoch={1}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("settings-book-unsaved-pill")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("settings-idle-preset-15"));
    expect(await screen.findByTestId("settings-book-unsaved-pill")).toHaveTextContent("Unsaved");
  });

  it("fails closed when useConfirmDialog is invoked outside ConfirmDialogProvider", async () => {
    const user = userEvent.setup();
    const results: boolean[] = [];
    render(
      <I18nProvider initialLocale="en">
        <ConfirmProbe onResult={(v) => results.push(v)} />
      </I18nProvider>,
    );
    await user.click(screen.getByTestId("probe-trigger"));
    await waitFor(() => expect(results).toEqual([false]));
  });

  it("defaults ConfirmDialogProvider confirmBeforeDelete to fail-closed true when omitted", async () => {
    const user = userEvent.setup();
    const results: boolean[] = [];
    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider lockEpoch={1}>
          <ConfirmProbe onResult={(v) => results.push(v)} />
        </ConfirmDialogProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByTestId("probe-trigger"));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-dialog-cancel"));
    await waitFor(() => expect(results).toEqual([false]));
  });

  it("drops late async toasts in ToastProvider while locked or with a stale expectedEpoch", async () => {
    const user = userEvent.setup();
    let capturedEpoch = -1;

    function ToastLockProbe() {
      const { pushToast, clearToasts, setLocked, getToastEpoch } = useToast();
      return (
        <div>
          <button
            type="button"
            data-testid="probe-capture-epoch"
            onClick={() => {
              capturedEpoch = getToastEpoch();
            }}
          >
            Capture
          </button>
          <button
            type="button"
            data-testid="probe-clear"
            onClick={() => clearToasts()}
          >
            Clear
          </button>
          <button
            type="button"
            data-testid="probe-lock"
            onClick={() => setLocked(true)}
          >
            Lock
          </button>
          <button
            type="button"
            data-testid="probe-unlock"
            onClick={() => setLocked(false)}
          >
            Unlock
          </button>
          <button
            type="button"
            data-testid="probe-push-stale"
            onClick={() =>
              pushToast({
                kind: "success",
                text: "qa-verify-stale-toast",
                expectedEpoch: capturedEpoch,
              })
            }
          >
            Push Stale
          </button>
          <button
            type="button"
            data-testid="probe-push-fresh"
            onClick={() =>
              pushToast({
                kind: "success",
                text: "qa-verify-fresh-toast",
              })
            }
          >
            Push Fresh
          </button>
        </div>
      );
    }

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ToastLockProbe />
        </ToastProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByTestId("probe-capture-epoch"));
    await user.click(screen.getByTestId("probe-clear"));
    await user.click(screen.getByTestId("probe-push-stale"));
    expect(screen.queryByText("qa-verify-stale-toast")).not.toBeInTheDocument();

    // Locking suppresses all new toasts until unlocked
    await user.click(screen.getByTestId("probe-lock"));
    await user.click(screen.getByTestId("probe-push-fresh"));
    expect(screen.queryByText("qa-verify-fresh-toast")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("probe-unlock"));
    await user.click(screen.getByTestId("probe-push-fresh"));
    expect(await screen.findByText("qa-verify-fresh-toast")).toBeInTheDocument();
  });

  it("purges typed UnlockScreen password and re-hides visibility when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false, today: "2026-11-28" });

    const renderUnlock = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider lockEpoch={lockEpoch}>
          <ToastProvider>
            <UnlockScreen
              client={backend.client}
              lockEpoch={lockEpoch}
              initialMode="embedded"
              initialPath="/books/qa-verify.caishen"
              settings={DEFAULT_SETTINGS}
              onUpdateSettings={vi.fn()}
              onOpenSettings={vi.fn()}
              onUnlocked={vi.fn()}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderUnlock(1));
    const pwInput = document.getElementById("unlock-passphrase") as HTMLInputElement;
    const toggleBtn = screen.getByTestId("unlock-passphrase-toggle-btn");

    await user.type(pwInput, "qa-verify-secret-pass");
    await user.click(toggleBtn);
    expect(pwInput.value).toBe("qa-verify-secret-pass");
    expect(pwInput.type).toBe("text");

    rerender(renderUnlock(2));
    expect(pwInput.value).toBe("");
    expect(pwInput.type).toBe("password");
  });

  it("blocks Alt+number and Ctrl+K global shortcuts while ConfirmDialog alertdialog is open", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onFocusSearch = vi.fn();

    function ShortcutWithConfirmProbe() {
      useGlobalShortcuts({
        enabled: true,
        onFocusSearch,
        onLockBook: vi.fn(),
        onNavigateToScreen: onNavigate,
      });
      return <ConfirmProbe onResult={vi.fn()} />;
    }

    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={true} lockEpoch={1}>
          <ShortcutWithConfirmProbe />
        </ConfirmDialogProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByTestId("probe-trigger"));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "1", code: "Digit1", altKey: true });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onFocusSearch).not.toHaveBeenCalled();

    // Closing the alertdialog restores shortcuts immediately
    await user.click(screen.getByTestId("confirm-dialog-cancel"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(onFocusSearch).toHaveBeenCalledTimes(1);
  });
});
