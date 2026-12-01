// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  SetupWizard,
  SETUP_WIZARD_STEPS,
  pickNextUnusedOwnerColor,
} from "@/components/SetupWizard";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CurrencyDto, PersonDto } from "@/ipc/types";
import { OWNER_COLOR_SWATCHES } from "@/themes/themes";
import { createMockBackend } from "./mockTransport";

function makePerson(
  id: number,
  legalName: string,
  preferredName: string,
  color = "#2D7FF9",
): PersonDto {
  return {
    id,
    legal_name: legalName,
    preferred_name: preferredName,
    kind: "adult",
    color,
    relationship: "Self",
    archived: false,
  };
}

function renderWizard(
  initialPeople: PersonDto[] = [],
  options: {
    currencies?: CurrencyDto[];
    defaultCurrency?: string;
    refreshPeople?: boolean;
  } = {},
) {
  const backend = createMockBackend({ unlocked: true, today: "2026-05-01" });
  const onFinish = vi.fn();
  const onLockedError = vi.fn();
  const currencies = options.currencies ?? [{ code: "USD", scale: 2 }];
  const refreshPeople = options.refreshPeople ?? true;

  function Harness() {
    const [people, setPeople] = useState<PersonDto[]>(initialPeople);
    return (
      <I18nProvider initialLocale="en">
        <SetupWizard
          client={backend.client}
          people={people}
          subtypes={[]}
          currencies={currencies}
          defaultCurrency={options.defaultCurrency ?? "USD"}
          today="2026-05-01"
          onEntityAdded={async () => {
            if (!refreshPeople) {
              return;
            }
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
    backend,
    onFinish,
    onLockedError,
  };
}

function selectedOwnerSwatch(): string {
  const checked = screen.getAllByRole("radio").filter(
    (radio) =>
      radio.classList.contains("owner-color-swatch") &&
      radio.getAttribute("aria-checked") === "true",
  );
  expect(checked).toHaveLength(1);
  return checked[0]?.getAttribute("data-swatch") ?? "";
}

function datalistValues(input: HTMLElement): string[] {
  const listId = input.getAttribute("list");
  expect(listId).toBeTruthy();
  const datalist = document.getElementById(listId ?? "");
  expect(datalist?.tagName).toBe("DATALIST");
  return [...(datalist?.querySelectorAll("option") ?? [])].map(
    (option) => option.getAttribute("value") ?? "",
  );
}

async function advanceWizard(user: ReturnType<typeof userEvent.setup>, steps: number) {
  for (let index = 0; index < steps; index += 1) {
    await user.click(screen.getByTestId("wizard-next-btn"));
  }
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

    // Forward keyboard jumping stays unavailable.
    await user.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(screen.getByTestId("wizard-panel-property")).toBeInTheDocument();

    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(await screen.findByTestId("wizard-panel-person")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "First Person" })).toHaveFocus();

    // Pressing Alt+ArrowLeft on Step 1 stays cleanly on Step 1
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(screen.getByTestId("wizard-panel-person")).toBeInTheDocument();
  });

  it("starts on the first unused owner color, ignoring hex case and surrounding space", () => {
    expect(pickNextUnusedOwnerColor([])).toBe(OWNER_COLOR_SWATCHES[0]);
    expect(pickNextUnusedOwnerColor([" #2d7ff9 "])).toBe(OWNER_COLOR_SWATCHES[1]);

    renderWizard([]);
    expect(selectedOwnerSwatch()).toBe(OWNER_COLOR_SWATCHES[0]);
    cleanup();

    renderWizard([makePerson(1, "QA Verify Person", "QA Person", " #2d7ff9 ")]);
    expect(selectedOwnerSwatch()).toBe(OWNER_COLOR_SWATCHES[1]);
  });

  it("advances the owner color as soon as create succeeds, before people props refresh", async () => {
    const user = userEvent.setup();
    const { backend } = renderWizard([], { refreshPeople: false });
    const createPerson = vi.spyOn(backend.client, "createPerson");

    await user.type(screen.getByLabelText("Legal name"), "QA Verify Legal");
    await user.type(screen.getByLabelText("Preferred name"), "QA Preferred");
    await user.click(screen.getByTestId("wizard-add-person-btn"));

    expect(createPerson).toHaveBeenCalledWith(
      expect.objectContaining({ color: OWNER_COLOR_SWATCHES[0] }),
    );
    const nextSwatch = await screen.findByRole("radio", { name: "Emerald", checked: true });
    expect(nextSwatch).toHaveAttribute("data-swatch", OWNER_COLOR_SWATCHES[1]);
    expect(screen.getByTestId("wizard-person-required-hint")).toBeInTheDocument();
    expect(screen.getByTestId("wizard-next-btn")).toBeDisabled();
  });

  it("wraps owner color deterministically after every swatch is already used", () => {
    const full = OWNER_COLOR_SWATCHES.map((color, idx) =>
      makePerson(idx + 1, `QA Verify ${idx}`, `QA ${idx}`, color),
    );
    const extra = makePerson(full.length + 1, "QA Verify Extra", "QA Extra", full[0]!.color);

    expect(pickNextUnusedOwnerColor(full.map((person) => person.color))).toBe(
      OWNER_COLOR_SWATCHES[full.length % OWNER_COLOR_SWATCHES.length],
    );
    expect(pickNextUnusedOwnerColor([...full, extra].map((person) => person.color))).toBe(
      OWNER_COLOR_SWATCHES[(full.length + 1) % OWNER_COLOR_SWATCHES.length],
    );

    renderWizard(full);
    expect(selectedOwnerSwatch()).toBe(OWNER_COLOR_SWATCHES[0]);
    cleanup();

    renderWizard([...full, extra]);
    expect(selectedOwnerSwatch()).toBe(OWNER_COLOR_SWATCHES[1]);
  });

  it("suggests deduped currency codes and still accepts a free-typed code", async () => {
    const user = userEvent.setup();
    const currencyIds = [
      "wiz-ret-currency",
      "wiz-inv-currency",
      "wiz-chk-currency",
      "wiz-card-currency",
    ] as const;
    const partial: CurrencyDto[] = [
      { code: "eur", scale: 2 },
      { code: "usd", scale: 2 },
      { code: " EUR ", scale: 2 },
      { code: "thb", scale: 2 },
    ];

    renderWizard([makePerson(1, "QA Verify Person", "QA Person")], {
      currencies: partial,
      defaultCurrency: "usd",
    });
    await advanceWizard(user, 4);

    for (let index = 0; index < currencyIds.length; index += 1) {
      const input = document.getElementById(currencyIds[index]!) as HTMLInputElement;
      expect(input).toHaveAttribute("type", "text");
      expect(input).toHaveAttribute("autocapitalize", "characters");
      expect(input).toHaveAttribute("spellcheck", "false");
      expect(datalistValues(input)).toEqual(["USD", "EUR", "THB"]);
      if (index === 0) {
        await user.clear(input);
        await user.type(input, "jpy");
        expect(input).toHaveValue("jpy");
        expect(input).toHaveAttribute("list");
      }
      if (index < currencyIds.length - 1) {
        await user.click(screen.getByTestId("wizard-next-btn"));
      }
    }
    cleanup();

    renderWizard([makePerson(1, "QA Verify Person", "QA Person")], {
      currencies: [],
      defaultCurrency: "USD",
    });
    await advanceWizard(user, 4);
    for (let index = 0; index < currencyIds.length; index += 1) {
      const input = document.getElementById(currencyIds[index]!) as HTMLInputElement;
      expect(datalistValues(input)).toEqual(["USD"]);
      expect(input).toHaveAttribute("type", "text");
      if (index < currencyIds.length - 1) {
        await user.click(screen.getByTestId("wizard-next-btn"));
      }
    }
  });

  it("sets decimal and numeric input modes without changing text or year parsers", async () => {
    const user = userEvent.setup();
    renderWizard([makePerson(1, "QA Verify Person", "QA Person")]);

    await advanceWizard(user, 1);
    expect(document.getElementById("wiz-prop-value")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-prop-value")).toHaveAttribute("inputmode", "decimal");

    await advanceWizard(user, 1);
    expect(document.getElementById("wiz-veh-year")).toHaveAttribute("type", "number");
    expect(document.getElementById("wiz-veh-year")).toHaveAttribute("inputmode", "numeric");
    expect(document.getElementById("wiz-veh-value")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-veh-value")).toHaveAttribute("inputmode", "decimal");

    await advanceWizard(user, 1);
    expect(document.getElementById("wiz-loy-balance")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-loy-balance")).toHaveAttribute("inputmode", "numeric");

    await advanceWizard(user, 1);
    expect(document.getElementById("wiz-ret-balance")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-ret-balance")).toHaveAttribute("inputmode", "decimal");

    await advanceWizard(user, 1);
    expect(document.getElementById("wiz-inv-balance")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-inv-balance")).toHaveAttribute("inputmode", "decimal");

    await advanceWizard(user, 1);
    expect(document.getElementById("wiz-chk-balance")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-chk-balance")).toHaveAttribute("inputmode", "decimal");

    await advanceWizard(user, 1);
    expect(document.getElementById("wiz-card-limit")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-card-limit")).toHaveAttribute("inputmode", "decimal");
    expect(document.getElementById("wiz-card-balance")).toHaveAttribute("type", "text");
    expect(document.getElementById("wiz-card-balance")).toHaveAttribute("inputmode", "decimal");
  });
});
