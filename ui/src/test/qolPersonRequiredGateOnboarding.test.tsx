// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddAccountDialog } from "@/components/AddAccountDialog";
import { AddPersonDialog, OWNER_COLOR_SWATCHES } from "@/components/AddPersonDialog";
import { PersonRequiredGate } from "@/components/PersonRequiredGate";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createClient } from "@/ipc/client";
import type { PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

describe("QoL Iteration 178: PersonRequiredGate Guided Onboarding & Inline Quick-Add", () => {
  it("renders guided onboarding copy and preserves legacy single-CTA fallback when client/onPersonCreated are omitted", async () => {
    const user = userEvent.setup();
    const onAddPerson = vi.fn();

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <PersonRequiredGate
            screenTitle="Credit cards"
            onAddPerson={onAddPerson}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const gate = screen.getByTestId("person-required-gate");
    expect(within(gate).getByRole("heading", { name: "Credit cards" })).toBeInTheDocument();
    expect(within(gate).getByTestId("person-gate-why")).toHaveTextContent(
      /Every account, card, policy, and document belongs to a household member or entity/i,
    );
    expect(within(gate).queryByTestId("person-gate-quick-form")).not.toBeInTheDocument();

    const addBtn = within(gate).getByTestId("person-required-add-btn");
    expect(addBtn).toHaveClass("btn-primary");
    expect(addBtn).toHaveTextContent("Add Person");

    await user.click(addBtn);
    expect(onAddPerson).toHaveBeenCalledTimes(1);
  });

  it("autofocuses name input, updates live owner chip preview on swatch & name edits, validates blank names, clears error on edit, submits via client.createPerson with toast, and calls onPersonCreated", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, people: [] });
    const client = createClient(backend.transport);
    const createPersonSpy = vi.spyOn(client, "createPerson");
    const onAddPerson = vi.fn();
    const onPersonCreated = vi.fn();

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <PersonRequiredGate
            screenTitle="Bank accounts"
            onAddPerson={onAddPerson}
            client={client}
            onPersonCreated={onPersonCreated}
            onLockedError={vi.fn()}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    // Name input is autofocused cleanly on mount.
    const nameInput = screen.getByTestId("person-gate-name-input") as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    // 10-swatch OWNER_COLOR_SWATCHES radiogroup is rendered with first swatch selected.
    const swatchGroup = screen.getByTestId("person-gate-color-swatches");
    expect(swatchGroup).toHaveAttribute("role", "radiogroup");
    const swatches = within(swatchGroup).getAllByRole("radio");
    expect(swatches).toHaveLength(OWNER_COLOR_SWATCHES.length);
    expect(OWNER_COLOR_SWATCHES.length).toBeGreaterThanOrEqual(10);
    expect(swatches[0]).toHaveAttribute("aria-checked", "true");

    // Live preview chip shows placeholder initially.
    const preview = screen.getByTestId("person-gate-chip-preview");
    expect(preview).toHaveTextContent("Your name");

    // Submitting with blank name shows inline validation error and does not call backend.
    await user.click(screen.getByTestId("person-gate-quick-submit"));
    expect(screen.getByTestId("person-gate-name-error")).toHaveTextContent(
      /Enter a name to add your first household member/i,
    );
    expect(createPersonSpy).not.toHaveBeenCalled();

    // Typing clears validation error immediately and updates live owner preview chip.
    fireEvent.change(nameInput, { target: { value: "qa-verify-first" } });
    expect(screen.queryByTestId("person-gate-name-error")).not.toBeInTheDocument();
    expect(preview).toHaveTextContent("qa-verify-first");

    // Selecting another swatch updates radio checked state and live preview dot color.
    const targetSwatch = OWNER_COLOR_SWATCHES[3]!;
    const targetRadio = within(swatchGroup).getByRole("radio", { name: targetSwatch });
    await user.click(targetRadio);
    expect(targetRadio).toHaveAttribute("aria-checked", "true");
    expect(swatches[0]).toHaveAttribute("aria-checked", "false");

    // Pressing Enter inside the name input submits the form.
    nameInput.focus();
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(onPersonCreated).toHaveBeenCalledTimes(1);
    });
    expect(createPersonSpy).toHaveBeenCalledTimes(1);
    expect(createPersonSpy).toHaveBeenCalledWith({
      legal_name: "qa-verify-first",
      preferred_name: "qa-verify-first",
      kind: "adult",
      color: targetSwatch,
      relationship: null,
    });
    expect(onPersonCreated.mock.calls[0]?.[0]?.preferred_name).toBe("qa-verify-first");
    expect(onPersonCreated.mock.calls[0]?.[0]?.color).toBe(targetSwatch);

    await waitFor(() => {
      expect(screen.getByText("Added qa-verify-first.")).toBeInTheDocument();
    });
  });

  it("synchronously resets draft name, selected color swatch, and validation error when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, people: [] });
    const client = createClient(backend.transport);
    const onAddPerson = vi.fn();
    const onPersonCreated = vi.fn();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <PersonRequiredGate
            screenTitle="Investments"
            onAddPerson={onAddPerson}
            client={client}
            onPersonCreated={onPersonCreated}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    // Trigger blank validation error, then select a non-default swatch and type draft text.
    await user.click(screen.getByTestId("person-gate-quick-submit"));
    expect(screen.getByTestId("person-gate-name-error")).toBeInTheDocument();

    const swatchGroup = screen.getByTestId("person-gate-color-swatches");
    const fourthSwatch = OWNER_COLOR_SWATCHES[3]!;
    await user.click(within(swatchGroup).getByRole("radio", { name: fourthSwatch }));

    const nameInput = screen.getByTestId("person-gate-name-input") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "qa-verify-secret-draft" } });
    expect(nameInput.value).toBe("qa-verify-secret-draft");
    expect(screen.getByTestId("person-gate-chip-preview")).toHaveTextContent(
      "qa-verify-secret-draft",
    );

    // Trigger validation error again with whitespace-only name.
    fireEvent.change(nameInput, { target: { value: "   " } });
    await user.click(screen.getByTestId("person-gate-quick-submit"));
    expect(screen.getByTestId("person-gate-name-error")).toBeInTheDocument();

    // Increment lockEpoch -> synchronous render-phase reset clears draft, color, and error.
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <PersonRequiredGate
            screenTitle="Investments"
            onAddPerson={onAddPerson}
            client={client}
            onPersonCreated={onPersonCreated}
            lockEpoch={2}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect((screen.getByTestId("person-gate-name-input") as HTMLInputElement).value).toBe("");
    expect(screen.queryByTestId("person-gate-name-error")).not.toBeInTheDocument();
    const firstRadio = within(screen.getByTestId("person-gate-color-swatches")).getByRole(
      "radio",
      { name: OWNER_COLOR_SWATCHES[0]! },
    );
    expect(firstRadio).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("person-gate-chip-preview")).toHaveTextContent("Your name");
  });
});

