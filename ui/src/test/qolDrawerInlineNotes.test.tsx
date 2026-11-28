// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RowDetailDrawer, type RowDetailDrawerProps } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto } from "@/ipc/types";

function makeRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 101,
    name: "qa-verify-checking",
    kind: "checking",
    bucket: "cash",
    currency: "USD",
    currency_scale: 2,
    balance_minor: "123456",
    converted_balance_minor: "123456",
    last_checked: "2026-04-01",
    staleness: "stale",
    version: 3,
    is_joint: false,
    business: false,
    counts_toward_net_worth: true,
    owner_names: ["Alex"],
    owner_ids: [1],
    primary_owner_color: "#2563eb",
    notes: "Existing ordinary note",
    has_secret_note: true,
    ...overrides,
  };
}

function renderDrawer(props: Partial<RowDetailDrawerProps> & { client: CaiShenClient }) {
  const defaultProps: RowDetailDrawerProps = {
    row: makeRow(),
    today: "2026-04-15",
    lockEpoch: 1,
    onClose: vi.fn(),
    onLockedError: vi.fn(),
    ...props,
  };
  return render(
    <I18nProvider>
      <ToastProvider>
        <RowDetailDrawer {...defaultProps} />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("RowDetailDrawer inline editable ordinary notes", () => {
  it("opens pre-filled textarea on Edit, shows Unsaved changes pill when dirty, and enables Save", () => {
    const client = { updateAccountNotes: vi.fn() } as unknown as CaiShenClient;
    renderDrawer({ client });

    const editBtn = screen.getByTestId("drawer-notes-edit-btn");
    expect(editBtn).toHaveTextContent("Edit");

    fireEvent.click(editBtn);

    const textarea = screen.getByTestId("drawer-notes-textarea") as HTMLTextAreaElement;
    expect(textarea.value).toBe("Existing ordinary note");
    expect(screen.queryByTestId("drawer-notes-dirty")).toBeNull();
    expect(screen.getByTestId("drawer-notes-save-btn")).toBeDisabled();

    fireEvent.change(textarea, { target: { value: "Updated searchable note" } });

    expect(screen.getByTestId("drawer-notes-dirty")).toHaveTextContent("Unsaved changes");
    expect(screen.getByTestId("drawer-notes-save-btn")).toBeEnabled();
  });

  it("shows Add notes when empty and saves via Save button with exact IPC payload, toast, and refresh", async () => {
    const updatedRow = makeRow({
      notes: "Retention offer expires Nov",
      version: 4,
    });
    const updateAccountNotes = vi.fn(async () => updatedRow);
    const client = { updateAccountNotes } as unknown as CaiShenClient;
    const onDataUpdated = vi.fn(async () => {});
    const onRowUpdated = vi.fn();

    renderDrawer({
      client,
      row: makeRow({ notes: null }),
      onDataUpdated,
      onRowUpdated,
    });

    const editBtn = screen.getByTestId("drawer-notes-edit-btn");
    expect(editBtn).toHaveTextContent("Add notes");

    fireEvent.click(editBtn);
    const textarea = screen.getByTestId("drawer-notes-textarea") as HTMLTextAreaElement;
    expect(textarea.value).toBe("");

    fireEvent.change(textarea, { target: { value: "  Retention offer expires Nov  " } });
    fireEvent.click(screen.getByTestId("drawer-notes-save-btn"));

    await waitFor(() => {
      expect(updateAccountNotes).toHaveBeenCalledTimes(1);
    });
    expect(updateAccountNotes).toHaveBeenCalledWith(101, "Retention offer expires Nov", 3);

    await waitFor(() => {
      expect(onRowUpdated).toHaveBeenCalledWith(updatedRow);
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });

    expect(screen.queryByTestId("drawer-notes-textarea")).toBeNull();
    expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent(
      "Retention offer expires Nov",
    );
    expect(screen.getByText(/Saved notes for qa-verify-checking/i)).toBeInTheDocument();
  });

  it("saves via Ctrl+Enter and normalizes blank-only notes to null", async () => {
    const clearedRow = makeRow({
      notes: null,
      version: 4,
    });
    const updateAccountNotes = vi.fn(async () => clearedRow);
    const client = { updateAccountNotes } as unknown as CaiShenClient;
    const onDataUpdated = vi.fn(async () => {});
    const onRowUpdated = vi.fn();

    renderDrawer({
      client,
      onDataUpdated,
      onRowUpdated,
    });

    fireEvent.click(screen.getByTestId("drawer-notes-edit-btn"));
    const textarea = screen.getByTestId("drawer-notes-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "   " } });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(updateAccountNotes).toHaveBeenCalledTimes(1);
    });
    expect(updateAccountNotes).toHaveBeenCalledWith(101, null, 3);

    await waitFor(() => {
      expect(onRowUpdated).toHaveBeenCalledWith(clearedRow);
      expect(onDataUpdated).toHaveBeenCalledTimes(1);
    });

    expect(screen.queryByTestId("drawer-notes-textarea")).toBeNull();
    expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent("No ordinary notes.");
  });

  it("exits edit mode, discards draft, and keeps drawer open on Cancel button and Escape key", () => {
    const updateAccountNotes = vi.fn();
    const client = { updateAccountNotes } as unknown as CaiShenClient;
    const onClose = vi.fn();

    renderDrawer({ client, onClose });

    // 1. Cancel via Escape key inside textarea
    fireEvent.click(screen.getByTestId("drawer-notes-edit-btn"));
    const textarea = screen.getByTestId("drawer-notes-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Unsaved draft 1" } });
    expect(screen.getByTestId("drawer-notes-dirty")).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: "Escape" });

    expect(screen.queryByTestId("drawer-notes-textarea")).toBeNull();
    expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent("Existing ordinary note");
    expect(onClose).not.toHaveBeenCalled();

    // 2. Cancel via Cancel button
    fireEvent.click(screen.getByTestId("drawer-notes-edit-btn"));
    const textarea2 = screen.getByTestId("drawer-notes-textarea") as HTMLTextAreaElement;
    expect(textarea2.value).toBe("Existing ordinary note");
    fireEvent.change(textarea2, { target: { value: "Unsaved draft 2" } });
    fireEvent.click(screen.getByTestId("drawer-notes-cancel-btn"));

    expect(screen.queryByTestId("drawer-notes-textarea")).toBeNull();
    expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent("Existing ordinary note");
    expect(onClose).not.toHaveBeenCalled();
    expect(updateAccountNotes).not.toHaveBeenCalled();
  });

  it("fences stale updateAccountNotes responses when lockEpoch bumps or row switches mid-flight", async () => {
    let resolvePending!: (res: AccountRowDto) => void;
    const updateAccountNotes = vi.fn(
      () =>
        new Promise<AccountRowDto>((resolve) => {
          resolvePending = resolve;
        }),
    );
    const client = { updateAccountNotes } as unknown as CaiShenClient;
    const onDataUpdated = vi.fn(async () => {});
    const onRowUpdated = vi.fn();
    const rowA = makeRow({ id: 101, name: "qa-verify-a", notes: "Row A note", version: 1 });
    const rowB = makeRow({ id: 202, name: "qa-verify-b", notes: "Row B note", version: 2 });

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowA}
            today="2026-04-15"
            lockEpoch={1}
            onDataUpdated={onDataUpdated}
            onRowUpdated={onRowUpdated}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("drawer-notes-edit-btn"));
    fireEvent.change(screen.getByTestId("drawer-notes-textarea"), {
      target: { value: "Row A updated note" },
    });
    fireEvent.click(screen.getByTestId("drawer-notes-save-btn"));
    expect(updateAccountNotes).toHaveBeenCalledTimes(1);

    // Switch to rowB and bump lockEpoch while rowA save is still in flight.
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowB}
            today="2026-04-15"
            lockEpoch={2}
            onDataUpdated={onDataUpdated}
            onRowUpdated={onRowUpdated}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    // Edit mode immediately reset and Row B note displayed.
    expect(screen.queryByTestId("drawer-notes-textarea")).toBeNull();
    expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent("Row B note");

    // Resolve stale rowA response.
    await act(async () => {
      resolvePending({ ...rowA, notes: "Row A updated note", version: 2 });
      await Promise.resolve();
    });

    // Stale completion must be completely fenced: no callbacks, no toast, no overwrite of Row B.
    expect(onRowUpdated).not.toHaveBeenCalled();
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Saved notes for qa-verify-a/i)).toBeNull();
    expect(screen.getByTestId("drawer-notes-display")).toHaveTextContent("Row B note");
  });
});
