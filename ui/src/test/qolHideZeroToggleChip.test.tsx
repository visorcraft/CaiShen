// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("QoL: Quick Hide $0 toggle chip synced with show_zero_balances", () => {
  it("toggles show_zero_balances on RegisterGrid, persists via save_device_settings, shows exact hidden count, and never hides null (Unknown) balances", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-active-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "250000",
          converted_balance_minor: "250000",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-zero-gift-card",
          kind: "gift_card",
          bucket: "cash",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-zero-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-unknown-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Register screen
    await user.click(await screen.findByRole("button", { name: /^Register/i }));

    // Initially show_zero_balances is true: all 4 accounts are visible
    expect(await screen.findByText("qa-verify-active-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-zero-gift-card")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-zero-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const chip = screen.getByTestId("register-hide-zero-chip");
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(chip).not.toHaveClass("hide-zero-chip--active");
    expect(screen.queryByTestId("register-hide-zero-chip-count")).not.toBeInTheDocument();

    // Click Hide $0 -> hides the 2 known-"0" rows, keeps the active row AND null (Unknown) row
    await user.click(chip);

    await waitFor(() => {
      expect(chip).toHaveAttribute("aria-pressed", "true");
    });
    expect(chip).toHaveClass("hide-zero-chip--active");
    expect(chip).toHaveTextContent("Hide $0 (2)");
    expect(screen.getByTestId("register-hide-zero-chip-count")).toHaveTextContent("(2)");

    expect(screen.getByText("qa-verify-active-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-zero-gift-card")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-zero-checking")).not.toBeInTheDocument();

    // Persisted via save_device_settings
    await waitFor(() => {
      const saveCalls = backend.calls.filter((c) => c.command === "save_device_settings");
      expect(saveCalls.length).toBeGreaterThan(0);
      const lastPayload = saveCalls[saveCalls.length - 1]?.args?.settings as
        | { show_zero_balances?: boolean }
        | undefined;
      expect(lastPayload?.show_zero_balances).toBe(false);
    });

    // Clicking again restores the zero-balance rows and persists show_zero_balances: true
    await user.click(chip);

    await waitFor(() => {
      expect(chip).toHaveAttribute("aria-pressed", "false");
    });
    expect(screen.getByText("qa-verify-zero-gift-card")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-zero-checking")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-unknown-savings")).toBeInTheDocument();

    await waitFor(() => {
      const saveCalls = backend.calls.filter((c) => c.command === "save_device_settings");
      const lastPayload = saveCalls[saveCalls.length - 1]?.args?.settings as
        | { show_zero_balances?: boolean }
        | undefined;
      expect(lastPayload?.show_zero_balances).toBe(true);
    });
  });

  it("works cleanly on CardsCashExtrasScreen in both Boxes and Spreadsheet modes while preserving Unknown balances", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 10,
          name: "qa-verify-card-balance",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "45000",
          converted_balance_minor: "45000",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 11,
          name: "qa-verify-card-zero-a",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 12,
          name: "qa-verify-card-zero-b",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-28",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 13,
          name: "qa-verify-card-unknown",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Credit cards screen (default Boxes mode)
    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));

    expect(await screen.findByTestId("card-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-12")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-13")).toBeInTheDocument();

    // Toggle Hide $0 ON in Boxes mode
    const cardsChip = screen.getByTestId("cards-hide-zero-chip");
    expect(cardsChip).toHaveAttribute("aria-pressed", "false");
    await user.click(cardsChip);

    await waitFor(() => {
      expect(cardsChip).toHaveAttribute("aria-pressed", "true");
    });
    expect(cardsChip).toHaveTextContent("Hide $0 (2)");
    expect(screen.getByTestId("card-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-13")).toBeInTheDocument();
    expect(screen.queryByTestId("card-row-11")).not.toBeInTheDocument();
    expect(screen.queryByTestId("card-row-12")).not.toBeInTheDocument();

    // Switch to Spreadsheet mode -> chip stays active with count (2), zero cards stay hidden, unknown stays visible
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    expect(await screen.findByTestId("cards-spreadsheet-wrap")).toBeInTheDocument();

    const sheetChip = screen.getByTestId("cards-hide-zero-chip");
    expect(sheetChip).toHaveAttribute("aria-pressed", "true");
    expect(sheetChip).toHaveTextContent("Hide $0 (2)");
    expect(screen.getByText("qa-verify-card-balance")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-card-unknown")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-card-zero-a")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-card-zero-b")).not.toBeInTheDocument();

    // Toggle Hide $0 OFF in Spreadsheet mode -> zero cards reappear
    await user.click(sheetChip);

    await waitFor(() => {
      expect(sheetChip).toHaveAttribute("aria-pressed", "false");
    });
    expect(screen.getByText("qa-verify-card-zero-a")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-card-zero-b")).toBeInTheDocument();
    expect(screen.getByText("qa-verify-card-unknown")).toBeInTheDocument();
  });
});
