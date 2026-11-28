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

describe("SearchBar in-memory recent searches and account quick-inspect", () => {
  it("records queries in MRU order (deduplicated, capped at 5, never persisted to localStorage) and re-runs on chip click", async () => {
    const localStorageSetSpy = vi.spyOn(Storage.prototype, "setItem");
    const hitsFor = (q: string): SearchHitDto[] => [
      { table: "account", record_id: 1, field: "name", label: `QA Match ${q}` },
    ];
    const { client, searchSpy } = makeSearchClient(hitsFor);
    const onSelectHit = vi.fn();

    render(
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

    // No recent popover before any query is recorded.
    fireEvent.focus(input);
    expect(screen.queryByTestId("search-recent-popover")).not.toBeInTheDocument();

    const queries = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "BETA"];
    for (const q of queries) {
      fireEvent.change(input, { target: { value: q } });
      const results = await screen.findByTestId("search-results");
      const firstOption = within(results).getAllByRole("option")[0];
      expect(firstOption).toBeDefined();
      fireEvent.click(firstOption!);
    }

    // Never persisted to localStorage/sessionStorage.
    expect(localStorageSetSpy).not.toHaveBeenCalled();

    // Clear input and focus -> shows 5 MRU chips: ["BETA", "zeta", "epsilon", "delta", "gamma"]
    // ("alpha" evicted by cap 5, "beta" deduplicated case-insensitively and moved to front as "BETA").
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.focus(input);

    const popover = screen.getByTestId("search-recent-popover");
    expect(popover).toHaveTextContent("Recent searches");
    expect(within(popover).getByTestId("search-recent-chip-0")).toHaveTextContent("BETA");
    expect(within(popover).getByTestId("search-recent-chip-1")).toHaveTextContent("zeta");
    expect(within(popover).getByTestId("search-recent-chip-2")).toHaveTextContent("epsilon");
    expect(within(popover).getByTestId("search-recent-chip-3")).toHaveTextContent("delta");
    expect(within(popover).getByTestId("search-recent-chip-4")).toHaveTextContent("gamma");
    expect(within(popover).queryByTestId("search-recent-chip-5")).not.toBeInTheDocument();

    // Clicking a chip populates query and triggers the search immediately.
    const countBeforeClick = searchSpy.mock.calls.length;
    const gammaChip = within(popover).getByTestId("search-recent-chip-4");
    fireEvent.mouseDown(gammaChip);
    fireEvent.click(gammaChip);

    expect(input).toHaveValue("gamma");
    await waitFor(() => {
      expect(searchSpy.mock.calls.length).toBe(countBeforeClick + 1);
    });
    expect(searchSpy).toHaveBeenLastCalledWith("gamma");
    await screen.findByTestId("search-results");

    localStorageSetSpy.mockRestore();
  });

  it("dismisses recent popover on Escape, clears on Clear button, and purges synchronously on lockEpoch", async () => {
    const hits: SearchHitDto[] = [
      { table: "account", record_id: 7, field: "name", label: "QA Savings" },
    ];
    const { client } = makeSearchClient(() => hits);

    const { rerender } = render(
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

    // Record a query via Enter on results.
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "savings" } });
    await screen.findByTestId("search-results");
    fireEvent.keyDown(input, { key: "Enter" });

    // Clear query and focus -> recent popover appears.
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.focus(input);
    expect(screen.getByTestId("search-recent-popover")).toBeInTheDocument();

    // Escape dismisses the recent popover cleanly.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("search-recent-popover")).not.toBeInTheDocument();

    // Blurring and re-focusing shows it again.
    fireEvent.blur(input);
    fireEvent.focus(input);
    expect(screen.getByTestId("search-recent-popover")).toBeInTheDocument();

    // Clicking Clear removes recent queries.
    const clearBtn = screen.getByTestId("search-recent-clear");
    fireEvent.mouseDown(clearBtn);
    fireEvent.click(clearBtn);
    expect(screen.queryByTestId("search-recent-popover")).not.toBeInTheDocument();

    // Record another query, then increment lockEpoch -> synchronous purge!
    fireEvent.change(input, { target: { value: "vault" } });
    const results = await screen.findByTestId("search-results");
    fireEvent.click(within(results).getAllByRole("option")[0]!);

    rerender(
      <I18nProvider>
        <SearchBar
          client={client}
          lockEpoch={1}
          onSelectHit={vi.fn()}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(input).toHaveValue("");
    fireEvent.focus(input);
    expect(screen.queryByTestId("search-recent-popover")).not.toBeInTheDocument();
  });

  it("renders quick-inspect pill only on account hits when onInspectAccount is provided, and calls it without onSelectHit", async () => {
    const hits: SearchHitDto[] = [
      { table: "account", record_id: 42, field: "name", label: "QA Checking" },
      { table: "policy", record_id: 99, field: "carrier_name", label: "QA Home Policy" },
    ];
    const { client } = makeSearchClient(() => hits);
    const onSelectHit = vi.fn();
    const onInspectAccount = vi.fn();

    render(
      <I18nProvider>
        <SearchBar
          client={client}
          lockEpoch={0}
          onSelectHit={onSelectHit}
          onInspectAccount={onInspectAccount}
          onLockedError={vi.fn()}
        />
      </I18nProvider>,
    );

    const input = screen.getByRole("textbox", { name: /Search book/i });
    fireEvent.change(input, { target: { value: "QA" } });

    const results = await screen.findByTestId("search-results");
    const inspectBtn = within(results).getByTestId("search-hit-inspect-42");
    expect(inspectBtn).toHaveTextContent("Inspect");
    expect(within(results).queryByTestId("search-hit-inspect-99")).not.toBeInTheDocument();

    // Clicking Inspect calls onInspectAccount(42) without triggering onSelectHit.
    fireEvent.mouseDown(inspectBtn);
    fireEvent.click(inspectBtn);
    expect(onInspectAccount).toHaveBeenCalledTimes(1);
    expect(onInspectAccount).toHaveBeenCalledWith(42);
    expect(onSelectHit).not.toHaveBeenCalled();

    // Clicking Inspect also recorded "QA" in recent searches.
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.focus(input);
    expect(screen.getByTestId("search-recent-chip-0")).toHaveTextContent("QA");
  });
});
