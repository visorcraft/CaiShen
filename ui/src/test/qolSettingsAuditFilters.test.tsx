// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  SettingsPage,
  auditActionBadgeClass,
  classifyAuditAction,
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

const SAMPLE_ENTRIES: AuditLogEntryDto[] = [
  {
    id: 1,
    recorded_at: "2026-11-26T10:00:00Z",
    actor_token_id: "tok-alice",
    mcp_session_id: null,
    tool_name: "create_account",
    entity_table: "account",
    record_id: "11",
    action: "create_account",
    summary: "Created Checking Primary account",
  },
  {
    id: 2,
    recorded_at: "2026-11-26T10:05:00Z",
    actor_token_id: "tok-bob",
    mcp_session_id: null,
    tool_name: "save_balance",
    entity_table: "balance_observation",
    record_id: "42",
    action: "save_balance",
    summary: "Recorded USD 1,250.00 balance",
  },
  {
    id: 3,
    recorded_at: "2026-11-26T10:10:00Z",
    actor_token_id: null,
    mcp_session_id: null,
    tool_name: "delete_bill",
    entity_table: "recurring_bill",
    record_id: "7",
    action: "delete_bill",
    summary: "Removed obsolete streaming bill",
  },
  {
    id: 4,
    recorded_at: "2026-11-26T10:15:00Z",
    actor_token_id: "tok-sec",
    mcp_session_id: null,
    tool_name: "rekey_book",
    entity_table: "book_settings",
    record_id: "1",
    action: "rekey_book",
    summary: "Rotated book passphrase with Argon2id",
  },
  {
    id: 5,
    recorded_at: "2026-11-26T10:20:00Z",
    actor_token_id: null,
    mcp_session_id: null,
    tool_name: "backup_book",
    entity_table: "book_settings",
    record_id: "1",
    action: "backup_book",
    summary: "Created encrypted backup archive",
  },
  {
    id: 6,
    recorded_at: "2026-11-26T10:25:00Z",
    actor_token_id: null,
    mcp_session_id: null,
    tool_name: "batch_sync",
    entity_table: "account",
    record_id: null,
    action: "batch",
    summary: "Executed scheduled batch sweep",
  },
];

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

describe("classifyAuditAction & auditActionBadgeClass", () => {
  it("classifies real CaiShen audit actions into semantic categories", () => {
    // Delete category
    expect(classifyAuditAction("delete")).toBe("delete");
    expect(classifyAuditAction("delete_bill")).toBe("delete");
    expect(classifyAuditAction("remove_tag")).toBe("delete");
    expect(classifyAuditAction("purge_cache")).toBe("delete");
    expect(classifyAuditAction("close_account")).toBe("delete");
    expect(classifyAuditAction("archive_goal")).toBe("delete");

    // Security category
    expect(classifyAuditAction("reveal_secret")).toBe("security");
    expect(classifyAuditAction("rekey_book")).toBe("security");
    expect(classifyAuditAction("backup")).toBe("security");
    expect(classifyAuditAction("backup_book")).toBe("security");
    expect(classifyAuditAction("compact")).toBe("security");
    expect(classifyAuditAction("unlock")).toBe("security");
    expect(classifyAuditAction("lock")).toBe("security");
    expect(classifyAuditAction("export_csv")).toBe("security");
    expect(classifyAuditAction("set_passphrase")).toBe("security");
    expect(classifyAuditAction("oauth_token")).toBe("security");
    expect(classifyAuditAction("health_check")).toBe("security");
    expect(classifyAuditAction("mcp_connect")).toBe("security");

    // Create category
    expect(classifyAuditAction("create")).toBe("create");
    expect(classifyAuditAction("create_account")).toBe("create");
    expect(classifyAuditAction("add_bill")).toBe("create");
    expect(classifyAuditAction("insert_row")).toBe("create");
    expect(classifyAuditAction("log_payment")).toBe("create");
    expect(classifyAuditAction("import")).toBe("create");
    expect(classifyAuditAction("init_book")).toBe("create");

    // Update category
    expect(classifyAuditAction("update")).toBe("update");
    expect(classifyAuditAction("save_balance")).toBe("update");
    expect(classifyAuditAction("settings")).toBe("update");
    expect(classifyAuditAction("edit_note")).toBe("update");
    expect(classifyAuditAction("confirm_balance")).toBe("update");
    expect(classifyAuditAction("reopen_account")).toBe("update");
    expect(classifyAuditAction("undo")).toBe("update");
    expect(classifyAuditAction("rename_bucket")).toBe("update");

    // Other category
    expect(classifyAuditAction("batch")).toBe("other");
    expect(classifyAuditAction("custom_noop")).toBe("other");
    expect(classifyAuditAction("   ")).toBe("other");
  });

  it("maps each category to its semantic badge class", () => {
    expect(auditActionBadgeClass("create")).toBe("badge badge--fresh");
    expect(auditActionBadgeClass("update")).toBe("badge badge--info");
    expect(auditActionBadgeClass("delete")).toBe("badge badge--stale");
    expect(auditActionBadgeClass("security")).toBe("badge badge--aging");
    expect(auditActionBadgeClass("other")).toBe("badge");
  });
});

