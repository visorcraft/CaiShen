// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AttachmentsDrawer,
  computeTotalAttachmentBytes,
  filterAndSortAttachments,
  uint8ToBase64,
  type AttachmentSortMode,
} from "@/components/AttachmentsDrawer";
import { formatByteSize } from "@/components/formHelpers";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";
import type { AttachmentMetaDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeMeta(overrides: Partial<AttachmentMetaDto> & { id: number }): AttachmentMetaDto {
  return {
    record_table: "account",
    record_id: 1,
    filename: `qa-verify-file-${overrides.id}.pdf`,
    mime_type: "application/pdf",
    byte_len: 1024,
    created_at: 1_700_000_000 + overrides.id * 100,
    notes: null,
    version: 1,
    ...overrides,
  };
}

describe("AttachmentsDrawer search, sort & encrypted storage readout", () => {
  it("computes exact total attachment bytes via BigInt accumulation and formats B / KB / MB / GB", () => {
    const { result } = renderHook(() => useI18n(), { wrapper: I18nProvider });
    const t = result.current.t;
    const numFmt = new Intl.NumberFormat("en");
    expect(computeTotalAttachmentBytes([])).toBe(0);
    expect(
      computeTotalAttachmentBytes([
        { byte_len: 512 },
        { byte_len: 1536 },
        { byte_len: -10 },
        { byte_len: Number.NaN },
      ]),
    ).toBe(2048);

    expect(formatByteSize(0, t, numFmt)).toBe("0 B");
    expect(formatByteSize(2048, t, numFmt)).toBe("2 KB");
    expect(formatByteSize(1024 * 1024 * 3, t, numFmt)).toBe("3 MB");
    expect(formatByteSize(1024 * 1024 * 1024 * 2, t, numFmt)).toBe("2 GB");
    expect(formatByteSize(1024n * 1024n * 1024n * 5n, t, numFmt)).toBe("5 GB");
  });

  it("filters by filename, MIME type, and notes and sorts cleanly across newest, name, and size", () => {
    const items: AttachmentMetaDto[] = [
      makeMeta({
        id: 1,
        filename: "qa-verify-zebra.csv",
        mime_type: "text/csv",
        byte_len: 512,
        created_at: 1_700_000_100,
        notes: "Annual ledger export",
      }),
      makeMeta({
        id: 2,
        filename: "qa-verify-alpha.pdf",
        mime_type: "application/pdf",
        byte_len: 4096,
        created_at: 1_700_000_300,
        notes: "Tax statement",
      }),
      makeMeta({
        id: 3,
        filename: "qa-verify-middle.png",
        mime_type: "image/png",
        byte_len: 4096,
        created_at: 1_700_000_300,
        notes: "Receipt scan",
      }),
    ];

    // Newest: created_at desc, tie-break by id desc (3, 2, 1)
    expect(filterAndSortAttachments(items, "", "newest").map((i) => i.id)).toEqual([3, 2, 1]);

    // Name: case-insensitive localeCompare asc (alpha, middle, zebra)
    expect(filterAndSortAttachments(items, "", "name").map((i) => i.id)).toEqual([2, 3, 1]);

    // Size: byte_len desc, filename asc tie-breaker (alpha 4096, middle 4096, zebra 512)
    expect(filterAndSortAttachments(items, "", "size").map((i) => i.id)).toEqual([2, 3, 1]);

    // Query matching filename (case-insensitive, trimmed)
    expect(filterAndSortAttachments(items, "  ZEBRA  ", "newest").map((i) => i.id)).toEqual([1]);

    // Query matching MIME type
    expect(filterAndSortAttachments(items, "image/png", "newest").map((i) => i.id)).toEqual([3]);

    // Query matching notes
    expect(filterAndSortAttachments(items, "tax statement", "newest").map((i) => i.id)).toEqual([
      2,
    ]);

    // Input array is never mutated
    expect(items.map((i) => i.id)).toEqual([1, 2, 3]);
  });

  it("renders storage summary with ZERO blob reads, supports search + two-stage Escape, sort modes, empty-match recovery, and synchronous lockEpoch/target reset", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-vault-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          staleness: "fresh",
          last_checked: "2026-11-28",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-vault-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "200000",
          converted_balance_minor: "200000",
          staleness: "fresh",
          last_checked: "2026-11-28",
        }),
      ],
    });

    // Seed three attachments on account #1 with distinct sizes & types
    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-zebra.txt",
      mime_type: "text/plain",
      bytes_base64: uint8ToBase64(new Uint8Array(512).fill(0x41)),
      notes: "Plain text memo",
    });
    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-alpha.pdf",
      mime_type: "application/pdf",
      bytes_base64: uint8ToBase64(new Uint8Array(2048).fill(0x42)),
      notes: "Monthly PDF statement",
    });
    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-middle.csv",
      mime_type: "text/csv",
      bytes_base64: uint8ToBase64(new Uint8Array(1024).fill(0x43)),
    });

    const onDataUpdated = vi.fn(async () => {});
    const onClose = vi.fn();
    const onLockedError = vi.fn();

    const target1 = {
      recordTable: "account",
      recordId: 1,
      recordLabel: "qa-verify-vault-checking",
    };

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <AttachmentsDrawer
            client={backend.client}
            target={target1}
            lockEpoch={1}
            onClose={onClose}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const drawer = await screen.findByTestId("attachments-drawer");
    await within(drawer).findByTestId("att-row-1");
    await within(drawer).findByTestId("att-row-2");
    await within(drawer).findByTestId("att-row-3");

    // ZERO attachment blob reads!
    expect(backend.calls.filter((c) => c.command === "read_attachment_bytes")).toHaveLength(0);

    // Storage summary strip shows total files & exact sum (512 + 2048 + 1024 = 3584 B = 3.5 KB)
    const summary = within(drawer).getByTestId("att-storage-summary");
    expect(summary).toHaveTextContent("3 files · 3.5 KB encrypted");
    expect(within(drawer).queryByTestId("att-filter-showing")).not.toBeInTheDocument();

    const getRowIds = () =>
      Array.from(within(drawer).getAllByTestId(/^att-row-\d+$/)).map((el) =>
        el.getAttribute("data-testid"),
      );

    // Default sort is "newest" (id 3, 2, 1)
    expect(within(drawer).getByTestId("att-sort-newest")).toHaveAttribute("aria-pressed", "true");
    expect(within(drawer).getByTestId("att-sort-name")).toHaveAttribute("aria-pressed", "false");
    expect(within(drawer).getByTestId("att-sort-size")).toHaveAttribute("aria-pressed", "false");
    expect(getRowIds()).toEqual(["att-row-3", "att-row-2", "att-row-1"]);

    // Switch sort to "Name" -> alpha (2), middle (3), zebra (1)
    await user.click(within(drawer).getByTestId("att-sort-name"));
    expect(within(drawer).getByTestId("att-sort-name")).toHaveAttribute("aria-pressed", "true");
    expect(getRowIds()).toEqual(["att-row-2", "att-row-3", "att-row-1"]);

    // Switch sort to "Size" -> 2048 B (2), 1024 B (3), 512 B (1)
    await user.click(within(drawer).getByTestId("att-sort-size"));
    expect(within(drawer).getByTestId("att-sort-size")).toHaveAttribute("aria-pressed", "true");
    expect(getRowIds()).toEqual(["att-row-2", "att-row-3", "att-row-1"]);

    // Search by MIME type -> shows "Showing 1 of 3"
    const searchInput = within(drawer).getByTestId("att-search-input");
    await user.type(searchInput, "text/csv");
    expect(within(drawer).getByTestId("att-filter-showing")).toHaveTextContent("Showing 1 of 3");
    expect(getRowIds()).toEqual(["att-row-3"]);

    // First Escape clears search WITHOUT closing drawer!
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(searchInput).toHaveValue("");
    expect(getRowIds()).toEqual(["att-row-2", "att-row-3", "att-row-1"]);

    // Second Escape (when search is empty) closes the drawer!
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Search with zero matches -> empty-filter state + 1-click "Clear search" recovery
    await user.type(searchInput, "no-such-attachment-xyz");
    expect(within(drawer).getByTestId("att-filter-showing")).toHaveTextContent("Showing 0 of 3");
    const emptyMatch = within(drawer).getByTestId("att-search-empty");
    expect(emptyMatch).toHaveTextContent('No attachments match "no-such-attachment-xyz".');
    await user.click(within(drawer).getByTestId("att-search-clear-btn"));
    expect(searchInput).toHaveValue("");
    expect(getRowIds()).toEqual(["att-row-2", "att-row-3", "att-row-1"]);

    // Type search query and keep sortMode="size", then increment lockEpoch -> synchronous reset!
    await user.type(searchInput, "pdf");
    expect(searchInput).toHaveValue("pdf");
    expect(within(drawer).getByTestId("att-sort-size")).toHaveAttribute("aria-pressed", "true");

    rerender(
      <I18nProvider>
        <ToastProvider>
          <AttachmentsDrawer
            client={backend.client}
            target={target1}
            lockEpoch={2}
            onClose={onClose}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("att-search-input")).toHaveValue("");
      expect(screen.getByTestId("att-sort-newest")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("att-sort-size")).toHaveAttribute("aria-pressed", "false");
    });

    // Type query again, then close drawer (target=null) and reopen -> reset!
    await user.type(screen.getByTestId("att-search-input"), "memo");
    await user.click(screen.getByTestId("att-sort-name"));
    expect(screen.getByTestId("att-search-input")).toHaveValue("memo");

    rerender(
      <I18nProvider>
        <ToastProvider>
          <AttachmentsDrawer
            client={backend.client}
            target={null}
            lockEpoch={2}
            onClose={onClose}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.queryByTestId("attachments-drawer")).not.toBeInTheDocument();

    rerender(
      <I18nProvider>
        <ToastProvider>
          <AttachmentsDrawer
            client={backend.client}
            target={target1}
            lockEpoch={2}
            onClose={onClose}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("att-search-input")).toHaveValue("");
      expect(screen.getByTestId("att-sort-newest")).toHaveAttribute("aria-pressed", "true");
    });

    // Confirm ZERO blob reads across the entire workflow!
    expect(backend.calls.filter((c) => c.command === "read_attachment_bytes")).toHaveLength(0);

    // Type-check AttachmentSortMode union
    const modes: AttachmentSortMode[] = ["newest", "name", "size"];
    expect(modes).toHaveLength(3);
  });
});
