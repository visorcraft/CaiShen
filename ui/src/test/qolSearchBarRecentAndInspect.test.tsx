// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

    const input = screen.getByRole("combobox", { name: /Search book/i });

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

    const input = screen.getByRole("combobox", { name: /Search book/i });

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

    const input = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.change(input, { target: { value: "QA" } });

    const results = await screen.findByTestId("search-results");
    const inspectBtn = within(results).getByTestId("search-hit-inspect-42");
    expect(inspectBtn).toHaveTextContent("Details");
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

function hit(label: string, recordId = 1): SearchHitDto {
  return { table: "account", record_id: recordId, field: "name", label };
}

function makeDeferredSearchClient() {
  const pending = new Map<string, Array<(hits: SearchHitDto[]) => void>>();
  const searchSpy = vi.fn(async (query: string) => {
    return await new Promise<SearchHitDto[]>((resolve) => {
      const queue = pending.get(query) ?? [];
      queue.push(resolve);
      pending.set(query, queue);
    });
  });
  const transport: IpcTransport = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      if (command === "search_book") {
        const query = typeof args?.query === "string" ? args.query : "";
        return (await searchSpy(query)) as T;
      }
      throw new Error(`Unexpected IPC command: ${command}`);
    },
  };
  return {
    client: createClient(transport),
    searchSpy,
    resolve(query: string, hits: SearchHitDto[]) {
      const resolveNext = pending.get(query)?.shift();
      if (!resolveNext) {
        throw new Error(`No pending search for ${query}`);
      }
      resolveNext(hits);
    },
  };
}

