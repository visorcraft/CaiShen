import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { AboutPages, FALLBACK_ABOUT_INFO } from "@/components/AboutPages";
import { BackupExportScreen } from "@/components/BackupExportScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { ExportableRegistersDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const QA_EXPORTABLE: ExportableRegistersDto = {
  book_name: "qa-verify-book",
  registers: ["account", "snapshot", "login"],
};

function renderBackupScreen(
  client: ReturnType<typeof createMockBackend>["client"],
  options?: { lockEpoch?: number; mode?: "embedded" | "hosted" },
) {
  return render(
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <BackupExportScreen
          client={client}
          exportable={QA_EXPORTABLE}
          today="2026-11-28"
          lockEpoch={options?.lockEpoch ?? 1}
          mode={options?.mode ?? "embedded"}
          onLockedError={() => {}}
        />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("Task 9: About modal, Encrypted Backup, and CSV Export with secrets confirmation gate", () => {
  it("shows About info (CaiShen, 'cash in', SPEC §2 origin sentence, GPL-3.0-only license) even while locked", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    await user.click(await screen.findByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-about"));

    const aboutPage = await screen.findByTestId("about-page");
    expect(within(aboutPage).getByTestId("about-pronunciation")).toHaveTextContent("CaiShen");
    expect(within(aboutPage).getByTestId("about-pronunciation")).toHaveTextContent('"cash in"');
    expect(within(aboutPage).getByTestId("about-origin-sentence")).toHaveTextContent(
      /Chinese god of wealth.*ไฉ่ซิงเอี๊ย \(Chai Sing Ia\).*เทพเจ้าแห่งโชคลาภ, the god of fortune\./i,
    );
    expect(within(aboutPage).getByTestId("about-license")).toHaveTextContent("GPL-3.0-only");
    expect(within(aboutPage).getByTestId("about-technical-id")).toHaveTextContent("caishen");
    expect(within(aboutPage).getByTestId("about-schema-version")).toHaveTextContent("v18");
  });

  it("defaults CSV export to omitting secrets, blocks include_secrets until typed book name & plaintext confirmation match, runs encrypted backup, and wipes CSV preview on lock", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          staleness: "fresh",
          notes: "qa-verify ordinary note",
          has_secret_note: true,
        }),
      ],
      secrets: {
        "account:1:secret_note": "qa-verify-top-secret-pin-9999",
      },
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Open Backup & export inside dedicated Settings page (moved off main left sidebar)
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-backup-export"));
    await screen.findByTestId("backup-export-screen");

    // 1. Encrypted backup flow
    const backupForm = screen.getByTestId("bk-backup-form");
    const runBackupBtn = within(backupForm).getByTestId("bk-run-backup-btn");
    expect(runBackupBtn).toBeDisabled();

    await user.type(
      within(backupForm).getByTestId("bk-dest-path-input"),
      "/tmp/qa-verify-backup-copy",
    );
    expect(runBackupBtn).toBeEnabled();
    await user.click(runBackupBtn);

    await waitFor(() => {
      expect(within(backupForm).getByTestId("bk-backup-result")).toHaveTextContent(
        /\/tmp\/qa-verify-backup-copy.*12 files.*Passphrase was not written/i,
      );
    });
    expect(
      backend.calls.some(
        (c) =>
          c.command === "backup_book" && c.args?.dest_path === "/tmp/qa-verify-backup-copy",
      ),
    ).toBe(true);

    // 2. Register list has ZERO __kit_* tables
    const regSelect = screen.getByTestId("bk-register-select") as HTMLSelectElement;
    const regValues = Array.from(regSelect.options).map((o) => o.value);
    expect(regValues).toContain("account");
    expect(regValues.some((v) => v.startsWith("__kit_"))).toBe(false);

    // 3. Default CSV export omits secrets (include_secrets defaults OFF)
    const secretsToggle = screen.getByTestId("bk-include-secrets-toggle") as HTMLInputElement;
    expect(secretsToggle.checked).toBe(false);
    expect(screen.queryByTestId("bk-secrets-guard")).not.toBeInTheDocument();

    const exportBtn = screen.getByTestId("bk-export-csv-btn");
    expect(exportBtn).toBeEnabled();
    await user.click(exportBtn);

    const previewDefault = await screen.findByTestId("bk-csv-preview");
    expect(previewDefault).toHaveTextContent("qa-verify-checking");
    expect(previewDefault).not.toHaveTextContent("secret_note");
    expect(previewDefault).not.toHaveTextContent("qa-verify-top-secret-pin-9999");

    // 4. Turn ON "Include secrets" -> plaintext warning appears, Export button stays DISABLED until BOTH book name matches AND checkbox checked
    await user.click(secretsToggle);
    expect(screen.getByTestId("bk-plaintext-warning")).toHaveTextContent(/plaintext/i);
    expect(exportBtn).toBeDisabled();

    // Check plaintext confirmation alone (no typed book name) -> STILL disabled
    const confirmCheckbox = screen.getByTestId("bk-plaintext-confirm-checkbox");
    await user.click(confirmCheckbox);
    expect(exportBtn).toBeDisabled();

    // Type wrong book name -> STILL disabled
    const bookNameInput = screen.getByTestId("bk-typed-book-name-input");
    await user.type(bookNameInput, "wrong-book-name");
    expect(exportBtn).toBeDisabled();

    // Assert export_register_csv has NEVER been called with include_secrets: true yet!
    const secretExportCallsBefore = backend.calls.filter(
      (c) =>
        c.command === "export_register_csv" &&
        (c.args?.req as { include_secrets?: boolean } | undefined)?.include_secrets === true,
    );
    expect(secretExportCallsBefore).toHaveLength(0);

    // Type exact book name ("qa-verify-book"), then uncheck plaintext checkbox -> STILL disabled
    await user.clear(bookNameInput);
    await user.type(bookNameInput, "qa-verify-book");
    expect(exportBtn).toBeEnabled();
    await user.click(confirmCheckbox);
    expect(exportBtn).toBeDisabled();

    // Still zero premature include_secrets: true calls
    expect(
      backend.calls.filter(
        (c) =>
          c.command === "export_register_csv" &&
          (c.args?.req as { include_secrets?: boolean } | undefined)?.include_secrets === true,
      ),
    ).toHaveLength(0);

    // Re-check confirmation with exact book name -> enabled & exports plaintext CSV including secrets
    await user.click(confirmCheckbox);
    expect(exportBtn).toBeEnabled();
    await user.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByTestId("bk-csv-preview")).toHaveTextContent(
        "qa-verify-top-secret-pin-9999",
      );
    });
    const secretExportCallsAfter = backend.calls.filter(
      (c) =>
        c.command === "export_register_csv" &&
        (c.args?.req as { include_secrets?: boolean } | undefined)?.include_secrets === true,
    );
    expect(secretExportCallsAfter).toHaveLength(1);

    // 5. About blade also reachable while unlocked
    await user.click(screen.getByTestId("settings-blade-about"));
    const aboutUnlocked = await screen.findByTestId("about-page");
    expect(within(aboutUnlocked).getByTestId("about-license")).toHaveTextContent(
      "GPL-3.0-only",
    );

    // 6. Lock book from Ledger & Security blade wipes plaintext CSV preview containing secrets
    await user.click(screen.getByTestId("settings-blade-ledger-security"));
    await user.click(await screen.findByTestId("settings-lock-book-btn"));
    await screen.findByText("Book locked");
    expect(screen.queryByText(/qa-verify-top-secret-pin-9999/)).not.toBeInTheDocument();
  });
});

