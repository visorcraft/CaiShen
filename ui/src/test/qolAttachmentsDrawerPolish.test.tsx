// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AttachmentsDrawer,
  classifyAttachmentMime,
  uint8ToBase64,
} from "@/components/AttachmentsDrawer";
import { formatByteSize } from "@/components/formHelpers";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("AttachmentsDrawer polish: human file sizes, MIME icons & drag-and-drop dropzone", () => {
  it("formats human-readable file sizes accurately across bytes, KB, MB, and invalid inputs", () => {
    const { result } = renderHook(() => useI18n(), { wrapper: I18nProvider });
    const t = result.current.t;
    const numFmt = new Intl.NumberFormat("en");
    expect(formatByteSize(0, t, numFmt)).toBe("0 B");
    expect(formatByteSize(-42, t, numFmt)).toBe("0 B");
    expect(formatByteSize(Number.NaN, t, numFmt)).toBe("0 B");
    expect(formatByteSize(512, t, numFmt)).toBe("512 B");
    expect(formatByteSize(1024, t, numFmt)).toBe("1 KB");
    expect(formatByteSize(1536, t, numFmt)).toBe("1.5 KB");
    expect(formatByteSize(12800, t, numFmt)).toBe("12.5 KB");
    expect(formatByteSize(2359296, t, numFmt)).toBe("2.25 MB");
  });

  it("classifies MIME types and filename extensions into crisp badge categories", () => {
    expect(classifyAttachmentMime("application/pdf", "statement.pdf")).toBe("pdf");
    expect(classifyAttachmentMime("application/octet-stream", "receipt.PDF")).toBe("pdf");

    expect(classifyAttachmentMime("image/png", "photo.png")).toBe("image");
    expect(classifyAttachmentMime("", "scan.jpeg")).toBe("image");
    expect(classifyAttachmentMime(null, "card.webp")).toBe("image");

    expect(classifyAttachmentMime("text/csv", "export.csv")).toBe("spreadsheet");
    expect(
      classifyAttachmentMime(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "budget.xlsx",
      ),
    ).toBe("spreadsheet");
    expect(classifyAttachmentMime("application/vnd.ms-excel", "legacy.xls")).toBe("spreadsheet");

    expect(classifyAttachmentMime("text/plain", "notes.txt")).toBe("text");
    expect(classifyAttachmentMime("application/json", "config.json")).toBe("text");
    expect(classifyAttachmentMime(undefined, "readme.md")).toBe("text");

    expect(classifyAttachmentMime("application/zip", "backup.zip")).toBe("archive");
    expect(classifyAttachmentMime("", "bundle.tar.gz")).toBe("archive");

    expect(classifyAttachmentMime("application/octet-stream", "blob.bin")).toBe("generic");
    expect(classifyAttachmentMime(null, null)).toBe("generic");
  });

  it("highlights dropzone without flicker on nested drag events, uploads dropped files with toast, and shows MIME icons + human sizes", async () => {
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
      ],
    });

    // Seed two attachments with distinct MIME types and sizes (512 B PDF and 1536 B CSV).
    const pdfPayload = new Uint8Array(512).fill(0x41);
    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-statement.pdf",
      mime_type: "application/pdf",
      bytes_base64: uint8ToBase64(pdfPayload),
      notes: "Statement PDF",
    });
    const csvPayload = new Uint8Array(1536).fill(0x42);
    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-ledger.csv",
      mime_type: "text/csv",
      bytes_base64: uint8ToBase64(csvPayload),
    });

    const onDataUpdated = vi.fn(async () => {});
    const onClose = vi.fn();
    const onLockedError = vi.fn();

    const { rerender } = render(
      <I18nProvider>
        <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={1}>
          <ToastProvider>
            <AttachmentsDrawer
              client={backend.client}
              target={{
                recordTable: "account",
                recordId: 1,
                recordLabel: "qa-verify-vault-checking",
              }}
              lockEpoch={1}
              onClose={onClose}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );

    const drawer = await screen.findByTestId("attachments-drawer");
    await within(drawer).findByTestId("att-row-1");
    await within(drawer).findByTestId("att-row-2");

    // Verify MIME icons and human-readable file sizes with exact byte tooltips.
    const pdfIcon = within(drawer).getByTestId("att-mime-icon-1");
    expect(pdfIcon).toHaveAttribute("data-mime-kind", "pdf");
    expect(pdfIcon).toHaveAttribute("aria-hidden", "true");
    expect(within(drawer).getByTestId("att-size-1")).toHaveTextContent("512 B");
    expect(within(drawer).getByTestId("att-size-1")).toHaveAttribute("title", "512 bytes");

    const csvIcon = within(drawer).getByTestId("att-mime-icon-2");
    expect(csvIcon).toHaveAttribute("data-mime-kind", "spreadsheet");
    expect(within(drawer).getByTestId("att-size-2")).toHaveTextContent("1.5 KB");
    expect(within(drawer).getByTestId("att-size-2")).toHaveAttribute("title", "1,536 bytes");

    // Drag enter on dropzone -> active class + active prompt.
    const dropzone = within(drawer).getByTestId("att-dropzone");
    const prompt = within(drawer).getByTestId("att-dropzone-prompt");
    expect(dropzone).not.toHaveClass("att-dropzone--active");
    expect(prompt).toHaveTextContent("Drop a file here or choose a file to encrypt and attach");

    fireEvent.dragEnter(dropzone);
    expect(dropzone).toHaveClass("att-dropzone--active");
    expect(prompt).toHaveTextContent("Drop to encrypt & attach");

    // Nested child dragEnter + dragLeave MUST NOT flicker active state off.
    fireEvent.dragEnter(prompt);
    fireEvent.dragLeave(prompt);
    expect(dropzone).toHaveClass("att-dropzone--active");

    // Leaving outer dropzone clears highlight cleanly.
    fireEvent.dragLeave(dropzone);
    expect(dropzone).not.toHaveClass("att-dropzone--active");

    // Dragging over and dropping a file invokes add_attachment + emits toast.
    const droppedFile = new File(["qa-verify-dropped-image"], "qa-verify-receipt.png", {
      type: "image/png",
    });
    fireEvent.dragEnter(dropzone);
    expect(dropzone).toHaveClass("att-dropzone--active");
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [droppedFile] },
    });
    expect(dropzone).not.toHaveClass("att-dropzone--active");

    await within(drawer).findByTestId("att-row-3");
    expect(within(drawer).getByTestId("att-mime-icon-3")).toHaveAttribute(
      "data-mime-kind",
      "image",
    );
    expect(
      backend.calls.some(
        (c) =>
          c.command === "add_attachment" &&
          (c.args?.req as { filename?: string } | undefined)?.filename === "qa-verify-receipt.png",
      ),
    ).toBe(true);
    await waitFor(() => {
      expect(screen.getByTestId("toast-stack")).toHaveTextContent(
        'Encrypted and attached "qa-verify-receipt.png".',
      );
    });

    // Deleting an attachment emits a confirmation toast.
    await user.click(within(drawer).getByTestId("att-delete-2"));
    await waitFor(() => {
      expect(within(drawer).queryByTestId("att-row-2")).not.toBeInTheDocument();
      expect(screen.getByTestId("toast-stack")).toHaveTextContent(
        'Deleted attachment "qa-verify-ledger.csv".',
      );
    });

    // Drag highlight resets cleanly when lockEpoch increments.
    fireEvent.dragEnter(dropzone);
    expect(dropzone).toHaveClass("att-dropzone--active");
    rerender(
      <I18nProvider>
        <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={2}>
          <ToastProvider>
            <AttachmentsDrawer
              client={backend.client}
              target={{
                recordTable: "account",
                recordId: 1,
                recordLabel: "qa-verify-vault-checking",
              }}
              lockEpoch={2}
              onClose={onClose}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("att-dropzone")).not.toHaveClass("att-dropzone--active");
  });
});
