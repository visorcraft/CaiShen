// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AboutModal } from "@/components/AboutModal";
import { AddAccountDialog } from "@/components/AddAccountDialog";
import { AddPersonDialog } from "@/components/AddPersonDialog";
import { CustomColumnsModal } from "@/components/CustomColumnsModal";
import { LockCurtain } from "@/components/LockCurtain";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createClient, IpcClientError, type IpcTransport } from "@/ipc/client";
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

const ACCOUNT_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-primary",
    preferred_name: "qa-verify-primary",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-partner",
    preferred_name: "qa-verify-partner",
    kind: "adult",
    color: "#E11D48",
    relationship: null,
    archived: false,
  },
];

function renderAccount(people: PersonDto[] = [ACCOUNT_PEOPLE[0]!], onRequestAddPerson?: () => void) {
  const onClose = vi.fn();
  const backend = createMockBackend({ unlocked: true });
  render(
    <I18nProvider initialLocale="en">
      <AddAccountDialog
        open
        client={backend.client}
        people={people}
        currencies={[{ code: "USD", scale: 2 }]}
        defaultCurrency="USD"
        onClose={onClose}
        onCreated={vi.fn()}
        onLockedError={vi.fn()}
        onRequestAddPerson={onRequestAddPerson}
      />
    </I18nProvider>,
  );
  return { onClose };
}

describe("#068 dirty draft guards, zero-owner add person, and localized swatches", () => {
  it("keeps a dirty account draft open on backdrop click and still closes from Cancel and Escape", () => {
    const { onClose } = renderAccount();
    const dialog = () => screen.getByRole("dialog", { name: "Add account or card" });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "qa-verify-draft" } });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: " " } });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "" } });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "credit_card" } });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "checking" } });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(3);

    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "EUR" } });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "USD" } });
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(4);

    fireEvent.click(screen.getByRole("checkbox", { name: "Business account" }));
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(4);
    fireEvent.click(screen.getByRole("checkbox", { name: "Business account" }));
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(4);

    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
    expect(onClose).toHaveBeenCalledTimes(5);
    fireEvent.keyDown(screen.getByLabelText("Account name"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(6);
  });

  it("treats an added joint owner as dirty and a primary-owner change as clean", () => {
    const { onClose } = renderAccount(ACCOUNT_PEOPLE);
    const dialog = screen.getByRole("dialog", { name: "Add account or card" });
    fireEvent.change(screen.getByLabelText("Primary owner"), { target: { value: "2" } });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    const { onClose: onCloseAgain } = renderAccount(ACCOUNT_PEOPLE);
    const chip = screen.getAllByTestId("additional-owner-chip-2").at(-1)!;
    fireEvent.click(within(chip).getByRole("checkbox"));
    fireEvent.click(screen.getAllByRole("dialog", { name: "Add account or card" }).at(-1)!);
    expect(onCloseAgain).not.toHaveBeenCalled();
  });

  it("offers a zero-owner Add person action and keeps backdrop dismissal off while submit is in flight", async () => {
    const onRequestAddPerson = vi.fn();
    const requested = renderAccount([], onRequestAddPerson);
    expect(screen.getByText("Add a person before creating an account.")).toBeInTheDocument();
    const addPerson = screen.getByTestId("add-account-need-person-btn");
    expect(addPerson).toHaveAttribute("data-autofocus", "true");
    expect(addPerson).toHaveClass("btn-primary");
    fireEvent.click(addPerson);
    expect(onRequestAddPerson).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(addPerson, { key: "Escape" });
    expect(requested.onClose).toHaveBeenCalledTimes(1);

    renderAccount([]);
    expect(screen.getAllByText("Add a person before creating an account.")).toHaveLength(2);
    expect(screen.getAllByTestId("add-account-need-person-btn")).toHaveLength(1);

    const backend = createMockBackend({ unlocked: true, people: [ACCOUNT_PEOPLE[0]!] });
    const gate = deferred();
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "create_account") {
          await gate.promise;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const onClose = vi.fn();
    const onCreated = vi.fn();
    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          client={createClient(transport)}
          people={[ACCOUNT_PEOPLE[0]!]}
          currencies={[{ code: "USD", scale: 2 }]}
          defaultCurrency="USD"
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );
    const dialogs = screen.getAllByRole("dialog", { name: "Add account or card" });
    const accountDialog = dialogs.at(-1)!;
    fireEvent.change(within(accountDialog).getByLabelText("Account name"), {
      target: { value: "qa-verify-inflight" },
    });
    fireEvent.click(within(accountDialog).getByRole("button", { name: "Save" }));
    fireEvent.click(accountDialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(accountDialog).getAllByRole("button", { name: "Cancel" })[0]!);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
    });
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("guards a dirty person draft, names every swatch, and drops a late create after lock", async () => {
    const backend = createMockBackend({ unlocked: true });
    const onClose = vi.fn();
    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <AddPersonDialog
            open
            client={backend.client}
            onClose={onClose}
            onCreated={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    const dialog = screen.getByRole("dialog", { name: "Add person" });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    const names = ["Blue", "Emerald", "Purple", "Amber", "Rose", "Teal", "Indigo", "Orange", "Sky", "Gold"];
    const swatches = within(screen.getByTestId("person-color-swatches")).getAllByRole("radio");
    expect(swatches).toHaveLength(names.length);
    names.forEach((name, index) => {
      expect(swatches[index]).toHaveAttribute("aria-label", name);
      expect(swatches[index]).toHaveAttribute("data-color-name", name);
      expect(swatches[index]).toHaveAttribute("aria-checked", index === 0 ? "true" : "false");
    });
    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("Blue");
    fireEvent.click(screen.getByRole("radio", { name: "Rose" }));
    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("Rose");
    expect(screen.getByRole("radio", { name: "Rose" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("radio", { name: "Blue" }));
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.change(screen.getByLabelText("Legal name"), { target: { value: "qa-verify-person" } });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "entity" } });
    fireEvent.change(screen.getByLabelText("Legal name"), { target: { value: "" } });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "adult" } });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
    expect(onClose).toHaveBeenCalledTimes(4);
    fireEvent.keyDown(screen.getByLabelText("Legal name"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(5);
    unmount();

    const gate = deferred();
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "create_person") {
          await gate.promise;
          throw new IpcClientError("locked");
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const onCreated = vi.fn();
    const onLockedError = vi.fn();
    const lateClose = vi.fn();
    const view = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <AddPersonDialog
            open
            lockEpoch={lockEpoch}
            client={createClient(transport)}
            onClose={lateClose}
            onCreated={onCreated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>
    );
    const late = render(view(1));
    const personDialog = screen.getByRole("dialog", { name: "Add person" });
    fireEvent.change(within(personDialog).getByLabelText("Legal name"), {
      target: { value: "qa-verify-late" },
    });
    fireEvent.change(within(personDialog).getByLabelText("Preferred name"), {
      target: { value: "qa-verify-late" },
    });
    fireEvent.click(within(personDialog).getByRole("button", { name: "Save" }));
    fireEvent.click(personDialog);
    expect(lateClose).not.toHaveBeenCalled();
    late.rerender(view(2));
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onCreated).not.toHaveBeenCalled();
    expect(lateClose).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
    expect(screen.queryByText(/Added qa-verify-late/)).not.toBeInTheDocument();
  });
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
