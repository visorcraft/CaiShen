// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { SearchBar } from "@/components/SearchBar";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { SearchHitDto } from "@/ipc/types";

function makeSearchClient(hits: SearchHitDto[]) {
  const searchSpy = vi.fn(async () => hits);
  const transport: IpcTransport = {
    async invoke<T>(command: string): Promise<T> {
      if (command === "search_book") {
        return (await searchSpy()) as T;
      }
      throw new Error(`Unexpected IPC command: ${command}`);
    },
  };
  return { client: createClient(transport), searchSpy };
}

describe("SearchBar grouping, highlighting, keyboard navigation, and purge safety", () => {
  it("groups multi-table hits in order of first appearance with localized headers and counts", async () => {
    const hits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "QA Checking One" },
      { table: "policy", record_id: 10, field: "carrier_name", label: "QA Umbrella Policy" },
      { table: "account", record_id: 2, field: "notes", label: "QA Savings Two" },
      { table: "vehicle", record_id: 20, field: "nickname", label: "QA Hybrid Wagon" },
    ];
    const { client } = makeSearchClient(hits);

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

    const input = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.change(input, { target: { value: "QA" } });

    const results = await screen.findByTestId("search-results");
    const groupHeaders = Array.from(results.querySelectorAll(".search-group-header"));
    expect(groupHeaders).toHaveLength(3);
    expect(groupHeaders[0]).toHaveTextContent("Account (2)");
    expect(groupHeaders[1]).toHaveTextContent("Insurance policies (1)");
    expect(groupHeaders[2]).toHaveTextContent("Vehicles (1)");

    // Rendered option order follows the grouped order: both accounts first, then policy, then vehicle.
    const options = within(results).getAllByRole("option");
    expect(options).toHaveLength(4);
    expect(options[0]).toHaveTextContent("QA Checking One");
    expect(options[1]).toHaveTextContent("QA Savings Two");
    expect(options[2]).toHaveTextContent("QA Umbrella Policy");
    expect(options[3]).toHaveTextContent("QA Hybrid Wagon");
  });

  it("safely highlights matching substrings in label and snippet without HTML injection", async () => {
    const xssPayload = "<script>alert(1)</script>";
    const hits: SearchHitDto[] = [
      {
        table: "account",
        record_id: 1,
        field: "notes",
        label: `Primary ${xssPayload} Checking`,
        snippet: `Note mentions checking and ${xssPayload} safely`,
      },
    ];
    const { client } = makeSearchClient(hits);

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

    const input = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.change(input, { target: { value: `${xssPayload} checking` } });

    const results = await screen.findByTestId("search-results");
    expect(results.querySelector("script")).toBeNull();

    const marks = Array.from(results.querySelectorAll("mark.search-highlight"));
    expect(marks.length).toBeGreaterThanOrEqual(4);
    expect(marks.map((m) => m.textContent)).toEqual([
      xssPayload,
      "Checking",
      "checking",
      xssPayload,
    ]);
  });

  it("navigates across grouped items with ArrowDown, ArrowUp, and Enter while scrolling active item into view", async () => {
    const hits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "Alpha Checking" },
      { table: "policy", record_id: 2, field: "carrier_name", label: "Alpha Auto Policy" },
      { table: "account", record_id: 3, field: "name", label: "Alpha Savings" },
    ];
    const { client } = makeSearchClient(hits);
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
    fireEvent.change(input, { target: { value: "alpha" } });

    const results = await screen.findByTestId("search-results");
    const options = within(results).getAllByRole("option");
    expect(options).toHaveLength(3);

    const scrollSpy = vi.fn();
    for (const opt of options) {
      opt.scrollIntoView = scrollSpy;
    }

    // Grouped order: [Alpha Checking (0), Alpha Savings (1), Alpha Auto Policy (2)]
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0]?.id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveClass("search-hit--active");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveClass("search-hit--active");
    expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[2]?.id);

    // Wrap back up with ArrowUp to Alpha Savings (index 1).
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1]?.id);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectHit).toHaveBeenCalledTimes(1);
    expect(onSelectHit).toHaveBeenCalledWith(hits[2]);
    await waitFor(() => {
      expect(screen.queryByTestId("search-results")).not.toBeInTheDocument();
    });
  });

  it("supports clear button, two-step Escape (close then clear+blur), and synchronous lockEpoch purge", async () => {
    const hits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "QA Clearable Account" },
    ];
    const { client } = makeSearchClient(hits);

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
    expect(screen.queryByTestId("search-clear-btn")).not.toBeInTheDocument();

    // Typing shows the clear button and opens results.
    input.focus();
    fireEvent.change(input, { target: { value: "clearable" } });
    const clearBtn = screen.getByTestId("search-clear-btn");
    expect(clearBtn).toBeInTheDocument();
    await screen.findByTestId("search-results");

    // Clicking clear button clears query, closes results, and keeps focus on input.
    fireEvent.click(clearBtn);
    expect(input).toHaveValue("");
    expect(screen.queryByTestId("search-clear-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("search-results")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(input);

    // Two-step Escape: first closes dropdown while keeping query; second clears query and blurs.
    fireEvent.change(input, { target: { value: "clearable" } });
    await screen.findByTestId("search-results");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("search-results")).not.toBeInTheDocument();
    expect(input).toHaveValue("clearable");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    expect(document.activeElement).not.toBe(input);

    // lockEpoch increment purges query, results, and open state synchronously.
    fireEvent.change(input, { target: { value: "clearable" } });
    await screen.findByTestId("search-results");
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
    expect(screen.queryByTestId("search-clear-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("search-results")).not.toBeInTheDocument();
  });
});
