// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

async function openAppearanceSettings(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { name: "Needs review" });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const settingsPage = await screen.findByTestId("settings-page");
  return within(settingsPage).getByTestId("settings-panel-appearance");
}

describe("Settings Appearance Live Density Preview", () => {
  it("renders a 3-row synthetic preview table matching the current density and updates live on selection", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const appearancePanel = await openAppearanceSettings(user);

    const previewCard = within(appearancePanel).getByTestId("settings-density-preview");
    const previewPill = within(previewCard).getByTestId("settings-density-preview-pill");
    const previewTable = within(previewCard).getByRole("table", {
      name: "Live row density preview",
    });
    const previewRows = within(previewCard).getAllByTestId("density-preview-row");

    expect(previewRows).toHaveLength(3);
    expect(within(previewCard).getByText("Sample Checking")).toBeInTheDocument();
    expect(within(previewCard).getByText("Sample Savings")).toBeInTheDocument();
    expect(within(previewCard).getByText("Sample Credit Card")).toBeInTheDocument();
    expect(within(previewCard).getByTestId("density-preview-amount-checking")).toHaveTextContent(
      "$4,250.00",
    );
    expect(within(previewCard).getByTestId("density-preview-amount-savings")).toHaveTextContent(
      "$18,500.00",
    );
    expect(within(previewCard).getByTestId("density-preview-amount-card")).toHaveTextContent(
      "$640.00",
    );

    // Default density in mock backend is "normal"
    expect(previewCard).toHaveAttribute("data-density-preview", "normal");
    expect(previewTable).toHaveAttribute("data-density-preview", "normal");
    expect(previewPill).toHaveTextContent("Normal · Balanced (44px)");
    expect(document.documentElement.dataset.density).toBe("normal");

    // Click Compact segmented option
    const compactBtn = within(appearancePanel).getByTestId("settings-density-option-compact");
    await user.click(compactBtn);

    expect(compactBtn).toHaveAttribute("aria-pressed", "true");
    expect(previewCard).toHaveAttribute("data-density-preview", "compact");
    expect(previewTable).toHaveAttribute("data-density-preview", "compact");
    expect(previewPill).toHaveTextContent("Compact · Tight rows (30px)");
    expect(document.documentElement.dataset.density).toBe("compact");

    // Click Spacious segmented option
    const spaciousBtn = within(appearancePanel).getByTestId("settings-density-option-spacious");
    await user.click(spaciousBtn);

    expect(spaciousBtn).toHaveAttribute("aria-pressed", "true");
    expect(compactBtn).toHaveAttribute("aria-pressed", "false");
    expect(previewCard).toHaveAttribute("data-density-preview", "spacious");
    expect(previewTable).toHaveAttribute("data-density-preview", "spacious");
    expect(previewPill).toHaveTextContent("Spacious · Extra breathing room (60px)");
    expect(document.documentElement.dataset.density).toBe("spacious");

    // Switch back to Normal via the select element as well
    const densitySelect = within(appearancePanel).getByRole("combobox", { name: "Row density" });
    await user.selectOptions(densitySelect, "normal");

    expect(previewCard).toHaveAttribute("data-density-preview", "normal");
    expect(previewTable).toHaveAttribute("data-density-preview", "normal");
    expect(previewPill).toHaveTextContent("Normal · Balanced (44px)");
    expect(document.documentElement.dataset.density).toBe("normal");
  });

  it("respects the mask amounts setting on the synthetic preview balances", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const appearancePanel = await openAppearanceSettings(user);

    const checkingAmount = within(appearancePanel).getByTestId("density-preview-amount-checking");
    expect(checkingAmount).not.toHaveClass("amount-masked");

    const maskCheckbox = within(appearancePanel).getByTestId("settings-mask-amounts");
    await user.click(maskCheckbox);

    expect(checkingAmount).toHaveClass("amount-masked");
  });
});
