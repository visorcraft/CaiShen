import { StrictMode } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  appendCreateBookSubfolder,
  extractBookBasename,
} from "@/components/UnlockScreen";
import {
  MAX_RECENT_BOOKS,
  normalizeRecentBooks,
  recordRecentBookPath,
} from "@/hooks/appDefaults";
import { errorCodeToMessageId, translateMessage } from "@/i18n/I18nProvider";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Recent Ledgers, Auto-Subfolder Create Path, and directory_not_empty Localization", () => {
  it("defaults Unlock book location to recent_books[0] after hydration, renders clickable recent ledgers, focuses passphrase on click, and persists removal", async () => {
    const user = userEvent.setup();
    const hydrateGate = deferred<DeviceSettingsDto>();
    const backend = createMockBackend({
      unlocked: false,
      settings: {
        recent_books: [
          "/tmp/qa-verify-primary/CaiShen",
          "/tmp/qa-verify-archive/household.caishen",
        ],
      },
    });

    // Gate initial get_device_settings (across React StrictMode double-mount) to verify clean hydration without losing editability
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "get_device_settings") {
          return (await hydrateGate.promise) as T;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };

    render(
      <StrictMode>
        <App client={createClient(transport)} />
      </StrictMode>,
    );

    const unlockInput = (await screen.findByTestId("unlock-path-input")) as HTMLInputElement;
    expect(unlockInput.value).toBe("");
    expect(screen.queryByTestId("recent-books-section")).not.toBeInTheDocument();

    hydrateGate.resolve({
      theme: "system",
      language: "en",
      high_contrast: false,
      reduced_motion: false,
      density: "normal",
      register_layouts: {},
      recent_books: [
        "/tmp/qa-verify-primary/CaiShen",
        "/tmp/qa-verify-archive/household.caishen",
      ],
    });

    // Hydrates default unlock path to recent_books[0] and shows clickable Recent ledgers
    await waitFor(() => {
      expect(unlockInput.value).toBe("/tmp/qa-verify-primary/CaiShen");
    });

    const recentSection = await screen.findByTestId("recent-books-section");
    expect(within(recentSection).getByText("Recent ledgers")).toBeInTheDocument();
    const item0 = within(recentSection).getByTestId("recent-book-item-0");
    const item1 = within(recentSection).getByTestId("recent-book-item-1");
    expect(item0).toHaveAttribute("data-selected", "true");
    expect(item1).toHaveAttribute("data-selected", "false");
    expect(within(item0).getByText("CaiShen")).toBeInTheDocument();
    expect(within(item0).getByText("/tmp/qa-verify-primary/CaiShen")).toBeInTheDocument();
    expect(within(item1).getByText("household.caishen")).toBeInTheDocument();
    expect(within(item1).getByText("/tmp/qa-verify-archive/household.caishen")).toBeInTheDocument();

    // Clicking the second recent book updates unlockPath, highlights it, and focuses passphrase input
    const passphraseInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    expect(document.activeElement).not.toBe(passphraseInput);
    await user.click(within(recentSection).getByTestId("recent-book-select-1"));

    expect(unlockInput.value).toBe("/tmp/qa-verify-archive/household.caishen");
    expect(item1).toHaveAttribute("data-selected", "true");
    expect(item0).toHaveAttribute("data-selected", "false");
    expect(document.activeElement).toBe(passphraseInput);

    // Path remains editable after selection
    await user.type(unlockInput, "-edit");
    expect(unlockInput.value).toBe("/tmp/qa-verify-archive/household.caishen-edit");

    // Clicking remove (×) on the first recent book removes it and saves settings immediately
    const removeBtn0 = within(recentSection).getByRole("button", {
      name: "Remove CaiShen from recent ledgers",
    });
    await user.click(removeBtn0);

    await waitFor(() => {
      expect(screen.queryByText("/tmp/qa-verify-primary/CaiShen")).not.toBeInTheDocument();
    });
    const saveCalls = backend.calls.filter((c) => c.command === "save_device_settings");
    expect(saveCalls.length).toBeGreaterThanOrEqual(1);
    const lastSaved = saveCalls[saveCalls.length - 1]?.args?.settings as DeviceSettingsDto;
    expect(lastSaved.recent_books).toEqual(["/tmp/qa-verify-archive/household.caishen"]);
  });

  it("syncs recent_books on openBook and createBook so locking and returning defaults to the ledger just used", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      today: "2026-11-26",
      settings: {
        recent_books: [
          "/tmp/qa-verify-first/CaiShen",
          "/tmp/qa-verify-second/CaiShen",
        ],
      },
    });

    render(<App client={backend.client} />);

    const unlockInput = (await screen.findByTestId("unlock-path-input")) as HTMLInputElement;
    await waitFor(() => {
      expect(unlockInput.value).toBe("/tmp/qa-verify-first/CaiShen");
    });

    // Click the second recent book, immediately type passphrase (already focused!), and unlock
    await user.click(screen.getByTestId("recent-book-select-1"));
    expect(document.activeElement).toBe(screen.getByLabelText("Passphrase"));
    await user.keyboard("qa-verify-passphrase");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));

    await screen.findByRole("heading", { name: "Needs review" });

    // Lock and return to Unlock screen -> defaults to /tmp/qa-verify-second/CaiShen at index 0!
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByTestId("lock-privacy-curtain");
    await user.click(screen.getByRole("button", { name: /Enter passphrase to unlock/i }));

    const nextUnlockInput = (await screen.findByTestId("unlock-path-input")) as HTMLInputElement;
    expect(nextUnlockInput.value).toBe("/tmp/qa-verify-second/CaiShen");
    const firstItem = screen.getByTestId("recent-book-item-0");
    expect(firstItem).toHaveTextContent("/tmp/qa-verify-second/CaiShen");
    expect(firstItem).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("recent-book-item-1")).toHaveTextContent(
      "/tmp/qa-verify-first/CaiShen",
    );

    // Switching to Create new book tab starts with an empty createPath (does not copy existing unlockPath)
    await user.click(screen.getByRole("tab", { name: "Create new book" }));
    const createInput = screen.getByTestId("create-path-input") as HTMLInputElement;
    expect(createInput.value).toBe("");
    await user.type(createInput, "/tmp/qa-verify-brand-new/CaiShen");
    await user.type(screen.getByLabelText("Passphrase"), "qa-verify-passphrase");
    await user.type(screen.getByLabelText("Confirm passphrase"), "qa-verify-passphrase");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Create encrypted book" }));

    await screen.findByTestId("setup-wizard");
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByTestId("lock-privacy-curtain");
    await user.click(screen.getByRole("button", { name: /Enter passphrase to unlock/i }));

    const afterCreateUnlock = (await screen.findByTestId("unlock-path-input")) as HTMLInputElement;
    expect(afterCreateUnlock.value).toBe("/tmp/qa-verify-brand-new/CaiShen");
    expect(screen.getByTestId("recent-book-item-0")).toHaveTextContent(
      "/tmp/qa-verify-brand-new/CaiShen",
    );
  });

  it("auto-appends /CaiShen subfolder on Create new book Browse... without doubling CaiShen/CaiShen or *.caishen while keeping input focused and editable", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      pickDirectoryResult: "/tmp/qa-verify-documents",
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("tab", { name: "Create new book" }));
    expect(
      screen.getByText(
        "Picking a folder automatically adds a CaiShen subfolder - you can rename it before creating.",
      ),
    ).toBeInTheDocument();

    const createBrowse = screen.getByTestId("create-browse-btn");
    const createInput = screen.getByTestId("create-path-input") as HTMLInputElement;

    // 1. Plain parent folder gets /CaiShen appended automatically and input is focused
    await user.click(createBrowse);
    await waitFor(() => {
      expect(createInput.value).toBe("/tmp/qa-verify-documents/CaiShen");
    });
    expect(document.activeElement).toBe(createInput);

    // 2. Picking a folder already named CaiShen does NOT double into CaiShen/CaiShen
    backend.setPickDirectoryResult("/tmp/qa-verify-documents/CaiShen");
    await user.click(createBrowse);
    await waitFor(() => {
      expect(createInput.value).toBe("/tmp/qa-verify-documents/CaiShen");
    });

    // 3. Picking a *.caishen folder does NOT append /CaiShen
    backend.setPickDirectoryResult("/tmp/qa-verify-documents/qa-verify.caishen");
    await user.click(createBrowse);
    await waitFor(() => {
      expect(createInput.value).toBe("/tmp/qa-verify-documents/qa-verify.caishen");
    });

    // 4. Windows separator preservation
    backend.setPickDirectoryResult("C:\\qa-verify-docs");
    await user.click(createBrowse);
    await waitFor(() => {
      expect(createInput.value).toBe("C:\\qa-verify-docs\\CaiShen");
    });

    // 5. Still editable so user can rename the subfolder before creating
    await user.type(createInput, "-2026");
    expect(createInput.value).toBe("C:\\qa-verify-docs\\CaiShen-2026");

    // Pure helper unit assertions
    expect(appendCreateBookSubfolder("/tmp/qa-verify-root/")).toBe("/tmp/qa-verify-root/CaiShen");
    expect(appendCreateBookSubfolder("/tmp/qa-verify-root/caishen")).toBe(
      "/tmp/qa-verify-root/caishen",
    );
    expect(appendCreateBookSubfolder("C:\\qa-verify-root\\CaiShen")).toBe(
      "C:\\qa-verify-root\\CaiShen",
    );
    expect(appendCreateBookSubfolder("/")).toBe("/CaiShen");
    expect(appendCreateBookSubfolder("C:\\")).toBe("C:\\CaiShen");
    expect(extractBookBasename("/tmp/qa-verify-docs/CaiShen/")).toBe("CaiShen");
    expect(extractBookBasename("C:\\qa-verify-docs\\qa-verify.caishen")).toBe(
      "qa-verify.caishen",
    );
  });

  it("localizes error-directory-not-empty in English and Thai and displays it on Create new book failure", async () => {
    const user = userEvent.setup();
    expect(errorCodeToMessageId("directory_not_empty")).toBe("error-directory-not-empty");

    const enMsg = translateMessage("en", "error-directory-not-empty");
    const thMsg = translateMessage("th", "error-directory-not-empty");
    expect(enMsg).toContain("not empty");
    expect(enMsg).not.toContain("\u2014");
    expect(thMsg).not.toBe("error-directory-not-empty");
    expect(thMsg).not.toContain("\u2014");

    const backend = createMockBackend({
      unlocked: false,
      nonEmptyPaths: ["/tmp/qa-verify-occupied"],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("tab", { name: "Create new book" }));
    await user.type(screen.getByTestId("create-path-input"), "/tmp/qa-verify-occupied");
    await user.type(screen.getByLabelText("Passphrase"), "qa-verify-passphrase");
    await user.type(screen.getByLabelText("Confirm passphrase"), "qa-verify-passphrase");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Create encrypted book" }));

    const banner = await screen.findByTestId("auth-error-banner");
    expect(banner).toHaveTextContent(enMsg);

    // Switch live to Thai via Settings -> Language, return, and verify Thai error banner on failure
    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-language"));
    await user.selectOptions(
      within(await screen.findByTestId("settings-panel-language")).getByLabelText("Language"),
      "th",
    );
    await user.click(screen.getByTestId("settings-back-btn"));

    await user.click(await screen.findByRole("tab", { name: "สร้างสมุดบัญชีใหม่" }));
    await user.type(screen.getByTestId("create-path-input"), "/tmp/qa-verify-occupied");
    await user.type(screen.getByLabelText("วลีรหัสผ่าน"), "qa-verify-passphrase");
    await user.type(screen.getByLabelText("ยืนยันวลีรหัสผ่าน"), "qa-verify-passphrase");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "สร้างสมุดบัญชีแบบเข้ารหัส" }));
    await waitFor(() => {
      expect(screen.getByTestId("auth-error-banner")).toHaveTextContent(thMsg);
    });
  });

  it("deduplicates, trims, drops oversized entries, and caps recent_books at 16", () => {
    const many = Array.from({ length: 20 }, (_, i) => `/tmp/qa-verify-${i}/CaiShen`);
    const normalized = normalizeRecentBooks([
      "  /tmp/qa-verify-0/CaiShen  ",
      "",
      "   ",
      "x".repeat(1025),
      ...many,
    ]);
    expect(normalized).toHaveLength(MAX_RECENT_BOOKS);
    expect(normalized[0]).toBe("/tmp/qa-verify-0/CaiShen");
    expect(new Set(normalized).size).toBe(MAX_RECENT_BOOKS);

    const moved = recordRecentBookPath(normalized, "/tmp/qa-verify-5/CaiShen");
    expect(moved).toHaveLength(MAX_RECENT_BOOKS);
    expect(moved[0]).toBe("/tmp/qa-verify-5/CaiShen");
    expect(moved.filter((p) => p === "/tmp/qa-verify-5/CaiShen")).toHaveLength(1);
  });
});