describe("SearchBar combobox, recent keyboard, pending state, and shortcut hint", () => {
  it("exposes combobox semantics for results and recent searches", async () => {
    const { client } = makeSearchClient((query) => [hit(`qa-verify-${query}`, 4)]);
    render(
      <I18nProvider>
        <SearchBar client={client} lockEpoch={0} onSelectHit={vi.fn()} onLockedError={vi.fn()} />
      </I18nProvider>,
    );

    const input = screen.getByRole("combobox", { name: /Search book/i });
    expect(input).toHaveAttribute("aria-autocomplete", "list");
    expect(input).toHaveAttribute("aria-haspopup", "listbox");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).not.toHaveAttribute("aria-controls");
    expect(input).not.toHaveAttribute("aria-activedescendant");

    fireEvent.change(input, { target: { value: "alpha" } });
    let results = await screen.findByTestId("search-results");
    fireEvent.click(within(results).getAllByRole("option")[0]!);
    fireEvent.change(input, { target: { value: "beta" } });
    results = await screen.findByTestId("search-results");
    const resultOption = within(results).getAllByRole("option")[0]!;
    expect(results).toHaveAttribute("role", "listbox");
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", results.id);
    expect(input).toHaveAttribute("aria-activedescendant", resultOption.id);
    expect(resultOption).toHaveAttribute("aria-selected", "true");
    expect(resultOption.id).toBe(`${results.id}-opt-0`);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", resultOption.id);

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.focus(input);
    const popover = screen.getByTestId("search-recent-popover");
    const listbox = within(popover).getByRole("listbox", { name: "Recent searches" });
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    expect(input).not.toHaveAttribute("aria-activedescendant");

    const clearBtn = screen.getByTestId("search-recent-clear");
    expect(clearBtn.closest('[role="listbox"]')).toBeNull();
    expect(clearBtn.tabIndex).toBe(0);
    expect(input.compareDocumentPosition(clearBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.blur(input, { relatedTarget: clearBtn });
    expect(screen.getByTestId("search-recent-popover")).toBeInTheDocument();
    clearBtn.focus();
    expect(clearBtn).toHaveFocus();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    const recentOption = within(listbox).getAllByRole("option")[0]!;
    expect(recentOption).toHaveAttribute("role", "option");
    expect(recentOption).toHaveAttribute("aria-selected", "true");
    expect(recentOption.id).toBe(`${listbox.id}-opt-0`);
    expect(input).toHaveAttribute("aria-activedescendant", recentOption.id);
    expect(recentOption).toHaveClass("search-recent-chip--active");
  });

  it("moves through recent searches with Arrow, Home, End, and Enter", async () => {
    const { client, searchSpy } = makeSearchClient((query) => [hit(`qa-verify-${query}`)]);
    render(
      <I18nProvider>
        <SearchBar client={client} lockEpoch={0} onSelectHit={vi.fn()} onLockedError={vi.fn()} />
      </I18nProvider>,
    );
    const input = screen.getByRole("combobox", { name: /Search book/i });
    for (const query of ["alpha", "beta", "gamma"]) {
      fireEvent.change(input, { target: { value: query } });
      const results = await screen.findByTestId("search-results");
      fireEvent.click(within(results).getAllByRole("option")[0]!);
    }
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.focus(input);

    const listbox = screen.getByRole("listbox", { name: "Recent searches" });
    const optionText = () => within(listbox).getAllByRole("option").map((el) => el.textContent);
    expect(optionText()).toEqual(["gamma", "beta", "alpha"]);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(within(listbox).getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(within(listbox).getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "End" });
    expect(within(listbox).getAllByRole("option")[2]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(within(listbox).getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(within(listbox).getAllByRole("option")[2]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Home" });
    expect(within(listbox).getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");

    const callsBefore = searchSpy.mock.calls.length;
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("gamma");
    await waitFor(() => {
      expect(searchSpy.mock.calls.length).toBe(callsBefore + 1);
    });
    expect(searchSpy).toHaveBeenLastCalledWith("gamma");
    await screen.findByTestId("search-results");
  });

  it("shows a pending state during debounce and RPC, drops stale responses, and clears on lock", async () => {
    const deferred = makeDeferredSearchClient();
    const onLockedError = vi.fn();
    const { rerender } = render(
      <I18nProvider>
        <SearchBar
          client={deferred.client}
          lockEpoch={0}
          onSelectHit={vi.fn()}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );
    const input = screen.getByRole("combobox", { name: /Search book/i });
    const searchBox = screen.getByRole("search");

    fireEvent.change(input, { target: { value: "qa-verify-first" } });
    expect(deferred.searchSpy).not.toHaveBeenCalled();
    expect(await screen.findByTestId("search-pending")).toHaveTextContent("Searching...");
    expect(searchBox).toHaveAttribute("aria-busy", "true");
    expect(input).toHaveAttribute("aria-controls", screen.getByTestId("search-pending").id);

    await waitFor(() => {
      expect(deferred.searchSpy).toHaveBeenCalledWith("qa-verify-first");
    });
    expect(screen.getByTestId("search-pending")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "qa-verify-second" } });
    await waitFor(() => {
      expect(deferred.searchSpy).toHaveBeenCalledWith("qa-verify-second");
    });
    await act(async () => {
      deferred.resolve("qa-verify-first", [hit("qa-verify-stale-hit", 1)]);
      await Promise.resolve();
    });
    expect(screen.queryByText("qa-verify-stale-hit")).not.toBeInTheDocument();
    expect(screen.getByTestId("search-pending")).toBeInTheDocument();

    await act(async () => {
      deferred.resolve("qa-verify-second", [hit("qa-verify-fresh-hit", 2)]);
      await Promise.resolve();
    });
    expect(await screen.findByText("qa-verify-fresh-hit")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-stale-hit")).not.toBeInTheDocument();
    expect(screen.queryByTestId("search-pending")).not.toBeInTheDocument();
    expect(searchBox).not.toHaveAttribute("aria-busy");

    fireEvent.change(input, { target: { value: "qa-verify-lock" } });
    expect(await screen.findByTestId("search-pending")).toBeInTheDocument();
    const callsAtLock = deferred.searchSpy.mock.calls.length;
    rerender(
      <I18nProvider>
        <SearchBar
          client={deferred.client}
          lockEpoch={1}
          onSelectHit={vi.fn()}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );
    expect(input).toHaveValue("");
    expect(screen.queryByTestId("search-pending")).not.toBeInTheDocument();
    expect(screen.queryByTestId("search-results")).not.toBeInTheDocument();
    expect(searchBox).not.toHaveAttribute("aria-busy");
    await act(async () => {
      await new Promise((resolve) => {
        window.setTimeout(resolve, 180);
      });
    });
    expect(deferred.searchSpy.mock.calls.length).toBe(callsAtLock);
    expect(onLockedError).not.toHaveBeenCalled();
  });

  it("clears an in-flight search when the book locks during the RPC", async () => {
    const deferred = makeDeferredSearchClient();
    const { rerender } = render(
      <I18nProvider>
        <SearchBar client={deferred.client} lockEpoch={0} onSelectHit={vi.fn()} onLockedError={vi.fn()} />
      </I18nProvider>,
    );
    const input = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.change(input, { target: { value: "qa-verify-inflight" } });
    await waitFor(() => {
      expect(deferred.searchSpy).toHaveBeenCalledWith("qa-verify-inflight");
    });
    expect(screen.getByTestId("search-pending")).toBeInTheDocument();

    rerender(
      <I18nProvider>
        <SearchBar client={deferred.client} lockEpoch={2} onSelectHit={vi.fn()} onLockedError={vi.fn()} />
      </I18nProvider>,
    );
    await act(async () => {
      deferred.resolve("qa-verify-inflight", [hit("qa-verify-late-hit", 9)]);
      await Promise.resolve();
    });
    expect(input).toHaveValue("");
    expect(screen.queryByText("qa-verify-late-hit")).not.toBeInTheDocument();
    expect(screen.queryByTestId("search-results")).not.toBeInTheDocument();
    expect(screen.queryByTestId("search-pending")).not.toBeInTheDocument();
  });

  it("renders Cmd+K on Apple platforms and Ctrl+K elsewhere", () => {
    const { client } = makeSearchClient(() => []);
    const platform = vi.spyOn(navigator, "platform", "get");
    const userAgent = vi.spyOn(navigator, "userAgent", "get");
    const view = (lockEpoch: number) => (
      <I18nProvider>
        <SearchBar client={client} lockEpoch={lockEpoch} onSelectHit={vi.fn()} onLockedError={vi.fn()} />
      </I18nProvider>
    );
    platform.mockReturnValue("MacIntel");
    userAgent.mockReturnValue("Mozilla/5.0");
    const { rerender, unmount } = render(view(0));
    expect(screen.getByTestId("search-kbd-hint")).toHaveTextContent("Cmd+K");

    platform.mockReturnValue("");
    userAgent.mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)");
    rerender(view(1));
    expect(screen.getByTestId("search-kbd-hint")).toHaveTextContent("Cmd+K");

    platform.mockReturnValue("Linux x86_64");
    userAgent.mockReturnValue("Mozilla/5.0 (X11; Linux x86_64)");
    rerender(view(2));
    expect(screen.getByTestId("search-kbd-hint")).toHaveTextContent("Ctrl+K");
    unmount();
    platform.mockRestore();
    userAgent.mockRestore();
  });
});
