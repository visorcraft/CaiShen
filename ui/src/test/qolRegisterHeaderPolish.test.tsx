/* SPDX-FileCopyrightText: 2026 VisorCraft LLC */
/* SPDX-License-Identifier: GPL-3.0-only */

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { RegisterGrid } from "@/components/RegisterGrid";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type {
  CustomColumnDefDto,
  FooterDto,
  RegisterFilterDto,
  RegisterLayoutDto,
  SaveBalanceResponseDto,
} from "@/ipc/types";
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

describe("RegisterGrid header polish (sort accent, double-click width reset, scroll shadow)", () => {
  it("applies aria-sort and .grid-header-cell--sorted to the active sorted column", () => {
    render(<RegisterGridHarness />);

    const headers = screen.getAllByRole("columnheader");
    const nameHeader = headers[0]!;
    const kindHeader = headers.find((h) => within(h).queryByRole("button", { name: /Kind/i }))!;

    // Default sort is name ascending.
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    expect(nameHeader).toHaveClass("grid-header-cell--sorted");
    expect(kindHeader).toHaveAttribute("aria-sort", "none");
    expect(kindHeader).not.toHaveClass("grid-header-cell--sorted");

    // Click Kind header button -> sorts Kind ascending and moves active accent class.
    const kindBtn = within(kindHeader).getByRole("button", { name: /Kind/i });
    fireEvent.click(kindBtn);
    expect(kindHeader).toHaveAttribute("aria-sort", "ascending");
    expect(kindHeader).toHaveClass("grid-header-cell--sorted");
    expect(nameHeader).toHaveAttribute("aria-sort", "none");
    expect(nameHeader).not.toHaveClass("grid-header-cell--sorted");

    // Click Kind again -> toggles to descending while keeping .grid-header-cell--sorted.
    fireEvent.click(kindBtn);
    expect(kindHeader).toHaveAttribute("aria-sort", "descending");
    expect(kindHeader).toHaveClass("grid-header-cell--sorted");
  });

  it("resets a column's custom width back to default on double-clicking its resize handle and persists layout", () => {
    const onSaveLayout = vi.fn();
    render(
      <RegisterGridHarness
        initialLayout={{
          order: ["name", "owners", "balance", "staleness", "last_checked", "kind"],
          hidden: [],
          widths: { name: 420, kind: 250 },
        }}
        onSaveLayout={onSaveLayout}
      />,
    );

    const headers = screen.getAllByRole("columnheader");
    const nameHeader = headers[0]!;
    const kindHeader = headers.find((h) => within(h).queryByRole("button", { name: /Kind/i }))!;

    expect(nameHeader).toHaveStyle({ width: "420px" });
    expect(kindHeader).toHaveStyle({ width: "250px" });

    const kindResizeHandle = screen.getByTestId("col-resize-handle-kind");
    expect(kindResizeHandle).toHaveAttribute("title", "Drag to resize, double-click to reset");

    // Double-click resets kind width back to default (130px) without changing sort or other custom widths.
    fireEvent.doubleClick(kindResizeHandle);

    expect(onSaveLayout).toHaveBeenCalledTimes(1);
    const [savedKey, savedNext] = onSaveLayout.mock.calls[0] as [string, RegisterLayoutDto];
    expect(savedKey).toBe("register:all");
    expect(savedNext.widths).not.toHaveProperty("kind");
    expect(savedNext.widths.name).toBe(420);

    expect(kindHeader).toHaveStyle({ width: "130px" });
    expect(nameHeader).toHaveStyle({ width: "420px" });
    // Sort remains on name ascending (propagation was stopped).
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  });

  it("tracks horizontal and vertical scroll on the virtualized grid shell via data-scrolled-x and data-scrolled-y", () => {
    const { container } = render(<RegisterGridHarness />);

    const gridShell = screen.getByTestId("register-grid");
    const gridScroll = container.querySelector(".grid-scroll") as HTMLDivElement;
    expect(gridScroll).not.toBeNull();

    expect(gridShell).toHaveAttribute("data-scrolled-x", "false");
    expect(gridShell).toHaveAttribute("data-scrolled-y", "false");

    // Horizontal scroll beyond threshold sets data-scrolled-x="true".
    Object.defineProperty(gridScroll, "scrollLeft", { configurable: true, value: 40 });
    fireEvent.scroll(gridScroll);
    expect(gridShell).toHaveAttribute("data-scrolled-x", "true");
    expect(gridShell).toHaveAttribute("data-scrolled-y", "false");

    // Vertical scroll beyond threshold sets data-scrolled-y="true".
    Object.defineProperty(gridScroll, "scrollTop", { configurable: true, value: 24 });
    fireEvent.scroll(gridScroll);
    expect(gridShell).toHaveAttribute("data-scrolled-x", "true");
    expect(gridShell).toHaveAttribute("data-scrolled-y", "true");

    // Scrolling back to top-left clears both attributes cleanly.
    Object.defineProperty(gridScroll, "scrollLeft", { configurable: true, value: 0 });
    Object.defineProperty(gridScroll, "scrollTop", { configurable: true, value: 0 });
    fireEvent.scroll(gridScroll);
    expect(gridShell).toHaveAttribute("data-scrolled-x", "false");
    expect(gridShell).toHaveAttribute("data-scrolled-y", "false");
  });
});

const TOOLS_FOOTER: FooterDto = {
  visible_total_minor: "0",
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
};

