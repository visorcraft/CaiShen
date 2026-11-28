// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SetupWizard, SETUP_WIZARD_STEPS } from "@/components/SetupWizard";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makePerson(id: number, legalName: string, preferredName: string): PersonDto {
  return {
    id,
    legal_name: legalName,
    preferred_name: preferredName,
    kind: "adult",
    color: "#2D7FF9",
    relationship: "Self",
    archived: false,
  };
}

function renderWizard(initialPeople: PersonDto[] = []) {
  const backend = createMockBackend({ unlocked: true, today: "2026-05-01" });
  const onFinish = vi.fn();
  const onLockedError = vi.fn();

  function Harness() {
    const [people, setPeople] = useState<PersonDto[]>(initialPeople);
    return (
      <I18nProvider initialLocale="en">
        <SetupWizard
          client={backend.client}
          people={people}
          subtypes={[]}
          currencies={[{ code: "USD", scale: 2 }]}
          defaultCurrency="USD"
          today="2026-05-01"
          onEntityAdded={async () => {
            const next = await backend.client.listPeople();
            setPeople(next);
          }}
          onFinish={onFinish}
          onLockedError={onLockedError}
        />
      </I18nProvider>
    );
  }

  return {
    ...render(<Harness />),
    onFinish,
    onLockedError,
  };
}

describe("SetupWizard clickable completed-step pills & keyboard polish", () => {
  it("enforces required first step and keeps future step pills strictly disabled", async () => {
    const user = userEvent.setup();
    renderWizard([]);

    const progress = screen.getByTestId("wizard-progress-bar");
    expect(progress).toHaveAttribute("role", "progressbar");
    expect(progress).toHaveAttribute("aria-valuenow", "1");
    expect(progress).toHaveAttribute("aria-valuemax", String(SETUP_WIZARD_STEPS.length));

    const pill0 = screen.getByTestId("wizard-step-pill-0");
    expect(pill0).toHaveAttribute("aria-current", "step");
    expect(pill0).toHaveClass("wizard-step-pill--current");

    for (let idx = 1; idx < SETUP_WIZARD_STEPS.length; idx += 1) {
      const futurePill = screen.getByTestId(`wizard-step-pill-${idx}`);
      expect(futurePill).toBeDisabled();
      expect(futurePill).toHaveClass("wizard-step-pill--upcoming");
    }

    // Attempting to click a future pill must not bypass the required person gate.
    await user.click(screen.getByTestId("wizard-step-pill-1"));
    await user.click(screen.getByTestId("wizard-step-pill-3"));
    expect(screen.getByTestId("wizard-panel-person")).toBeInTheDocument();
    expect(screen.getByTestId("wizard-next-btn")).toBeDisabled();
  });

  it("marks earlier pills completed with checkmark, allows direct jump back preserving form state, and keeps future pills disabled", async () => {
    const user = userEvent.setup();
    renderWizard([makePerson(1, "QA Verify Person", "QA Person")]);

    // Step 1 -> Step 2 (Property)
    await user.click(screen.getByTestId("wizard-next-btn"));
    expect(await screen.findByTestId("wizard-panel-property")).toBeInTheDocument();

    // Enter draft settings on Step 2 without submitting yet
    await user.type(screen.getByLabelText("Property nickname"), "Lake Cabin");
    await user.selectOptions(screen.getByLabelText("Kind"), "rental");
    await user.type(screen.getByLabelText("Estimated value (optional)"), "350000");

    // Step 2 -> Step 3 (Vehicles) -> Step 4 (Loyalty)
    await user.click(screen.getByTestId("wizard-next-btn"));
    expect(await screen.findByTestId("wizard-panel-vehicles")).toBeInTheDocument();
    await user.click(screen.getByTestId("wizard-next-btn"));
    expect(await screen.findByTestId("wizard-panel-loyalty")).toBeInTheDocument();

    // Verify progress bar and step counter on Step 4
    expect(screen.getByTestId("wizard-step-counter")).toHaveTextContent("Step 4 of 8");
    expect(screen.getByTestId("wizard-progress-bar")).toHaveAttribute("aria-valuenow", "4");

    // Completed pills 0, 1, 2 are enabled with checkmark
    for (const doneIdx of [0, 1, 2]) {
      const donePill = screen.getByTestId(`wizard-step-pill-${doneIdx}`);
      expect(donePill).toBeEnabled();
      expect(donePill).toHaveClass("wizard-step-pill--done");
      expect(donePill).toHaveTextContent("✓");
      expect(donePill).not.toHaveAttribute("aria-current");
    }

    // Current pill 3 has aria-current="step"
    const currentPill = screen.getByTestId("wizard-step-pill-3");
    expect(currentPill).toHaveAttribute("aria-current", "step");
    expect(currentPill).toHaveClass("wizard-step-pill--current");

    // Future pills 4..7 remain disabled and cannot be clicked to skip ahead
    for (const futureIdx of [4, 5, 6, 7]) {
      const futurePill = screen.getByTestId(`wizard-step-pill-${futureIdx}`);
      expect(futurePill).toBeDisabled();
      expect(futurePill).toHaveClass("wizard-step-pill--upcoming");
    }
    await user.click(screen.getByTestId("wizard-step-pill-5"));
    expect(screen.getByTestId("wizard-panel-loyalty")).toBeInTheDocument();

    // Jump directly back to Step 2 (Property) via completed pill 1
    await user.click(screen.getByTestId("wizard-step-pill-1"));
    expect(await screen.findByTestId("wizard-panel-property")).toBeInTheDocument();
    expect(screen.getByTestId("wizard-step-counter")).toHaveTextContent("Step 2 of 8");
    expect(screen.getByTestId("wizard-progress-bar")).toHaveAttribute("aria-valuenow", "2");

    // Draft values entered earlier on Step 2 are preserved
    expect(screen.getByLabelText("Property nickname")).toHaveValue("Lake Cabin");
    expect(screen.getByLabelText("Kind")).toHaveValue("rental");
    expect(screen.getByLabelText("Estimated value (optional)")).toHaveValue("350000");

    // Now pill 2 (Vehicles) is again an upcoming step and strictly disabled
    expect(screen.getByTestId("wizard-step-pill-2")).toBeDisabled();
    expect(screen.getByTestId("wizard-step-pill-0")).toBeEnabled();
    expect(screen.getByTestId("wizard-step-pill-0")).toHaveTextContent("✓");
  });

  it("supports Alt+ArrowLeft to step back and focuses the step heading on transitions", async () => {
    const user = userEvent.setup();
    renderWizard([makePerson(1, "QA Verify Person", "QA Person")]);

    await user.click(screen.getByTestId("wizard-next-btn"));
    expect(await screen.findByTestId("wizard-panel-property")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Property" })).toHaveFocus();

    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(await screen.findByTestId("wizard-panel-person")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "First Person" })).toHaveFocus();

    // Pressing Alt+ArrowLeft on Step 1 stays cleanly on Step 1
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(screen.getByTestId("wizard-panel-person")).toBeInTheDocument();
  });
});
