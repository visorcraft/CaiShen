// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  DEFAULT_AUDIT_LOG_TSV_HEADERS,
  SettingsPage,
  buildAuditLogTsv,
} from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AuditLogEntryDto, DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const BASE_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  density: "normal",
  high_contrast: false,
  reduced_motion: false,
  language: "en",
  recent_books: [],
  register_layouts: {},
  view_mode: "boxes",
};

function makeAuditEntries(count: number): AuditLogEntryDto[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = count - idx;
    const isSecurity = id % 5 === 0;
    return {
      id,
      recorded_at: `2026-11-26T10:${String(id % 60).padStart(2, "0")}:00Z`,
      actor_token_id: id % 2 === 0 ? `tok-user-${id}` : null,
      mcp_session_id: `mcp-secret-session-${id}`,
      tool_name: isSecurity ? "rekey_book" : "save_balance",
      entity_table: isSecurity ? "book_settings" : "account",
      record_id: String(id),
      action: isSecurity ? "rekey_book" : "save_balance",
      summary: isSecurity
        ? `Rotated passphrase #${id}`
        : `Recorded balance update #${id}`,
    };
  });
}

function renderAuditSettings(
  client: ReturnType<typeof createMockBackend>["client"],
  lockEpoch = 1,
) {
  return (
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <SettingsPage
          client={client}
          settings={BASE_SETTINGS}
          onUpdateSettings={vi.fn()}
          unlocked={true}
          onBack={vi.fn()}
          initialBlade="ledger-security"
          lockEpoch={lockEpoch}
        />
      </ToastProvider>
    </I18nProvider>
  );
}

describe("buildAuditLogTsv", () => {
  it("neutralizes spreadsheet formula-injection prefixes and exports only non-secret audit columns", () => {
    const entries: AuditLogEntryDto[] = [
      {
        id: 1,
        recorded_at: "2026-11-26T10:00:00Z",
        actor_token_id: "=CMD()",
        mcp_session_id: "sess-must-never-appear",
        tool_name: "create_account",
        entity_table: "account",
        record_id: "11",
        action: "+SUM(A1:A2)",
        summary: "=CMD()|'/C calc'!A0",
      },
      {
        id: 2,
        recorded_at: "2026-11-26T10:05:00Z",
        actor_token_id: null,
        mcp_session_id: "sess-hidden-2",
        tool_name: "save_balance",
        entity_table: "balance_observation",
        record_id: null,
        action: "-1",
        summary: "@foo\tbar\r\nbaz",
      },
      {
        id: 3,
        recorded_at: "2026-11-26T10:10:00Z",
        actor_token_id: "tok-alice",
        mcp_session_id: null,
        tool_name: "rekey_book",
        entity_table: "book_settings",
        record_id: "1",
        action: "rekey_book",
        summary: "\t=HYPERLINK(\"https://example.com\")",
      },
    ];

    const tsv = buildAuditLogTsv(entries, DEFAULT_AUDIT_LOG_TSV_HEADERS);
    const lines = tsv.split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe("Timestamp\tActor\tAction\tTarget\tSummary");

    const row1 = lines[1]!.split("\t");
    expect(row1).toEqual([
      "2026-11-26T10:00:00Z",
      "'=CMD()",
      "'+SUM(A1:A2)",
      "account#11",
      "'=CMD()|'/C calc'!A0",
    ]);

    const row2 = lines[2]!.split("\t");
    expect(row2).toEqual([
      "2026-11-26T10:05:00Z",
      "",
      "'-1",
      "balance_observation",
      "'@foo bar baz",
    ]);

    const row3 = lines[3]!.split("\t");
    expect(row3).toEqual([
      "2026-11-26T10:10:00Z",
      "tok-alice",
      "rekey_book",
      "book_settings#1",
      `' =HYPERLINK("https://example.com")`,
    ]);

    // Never leaks mcp_session_id
    expect(tsv).not.toContain("sess-must-never-appear");
    expect(tsv).not.toContain("sess-hidden-2");
  });
});