const ONBOARD_PEOPLE: PersonDto[] = [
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

describe("#068 account and person draft guards during onboarding", () => {
  it("blocks a dirty account backdrop, closes a clean one, and routes zero owners to Add person", () => {
    const backend = createMockBackend({ unlocked: true });
    const onClose = vi.fn();
    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          client={backend.client}
          people={ONBOARD_PEOPLE}
          defaultCurrency="USD"
          onClose={onClose}
          onCreated={vi.fn()}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );
    const dialog = screen.getByRole("dialog", { name: "Add account or card" });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "qa-verify-draft" } });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[1]!);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByLabelText("Account name"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
    unmount();

    const onRequestAddPerson = vi.fn();
    const emptyClose = vi.fn();
    render(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          client={backend.client}
          people={[]}
          defaultCurrency="USD"
          onRequestAddPerson={onRequestAddPerson}
          onClose={emptyClose}
          onCreated={vi.fn()}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );
    expect(screen.getByText("Add a person before creating an account.")).toBeInTheDocument();
    const button = screen.getByTestId("add-account-need-person-btn");
    expect(button).toHaveTextContent("Add person");
    fireEvent.click(button);
    expect(onRequestAddPerson).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("dialog", { name: "Add account or card" }));
    expect(emptyClose).toHaveBeenCalledTimes(1);
  });

  it("blocks a dirty person backdrop and shows the localized selected swatch", () => {
    const backend = createMockBackend({ unlocked: true });
    const onClose = vi.fn();
    render(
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

    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("Blue");
    const rose = screen.getByRole("radio", { name: "Rose" });
    expect(rose).toHaveAttribute("data-color-name", "Rose");
    expect(rose).toHaveAttribute("data-swatch", OWNER_COLOR_SWATCHES[4]);
    fireEvent.click(rose);
    expect(rose).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("Rose");
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Preferred name"), { target: { value: "qa-verify-nick" } });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByLabelText("Legal name"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
