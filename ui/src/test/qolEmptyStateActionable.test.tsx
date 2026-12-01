// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { EmptyState } from "@/components/EmptyState";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { NeedsReviewDto, PersonDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function buildQaPeople(): PersonDto[] {
  return [
    {
      id: 1,
      preferred_name: "qa-owner-alice",
      legal_name: "qa-owner-alice",
      kind: "adult",
      color: "#2563eb",
      archived: false,
    },
  ];
}

describe("Actionable EmptyState variants and screen integration", () => {
  it("renders default, filtered, and success variants with monochrome SVG icons and primary/secondary actions", async () => {
    const user = userEvent.setup();
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();

    const { rerender } = render(
      <EmptyState
        testId="es-demo"
        message="No accounts yet."
        actionLabel="+ Add account"
        onAction={onPrimary}
        actionTestId="es-primary"
        secondaryAction={
          <button type="button" onClick={onSecondary} data-testid="es-secondary">
            Import CSV
          </button>
        }
      />,
    );

    const root = screen.getByTestId("es-demo");
    expect(root).toHaveClass("empty-state");
    expect(root).toHaveAttribute("data-variant", "default");
    expect(root.querySelector(".empty-state-icon svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("No accounts yet.")).toBeInTheDocument();

    await user.click(screen.getByTestId("es-primary"));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId("es-secondary"));
    expect(onSecondary).toHaveBeenCalledTimes(1);

    rerender(
      <EmptyState
        testId="es-demo"
        variant="filtered"
        message="No accounts match the current view."
        actionLabel="Reset filters"
        onAction={onPrimary}
        actionTestId="es-reset"
      />,
    );

    expect(screen.getByTestId("es-demo")).toHaveClass("empty-state", "empty-state--filtered");
    expect(screen.getByTestId("es-demo")).toHaveAttribute("data-variant", "filtered");
    expect(screen.getByTestId("es-demo").querySelector(".empty-state-icon svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByTestId("es-reset")).toHaveTextContent("Reset filters");

    rerender(
      <EmptyState
        testId="es-demo"
        variant="success"
        message="All balances are up to date."
      />,
    );

    expect(screen.getByTestId("es-demo")).toHaveClass("empty-state", "empty-state--success");
    expect(screen.getByTestId("es-demo")).toHaveAttribute("data-variant", "success");
    expect(screen.getByTestId("es-demo").querySelector(".empty-state-icon svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.queryByTestId("es-reset")).not.toBeInTheDocument();
  });

  it("shows filtered EmptyState with 1-click Reset in RegisterGrid when quick-search yields 0 rows", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: buildQaPeople(),
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          currency: "USD",
          owner_ids: [1],
          owner_names: ["qa-owner-alice"],
          balance_minor: "120000",
          converted_balance_minor: "120000",
          staleness: "fresh",
          last_checked: "2026-11-26",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    const searchInput = screen.getByTestId("register-quick-search");
    await user.type(searchInput, "zzz-no-match-xyz");

    const empty = await screen.findByTestId("register-empty-state");
    expect(empty).toHaveAttribute("data-variant", "filtered");
    expect(empty).toHaveClass("empty-state--filtered");
    const resetBtn = within(empty).getByTestId("register-empty-reset-btn");
    expect(resetBtn).toHaveTextContent("Clear filters");

    await user.click(resetBtn);
    await screen.findByTestId("balance-cell-1");
    expect(screen.queryByTestId("register-empty-state")).not.toBeInTheDocument();
  });

  it("shows default EmptyState with + Add account CTA in RegisterGrid when ledger has 0 accounts", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: buildQaPeople(),
      accounts: [],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));

    const empty = await screen.findByTestId("register-empty-state");
    expect(empty).toHaveAttribute("data-variant", "default");
    expect(empty).not.toHaveClass("empty-state--filtered");
    const addBtn = within(empty).getByTestId("register-empty-add-account-btn");
    expect(addBtn).toHaveTextContent("+ Add account");

    await user.click(addBtn);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("renders NeedsReviewScreen with variant='success' EmptyState when 0 accounts need review", () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: buildQaPeople(),
      accounts: [],
    });

    const emptyData: NeedsReviewDto = {
      rows: [],
      today: "2026-11-26",
      footer: {
        visible_total_minor: "0",
        household_total_minor: "0",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
    };

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <NeedsReviewScreen
            client={backend.client}
            data={emptyData}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const empty = screen.getByTestId("review-empty");
    expect(empty).toHaveClass("empty-state", "empty-state--success");
    expect(empty).toHaveAttribute("data-variant", "success");
    expect(empty).toHaveTextContent("All balances are up to date.");
    expect(empty.querySelector(".empty-state-icon svg")).toHaveAttribute("aria-hidden", "true");
  });
});
