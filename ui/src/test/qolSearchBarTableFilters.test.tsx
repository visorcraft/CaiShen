// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { SearchBar } from "@/components/SearchBar";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { SearchHitDto } from "@/ipc/types";

function makeSearchClient(hitsByQuery: (query: string) => SearchHitDto[]) {
  const searchSpy = vi.fn(async (query: string) => hitsByQuery(query));
  const transport: IpcTransport = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      if (command === "search_book") {
        const query = typeof args?.query === "string" ? args.query : "";
        return (await searchSpy(query)) as T;
      }
      throw new Error(`Unexpected IPC command: ${command}`);
    },
  };
  return { client: createClient(transport), searchSpy };
}

describe("SearchBar Ctrl+K hint pill, table filter chips, and match counter", () => {
  it("shows Ctrl+K hint when empty and unfocused, and hides when focused or typed into", () => {
    const { client } = makeSearchClient(() => []);

    render(
      <I18nProvider>
        <SearchBar
          client={client}
          lockEpoch={0}
          onSelectHit={vi.fn()}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    const input = screen.getByRole("textbox", { name: /Search book/i });
    const hint = screen.getByTestId("search-kbd-hint");
    expect(hint).toHaveTextContent("Ctrl+K");
    expect(hint).toHaveAttribute("aria-hidden", "true");

    // Focusing hides the hint cleanly.
    fireEvent.focus(input);
    expect(screen.queryByTestId("search-kbd-hint")).not.toBeInTheDocument();

    // Blurring while still empty restores the hint.
    fireEvent.blur(input);
    expect(screen.getByTestId("search-kbd-hint")).toBeInTheDocument();

    // Typing hides the hint and shows the clear button instead (no collision).
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "qa" } });
    expect(screen.queryByTestId("search-kbd-hint")).not.toBeInTheDocument();
    expect(screen.getByTestId("search-clear-btn")).toBeInTheDocument();

    // Blurring with non-empty query still keeps the hint hidden.
    fireEvent.blur(input);
    expect(screen.queryByTestId("search-kbd-hint")).not.toBeInTheDocument();
    expect(screen.getByTestId("search-clear-btn")).toBeInTheDocument();
  });

  it("renders table filter chips and multi-section summary for multi-table hits, and omits chips for single-table hits", async () => {
    const multiHits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "QA Checking" },
      { table: "policy", record_id: 2, field: "carrier_name", label: "QA Home Policy" },
      { table: "account", record_id: 3, field: "name", label: "QA Savings" },
      { table: "loyalty_program", record_id: 4, field: "program_name", label: "QA Miles Club" },
    ];
    const singleHits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "Solo Checking" },
      { table: "account", record_id: 2, field: "name", label: "Solo Savings" },
    ];
    const { client } = makeSearchClient((q) => (q === "solo" ? singleHits : multiHits));

    render(
      <I18nProvider>
        <SearchBar
          client={client}
          lockEpoch={0}
          onSelectHit={vi.fn()}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    const input = screen.getByRole("textbox", { name: /Search book/i });
    fireEvent.change(input, { target: { value: "qa" } });

    const results = await screen.findByTestId("search-results");
    expect(screen.getByTestId("search-results-summary")).toHaveTextContent(
      "4 matches across 3 sections",
    );

    const filterBar = screen.getByTestId("search-table-filter-bar");
    expect(filterBar).toHaveAttribute("role", "group");

    const allChip = within(filterBar).getByTestId("search-table-chip-all");
    const accountChip = within(filterBar).getByTestId("search-table-chip-account");
    const policyChip = within(filterBar).getByTestId("search-table-chip-policy");
    const loyaltyChip = within(filterBar).getByTestId("search-table-chip-loyalty_program");

    expect(allChip).toHaveAttribute("aria-pressed", "true");
    expect(allChip).toHaveTextContent("All");
    expect(allChip).toHaveTextContent("4");
    expect(accountChip).toHaveAttribute("aria-pressed", "false");
    expect(accountChip).toHaveTextContent("Account");
    expect(accountChip).toHaveTextContent("2");
    expect(policyChip).toHaveTextContent("Insurance policies");
    expect(policyChip).toHaveTextContent("1");
    expect(loyaltyChip).toHaveTextContent("Loyalty programs");
    expect(loyaltyChip).toHaveTextContent("1");

    // Switching to a single-table query omits the chip bar and shows compact match count.
    fireEvent.change(input, { target: { value: "solo" } });
    await waitFor(() => {
      expect(screen.getByTestId("search-results-summary")).toHaveTextContent("2 matches");
    });
    expect(screen.queryByTestId("search-table-filter-bar")).not.toBeInTheDocument();
    expect(within(results).getAllByRole("option")).toHaveLength(2);
  });

  it("filters client-side with 0 extra IPCs, keeps Arrow/Enter aligned, and resets on query change or lockEpoch", async () => {
    const hits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "QA Checking" },
      { table: "policy", record_id: 10, field: "carrier_name", label: "QA Auto Policy" },
      { table: "policy", record_id: 11, field: "carrier_name", label: "QA Umbrella Policy" },
      { table: "loyalty_program", record_id: 20, field: "program_name", label: "QA Travel Points" },
    ];
    const { client, searchSpy } = makeSearchClient(() => hits);
    const onSelectHit = vi.fn();

    const { rerender } = render(
      <I18nProvider>
        <SearchBar
          client={client}
          lockEpoch={0}
          onSelectHit={onSelectHit}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    const input = screen.getByRole("textbox", { name: /Search book/i });
    input.focus();
    fireEvent.change(input, { target: { value: "qa" } });

    const results = await screen.findByTestId("search-results");
    expect(searchSpy).toHaveBeenCalledTimes(1);

    // Move keyboard selection down before filtering.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });

    // Click the policy chip -> 0 extra IPC calls, narrows to 2 policy hits, resets activeIndex to 0.
    const policyChip = screen.getByTestId("search-table-chip-policy");
    fireEvent.mouseDown(policyChip);
    fireEvent.click(policyChip);

    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(policyChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("search-table-chip-all")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("search-results-summary")).toHaveTextContent("2 matches");

    const filteredOptions = within(results).getAllByRole("option");
    expect(filteredOptions).toHaveLength(2);
    expect(filteredOptions[0]).toHaveTextContent("QA Auto Policy");
    expect(filteredOptions[0]).toHaveAttribute("aria-selected", "true");
    expect(filteredOptions[1]).toHaveTextContent("QA Umbrella Policy");

    // ArrowDown -> index 1 (QA Umbrella Policy), Enter selects that exact hit.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(filteredOptions[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectHit).toHaveBeenCalledTimes(1);
    expect(onSelectHit).toHaveBeenCalledWith(hits[2]);

    // Re-open with a query change: selectedTable resets back to "all".
    fireEvent.change(input, { target: { value: "qa2" } });
    await screen.findByTestId("search-results");
    expect(screen.getByTestId("search-table-chip-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("search-results-summary")).toHaveTextContent(
      "4 matches across 3 sections",
    );

    // Filter to loyalty_program, then increment lockEpoch -> purges and resets filter to "all".
    fireEvent.click(screen.getByTestId("search-table-chip-loyalty_program"));
    expect(screen.getByTestId("search-table-chip-loyalty_program")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("search-results-summary")).toHaveTextContent("1 match");

    rerender(
      <I18nProvider>
        <SearchBar
          client={client}
          lockEpoch={1}
          onSelectHit={onSelectHit}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("search-results")).not.toBeInTheDocument();

    // Searching again after unlock starts back on "all".
    fireEvent.change(input, { target: { value: "qa" } });
    await screen.findByTestId("search-results");
    expect(screen.getByTestId("search-table-chip-all")).toHaveAttribute("aria-pressed", "true");
  });
});
