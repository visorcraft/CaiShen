import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Task 9: About modal, Encrypted Backup, and CSV Export with secrets confirmation gate", () => {
  it("shows About info (Cai Shen, 'cash in', SPEC §2 origin sentence, MIT OR Apache-2.0 license) even while locked", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    // Open About from Unlock screen while book is locked
    const aboutBtn = await screen.findByTestId("unlock-about-btn");
    await user.click(aboutBtn);

    const modal = await screen.findByTestId("about-modal");
    expect(within(modal).getByTestId("about-pronunciation")).toHaveTextContent("Cai Shen");
    expect(within(modal).getByTestId("about-pronunciation")).toHaveTextContent('"cash in"');
    expect(within(modal).getByTestId("about-origin-sentence")).toHaveTextContent(
      /Chinese god of wealth.*ไฉ่ซิงเอี๊ย \(Chai Sing Ia\).*เทพเจ้าแห่งโชคลาภ, the god of fortune\./i,
    );
    expect(within(modal).getByTestId("about-license")).toHaveTextContent("MIT OR Apache-2.0");
    expect(within(modal).getByTestId("about-technical-id")).toHaveTextContent("caishen");
    expect(within(modal).getByTestId("about-schema-version")).toHaveTextContent("v14");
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

    // Open Backup & export screen
    await user.click(await screen.findByRole("button", { name: /^Backup & export/i }));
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

    // 5. About modal also reachable while unlocked
    await user.click(screen.getByTestId("sidebar-about-btn"));
    const aboutUnlocked = await screen.findByTestId("about-modal");
    expect(within(aboutUnlocked).getByTestId("about-license")).toHaveTextContent(
      "MIT OR Apache-2.0",
    );
    await user.click(within(aboutUnlocked).getByRole("button", { name: "Close" }));

    // 6. Lock book wipes plaintext CSV preview containing secrets
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByText("Book locked");
    expect(screen.queryByText(/qa-verify-top-secret-pin-9999/)).not.toBeInTheDocument();
  });
});