describe("CSV save path browse, exact book-name feedback, and credits zero-match recovery", () => {
  it("browses a CSV save path with save_csv and keeps secret export disabled until both confirmations match", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      pickDirectoryResult: (mode) =>
        mode === "save_csv" ? "/tmp/qa-verify-ledger.csv" : null,
    });

    renderBackupScreen(backend.client);

    const pathInput = screen.getByTestId("bk-output-path-input") as HTMLInputElement;
    const browseBtn = screen.getByTestId("bk-output-path-browse-btn");
    expect(browseBtn).toHaveAttribute("aria-label", "Choose CSV export file path");
    expect(browseBtn).toHaveTextContent("Browse...");

    await user.type(pathInput, "/tmp/qa-verify-draft.csv");
    await user.click(browseBtn);

    await waitFor(() => {
      expect(pathInput.value).toBe("/tmp/qa-verify-ledger.csv");
    });
    expect(backend.calls).toContainEqual({
      command: "pick_book_directory",
      args: {
        mode: "save_csv",
        current_path: "/tmp/qa-verify-draft.csv",
      },
    });
    expect(document.activeElement).toBe(pathInput);
    expect(pathInput.selectionStart).toBe(pathInput.value.length);
    expect(pathInput.selectionEnd).toBe(pathInput.value.length);

    const exportBtn = screen.getByTestId("bk-export-csv-btn");
    expect(exportBtn).toBeEnabled();

    await user.click(screen.getByTestId("bk-include-secrets-toggle"));
    expect(exportBtn).toBeDisabled();
    await user.click(screen.getByTestId("bk-plaintext-confirm-checkbox"));
    expect(exportBtn).toBeDisabled();
    await user.type(screen.getByTestId("bk-typed-book-name-input"), "qa-verify-wrong");
    expect(exportBtn).toBeDisabled();
    expect(
      backend.calls.filter(
        (call) =>
          call.command === "export_register_csv" &&
          (call.args?.req as { include_secrets?: boolean } | undefined)?.include_secrets ===
            true,
      ),
    ).toHaveLength(0);

    await user.clear(screen.getByTestId("bk-typed-book-name-input"));
    await user.type(screen.getByTestId("bk-typed-book-name-input"), "qa-verify-book");
    expect(exportBtn).toBeEnabled();
  });

  it("keeps the existing CSV path when the save dialog is cancelled", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      pickDirectoryResult: () => null,
    });

    renderBackupScreen(backend.client);
    const pathInput = screen.getByTestId("bk-output-path-input");
    await user.type(pathInput, "/tmp/qa-verify-keep.csv");
    await user.click(screen.getByTestId("bk-output-path-browse-btn"));

    await waitFor(() => {
      expect(
        backend.calls.some(
          (call) => call.command === "pick_book_directory" && call.args?.mode === "save_csv",
        ),
      ).toBe(true);
    });
    expect(pathInput).toHaveValue("/tmp/qa-verify-keep.csv");
    expect(screen.getByTestId("bk-output-path-browse-btn")).toBeEnabled();
  });

  it("does not apply a stale CSV picker result after lockEpoch changes", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    let resolvePick: (value: string | null) => void = () => {};
    const pending = new Promise<string | null>((resolve) => {
      resolvePick = resolve;
    });
    backend.setPickDirectoryResult(() => pending as unknown as string);

    const tree = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={QA_EXPORTABLE}
            today="2026-11-28"
            lockEpoch={lockEpoch}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(tree(1));
    const pathInput = screen.getByTestId("bk-output-path-input") as HTMLInputElement;
    await user.type(pathInput, "/tmp/qa-verify-existing.csv");
    const browseBtn = screen.getByTestId("bk-output-path-browse-btn");
    await user.click(browseBtn);
    await waitFor(() => {
      expect(browseBtn).toBeDisabled();
    });

    rerender(tree(2));
    const lockedInput = screen.getByTestId("bk-output-path-input");
    expect(lockedInput).toHaveValue("");

    await act(async () => {
      resolvePick("/tmp/qa-verify-stale.csv");
    });

    expect(screen.getByTestId("bk-output-path-input")).toHaveValue("");
    expect(screen.getByTestId("bk-output-path-browse-btn")).toBeEnabled();
  });

  it("hides the CSV browse button in hosted mode", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28", mode: "hosted" });
    renderBackupScreen(backend.client, { mode: "hosted" });
    expect(screen.queryByTestId("bk-output-path-browse-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bk-output-path-input")).not.toBeInTheDocument();
    expect(screen.getByTestId("bk-csv-form")).toBeInTheDocument();
  });

  it("shows quiet exact book-name feedback without echoing the typed or real book name", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    renderBackupScreen(backend.client);

    await user.click(screen.getByTestId("bk-include-secrets-toggle"));
    const nameInput = screen.getByTestId("bk-typed-book-name-input");
    expect(screen.queryByTestId("bk-book-name-match-status")).not.toBeInTheDocument();
    expect(nameInput).not.toHaveAttribute("aria-invalid");
    expect(nameInput).not.toHaveAttribute("aria-describedby");

    await user.type(nameInput, "QA-VERIFY-BOOK");
    const caseMismatch = screen.getByTestId("bk-book-name-match-status");
    expect(caseMismatch).toHaveAttribute("role", "status");
    expect(caseMismatch).toHaveAttribute("aria-live", "polite");
    expect(caseMismatch).toHaveClass("field-hint", "field-error");
    expect(caseMismatch).toHaveTextContent(
      "Book name does not match yet (exact case and spacing required).",
    );
    expect(caseMismatch.textContent).not.toContain("QA-VERIFY-BOOK");
    expect(caseMismatch.textContent).not.toContain("qa-verify-book");
    expect(nameInput).toHaveValue("QA-VERIFY-BOOK");
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).toHaveAttribute("aria-describedby", "bk-typed-book-name-status");

    await user.clear(nameInput);
    await user.type(nameInput, "qa-verify-book ");
    const spaceMismatch = screen.getByTestId("bk-book-name-match-status");
    expect(nameInput).toHaveValue("qa-verify-book ");
    expect(spaceMismatch).toHaveClass("field-error");
    expect(spaceMismatch).toHaveTextContent(
      "Book name does not match yet (exact case and spacing required).",
    );
    expect(spaceMismatch.textContent).not.toContain("qa-verify-book");

    await user.clear(nameInput);
    await user.type(nameInput, "qa-verify-book");
    const match = screen.getByTestId("bk-book-name-match-status");
    expect(nameInput).toHaveValue("qa-verify-book");
    expect(match).toHaveTextContent("Book name matches.");
    expect(match).toHaveClass("field-hint");
    expect(match).not.toHaveClass("field-error");
    expect(match.textContent).not.toContain("qa-verify-book");
    expect(nameInput).not.toHaveAttribute("aria-invalid");
    expect(nameInput).toHaveAttribute("aria-describedby", "bk-typed-book-name-status");
  });

  it("shows a credits zero-match recovery row and clears both the query and ecosystem filter", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });

    render(
      <I18nProvider initialLocale="en">
        <AboutPages
          client={backend.client}
          info={FALLBACK_ABOUT_INFO}
          subView="credits"
          onChangeSubView={vi.fn()}
          unlocked={true}
          bookMode="embedded"
        />
      </I18nProvider>,
    );

    expect(screen.getByText("mongreldb-kit")).toBeInTheDocument();
    expect(screen.getByText("react-dom")).toBeInTheDocument();

    await user.type(screen.getByTestId("credits-filter-input"), "zzz-qa-verify-nomatch");
    await user.click(screen.getByTestId("credits-eco-npm"));

    const emptyRow = screen.getByTestId("credits-empty-row");
    expect(emptyRow).toHaveTextContent('No matches for "zzz-qa-verify-nomatch".');
    expect(emptyRow).not.toHaveTextContent("mongreldb-kit");
    expect(screen.queryByText("mongreldb-kit")).not.toBeInTheDocument();
    expect(screen.queryByText("react-dom")).not.toBeInTheDocument();
    expect(screen.getByTestId("credits-eco-npm")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("credits-clear-filters-btn"));

    expect(screen.queryByTestId("credits-empty-row")).not.toBeInTheDocument();
    expect(screen.getByTestId("credits-filter-input")).toHaveValue("");
    expect(screen.getByTestId("credits-eco-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("credits-eco-npm")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("mongreldb-kit")).toBeInTheDocument();
    expect(screen.getByText("react-dom")).toBeInTheDocument();
  });
});