function ToolsHarness({
  initialFilter,
  customColumnDefs = [],
  client,
}: {
  initialFilter?: RegisterFilterDto;
  customColumnDefs?: CustomColumnDefDto[];
  client?: CaiShenClient;
}) {
  const accounts = [
    makeQaRow({ id: 1, name: "qa-verify-checking", kind: "checking", bucket: "cash", balance_minor: "100", converted_balance_minor: "100" }),
  ];
  const [filter, setFilter] = useState<RegisterFilterDto>(
    initialFilter ?? {
      include_entities: true,
      include_closed: false,
      sort_by: "name",
      sort_desc: false,
    },
  );
  return (
    <I18nProvider initialLocale="en">
      <ContextMenuProvider>
        <RegisterGrid
          client={client ?? ({ saveBalance: vi.fn() } as unknown as CaiShenClient)}
          view={{
            rows: accounts,
            footer: TOOLS_FOOTER,
            snapshot: null,
            filterable_fields: ["name", "kind"],
          }}
          people={[]}
          filter={filter}
          registerTab="all"
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-11-28"
          density="normal"
          savedLayout={null}
          customColumnDefs={customColumnDefs}
          onFilterChange={setFilter}
          onRegisterTabChange={() => {}}
          onSaveLayout={() => {}}
          onSelectRow={() => {}}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </ContextMenuProvider>
    </I18nProvider>
  );
}

describe("Register active filter chips and table tools keyboard", () => {
  it("keeps active filter chips and reset visible after the page header collapses", () => {
    render(
      <ToolsHarness
        initialFilter={{
          include_entities: true,
          include_closed: false,
          sort_by: "name",
          sort_desc: false,
          filter_field: "name",
          filter_value: "qa",
        }}
      />,
    );
    expect(screen.getByTestId("register-kind-filter-all")).toBeInTheDocument();
    expect(screen.getByTestId("register-filter-chip-column")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("register-quick-search"), { target: { value: "qa-verify" } });
    expect(screen.getByTestId("register-filter-chip-search")).toBeInTheDocument();
    expect(screen.getByTestId("register-reset-filters-btn")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("screen-header-collapse-btn"));
    expect(screen.queryByTestId("register-kind-filter-all")).not.toBeInTheDocument();
    expect(screen.getByTestId("register-filter-chip-column")).toBeInTheDocument();
    expect(screen.getByTestId("register-filter-chip-search")).toBeInTheDocument();
    expect(screen.getByTestId("register-reset-filters-btn")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("register-filter-chip-remove-search"));
    expect(screen.queryByTestId("register-filter-chip-search")).not.toBeInTheDocument();
    expect(screen.getByTestId("register-filter-chip-column")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("register-reset-filters-btn"));
    expect(screen.queryByTestId("register-active-filters")).not.toBeInTheDocument();
    expect(screen.queryByTestId("register-kind-filter-all")).not.toBeInTheDocument();
  });

  it("clears a table-tools query on the first Escape and closes on the second", async () => {
    render(<ToolsHarness />);
    const trigger = screen.getByRole("button", { name: /Table tools/ });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.change(screen.getByRole("combobox", { name: "Filter column" }), {
      target: { value: "name" },
    });
    const valueInput = screen.getByRole("textbox", { name: "Filter value" });
    fireEvent.change(valueInput, { target: { value: "zzz" } });
    fireEvent.keyDown(valueInput, { key: "Escape" });

    expect(screen.getByRole("textbox", { name: "Filter value" })).toHaveValue("");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(screen.queryByTestId("register-filter-chip-column")).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Filter value" }), { target: { value: "keep" } });
    await waitFor(() => {
      expect(screen.getByTestId("register-filter-chip-column")).toBeInTheDocument();
    });

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Filter value" }), { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByTestId("register-filter-chip-column")).not.toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Filter value" }), { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("clears a custom-column tools query before the second Escape closes the popover", () => {
    render(
      <ToolsHarness
        customColumnDefs={[
          {
            id: 4,
            register: "account",
            name: "qa-verify-tag",
            col_type: "text",
            sort_order: 1,
            version: 1,
          },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: /Table tools/ });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByRole("combobox", { name: "Filter column" }), {
      target: { value: "custom:4" },
    });
    const valueInput = screen.getByRole("textbox", { name: "Filter value" });
    fireEvent.change(valueInput, { target: { value: "hello" } });
    expect(screen.getByTestId("register-filter-chip-custom-column")).toBeInTheDocument();

    fireEvent.keyDown(valueInput, { key: "Escape" });
    expect(screen.getByRole("textbox", { name: "Filter value" })).toHaveValue("");
    expect(screen.queryByTestId("register-filter-chip-custom-column")).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Filter value" }), { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("names Confirm unchanged for the active row, then closes tools and restores the trigger", async () => {
    let resolveSave: (value: SaveBalanceResponseDto) => void = () => {};
    const saveBalance = vi.fn(
      () =>
        new Promise<SaveBalanceResponseDto>((resolve) => {
          resolveSave = resolve;
        }),
    );
    render(<ToolsHarness client={{ saveBalance } as unknown as CaiShenClient} />);
    const trigger = screen.getByRole("button", { name: /Table tools/ });
    fireEvent.click(trigger);
    const confirm = screen.getByRole("button", { name: "Confirm qa-verify-checking unchanged" });
    expect(confirm).toHaveTextContent("Confirm unchanged");

    fireEvent.click(confirm);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
    expect(saveBalance).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 1,
        edit: { kind: "confirm_unchanged" },
      }),
      expect.any(Object),
    );
    resolveSave({
      outcome: "confirmed",
      row: makeQaRow({ id: 1, name: "qa-verify-checking", version: 2 }),
      footer: TOOLS_FOOTER,
    });
    await waitFor(() => {
      expect(screen.getByTestId("register-banner")).toBeInTheDocument();
    });
  });
});
