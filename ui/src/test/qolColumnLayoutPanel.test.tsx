/* SPDX-FileCopyrightText: 2026 VisorCraft LLC */
/* SPDX-License-Identifier: GPL-3.0-only */

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { RegisterGrid } from "@/components/RegisterGrid";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { RegisterFilterDto, RegisterLayoutDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

interface HarnessProps {
  initialLayout?: RegisterLayoutDto | null;
  onSaveLayout?: (registerKey: string, layout: RegisterLayoutDto) => void;
}

function RegisterGridHarness({ initialLayout = null, onSaveLayout }: HarnessProps) {
  const accounts = [
    makeQaRow({ id: 1, name: "qa-verify-checking", kind: "checking", bucket: "cash" }),
    makeQaRow({ id: 2, name: "qa-verify-card", kind: "credit_card", bucket: "debt" }),
  ];
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-28",
    accounts,
  });

  const [filter, setFilter] = useState<RegisterFilterDto>({
    include_entities: true,
    include_closed: false,
    sort_by: "name",
    sort_desc: false,
  });
  const [savedLayout, setSavedLayout] = useState<RegisterLayoutDto | null>(initialLayout);

  return (
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <RegisterGrid
          client={backend.client}
          view={{
            rows: accounts,
            footer: {
              visible_total_minor: "0",
              person_share_minor: null,
              household_total_minor: "0",
              visible_excluded_count: 0,
              household_excluded_count: 0,
              credit_limit_total_minor: "0",
              pending_total_minor: "0",
              annual_fee_total_minor: "0",
              open_card_balance_total_minor: null,
            },
            snapshot: null,
            filterable_fields: ["name", "kind", "bucket"],
          }}
          people={[]}
          filter={filter}
          registerTab="all"
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-11-28"
          density="normal"
          savedLayout={savedLayout}
          readOnly={false}
          onFilterChange={setFilter}
          onRegisterTabChange={() => {}}
          onSaveLayout={(key, next) => {
            setSavedLayout(next);
            onSaveLayout?.(key, next);
          }}
          onSelectRow={() => {}}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </ContextMenuProvider>
    </I18nProvider>
  );
}

