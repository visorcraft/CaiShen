// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AddPersonDialog,
  OWNER_COLOR_SWATCHES,
} from "@/components/AddPersonDialog";
import { AdditionalOwnersPicker } from "@/components/AdditionalOwnersPicker";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createClient } from "@/ipc/client";
import type { PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const SAMPLE_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-primary",
    preferred_name: "Primary",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-partner",
    preferred_name: "Partner",
    kind: "adult",
    color: "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-child",
    preferred_name: "Junior",
    kind: "minor",
    color: "#A855F7",
    relationship: "child",
    archived: false,
  },
];

describe("QoL Iteration 120: AddPersonDialog Owner Color Swatches, Live Chip Preview & AdditionalOwnersPicker", () => {
  it("renders all OWNER_COLOR_SWATCHES, updates live chip preview as name and swatch change, submits selected swatch hex, and emits a toast", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, people: SAMPLE_PEOPLE });
    const client = createClient(backend.transport);
    const createPersonSpy = vi.spyOn(client, "createPerson");
    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <AddPersonDialog
            open={true}
            client={client}
            onClose={onClose}
            onCreated={onCreated}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const swatchGroup = screen.getByTestId("person-color-swatches");
    expect(swatchGroup).toHaveAttribute("role", "radiogroup");

    const swatchButtons = within(swatchGroup).getAllByRole("radio");
    expect(swatchButtons).toHaveLength(OWNER_COLOR_SWATCHES.length);
    expect(OWNER_COLOR_SWATCHES.length).toBeGreaterThanOrEqual(10);
    expect(swatchButtons[0]).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("Blue");

    const colorNames = [
      "Blue",
      "Emerald",
      "Purple",
      "Amber",
      "Rose",
      "Teal",
      "Indigo",
      "Orange",
      "Sky",
      "Gold",
    ];
    colorNames.forEach((colorName, index) => {
      const swatch = OWNER_COLOR_SWATCHES[index]!;
      const button = swatchButtons[index]!;
      expect(button).toHaveAttribute("aria-label", colorName);
      expect(button).toHaveAttribute("title", colorName);
      expect(button).toHaveAttribute("data-swatch", swatch);
      expect(button).toHaveAttribute("data-color-name", colorName);
      expect(button).toHaveAttribute("aria-checked", index === 0 ? "true" : "false");
    });

    // Initial live preview shows placeholder and default first swatch color.
    const preview = screen.getByTestId("person-chip-preview");
    expect(preview).toHaveTextContent("New person");
    const previewDot = preview.querySelector(".owner-dot") as HTMLElement | null;
    expect(previewDot).not.toBeNull();

    // Typing legal name updates preview when preferred name is blank.
    const legalInput = screen.getByLabelText("Legal name");
    fireEvent.change(legalInput, { target: { value: "qa-verify-legal" } });
    expect(preview).toHaveTextContent("qa-verify-legal");

    // Typing preferred name overrides legal name in live preview.
    const preferredInput = screen.getByLabelText("Preferred name");
    fireEvent.change(preferredInput, { target: { value: "qa-verify-alex" } });
    expect(preview).toHaveTextContent("qa-verify-alex");

    // Clicking the 5th swatch updates aria-checked, active class, and preview dot color.
    const targetSwatch = OWNER_COLOR_SWATCHES[4]!;
    const targetBtn = within(swatchGroup).getByRole("radio", { name: "Rose" });
    await user.click(targetBtn);
    expect(targetBtn).toHaveAttribute("aria-checked", "true");
    expect(targetBtn).toHaveAttribute("data-color-name", "Rose");
    expect(targetBtn).toHaveAttribute("data-swatch", targetSwatch);
    expect(targetBtn.className).toContain("owner-color-swatch--selected");
    expect(swatchButtons[0]).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("Rose");

    // Submit form -> submits selected swatch hex and shows toast.
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
    expect(createPersonSpy).toHaveBeenCalledTimes(1);
    expect(createPersonSpy.mock.calls[0]?.[0]?.color).toBe(targetSwatch);
    expect(onCreated.mock.calls[0]?.[0]?.color).toBe(targetSwatch);
    expect(onClose).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByText("Added qa-verify-alex.")).toBeInTheDocument();
    });
  });

  it("renders owner color dots in AdditionalOwnersPicker, toggles selection, and shows accurate selected count", async () => {
    const user = userEvent.setup();

    function PickerHarness() {
      const [selectedIds, setSelectedIds] = useState<number[]>([]);
      const toggle = (personId: number) => {
        setSelectedIds((prev) =>
          prev.includes(personId)
            ? prev.filter((id) => id !== personId)
            : [...prev, personId],
        );
      };
      return (
        <I18nProvider initialLocale="en">
          <AdditionalOwnersPicker
            label="Joint owners (optional)"
            people={SAMPLE_PEOPLE}
            primaryOwnerId={1}
            selectedIds={selectedIds}
            onToggle={toggle}
          />
        </I18nProvider>
      );
    }

    render(<PickerHarness />);

    // Primary owner (id=1) is excluded; Partner (2) and Junior (3) render as chips with owner dots.
    expect(screen.queryByTestId("additional-owner-chip-1")).not.toBeInTheDocument();
    const partnerChip = screen.getByTestId("additional-owner-chip-2");
    const juniorChip = screen.getByTestId("additional-owner-chip-3");

    expect(partnerChip.querySelector(".owner-dot")).not.toBeNull();
    expect(juniorChip.querySelector(".owner-dot")).not.toBeNull();
    expect(
      screen.queryByTestId("additional-owners-selected-count"),
    ).not.toBeInTheDocument();

    // Select Partner -> shows singular count.
    await user.click(partnerChip);
    expect(partnerChip.className).toContain("additional-owner-chip--selected");
    expect(screen.getByTestId("additional-owners-selected-count")).toHaveTextContent(
      "1 additional owner selected",
    );

    // Select Junior -> shows plural count.
    await user.click(juniorChip);
    expect(juniorChip.className).toContain("additional-owner-chip--selected");
    expect(screen.getByTestId("additional-owners-selected-count")).toHaveTextContent(
      "2 additional owners selected",
    );

    // Unselect Partner -> drops back to 1.
    await user.click(partnerChip);
    expect(partnerChip.className).not.toContain("additional-owner-chip--selected");
    expect(screen.getByTestId("additional-owners-selected-count")).toHaveTextContent(
      "1 additional owner selected",
    );
  });

  it("exposes Thai swatch names and the selected color name", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });
    render(
      <I18nProvider initialLocale="th">
        <ToastProvider>
          <AddPersonDialog
            open={true}
            client={backend.client}
            onClose={vi.fn()}
            onCreated={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("สีน้ำเงิน");
    const rose = screen.getByRole("radio", { name: "สีแดงกุหลาบ" });
    expect(rose).toHaveAttribute("data-swatch", "#E11D48");
    expect(rose).toHaveAttribute("data-color-name", "สีแดงกุหลาบ");
    expect(rose).toHaveAttribute("title", "สีแดงกุหลาบ");
    await user.click(rose);
    expect(rose).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("person-color-selected-name")).toHaveTextContent("สีแดงกุหลาบ");
  });
});