describe("Settings Audit Log Copy TSV & Pagination Controls", () => {
  it("copies only filtered rows as formula-safe TSV, shows confirmation toast, and disables button at 0 visible rows", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const entries: AuditLogEntryDto[] = [
      {
        id: 1,
        recorded_at: "2026-11-26T10:00:00Z",
        actor_token_id: "tok-alice",
        mcp_session_id: "secret-session-1",
        tool_name: "create_account",
        entity_table: "account",
        record_id: "11",
        action: "create_account",
        summary: "Created Checking Primary account",
      },
      {
        id: 2,
        recorded_at: "2026-11-26T10:15:00Z",
        actor_token_id: "tok-sec",
        mcp_session_id: "secret-session-2",
        tool_name: "rekey_book",
        entity_table: "book_settings",
        record_id: "1",
        action: "rekey_book",
        summary: "=CMD() rotated passphrase",
      },
    ];
    vi.spyOn(backend.client, "listAuditLog").mockResolvedValue(entries);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(renderAuditSettings(backend.client));
    const filterBar = await screen.findByTestId("audit-filter-bar");

    // Filter down to Security (1 row)
    await user.click(within(filterBar).getByTestId("audit-filter-chip-security"));
    const copyBtn = screen.getByTestId("audit-copy-tsv-btn");
    expect(copyBtn).toBeEnabled();

    await user.click(copyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = String(writeText.mock.calls[0]?.[0] ?? "");
    const copiedLines = copied.split("\n");
    expect(copiedLines).toHaveLength(2);
    expect(copiedLines[0]).toBe("Timestamp\tActor\tAction\tTarget\tSummary");
    expect(copiedLines[1]).toBe(
      "2026-11-26T10:15:00Z\ttok-sec\trekey_book\tbook_settings#1\t'=CMD() rotated passphrase",
    );
    expect(copied).not.toContain("Checking Primary");
    expect(copied).not.toContain("secret-session-2");

    expect(await screen.findByText("Copied 1 audit rows as TSV")).toBeInTheDocument();

    // Search with 0 matches disables Copy TSV
    await user.type(within(filterBar).getByTestId("audit-search-input"), "zzz-no-match");
    expect(screen.getByTestId("audit-copy-tsv-btn")).toBeDisabled();
  });

  it("disables Copy TSV when the audit log is completely empty", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    vi.spyOn(backend.client, "listAuditLog").mockResolvedValue([]);

    render(renderAuditSettings(backend.client));
    expect(await screen.findByTestId("settings-audit-empty")).toBeInTheDocument();
    expect(screen.getByTestId("audit-copy-tsv-btn")).toBeDisabled();
  });

  it("supports page-size selector, Load more (+N), End of audit log pill, and synchronous lockEpoch reset", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const allEntries = makeAuditEntries(60);
    const listSpy = vi
      .spyOn(backend.client, "listAuditLog")
      .mockImplementation(async (filter) => {
        const limit = filter?.limit ?? 25;
        return allEntries.slice(0, limit);
      });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { rerender } = render(renderAuditSettings(backend.client, 1));

    // Initial load: limit 25 -> 25 rows loaded out of 60 -> Load more (+25) visible
    expect(await screen.findByTestId("audit-pagination-status")).toHaveTextContent(
      "Showing 25 matching (25 loaded)",
    );
    expect(listSpy).toHaveBeenCalledWith({ limit: 25 });
    expect(screen.getByTestId("audit-page-size-select")).toHaveValue("25");
    expect(screen.getByTestId("audit-load-more-btn")).toHaveTextContent("Load more (+25)");
    expect(screen.queryByTestId("audit-end-of-log")).not.toBeInTheDocument();

    // Click Load more (+25) -> limit 50
    await user.click(screen.getByTestId("audit-load-more-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("audit-pagination-status")).toHaveTextContent(
        "Showing 50 matching (50 loaded)",
      );
    });
    expect(listSpy).toHaveBeenLastCalledWith({ limit: 50 });
    expect(screen.getByTestId("audit-load-more-btn")).toHaveTextContent("Load more (+25)");

    // Click Load more (+25) again -> limit 75, only 60 rows exist -> End of audit log pill
    await user.click(screen.getByTestId("audit-load-more-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("audit-pagination-status")).toHaveTextContent(
        "Showing 60 matching (60 loaded)",
      );
    });
    expect(listSpy).toHaveBeenLastCalledWith({ limit: 75 });
    expect(screen.queryByTestId("audit-load-more-btn")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-end-of-log")).toHaveTextContent("End of audit log");

    // Change page size to 50 -> resets limit cleanly to 50 and shows Load more (+50)
    await user.selectOptions(screen.getByTestId("audit-page-size-select"), "50");
    await waitFor(() => {
      expect(screen.getByTestId("audit-pagination-status")).toHaveTextContent(
        "Showing 50 matching (50 loaded)",
      );
    });
    expect(listSpy).toHaveBeenLastCalledWith({ limit: 50 });
    expect(screen.getByTestId("audit-load-more-btn")).toHaveTextContent("Load more (+50)");

    // Trigger transient Copy TSV label before lockEpoch increment
    await user.click(screen.getByTestId("audit-copy-tsv-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("audit-copy-tsv-btn")).toHaveTextContent("Copied TSV");
    });

    // Increment lockEpoch -> synchronously resets pageSize back to 25 and transient copied label
    rerender(renderAuditSettings(backend.client, 2));
    expect(screen.getByTestId("audit-copy-tsv-btn")).toHaveTextContent("Copy TSV");

    await waitFor(() => {
      expect(screen.getByTestId("audit-page-size-select")).toHaveValue("25");
      expect(screen.getByTestId("audit-pagination-status")).toHaveTextContent(
        "Showing 25 matching (25 loaded)",
      );
    });
    expect(listSpy).toHaveBeenLastCalledWith({ limit: 25 });
  });
});