describe("ColumnLayoutPanel QoL (visible counter, column search, presets, per-column width reset)", () => {
  it("displays accurate visible count and filters columns via search with two-stage Escape", () => {
    render(
      <RegisterGridHarness
        initialLayout={{
          order: ["name", "owners", "balance", "staleness", "last_checked", "kind"],
          hidden: ["notes", "login"],
          widths: {},
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Table tools" }));
    const columnsBtn = screen.getByRole("button", { name: "Columns" });
    fireEvent.click(columnsBtn);

    const panel = screen.getByTestId("column-layout-panel");
    // 16 built-in columns total, 2 hidden -> 14 of 16 visible
    expect(within(panel).getByTestId("col-layout-visible-count")).toHaveTextContent(
      "14 of 16 visible",
    );

    const searchInput = within(panel).getByTestId("col-layout-search");
    fireEvent.change(searchInput, { target: { value: "bal" } });

    // Only Balance matches "bal"
    expect(within(panel).getByText("Balance")).toBeInTheDocument();
    expect(within(panel).queryByText("Notes")).not.toBeInTheDocument();

    // Clear button appears when query is non-empty
    expect(within(panel).getByTestId("col-layout-search-clear")).toBeInTheDocument();

    // Non-matching query shows empty message
    fireEvent.change(searchInput, { target: { value: "zzzz-no-col" } });
    expect(within(panel).getByTestId("col-layout-no-matches")).toHaveTextContent(
      "No columns match your filter.",
    );

    // First Escape clears the search query without closing the panel
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(screen.getByTestId("column-layout-panel")).toBeInTheDocument();
    expect(searchInput).toHaveValue("");
    expect(within(panel).getByText("Notes")).toBeInTheDocument();

    // Second Escape when search is empty closes the panel
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(screen.queryByTestId("column-layout-panel")).not.toBeInTheDocument();
  });

  it("applies Compact, Reconciliation, and Show all presets and persists via onSaveLayout", () => {
    const onSaveLayout = vi.fn();
    render(<RegisterGridHarness onSaveLayout={onSaveLayout} />);

    fireEvent.click(screen.getByRole("button", { name: "Table tools" }));
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    const panel = screen.getByTestId("column-layout-panel");
    expect(within(panel).getByTestId("col-layout-visible-count")).toHaveTextContent(
      "7 of 16 visible",
    );

    // Compact preset: keeps name, owners, balance, staleness, kind (5 visible)
    fireEvent.click(within(panel).getByTestId("col-preset-compact"));
    expect(within(panel).getByTestId("col-layout-visible-count")).toHaveTextContent(
      "5 of 16 visible",
    );
    const compactSaved = onSaveLayout.mock.calls.at(-1)?.[1] as RegisterLayoutDto;
    expect(compactSaved.hidden).not.toContain("name");
    expect(compactSaved.hidden).not.toContain("owners");
    expect(compactSaved.hidden).not.toContain("balance");
    expect(compactSaved.hidden).not.toContain("staleness");
    expect(compactSaved.hidden).not.toContain("kind");
    expect(compactSaved.hidden).toContain("notes");
    expect(compactSaved.hidden).toContain("last4");

    // Reconciliation preset: keeps name, owners, balance, staleness, last_checked, last4, notes, credit_limit (8 visible)
    fireEvent.click(within(panel).getByTestId("col-preset-reconciliation"));
    expect(within(panel).getByTestId("col-layout-visible-count")).toHaveTextContent(
      "8 of 16 visible",
    );
    const reconSaved = onSaveLayout.mock.calls.at(-1)?.[1] as RegisterLayoutDto;
    for (const id of [
      "name",
      "owners",
      "balance",
      "staleness",
      "last_checked",
      "last4",
      "notes",
      "credit_limit",
    ]) {
      expect(reconSaved.hidden).not.toContain(id);
    }
    expect(reconSaved.hidden).toContain("annual_fee");
    expect(reconSaved.hidden).toContain("bucket");

    // Show all preset: clears hidden (16 visible)
    fireEvent.click(within(panel).getByTestId("col-preset-all"));
    expect(within(panel).getByTestId("col-layout-visible-count")).toHaveTextContent(
      "16 of 16 visible",
    );
    const allSaved = onSaveLayout.mock.calls.at(-1)?.[1] as RegisterLayoutDto;
    expect(allSaved.hidden).toEqual([]);
  });

  it("shows per-column width reset button only for custom widths and resets to defaultWidth", () => {
    const onSaveLayout = vi.fn();
    render(
      <RegisterGridHarness
        initialLayout={{
          order: ["name", "owners", "balance", "staleness", "last_checked", "kind"],
          hidden: [],
          widths: { balance: 280 },
        }}
        onSaveLayout={onSaveLayout}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Table tools" }));
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    const panel = screen.getByTestId("column-layout-panel");

    // Custom width on balance -> reset button is visible; default width on owners -> no reset button
    const resetBalanceBtn = within(panel).getByTestId("col-width-reset-balance");
    expect(resetBalanceBtn).toBeInTheDocument();
    expect(within(panel).queryByTestId("col-width-reset-owners")).not.toBeInTheDocument();

    const balanceWidthInput = within(panel).getByRole("spinbutton", {
      name: "Balance Width (px)",
    });
    expect(balanceWidthInput).toHaveValue(280);

    // Click reset -> reverts to defaultWidth (145), persists layout, and hides the reset button
    fireEvent.click(resetBalanceBtn);
    expect(balanceWidthInput).toHaveValue(145);
    expect(within(panel).queryByTestId("col-width-reset-balance")).not.toBeInTheDocument();
    const saved = onSaveLayout.mock.calls.at(-1)?.[1] as RegisterLayoutDto;
    expect(saved.widths.balance).toBe(145);
  });
});
