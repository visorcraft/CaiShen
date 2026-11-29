// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  AddAccountDialog,
  defaultAccountKindForScreen,
} from "@/components/AddAccountDialog";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CreateAccountReq, PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const TWO_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-one",
    preferred_name: "qa-verify-one",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-two",
    preferred_name: "qa-verify-two",
    kind: "adult",
    color: "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-archived",
    preferred_name: "qa-verify-archived",
    kind: "adult",
    color: "#888888",
    relationship: null,
    archived: true,
  },
];

describe("QoL Iteration 028: AddAccountDialog Smart Defaults & Keyboard Ergonomics", () => {
  it("maps each screen ID to the expected default AccountKind with checking fallback", () => {
    const cases: Array<[ActiveScreen, string]> = [
      ["credit-cards", "credit_card"],
      ["bank-accounts", "checking"],
      ["investments", "brokerage"],
      ["retirement", "retirement"],
      ["education", "education"],
      ["assets-property", "loan"],
      ["benefits", "checking"],
      ["register", "checking"],
      ["needs-review", "checking"],
      ["net-worth", "checking"],
      ["insurance", "checking"],
      ["budget", "checking"],
      ["contributions", "checking"],
      ["tax", "checking"],
      ["loyalty", "checking"],
      ["identity", "checking"],
      ["agenda", "checking"],
      ["backup-export", "checking"],
    ];

    for (const [screenId, expectedKind] of cases) {
      expect(defaultAccountKindForScreen(screenId)).toBe(expectedKind);
    }
  });

  it("pre-selects defaultKind, synced bucket, defaultPersonId, and focuses the Name input on open", () => {
    const backend = createMockBackend({ unlocked: true, people: TWO_PEOPLE });
    const onClose = vi.fn();
    const onCreated = vi.fn();
    const onLockedError = vi.fn();

    render(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          client={backend.client}
          people={TWO_PEOPLE}
          currencies={[{ code: "USD", scale: 2 }]}
          defaultCurrency="USD"
          defaultKind="credit_card"
          defaultPersonId={2}
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );

    const dialog = screen.getByRole("dialog", { name: "Add account or card" });
    const nameInput = within(dialog).getByLabelText("Account name") as HTMLInputElement;
    const kindSelect = within(dialog).getByLabelText("Kind") as HTMLSelectElement;
    const bucketSelect = within(dialog).getByLabelText("Bucket") as HTMLSelectElement;
    const ownerSelect = within(dialog).getByLabelText("Primary owner") as HTMLSelectElement;

    expect(kindSelect.value).toBe("credit_card");
    expect(bucketSelect.value).toBe("liability");
    expect(ownerSelect.value).toBe("2");
    expect(document.activeElement).toBe(nameInput);
  });

  it("updates defaults cleanly when closed and re-opened with different defaults and resets drafts on close", () => {
    const backend = createMockBackend({ unlocked: true, people: TWO_PEOPLE });
    const onClose = vi.fn();
    const onCreated = vi.fn();
    const onLockedError = vi.fn();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          client={backend.client}
          people={TWO_PEOPLE}
          currencies={[{ code: "USD", scale: 2 }]}
          defaultCurrency="USD"
          defaultKind="credit_card"
          defaultPersonId={2}
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );

    const nameInput = screen.getByLabelText("Account name") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Unsaved Draft" } });
    expect(nameInput.value).toBe("Unsaved Draft");

    // Close dialog (lock-purge / cancel safety).
    rerender(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open={false}
          client={backend.client}
          people={TWO_PEOPLE}
          currencies={[{ code: "USD", scale: 2 }]}
          defaultCurrency="USD"
          defaultKind="credit_card"
          defaultPersonId={2}
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Re-open with brokerage + archived person ID (falls back cleanly to first active person).
    rerender(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          client={backend.client}
          people={TWO_PEOPLE}
          currencies={[{ code: "USD", scale: 2 }]}
          defaultCurrency="USD"
          defaultKind="brokerage"
          defaultPersonId={3}
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );

    const reopenedDialog = screen.getByRole("dialog", { name: "Add account or card" });
    const reopenedName = within(reopenedDialog).getByLabelText("Account name") as HTMLInputElement;
    expect(reopenedName.value).toBe("");
    expect(document.activeElement).toBe(reopenedName);
    expect((within(reopenedDialog).getByLabelText("Kind") as HTMLSelectElement).value).toBe(
      "brokerage",
    );
    expect((within(reopenedDialog).getByLabelText("Bucket") as HTMLSelectElement).value).toBe(
      "invested",
    );
    expect(
      (within(reopenedDialog).getByLabelText("Primary owner") as HTMLSelectElement).value,
    ).toBe("1");
  });

  it("submits the form via Ctrl+Enter from inside the notes textarea with smart defaults", async () => {
    const backend = createMockBackend({ unlocked: true, people: TWO_PEOPLE });
    const onClose = vi.fn();
    const onCreated = vi.fn();
    const onLockedError = vi.fn();

    render(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          client={backend.client}
          people={TWO_PEOPLE}
          currencies={[{ code: "USD", scale: 2 }]}
          defaultCurrency="USD"
          defaultKind="retirement"
          defaultPersonId={2}
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );

    const dialog = screen.getByRole("dialog", { name: "Add account or card" });
    fireEvent.change(within(dialog).getByLabelText("Account name"), {
      target: { value: "qa-verify-roth" },
    });
    const notesField = within(dialog).getByLabelText("Ordinary notes (searchable)");
    fireEvent.change(notesField, { target: { value: "Annual contribution account" } });
    fireEvent.keyDown(notesField, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    const createCall = backend.calls.find((c) => c.command === "create_account");
    expect(createCall).toBeDefined();
    const req = createCall?.args?.req as CreateAccountReq;
    expect(req.name).toBe("qa-verify-roth");
    expect(req.kind).toBe("retirement");
    expect(req.bucket).toBe("retirement");
    expect(req.primary_owner_id).toBe(2);
    expect(req.notes).toBe("Annual contribution account");
  });

  it("wires active screen defaultKind and Register person filter defaultPersonId from App", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: TWO_PEOPLE,
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Credit cards -> + Account defaults to credit_card / liability.
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await user.click(screen.getByRole("button", { name: "Add account" }));
    const cardsDialog = await screen.findByRole("dialog", { name: "Add account or card" });
    expect((within(cardsDialog).getByLabelText("Kind") as HTMLSelectElement).value).toBe(
      "credit_card",
    );
    expect((within(cardsDialog).getByLabelText("Bucket") as HTMLSelectElement).value).toBe(
      "liability",
    );
    await user.click(within(cardsDialog).getAllByRole("button", { name: "Cancel" })[0]!);

    // Navigate to Register, filter to person 2 -> + Account defaults to checking + person 2.
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    const personBtn = await screen.findByRole("button", { name: "qa-verify-two" });
    await user.click(personBtn);
    await user.click(screen.getByRole("button", { name: "Add account" }));
    const regDialog = await screen.findByRole("dialog", { name: "Add account or card" });
    expect((within(regDialog).getByLabelText("Kind") as HTMLSelectElement).value).toBe("checking");
    expect((within(regDialog).getByLabelText("Bucket") as HTMLSelectElement).value).toBe("cash");
    expect((within(regDialog).getByLabelText("Primary owner") as HTMLSelectElement).value).toBe(
      "2",
    );
  });
});
