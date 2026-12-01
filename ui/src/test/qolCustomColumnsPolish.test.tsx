// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { CustomColumnsModal } from "@/components/CustomColumnsModal";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createClient, IpcClientError, type IpcTransport } from "@/ipc/client";
import type { CustomColumnDefDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeDefs(): CustomColumnDefDto[] {
  return [
    { id: 1, register: "account", name: "Bonus Cap", col_type: "money", sort_order: 0, version: 1 },
    { id: 2, register: "account", name: "Tier Tag", col_type: "text", sort_order: 1, version: 1 },
    { id: 3, register: "account", name: "Review Date", col_type: "date", sort_order: 2, version: 1 },
    { id: 4, register: "account", name: "Docs Link", col_type: "url", sort_order: 3, version: 1 },
    { id: 5, register: "account", name: "Verified", col_type: "boolean", sort_order: 4, version: 1 },
    { id: 6, register: "policy", name: "Agent Code", col_type: "text", sort_order: 0, version: 1 },
  ];
}

describe("QoL Iteration 115: CustomColumnsModal semantic badges, duplicate check, type hints & toasts", () => {
  it("renders header count pill and semantic type badges for existing columns", () => {
    const backend = createMockBackend({ unlocked: true });
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <CustomColumnsModal
            open={true}
            client={backend.client}
            definitions={makeDefs()}
            defaultRegister="account"
            onClose={vi.fn()}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const modal = screen.getByTestId("custom-columns-modal");
    expect(within(modal).getByTestId("custom-cols-count")).toHaveTextContent("5 custom columns");

    const moneyBadge = within(modal).getByTestId("custom-col-type-badge-1");
    expect(moneyBadge).toHaveTextContent("Money");
    expect(moneyBadge).toHaveClass("custom-col-type-badge--money");

    const textBadge = within(modal).getByTestId("custom-col-type-badge-2");
    expect(textBadge).toHaveTextContent("Text");
    expect(textBadge).toHaveClass("custom-col-type-badge--text");

    const dateBadge = within(modal).getByTestId("custom-col-type-badge-3");
    expect(dateBadge).toHaveTextContent("Date");
    expect(dateBadge).toHaveClass("custom-col-type-badge--date");

    const urlBadge = within(modal).getByTestId("custom-col-type-badge-4");
    expect(urlBadge).toHaveTextContent("URL");
    expect(urlBadge).toHaveClass("custom-col-type-badge--url");

    const boolBadge = within(modal).getByTestId("custom-col-type-badge-5");
    expect(boolBadge).toHaveTextContent("Yes / No");
    expect(boolBadge).toHaveClass("custom-col-type-badge--boolean");
  });

  it("shows live case-insensitive duplicate hint and disables Save, while allowing an edited column to keep its own name", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <CustomColumnsModal
            open={true}
            client={backend.client}
            definitions={makeDefs()}
            defaultRegister="account"
            onClose={vi.fn()}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const modal = screen.getByTestId("custom-columns-modal");
    const form = within(modal).getByTestId("ccol-form");
    const nameInput = within(form).getByLabelText("Column name");
    const saveBtn = within(form).getByRole("button", { name: "Save" });

    // Case-insensitive duplicate with surrounding spaces
    await user.type(nameInput, "  bonus cap  ");
    const dupHint = within(form).getByTestId("custom-col-duplicate-hint");
    expect(dupHint).toHaveAttribute("role", "status");
    expect(dupHint).toHaveTextContent(/Bonus Cap/);
    expect(saveBtn).toBeDisabled();
    expect(backend.calls.filter((c) => c.command === "create_custom_column_def")).toHaveLength(0);

    // Non-duplicate clears the hint and re-enables Save
    await user.clear(nameInput);
    await user.type(nameInput, "Bonus Cap 2");
    expect(within(form).queryByTestId("custom-col-duplicate-hint")).not.toBeInTheDocument();
    expect(saveBtn).toBeEnabled();

    // Editing an existing column allows keeping its own name
    await user.click(within(modal).getByTestId("ccol-edit-def-2"));
    expect(within(form).queryByTestId("custom-col-duplicate-hint")).not.toBeInTheDocument();
    expect(saveBtn).toBeEnabled();

    // Renaming an edited column to collide with a different existing column flags duplicate
    await user.clear(nameInput);
    await user.type(nameInput, "BONUS CAP");
    expect(within(form).getByTestId("custom-col-duplicate-hint")).toBeInTheDocument();
    expect(saveBtn).toBeDisabled();
  });

  it("updates live usage hint when changing column type and emits toast feedback on create, update, and delete", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });

    function LiveHarness() {
      const [defs, setDefs] = useState<CustomColumnDefDto[]>([]);
      const refresh = async () => {
        const next = await backend.client.listCustomColumnDefs("account");
        setDefs(next);
      };
      return (
        <I18nProvider initialLocale="en">
          <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={1}>
            <ToastProvider>
              <CustomColumnsModal
                open={true}
                client={backend.client}
                definitions={defs}
                defaultRegister="account"
                onClose={vi.fn()}
                onDataUpdated={refresh}
                onLockedError={vi.fn()}
              />
            </ToastProvider>
          </ConfirmDialogProvider>
        </I18nProvider>
      );
    }

    render(<LiveHarness />);

    const modal = screen.getByTestId("custom-columns-modal");
    const form = within(modal).getByTestId("ccol-form");
    const typeSelect = within(form).getByLabelText("Column type");

    expect(within(form).getByTestId("custom-col-type-hint")).toHaveTextContent(
      /Free-form text/i,
    );

    await user.selectOptions(typeSelect, "money");
    expect(within(form).getByTestId("custom-col-type-hint")).toHaveTextContent(
      /Exact currency amount/i,
    );

    await user.selectOptions(typeSelect, "date");
    expect(within(form).getByTestId("custom-col-type-hint")).toHaveTextContent(
      /YYYY-MM-DD/i,
    );

    await user.selectOptions(typeSelect, "url");
    expect(within(form).getByTestId("custom-col-type-hint")).toHaveTextContent(
      /Web link/i,
    );

    await user.selectOptions(typeSelect, "boolean");
    expect(within(form).getByTestId("custom-col-type-hint")).toHaveTextContent(
      /Yes \/ No toggle/i,
    );

    // Create a column -> count pill becomes 1 and toast confirms creation
    await user.type(within(form).getByLabelText("Column name"), "Promo Verified");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(within(modal).getByTestId("custom-cols-count")).toHaveTextContent("1 custom column");
    });
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      /Added custom column "Promo Verified"/i,
    );

    // Update the column -> toast confirms update
    await user.click(within(modal).getByTestId("ccol-edit-def-1"));
    const nameInput = within(form).getByLabelText("Column name");
    await user.clear(nameInput);
    await user.type(nameInput, "Promo Confirmed");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("toast-stack")).toHaveTextContent(
        /Updated custom column "Promo Confirmed"/i,
      );
    });

    // Delete the column -> count pill returns to 0 and toast confirms deletion
    await user.click(within(modal).getByTestId("ccol-delete-def-1"));
    await waitFor(() => {
      expect(within(modal).getByTestId("custom-cols-count")).toHaveTextContent("0 custom columns");
    });
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      /Deleted custom column "Promo Confirmed"/i,
    );
  });
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("#052 custom column delete confirmation and stale completions", () => {
  it("cancels deletion without IPC when themed ConfirmDialog is cancelled", async () => {
    const backend = createMockBackend({ unlocked: true });
    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={true}>
          <ToastProvider>
            <CustomColumnsModal
              open
              confirmBeforeDelete={true}
              client={backend.client}
              definitions={makeDefs()}
              onClose={vi.fn()}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("ccol-delete-def-1"));
    expect(await screen.findByTestId("confirm-dialog-message")).toHaveTextContent(
      'Delete custom column "Bonus Cap" and all values stored in it?',
    );
    fireEvent.click(screen.getByTestId("confirm-dialog-cancel"));
    await waitFor(() => {
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    });
    expect(backend.calls.filter((call) => call.command === "delete_custom_column_def")).toHaveLength(0);
    expect(screen.getByText("Bonus Cap")).toBeInTheDocument();
    expect(screen.queryByText(/Deleted custom column/)).not.toBeInTheDocument();
  });

  it("deletes after a confirmed prompt and skips the prompt when confirmBeforeDelete is false", async () => {
    const backend = createMockBackend({ unlocked: true });
    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={true}>
          <ToastProvider>
            <CustomColumnsModal
              open
              confirmBeforeDelete={true}
              client={backend.client}
              definitions={makeDefs().slice(0, 1)}
              onClose={vi.fn()}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("ccol-delete-def-1"));
    expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
    await waitFor(() => {
      expect(screen.getByTestId("toast-stack")).toHaveTextContent(/Deleted custom column "Bonus Cap"/);
    });
    expect(backend.calls.filter((call) => call.command === "delete_custom_column_def")).toHaveLength(1);
    unmount();

    const quiet = createMockBackend({ unlocked: true });
    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={false}>
          <ToastProvider>
            <CustomColumnsModal
              open
              confirmBeforeDelete={false}
              client={quiet.client}
              definitions={makeDefs().slice(0, 1)}
              onClose={vi.fn()}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("ccol-delete-def-1"));
    expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("toast-stack")).toHaveTextContent(/Deleted custom column "Bonus Cap"/);
    });
    expect(quiet.calls.filter((call) => call.command === "delete_custom_column_def")).toHaveLength(1);
  });

  it("drops late create and delete completions after close or lock", async () => {
    const backend = createMockBackend({ unlocked: true });
    const createGate = deferred();
    const deleteGate = deferred();
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "create_custom_column_def") {
          await createGate.promise;
          throw new IpcClientError("locked");
        }
        if (command === "delete_custom_column_def") {
          await deleteGate.promise;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const client = createClient(transport);
    const onDataUpdated = vi.fn(async () => {});
    const onLockedError = vi.fn();
    const view = (open: boolean, lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <CustomColumnsModal
            open={open}
            lockEpoch={lockEpoch}
            client={client}
            definitions={[makeDefs()[0]!]}
            onClose={vi.fn()}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>
    );
    const { rerender } = render(view(true, 1));
    fireEvent.change(screen.getByLabelText("Column name"), { target: { value: "qa-verify-col" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    rerender(view(false, 1));
    await act(async () => {
      createGate.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
    expect(screen.queryByText(/Added custom column/)).not.toBeInTheDocument();

    rerender(view(true, 2));
    fireEvent.click(screen.getByTestId("ccol-delete-def-1"));
    rerender(view(true, 3));
    await act(async () => {
      deleteGate.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Deleted custom column/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("ccol-banner")).not.toBeInTheDocument();
  });
});
