// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AboutModal } from "@/components/AboutModal";
import { AddAccountDialog } from "@/components/AddAccountDialog";
import { AddPersonDialog } from "@/components/AddPersonDialog";
import { CustomColumnsModal } from "@/components/CustomColumnsModal";
import { LockCurtain } from "@/components/LockCurtain";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const SAMPLE_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-primary",
    preferred_name: "qa-verify-primary",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
];

describe("QoL Iteration 079: Modal & Dialog Primary Autofocus, Ctrl/Cmd+Enter Submit & Focus Restoration", () => {
  it("autofocuses primary input in AddPersonDialog, submits on Ctrl+Enter / Cmd+Enter without double-submit when busy, and restores focus to opener", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, people: SAMPLE_PEOPLE });

    const releaseRef: { current: (() => void) | null } = { current: null };
    let createCalls = 0;
    const slowTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "create_person") {
          createCalls += 1;
          await new Promise<void>((resolve) => {
            releaseRef.current = resolve;
          });
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const client = createClient(slowTransport);
    const onCreated = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <I18nProvider initialLocale="en">
          <button
            type="button"
            data-testid="open-person-trigger"
            onClick={() => setOpen(true)}
          >
            Open Add Person
          </button>
          <AddPersonDialog
            open={open}
            client={client}
            onClose={() => setOpen(false)}
            onCreated={onCreated}
            onLockedError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);

    const trigger = screen.getByTestId("open-person-trigger");
    trigger.focus();
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Add person" });
    const legalInput = within(dialog).getByLabelText("Legal name") as HTMLInputElement;

    // Primary editable input is autofocused on open (not the Cancel button).
    expect(document.activeElement).toBe(legalInput);

    // Escape closes dialog and restores focus to the trigger button.
    fireEvent.keyDown(legalInput, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add person" })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(trigger);

    // Reopen, fill fields, and trigger Cmd+Enter -> submits once; repeated Ctrl+Enter while busy is ignored.
    await user.click(trigger);
    const reopened = await screen.findByRole("dialog", { name: "Add person" });
    const reopenedLegal = within(reopened).getByLabelText("Legal name") as HTMLInputElement;
    const reopenedPreferred = within(reopened).getByLabelText("Preferred name") as HTMLInputElement;
    expect(document.activeElement).toBe(reopenedLegal);

    fireEvent.change(reopenedLegal, { target: { value: "qa-verify-new-legal" } });
    fireEvent.change(reopenedPreferred, { target: { value: "qa-verify-new" } });
    fireEvent.keyDown(reopenedPreferred, { key: "Enter", metaKey: true });

    await waitFor(() => {
      expect(createCalls).toBe(1);
    });

    // While submitting (aria-busy + disabled submit button), Ctrl+Enter must NOT double-submit.
    fireEvent.keyDown(reopenedPreferred, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(reopenedPreferred, { key: "Enter", metaKey: true });
    expect(createCalls).toBe(1);

    releaseRef.current?.();
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog", { name: "Add person" })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("autofocuses column name input in CustomColumnsModal, submits via Ctrl+Enter, and restores focus on Escape", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, people: SAMPLE_PEOPLE });
    const onDataUpdated = vi.fn(async () => {});

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <I18nProvider initialLocale="en">
          <button
            type="button"
            data-testid="open-ccol-trigger"
            onClick={() => setOpen(true)}
          >
            Manage Custom Columns
          </button>
          <CustomColumnsModal
            open={open}
            client={backend.client}
            definitions={[]}
            defaultRegister="account"
            onClose={() => setOpen(false)}
            onDataUpdated={onDataUpdated}
            onLockedError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);

    const trigger = screen.getByTestId("open-ccol-trigger");
    trigger.focus();
    await user.click(trigger);

    const modal = await screen.findByTestId("custom-columns-modal");
    const nameInput = within(modal).getByLabelText("Column name") as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    fireEvent.change(nameInput, { target: { value: "qa-verify-col" } });
    fireEvent.keyDown(nameInput, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(
        backend.calls.some((call) => call.command === "create_custom_column_def"),
      ).toBe(true);
    });
    expect(onDataUpdated).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(modal, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("custom-columns-modal")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("submits AddAccountDialog via Cmd+Enter from inside textarea and restores focus to opener", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, people: SAMPLE_PEOPLE });
    const onCreated = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <I18nProvider initialLocale="en">
          <button
            type="button"
            data-testid="open-acct-trigger"
            onClick={() => setOpen(true)}
          >
            Open Add Account
          </button>
          <AddAccountDialog
            open={open}
            client={backend.client}
            people={SAMPLE_PEOPLE}
            currencies={[{ code: "USD", scale: 2 }]}
            defaultCurrency="USD"
            onClose={() => setOpen(false)}
            onCreated={onCreated}
            onLockedError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);

    const trigger = screen.getByTestId("open-acct-trigger");
    trigger.focus();
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Add account or card" });
    const nameInput = within(dialog).getByLabelText("Account name") as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    fireEvent.change(nameInput, { target: { value: "qa-verify-cmd-enter" } });
    const notesTextarea = within(dialog).getByLabelText("Ordinary notes (searchable)");
    fireEvent.change(notesTextarea, { target: { value: "Cmd+Enter note" } });
    fireEvent.keyDown(notesTextarea, { key: "Enter", metaKey: true });

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog", { name: "Add account or card" })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("focuses Close button in non-input AboutModal and restores focus on Escape, while never stealing focus from LockCurtain", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, people: SAMPLE_PEOPLE });

    function Harness() {
      const [open, setOpen] = useState(false);
      const [locked, setLocked] = useState(false);
      return (
        <I18nProvider initialLocale="en">
          <button
            type="button"
            data-testid="open-about-trigger"
            onClick={() => setOpen(true)}
          >
            Open About
          </button>
          <button
            type="button"
            data-testid="simulate-lock-btn"
            onClick={() => {
              setLocked(true);
              setOpen(false);
            }}
          >
            Simulate Lock
          </button>
          <AboutModal
            open={open}
            client={backend.client}
            onClose={() => setOpen(false)}
          />
          {locked && (
            <LockCurtain
              reason="manual"
              idleMinutes={5}
              onProceedToUnlock={vi.fn()}
            />
          )}
        </I18nProvider>
      );
    }

    render(<Harness />);

    const trigger = screen.getByTestId("open-about-trigger");
    trigger.focus();
    await user.click(trigger);

    const aboutModal = await screen.findByTestId("about-modal");
    const closeBtn = within(aboutModal).getByRole("button", { name: "Close" });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.keyDown(closeBtn, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("about-modal")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(trigger);

    // Reopen AboutModal, then lock the book: LockCurtain mounts and retains focus
    // instead of letting the closing AboutModal steal focus back to the trigger.
    await user.click(trigger);
    await screen.findByTestId("about-modal");
    fireEvent.click(screen.getByTestId("simulate-lock-btn"));

    const curtain = await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByTestId("about-modal")).not.toBeInTheDocument();
    expect(curtain.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(trigger);
  });
});
