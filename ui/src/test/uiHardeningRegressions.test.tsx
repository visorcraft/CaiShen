import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentBundle, FluentResource } from "@fluent/bundle";

const tauriEventListeners = new Map<string, Array<(event: { payload: unknown }) => void>>();
const tauriUnlistenSpy = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (eventName: string, cb: (event: { payload: unknown }) => void) => {
    const list = tauriEventListeners.get(eventName) ?? [];
    list.push(cb);
    tauriEventListeners.set(eventName, list);
    return () => {
      tauriUnlistenSpy(eventName);
      const current = tauriEventListeners.get(eventName) ?? [];
      tauriEventListeners.set(
        eventName,
        current.filter((item) => item !== cb),
      );
    };
  }),
}));

import { App } from "@/App";
import { FooterAndSnapshot } from "@/components/FooterAndSnapshot";
import { uint8ToBase64 } from "@/components/AttachmentsDrawer";
import {
  I18nProvider,
  SUPPORTED_LOCALES,
  formatMessageFromBundles,
} from "@/i18n/I18nProvider";
import {
  computeUtilizationDecimalString,
  formatUtilization,
  sanitizeMoneyInputForParse,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { FooterDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("UI, Themes, i18n, and A11y Hardening Regressions (H1, H2, H7, H8, M21-M29, L8, L9, L11)", () => {
  it("H2 & M21: purges state & shows privacy curtain synchronously BEFORE stalled lock_book resolves, locks on mobile window blur, and drops stale pre-lock refresh/downloads", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      isMobile: true,
      mode: "hosted",
      hostUrl: "https://mobile.home.arpa:8443",
      keychainHasToken: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-sync-lock-acct",
          kind: "checking",
          bucket: "cash",
          balance_minor: "99900",
          converted_balance_minor: "99900",
          staleness: "fresh",
          last_checked: "2026-11-26",
          has_secret_note: true,
        }),
      ],
      secrets: {
        "account:1:secret_note": "qa-verify-blur-secret-777",
      },
    });

    const stalledLock = deferred<void>();
    let staleRefreshGate: ReturnType<typeof deferred<void>> | null = null;
    let holdNextRefresh = false;

    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "lock_book") {
          await stalledLock.promise;
          return backend.transport.invoke<T>(command, args);
        }
        if (command === "list_accounts" && holdNextRefresh) {
          holdNextRefresh = false;
          staleRefreshGate = deferred<void>();
          const result = await backend.transport.invoke<T>(command, args);
          await staleRefreshGate.promise;
          return result;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const client = createClient(wrappedTransport);

    render(<App client={client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByText("qa-verify-sync-lock-acct");

    // Start an in-flight refresh that will remain pending across lock.
    holdNextRefresh = true;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(staleRefreshGate).not.toBeNull();
    });

    // Trigger mobile window blur -> privacy curtain & purge MUST happen synchronously
    // even while lock_book() has NOT resolved yet!
    fireEvent(window, new Event("blur"));

    const curtain = await screen.findByTestId("lock-privacy-curtain");
    expect(curtain).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-sync-lock-acct")).not.toBeInTheDocument();

    // Now resolve the stale pre-lock refresh AFTER lock -> MUST NOT restore unlocked state or rows!
    staleRefreshGate!.resolve();
    await new Promise((r) => setTimeout(r, 30));

    expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-sync-lock-acct")).not.toBeInTheDocument();

    // Release stalled lock_book to clean up
    stalledLock.resolve();
  });

  it("H2: subscribes to native Tauri caishen://force-lock event, locks/purges synchronously on event, and cleans up unlisten on unmount", async () => {
    const user = userEvent.setup();
    tauriEventListeners.clear();
    tauriUnlistenSpy.mockClear();

    const win = window as unknown as Record<string, unknown>;
    const hadInternals = "__TAURI_INTERNALS__" in win;
    const prevInternals = win.__TAURI_INTERNALS__;
    win.__TAURI_INTERNALS__ = {};

    try {
      const backend = createMockBackend({
        unlocked: true,
        isMobile: true,
        mode: "hosted",
        hostUrl: "https://mobile.home.arpa:8443",
        keychainHasToken: true,
        today: "2026-11-26",
        accounts: [
          makeQaRow({
            id: 1,
            name: "qa-verify-force-lock-acct",
            kind: "checking",
            bucket: "cash",
            balance_minor: "42000",
            converted_balance_minor: "42000",
            staleness: "fresh",
          }),
        ],
      });

      const { unmount } = render(<App client={backend.client} />);
      await user.click(await screen.findByRole("button", { name: /^Register/i }));
      await screen.findByText("qa-verify-force-lock-acct");

      await waitFor(() => {
        expect((tauriEventListeners.get("caishen://force-lock") ?? []).length).toBeGreaterThan(0);
      });

      // Emit native caishen://force-lock event -> locks immediately & shows privacy curtain
      for (const cb of [...(tauriEventListeners.get("caishen://force-lock") ?? [])]) {
        cb({ payload: null });
      }

      const curtain = await screen.findByTestId("lock-privacy-curtain");
      expect(curtain).toBeInTheDocument();
      expect(screen.queryByText("qa-verify-force-lock-acct")).not.toBeInTheDocument();

      // Effect teardown when unlocked becomes false (and on unmount) cleans up listener
      await waitFor(() => {
        expect(tauriUnlistenSpy).toHaveBeenCalledWith("caishen://force-lock");
      });
      unmount();
    } finally {
      if (hadInternals) {
        win.__TAURI_INTERNALS__ = prevInternals;
      } else {
        delete win.__TAURI_INTERNALS__;
      }
    }
  });

  it("M21: stale pre-lock attachment download and CSV export NEVER fire <a download> after lock", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-dl-acct",
          kind: "checking",
          bucket: "cash",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
        }),
      ],
    });

    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "secret-doc.pdf",
      mime_type: "application/pdf",
      bytes_base64: uint8ToBase64(new TextEncoder().encode("top-secret-pdf")),
    });

    const attGate = deferred<void>();
    const csvGate = deferred<void>();
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        const res = await backend.transport.invoke<T>(command, args);
        if (command === "read_attachment_bytes") {
          await attGate.promise;
        }
        if (command === "export_register_csv") {
          await csvGate.promise;
        }
        return res;
      },
    };
    const client = createClient(wrappedTransport);

    const createObjectUrlSpy = vi.fn(() => "blob:mock-url");
    const revokeObjectUrlSpy = vi.fn();
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectUrlSpy;
    URL.revokeObjectURL = revokeObjectUrlSpy;

    try {
      render(<App client={client} />);

      // 1. Start attachment download, lock before response arrives, then resolve response
      await user.click(await screen.findByRole("button", { name: /^Register/i }));
      await user.click(await screen.findByTestId("row-attachments-btn-1"));
      const drawer = await screen.findByTestId("attachments-drawer");
      await user.click(await within(drawer).findByTestId("att-download-1"));

      // Close drawer and click Lock while read_attachment_bytes is still in flight
      await user.click(within(drawer).getByRole("button", { name: "Close" }));
      await user.click(screen.getByRole("button", { name: "Lock book" }));
      await screen.findByTestId("lock-privacy-curtain");

      attGate.resolve();
      await new Promise((r) => setTimeout(r, 30));
      expect(createObjectUrlSpy).not.toHaveBeenCalled();

      // 2. Re-unlock, start CSV export, lock before response arrives, then resolve response
      await user.click(screen.getByRole("button", { name: /Enter password to unlock/i }));
      await user.type(screen.getByLabelText("Book location"), "/tmp/qa-verify-book");
      await user.type(screen.getByLabelText("Password"), "valid-passphrase-123");
      await user.click(screen.getByRole("button", { name: "Unlock book" }));
      await screen.findByRole("heading", { name: "Needs review" });

      await user.click(screen.getByRole("button", { name: "Settings" }));
      await user.click(await screen.findByTestId("settings-blade-backup-export"));
      await user.click(await screen.findByTestId("bk-export-csv-btn"));
      fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
      await screen.findByTestId("lock-privacy-curtain");

      csvGate.resolve();
      await new Promise((r) => setTimeout(r, 30));
      expect(createObjectUrlSpy).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("H7: rejects multi-cell pastes (\\t, \\n, \\r) and invalid thousands grouping (12,34 in en-US/th) without silently saving 1234", async () => {
    // Pure sanitizer verification
    expect(trySanitizeMoneyInput("12\t34", "en-US")).toEqual({
      ok: false,
      raw: "12\t34",
      reason: "multi_cell",
    });
    expect(trySanitizeMoneyInput("12\n34", "en-US")).toEqual({
      ok: false,
      raw: "12\n34",
      reason: "multi_cell",
    });
    expect(trySanitizeMoneyInput("12\r\n34", "en-US")).toEqual({
      ok: false,
      raw: "12\r\n34",
      reason: "multi_cell",
    });
    expect(trySanitizeMoneyInput("12,34", "en-US")).toEqual({
      ok: false,
      raw: "12,34",
      reason: "invalid_grouping",
    });
    expect(trySanitizeMoneyInput("12,34", "th")).toEqual({
      ok: false,
      raw: "12,34",
      reason: "invalid_grouping",
    });
    expect(trySanitizeMoneyInput("1,23,456.78", "en-US")).toEqual({
      ok: false,
      raw: "1,23,456.78",
      reason: "invalid_grouping",
    });
    expect(trySanitizeMoneyInput("12 34", "en-US")).toEqual({
      ok: false,
      raw: "12 34",
      reason: "invalid_grouping",
    });
    // Legitimate European decimal in de-DE still works, and valid thousands still work
    expect(trySanitizeMoneyInput("12,34", "de-DE")).toEqual({ ok: true, value: "12.34" });
    expect(sanitizeMoneyInputForParse("12,34", "en-US")).toBe("12,34");
    expect(sanitizeMoneyInputForParse("12\t34", "en-US")).toBe("12\t34");

    // Component-level test in NeedsReviewScreen + RegisterGrid
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-paste-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // NeedsReviewScreen: paste "12,34" -> kept raw, error shown, save does NOT write $1,234
    const reviewRow = await screen.findByTestId("review-row-1");
    const reviewInput = within(reviewRow).getByRole("textbox");
    fireEvent.paste(reviewInput, { clipboardData: { getData: () => "12,34" } });
    expect(reviewInput).toHaveValue("12,34");
    expect(within(reviewRow).getByRole("alert")).toHaveTextContent(/Invalid money value/i);
    await user.click(within(reviewRow).getByRole("button", { name: "Save" }));
    expect(backend.calls.filter((c) => c.command === "save_balance")).toHaveLength(0);

    // NeedsReviewScreen: paste "12\t34" -> rejected as multi-cell paste
    fireEvent.paste(reviewInput, { clipboardData: { getData: () => "12\t34" } });
    expect(reviewInput).toHaveValue("12\t34");
    expect(within(reviewRow).getByRole("alert")).toHaveTextContent(/Multi-cell paste/i);

    // RegisterGrid: paste "12\n34" -> NEVER collapses to "1234", NEVER writes
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await user.dblClick(await screen.findByTestId("balance-cell-1"));
    const gridEditor = await screen.findByTestId("balance-editor-1");
    fireEvent.paste(gridEditor, { clipboardData: { getData: () => "12\n34" } });
    expect(gridEditor).not.toHaveValue("1234");
    expect(screen.getByTestId("register-banner")).toHaveTextContent(/Multi-cell paste/i);
    fireEvent.keyDown(gridEditor, { key: "Enter" });
    await new Promise((r) => setTimeout(r, 20));
    expect(backend.calls.filter((c) => c.command === "save_balance")).toHaveLength(0);
  });

  it("H8: submits captured baseVersion (NOT background-refreshed row.version) on both RegisterGrid and NeedsReviewScreen", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      mode: "hosted",
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-version-row",
          kind: "checking",
          bucket: "cash",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "stale",
          last_checked: "2026-10-01",
          version: 7,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // 1. NeedsReviewScreen: user starts typing draft while row is v7
    const reviewRow = await screen.findByTestId("review-row-1");
    const reviewInput = within(reviewRow).getByRole("textbox");
    await waitFor(() => {
      expect(reviewInput).toHaveValue("100.00");
    });
    await user.clear(reviewInput);
    await user.type(reviewInput, "555.00");

    // Concurrent external device updates row v7 -> v8, and background refresh reloads data
    backend.mutateAccountExternal(1, {
      balance_minor: "20000",
      converted_balance_minor: "20000",
      version: 8,
    });
    fireEvent.keyDown(window, { key: "F5" });
    await waitFor(() => {
      expect(within(reviewRow).getByText("$200.00")).toBeInTheDocument();
    });
    // Draft stays "555.00"; clicking Save submits baseVersion 7 first, then client retries silently on latest version.
    expect(reviewInput).toHaveValue("555.00");
    await user.click(within(reviewRow).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const saveCalls = backend.calls.filter((c) => c.command === "save_balance");
      expect(saveCalls).toHaveLength(2);
      expect((saveCalls[0]?.args?.req as { expected_version?: number })?.expected_version).toBe(7);
      expect((saveCalls[1]?.args?.req as { expected_version?: number })?.expected_version).toBe(9);
      expect(screen.queryByText(/Conflict on qa-verify-version-row/i)).not.toBeInTheDocument();
    });

    // 2. RegisterGrid: row is now v10 after retry succeeded; open editor at v10
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await user.dblClick(await screen.findByTestId("balance-cell-1"));
    const editor = await screen.findByTestId("balance-editor-1");
    await user.clear(editor);
    await user.type(editor, "777.00");

    // Concurrent external update bumps row to v11 and refreshes while editor is open
    backend.mutateAccountExternal(1, {
      balance_minor: "30000",
      converted_balance_minor: "30000",
      version: 11,
    });
    fireEvent.keyDown(window, { key: "F5" });
    await new Promise((r) => setTimeout(r, 30));

    fireEvent.keyDown(editor, { key: "Enter" });
    // The editor submits captured version 10 first, then client transparently retries with latest version and saves $777.00.
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("$777.00");
    });
    const allSaves = backend.calls.filter((c) => c.command === "save_balance");
    expect((allSaves[allSaves.length - 2]?.args?.req as { expected_version?: number })?.expected_version).toBe(10);
    expect((allSaves[allSaves.length - 1]?.args?.req as { expected_version?: number })?.expected_version).toBe(12);
    expect(screen.queryByText(/Conflict on qa-verify-version-row/i)).not.toBeInTheDocument();
  });

  it("M22: slow reveal_secret response from row A NEVER populates row B after switching rows", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-row-A",
          kind: "checking",
          bucket: "cash",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
          has_secret_note: true,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-row-B",
          kind: "checking",
          bucket: "cash",
          balance_minor: "20000",
          converted_balance_minor: "20000",
          staleness: "fresh",
          has_secret_note: true,
        }),
      ],
      secrets: {
        "account:1:secret_note": "SECRET-ONLY-FOR-ROW-A",
        "account:2:secret_note": "SECRET-ONLY-FOR-ROW-B",
      },
    });

    const rowARevealGate = deferred<void>();
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        const res = await backend.transport.invoke<T>(command, args);
        if (
          command === "reveal_secret" &&
          (args?.req as { id?: number } | undefined)?.id === 1
        ) {
          await rowARevealGate.promise;
        }
        return res;
      },
    };

    render(<App client={createClient(wrappedTransport)} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Open Row A drawer & trigger slow reveal
    const rowA = screen.getByTestId("balance-cell-1").closest("[role='row']") as HTMLElement;
    await user.click(within(rowA).getByRole("button", { name: "qa-verify-row-A" }));
    const drawerA = await screen.findByTestId("row-detail-drawer");
    const secretBoxA = within(drawerA)
      .getByTestId("secret-account-note")
      .closest(".secret-row") as HTMLElement;
    await user.click(within(secretBoxA).getByRole("button", { name: "Reveal" }));

    // Close Row A drawer and open Row B BEFORE Row A's reveal resolves
    await user.click(within(drawerA).getByRole("button", { name: "Close details" }));
    const rowB = screen.getByTestId("balance-cell-2").closest("[role='row']") as HTMLElement;
    await user.click(within(rowB).getByRole("button", { name: "qa-verify-row-B" }));
    const drawerB = await screen.findByTestId("row-detail-drawer");
    expect(within(drawerB).getByRole("heading", { name: "qa-verify-row-B" })).toBeInTheDocument();

    // Now resolve Row A's slow reveal -> Row B MUST remain masked!
    rowARevealGate.resolve();
    await new Promise((r) => setTimeout(r, 30));

    expect(within(drawerB).getByTestId("secret-account-note")).toHaveTextContent("••••••••");
    expect(screen.queryByText("SECRET-ONLY-FOR-ROW-A")).not.toBeInTheDocument();
  });

  it("M23, M24 & M25: avoids Tab keyboard trap, ignores bubbled button Enter, sets aria-activedescendant + Home/End + focus restore, clamps rowIndex on filter shrink, scrolls horizontally, and preserves per-cell invalid drafts", async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 50 }, (_, i) =>
      makeQaRow({
        id: i + 1,
        name: i < 2 ? `qa-verify-keep-${i + 1}` : `qa-verify-other-${String(i + 1).padStart(3, "0")}`,
        kind: "checking",
        bucket: "cash",
        balance_minor: String((i + 1) * 1000),
        converted_balance_minor: String((i + 1) * 1000),
        staleness: "fresh",
        last_checked: "2026-11-26",
      }),
    );

    const backend = createMockBackend({ unlocked: true, accounts: rows });
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));

    const grid = await screen.findByTestId("register-grid");
    await screen.findByTestId("balance-cell-1");

    // 1. aria-activedescendant is wired on grid
    expect(grid.getAttribute("aria-activedescendant")).toBe("register-cell-1-name");

    // 2. Shift+Tab at first cell (0, 0) does NOT preventDefault (no keyboard trap!)
    const shiftTabAtStart = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(shiftTabAtStart);
    expect(shiftTabAtStart.defaultPrevented).toBe(false);

    // 3. Bubbled Enter on a header sort button does NOT open row details or balance editor
    const sortBtn = within(grid).getByRole("button", { name: /Account/i });
    fireEvent.keyDown(sortBtn, { key: "Enter" });
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();

    // 4. End navigates to last column (notes) and updates aria-activedescendant & horizontal scroll
    const scrollEl = grid.querySelector(".grid-scroll") as HTMLDivElement;
    Object.defineProperty(scrollEl, "clientWidth", { configurable: true, value: 400 });
    grid.focus();
    fireEvent.keyDown(grid, { key: "End" });
    expect(grid.getAttribute("aria-activedescendant")).toBe("register-cell-1-notes");
    expect(scrollEl.scrollLeft).toBeGreaterThan(0);

    // Home returns to first column
    fireEvent.keyDown(grid, { key: "Home" });
    expect(grid.getAttribute("aria-activedescendant")).toBe("register-cell-1-name");

    // 5. Ctrl+End jumps to last row/last col; Tab there does NOT preventDefault (no trap!)
    fireEvent.keyDown(grid, { key: "End", ctrlKey: true });
    expect(grid.getAttribute("aria-activedescendant")).toBe("register-cell-50-notes");
    const tabAtEnd = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(tabAtEnd);
    expect(tabAtEnd.defaultPrevented).toBe(false);

    // 6. M24: Filter shrinks 50 rows -> 2 rows while rowIndex was 49; selection clamps cleanly and arrow nav works!
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const filterSelect = screen.getByLabelText("Filter column");
    await user.selectOptions(filterSelect, "name");
    await user.type(screen.getByLabelText("Filter value"), "qa-verify-keep");
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");
    });
    expect(["register-cell-1-notes", "register-cell-2-notes"]).toContain(
      grid.getAttribute("aria-activedescendant"),
    );
    grid.focus();
    fireEvent.keyDown(grid, { key: "Home" });
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    expect(grid.getAttribute("aria-activedescendant")).toBe("register-cell-1-name");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(grid.getAttribute("aria-activedescendant")).toBe("register-cell-2-name");

    // 7. M23 focus restore on Escape + M25 per-cell invalid draft Map preservation across cell switch
    await user.dblClick(screen.getByTestId("balance-cell-1"));
    const ed1 = await screen.findByTestId("balance-editor-1");
    await user.clear(ed1);
    await user.type(ed1, "bad-draft-row-1");
    // Switch away to row 2 balance cell -> row 1 invalid draft MUST remain visible & preserved!
    await user.click(screen.getByTestId("balance-cell-2"));
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("bad-draft-row-1");
      expect(screen.getByTestId("balance-cell-1")).toHaveAttribute("data-invalid-draft", "true");
    });

    // Re-open row 1 balance editor -> restores "bad-draft-row-1", then Escape restores focus to grid!
    await user.dblClick(screen.getByTestId("balance-cell-1"));
    const ed1Again = await screen.findByTestId("balance-editor-1");
    expect(ed1Again).toHaveValue("bad-draft-row-1");
    fireEvent.keyDown(ed1Again, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(grid);
  });

  it("M26: recomputes visible footer totals accurately (without flipping liability sign) when a custom-column filter narrows rows client-side", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-gold-acct",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-silver-acct",
          kind: "savings",
          bucket: "cash",
          balance_minor: "300000",
          converted_balance_minor: "300000",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-platinum-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          credit_limit_minor: "500000",
          annual_fee_minor: "9500",
          staleness: "fresh",
        }),
      ],
    });
    const def = await backend.client.createCustomColumnDef({
      register: "account",
      name: "Tier",
      col_type: "text",
      sort_order: 0,
    });
    await backend.client.setCustomColumnValue({
      column_def_id: def.id,
      record_id: 1,
      value_text: "gold",
    });
    await backend.client.setCustomColumnValue({
      column_def_id: def.id,
      record_id: 2,
      value_text: "silver",
    });
    await backend.client.setCustomColumnValue({
      column_def_id: def.id,
      record_id: 3,
      value_text: "platinum-card",
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Apply client-side custom column filter -> only $5,000 gold checking row remains!
    await user.click(screen.getByRole("button", { name: "Expand register summary" }));
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.selectOptions(screen.getByLabelText("Filter column"), `custom:${def.id}`);
    const filterValueInput = screen.getByLabelText("Filter value");
    await user.type(filterValueInput, "gold");

    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
      expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$5,000.00");
    });

    // Filter to the credit card row -> visible total MUST remain positive $1,000.00 (never -$1,000.00!)
    // matching Book::footer() which sums converted_balance_minor directly.
    await user.clear(filterValueInput);
    await user.type(filterValueInput, "platinum-card");

    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
      const visibleText = screen.getByTestId("footer-visible-total").textContent ?? "";
      expect(visibleText).toContain("$1,000.00");
      expect(visibleText).not.toContain("-$1,000.00");
      expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent("20.0%");
    });
  });

  it("M27: computes multi-currency card utilization from reporting-currency converted_balance_minor and formats BigInt basis points without float narrowing", () => {
    // Huge BigInt utilization above MAX_SAFE_INTEGER preserves exact precision
    const hugeRatio = computeUtilizationDecimalString("900719925474099300", "100");
    expect(hugeRatio).toBe("9007199254740993.0000");
    expect(formatUtilization(hugeRatio, "en-US")).toContain("900,719,925,474,099,300.0%");

    // THB card: native balance 100.00 THB (10000), converted $3.00 (300), converted limit $6.00 (600) -> 50.0% (NOT 1,666.7%!)
    const thbCard = makeQaRow({
      id: 99,
      name: "qa-verify-thb-card",
      kind: "credit_card",
      bucket: "liability",
      currency: "THB",
      currency_scale: 2,
      balance_minor: "10000",
      converted_balance_minor: "300",
      credit_limit_minor: "20000",
      staleness: "fresh",
    });
    const footer: FooterDto = {
      visible_total_minor: "-300",
      person_share_minor: null,
      household_total_minor: "-300",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "600",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    };

    render(
      <I18nProvider initialLocale="en">
        <FooterAndSnapshot
          footer={footer}
          snapshot={null}
          rows={[thbCard]}
          reportingCurrency="USD"
          reportingScale={2}
          isFiltered={false}
          showCardTotals={true}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent("50.0%");
    expect(screen.getByTestId("footer-card-utilization")).not.toHaveTextContent("1,666.7%");
  });

  it("M29: AddPersonDialog and RowDetailDrawer move initial focus in, trap Tab, close on Escape, and restore focus to trigger", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // 1. AddPersonDialog
    const addPersonTrigger = screen.getByRole("button", { name: "Add person" });
    addPersonTrigger.focus();
    await user.click(addPersonTrigger);

    const personDialog = await screen.findByRole("dialog", { name: "Add person" });
    expect(personDialog.contains(document.activeElement)).toBe(true);

    // Tab wraps cleanly inside modal (never escapes to background)
    for (let i = 0; i < 20; i += 1) {
      await user.tab();
      expect(personDialog.contains(document.activeElement)).toBe(true);
    }

    // Escape closes modal and restores focus to addPersonTrigger
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add person" })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(addPersonTrigger);

    // 2. RowDetailDrawer
    const firstDetailsBtn = (await screen.findAllByRole("button", { name: "Details" }))[0]!;
    firstDetailsBtn.focus();
    await user.click(firstDetailsBtn);

    const detailDrawer = await screen.findByTestId("row-detail-drawer");
    expect(detailDrawer.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(firstDetailsBtn);
  });

  it("L8 & L9: falls back to English on Fluent formatPattern errors, dynamically discovers locales, preserves 'system' language on save, localizes filter/search labels, and adds aria-live on search results", async () => {
    // L8: formatPattern error triggers fallback to English bundle
    const brokenPrimary = new FluentBundle("th", { useIsolating: false });
    brokenPrimary.addResource(new FluentResource("greeting = Broken { BADFUNC($name) }\n"));
    const goodFallback = new FluentBundle("en", { useIsolating: false });
    goodFallback.addResource(new FluentResource("greeting = Hello { $name }\n"));
    expect(
      formatMessageFromBundles(brokenPrimary, goodFallback, "greeting", { name: "CaiShen" }),
    ).toBe("Hello CaiShen");

    // L9: dynamic locale discovery includes en & th
    expect(SUPPORTED_LOCALES).toContain("en");
    expect(SUPPORTED_LOCALES).toContain("th");

    // L9: preserving "system" language preference across other setting saves
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { language: "system" },
    });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-language"));
    const langPanel = await screen.findByTestId("settings-panel-language");
    const langSelect = within(langPanel).getByLabelText("Language") as HTMLSelectElement;
    expect(langSelect.value).toBe("system");

    // Toggle High Contrast in Appearance blade -> saved settings MUST still preserve language: "system"!
    await user.click(screen.getByTestId("settings-blade-appearance"));
    await user.click(await screen.findByLabelText(/High contrast/i));
    await waitFor(() => {
      expect(backend.getSettings().high_contrast).toBe(true);
      expect(backend.getSettings().language).toBe("system");
    });
    await user.click(screen.getByTestId("settings-back-btn"));

    // L9: Register filter dropdown localizes field labels (no raw snake_case!)
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const filterSelect = (await screen.findByLabelText("Filter column")) as HTMLSelectElement;
    const optionTexts = Array.from(filterSelect.options).map((o) => o.textContent);
    expect(optionTexts).toContain("Limit");
    expect(optionTexts).toContain("Last checked");
    expect(optionTexts).toContain("Due day");
    expect(optionTexts).not.toContain("credit_limit");
    expect(optionTexts).not.toContain("last_checked");
    expect(optionTexts).not.toContain("due_day");

    // L9: SearchBar has aria-live="polite" and localized field names (no raw snake_case)
    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    await user.type(searchInput, "qa-verify");
    const results = await screen.findByTestId("search-results");
    expect(results).toHaveAttribute("aria-live", "polite");
    expect(results).not.toHaveTextContent("(preferred_name)");
    expect(results).not.toHaveTextContent("(last4)");
    expect(results).toHaveTextContent("(Name)");

    // L9: sync_agenda_notifications receives localized labels map
    const notifCall = backend.calls.find((c) => c.command === "sync_agenda_notifications");
    expect(notifCall?.args?.labels).toBeDefined();
    expect((notifCall?.args?.labels as Record<string, string>)?.policy_renewal).toBe(
      "Policy renewal",
    );
    expect((notifCall?.args?.labels as Record<string, string>)?.summary_title_prefix).toBe(
      "CaiShen reminders",
    );
    expect((notifCall?.args?.labels as Record<string, string>)?.summary_more_suffix).toBe("more");
  });

  it("L11: CSV secret-export confirmation compares exact untrimmed book name (allowing leading/trailing spaces)", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      bookPath: "/tmp/ spaced-book ",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-spaced",
          kind: "checking",
          bucket: "cash",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
          has_secret_note: true,
        }),
      ],
      secrets: {
        "account:1:secret_note": "spaced-book-secret-val",
      },
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-backup-export"));
    await screen.findByTestId("backup-export-screen");

    await user.click(screen.getByTestId("bk-include-secrets-toggle"));
    await user.click(screen.getByTestId("bk-plaintext-confirm-checkbox"));

    const nameInput = screen.getByTestId("bk-typed-book-name-input");
    const exportBtn = screen.getByTestId("bk-export-csv-btn");

    // Trimmed version does NOT match " spaced-book "
    await user.type(nameInput, "spaced-book");
    expect(exportBtn).toBeDisabled();

    // Exact untrimmed " spaced-book " enables export and succeeds!
    await user.clear(nameInput);
    await user.type(nameInput, " spaced-book ");
    expect(exportBtn).toBeEnabled();
    await user.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByTestId("bk-csv-preview")).toHaveTextContent("spaced-book-secret-val");
    });
    const exportCall = backend.calls.find(
      (c) =>
        c.command === "export_register_csv" &&
        (c.args?.req as { include_secrets?: boolean } | undefined)?.include_secrets === true,
    );
    expect((exportCall?.args?.req as { typed_book_name?: string })?.typed_book_name).toBe(
      " spaced-book ",
    );
  });
});