describe("Settings Audit Log Action-Type Filter Chips, Quick Search & Color-Coded Badges", () => {
  it("renders filter chips with live counts, filters entries client-side, and shows semantic badges", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const listSpy = vi
      .spyOn(backend.client, "listAuditLog")
      .mockResolvedValue(SAMPLE_ENTRIES);

    render(renderAuditSettings(backend.client));

    const filterBar = await screen.findByTestId("audit-filter-bar");
    const chipGroup = within(filterBar).getByTestId("audit-category-filter");
    expect(chipGroup).toHaveAttribute("role", "group");
    expect(chipGroup).toHaveAttribute("aria-label", "Filter audit log by action type");

    expect(within(chipGroup).getByTestId("audit-filter-chip-all")).toHaveTextContent("All6");
    expect(within(chipGroup).getByTestId("audit-filter-chip-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(chipGroup).getByTestId("audit-filter-chip-create")).toHaveTextContent("Create1");
    expect(within(chipGroup).getByTestId("audit-filter-chip-update")).toHaveTextContent("Update1");
    expect(within(chipGroup).getByTestId("audit-filter-chip-delete")).toHaveTextContent("Delete1");
    expect(within(chipGroup).getByTestId("audit-filter-chip-security")).toHaveTextContent(
      "Security2",
    );
    expect(within(chipGroup).getByTestId("audit-filter-chip-other")).toHaveTextContent("Other1");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 6 of 6");

    // Verify semantic color+text badges on all rows
    expect(screen.getByTestId("audit-action-badge-1").className).toContain("badge--fresh");
    expect(screen.getByTestId("audit-action-badge-1")).toHaveTextContent("create_account");
    expect(screen.getByTestId("audit-action-badge-2").className).toContain("badge--info");
    expect(screen.getByTestId("audit-action-badge-2")).toHaveTextContent("save_balance");
    expect(screen.getByTestId("audit-action-badge-3").className).toContain("badge--stale");
    expect(screen.getByTestId("audit-action-badge-3")).toHaveTextContent("delete_bill");
    expect(screen.getByTestId("audit-action-badge-4").className).toContain("badge--aging");
    expect(screen.getByTestId("audit-action-badge-4")).toHaveTextContent("rekey_book");
    expect(screen.getByTestId("audit-action-badge-6").className).toContain("badge");
    expect(screen.getByTestId("audit-action-badge-6").className).not.toContain("badge--");
    expect(screen.getByTestId("audit-action-badge-6")).toHaveTextContent("batch");

    // Click Security chip: 0 additional IPC calls
    const callsBefore = listSpy.mock.calls.length;
    await user.click(within(chipGroup).getByTestId("audit-filter-chip-security"));
    expect(listSpy.mock.calls.length).toBe(callsBefore);
    expect(within(chipGroup).getByTestId("audit-filter-chip-security")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 2 of 6");
    expect(screen.getByTestId("audit-row-4")).toBeInTheDocument();
    expect(screen.getByTestId("audit-row-5")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-row-1")).not.toBeInTheDocument();
  });

  it("hides the Other chip when no entries classify as other", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    vi.spyOn(backend.client, "listAuditLog").mockResolvedValue(
      SAMPLE_ENTRIES.filter((entry) => entry.id !== 6),
    );

    render(renderAuditSettings(backend.client));
    const chipGroup = await screen.findByTestId("audit-category-filter");
    expect(within(chipGroup).queryByTestId("audit-filter-chip-other")).not.toBeInTheDocument();
  });

  it("combines quick search with category filter, clears with x and Escape, and resets via Clear filters", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    vi.spyOn(backend.client, "listAuditLog").mockResolvedValue(SAMPLE_ENTRIES);

    render(renderAuditSettings(backend.client));
    const filterBar = await screen.findByTestId("audit-filter-bar");
    const searchInput = within(filterBar).getByTestId("audit-search-input");

    // Search by actor_token_id (case-insensitive)
    await user.type(searchInput, "TOK-ALICE");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 1 of 6");
    expect(screen.getByTestId("audit-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-row-2")).not.toBeInTheDocument();

    // Clear search with inline x button
    await user.click(within(filterBar).getByTestId("audit-search-clear"));
    expect(searchInput).toHaveValue("");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 6 of 6");

    // Search by entity_table#record_id and clear with Escape
    await user.type(searchInput, "recurring_bill#7");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 1 of 6");
    expect(screen.getByTestId("audit-row-3")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(searchInput).toHaveValue("");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 6 of 6");

    // Combine Security chip + summary search that matches 1 entry
    await user.click(within(filterBar).getByTestId("audit-filter-chip-security"));
    await user.type(searchInput, "argon2id");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 1 of 6");
    expect(screen.getByTestId("audit-row-4")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-row-5")).not.toBeInTheDocument();

    // Non-matching search shows empty-match state
    await user.type(searchInput, "zzz-no-match");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 0 of 6");
    expect(screen.getByTestId("settings-audit-no-matches")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-audit-table")).not.toBeInTheDocument();

    // 1-click Clear filters restores all entries
    await user.click(within(filterBar).getByTestId("audit-clear-filters-btn"));
    expect(searchInput).toHaveValue("");
    expect(within(filterBar).getByTestId("audit-filter-chip-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 6 of 6");
    expect(screen.getByTestId("settings-audit-table")).toBeInTheDocument();
  });

  it("resets category filter and search query cleanly when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    vi.spyOn(backend.client, "listAuditLog").mockResolvedValue(SAMPLE_ENTRIES);

    const { rerender } = render(renderAuditSettings(backend.client, 1));
    const filterBar = await screen.findByTestId("audit-filter-bar");

    await user.click(within(filterBar).getByTestId("audit-filter-chip-delete"));
    await user.type(within(filterBar).getByTestId("audit-search-input"), "streaming");
    expect(within(filterBar).getByTestId("audit-filter-count")).toHaveTextContent("Showing 1 of 6");

    // Increment lockEpoch -> purges cached entries & resets filters cleanly, then reloads while unlocked
    rerender(renderAuditSettings(backend.client, 2));
    expect(await screen.findByTestId("audit-search-input")).toHaveValue("");
    expect(screen.getByTestId("audit-filter-chip-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("audit-filter-count")).toHaveTextContent("Showing 6 of 6");
  });
});
