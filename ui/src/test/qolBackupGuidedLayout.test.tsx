// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

async function openBackupExportScreen(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { name: "Needs review" });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(await screen.findByTestId("settings-blade-backup-export"));
  return screen.findByTestId("backup-export-screen");
}

describe("Backup & Export Guided Security Cards and Secrets Warning Callout", () => {
  it("renders encrypted backup badge and plaintext CSV badge + calm secrets warning by default", async () => {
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
        }),
      ],
    });

    render(<App client={backend.client} />);
    const backupScreen = await openBackupExportScreen(user);

    const backupForm = within(backupScreen).getByTestId("bk-backup-form");
    expect(backupForm).toHaveClass("backup-guided-card");
    const encryptedBadge = within(backupForm).getByTestId("backup-encrypted-badge");
    expect(encryptedBadge).toHaveClass("badge--fresh");
    expect(encryptedBadge).toHaveTextContent(/Argon2id \+ AES-256-GCM/i);

    const csvForm = within(backupScreen).getByTestId("bk-csv-form");
    expect(csvForm).toHaveClass("backup-guided-card");
    const plaintextBadge = within(csvForm).getByTestId("csv-plaintext-badge");
    expect(plaintextBadge).toHaveClass("badge--aging");
    expect(plaintextBadge).toHaveTextContent(/Unencrypted plaintext CSV/i);

    const secretsWarning = within(csvForm).getByTestId("csv-secrets-warning");
    expect(secretsWarning).toHaveAttribute("role", "note");
    expect(secretsWarning).toHaveClass("backup-warning-callout");
    expect(secretsWarning).not.toHaveClass("backup-warning-callout--danger");
    expect(secretsWarning).toHaveTextContent(/not encrypted/i);
  });

  it("elevates csv-secrets-warning to danger alert when Include secrets is toggled ON and returns to calm note when OFF", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const backupScreen = await openBackupExportScreen(user);

    const secretsToggle = within(backupScreen).getByTestId(
      "bk-include-secrets-toggle",
    ) as HTMLInputElement;
    const secretsWarning = within(backupScreen).getByTestId("csv-secrets-warning");

    expect(secretsToggle.checked).toBe(false);
    expect(secretsWarning).toHaveAttribute("role", "note");
    expect(secretsWarning).not.toHaveClass("backup-warning-callout--danger");

    await user.click(secretsToggle);
    expect(secretsToggle.checked).toBe(true);
    expect(secretsWarning).toHaveAttribute("role", "alert");
    expect(secretsWarning).toHaveClass("backup-warning-callout--danger");
    expect(secretsWarning).toHaveTextContent(/shred/i);

    await user.click(secretsToggle);
    expect(secretsToggle.checked).toBe(false);
    expect(secretsWarning).toHaveAttribute("role", "note");
    expect(secretsWarning).not.toHaveClass("backup-warning-callout--danger");
  });

  it("triggers toast confirmations when encrypted backup or CSV export succeeds", async () => {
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
        }),
      ],
    });

    render(<App client={backend.client} />);
    const backupScreen = await openBackupExportScreen(user);

    // 1. Encrypted backup triggers toast + keeps inline result banner
    await user.type(
      within(backupScreen).getByTestId("bk-dest-path-input"),
      "/tmp/qa-verify-backup-guided",
    );
    await user.click(within(backupScreen).getByTestId("bk-run-backup-btn"));

    await waitFor(() => {
      expect(within(backupScreen).getByTestId("bk-backup-result")).toBeInTheDocument();
      const toastStack = screen.getByTestId("toast-stack");
      expect(toastStack).toHaveTextContent(/Encrypted backup saved/i);
    });

    // 2. CSV export triggers toast + keeps inline preview
    await user.click(within(backupScreen).getByTestId("bk-export-csv-btn"));

    await waitFor(() => {
      expect(within(backupScreen).getByTestId("bk-csv-preview")).toBeInTheDocument();
      const toastStack = screen.getByTestId("toast-stack");
      expect(toastStack).toHaveTextContent(/Exported "Accounts" CSV/i);
    });
  });

  it("renders encrypted badge on hosted server backup card and triggers toast on completion", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      mode: "hosted",
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const backupScreen = await openBackupExportScreen(user);

    const hostedSection = within(backupScreen).getByTestId("bk-hosted-backup-section");
    expect(hostedSection).toHaveClass("backup-guided-card");
    expect(within(hostedSection).getByTestId("backup-encrypted-badge")).toHaveTextContent(
      /Argon2id \+ AES-256-GCM/i,
    );

    await user.click(within(hostedSection).getByTestId("bk-hosted-backup-btn"));

    await waitFor(() => {
      expect(within(hostedSection).getByTestId("bk-hosted-backup-result")).toBeInTheDocument();
      expect(screen.getByTestId("toast-stack")).toHaveTextContent(
        /Encrypted server backup completed/i,
      );
    });
  });
});
