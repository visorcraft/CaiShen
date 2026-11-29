import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

const SAMPLE_CERT_PEM = "-----BEGIN CERTIFICATE-----\nQA-VERIFY-CERT\n-----END CERTIFICATE-----";

describe("Task 12: Hosted Desktop, Phone Client, Keychain OS Unlock, Disconnected Screen, and Schema Mismatch", () => {
  it("supports desktop hosted connect (rejecting http://, never asking for book passphrase) and hosted backup request without local path", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      isMobile: false,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);

    // Desktop Unlock screen offers Connect to host tab alongside Unlock & Create
    await user.click(await screen.findByTestId("auth-tab-hosted"));
    const form = await screen.findByTestId("hosted-connect-form");

    // Rejects http:// client-side and keeps Connect button disabled without calling connect_hosted
    await user.type(within(form).getByTestId("hosted-url-input"), "http://ledger.home.arpa:8443");
    await user.type(within(form).getByTestId("hosted-token-input"), "qa-verify-bearer-token");
    await user.type(within(form).getByTestId("hosted-cert-input"), SAMPLE_CERT_PEM);
    expect(within(form).getByTestId("hosted-insecure-scheme-hint")).toHaveTextContent(
      /Only https:\/\/ server URLs are allowed/i,
    );
    expect(within(form).getByTestId("hosted-connect-submit-btn")).toBeDisabled();
    expect(backend.calls.filter((c) => c.command === "connect_hosted")).toHaveLength(0);

    // Fix scheme to https:// -> connects into hosted mode
    const urlInput = within(form).getByTestId("hosted-url-input");
    await user.clear(urlInput);
    await user.type(urlInput, "https://ledger.home.arpa:8443");
    expect(within(form).getByTestId("hosted-connect-submit-btn")).toBeEnabled();
    await user.click(within(form).getByTestId("hosted-connect-submit-btn"));

    // Hosted connection status and Backup & export live inside dedicated Settings page
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-ledger-security"));
    await waitFor(() => {
      expect(screen.getByTestId("book-status-hosted")).toHaveTextContent(
        "Hosted: https://ledger.home.arpa:8443",
      );
    });

    // Backup blade in hosted mode hides local destination path and shows "Request server backup"
    await user.click(screen.getByTestId("settings-blade-backup-export"));
    await screen.findByTestId("bk-hosted-backup-section");
    expect(screen.queryByTestId("bk-dest-path-input")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bk-output-path-input")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("bk-hosted-backup-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("bk-hosted-backup-result")).toHaveTextContent(
        /Server backup completed/i,
      );
    });
    expect(backend.calls.some((c) => c.command === "hosted_request_backup")).toBe(true);
    expect(backend.calls.some((c) => c.command === "backup_book")).toBe(false);
  });

  it("enforces phone-only hosted connect, OS-unlock-gated keychain resume, background visibility lock + secret wipe, and mobile register drawer", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      isMobile: true,
      mode: "hosted",
      keychainHasToken: false,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-mobile-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "250000",
          converted_balance_minor: "250000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          has_secret_note: true,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
      ],
      secrets: {
        "account:1:secret_note": "qa-verify-mobile-secret-4242",
      },
    });

    render(<App client={backend.client} />);

    // Phone unlock screen has NO local Unlock book / Create new book tabs!
    await screen.findByTestId("mobile-unlock-screen");
    expect(screen.queryByRole("tab", { name: /Create new book/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Unlock book/i })).not.toBeInTheDocument();

    // Connect with save_to_keychain checked by default on phone
    const form = screen.getByTestId("hosted-connect-form");
    expect(
      (within(form).getByTestId("hosted-save-keychain-checkbox") as HTMLInputElement).checked,
    ).toBe(true);
    await user.type(within(form).getByTestId("hosted-url-input"), "https://phone.home.arpa:8443");
    await user.type(within(form).getByTestId("hosted-token-input"), "qa-verify-phone-token");
    await user.type(within(form).getByTestId("hosted-cert-input"), SAMPLE_CERT_PEM);
    await user.click(within(form).getByTestId("hosted-connect-submit-btn"));

    // Unlocked in mobile layout; open Register, tap row to open detail drawer & reveal secret
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("register-grid");
    const nameCell = screen.getByText("qa-verify-mobile-checking");
    await user.click(nameCell);

    const drawer = await screen.findByTestId("row-detail-drawer");
    const secretNoteRow = within(drawer)
      .getByTestId("secret-account-note")
      .closest(".secret-row") as HTMLElement;
    await user.click(within(secretNoteRow).getByRole("button", { name: "Reveal" }));
    await waitFor(() => {
      expect(within(drawer).getByTestId("secret-account-note")).toHaveTextContent(
        "qa-verify-mobile-secret-4242",
      );
    });

    // Leaving foreground (visibilitychange -> document.hidden = true) immediately locks, wipes secrets, and shows privacy curtain
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    fireEvent(document, new Event("visibilitychange"));

    const curtain = await screen.findByTestId("lock-privacy-curtain");
    expect(curtain).toHaveTextContent(/left the foreground/i);
    expect(screen.queryByText("qa-verify-mobile-secret-4242")).not.toBeInTheDocument();
    expect(backend.calls.some((c) => c.command === "lock_book")).toBe(true);

    // Restore visibility: silent resume NEVER unlocks! Must explicitly authenticate via OS keychain unlock
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    await user.click(within(curtain).getByRole("button"));

    const keychainCard = await screen.findByTestId("mobile-keychain-unlock-card");
    expect(keychainCard).toHaveTextContent(/explicit OS unlock prompt/i);
    expect(backend.calls.filter((c) => c.command === "unlock_from_keychain")).toHaveLength(0);

    await user.click(within(keychainCard).getByTestId("mobile-os-unlock-btn"));
    await screen.findByRole("heading", { name: "Needs review" });
    const unlockCalls = backend.calls.filter((c) => c.command === "unlock_from_keychain");
    expect(unlockCalls).toHaveLength(1);
    expect(unlockCalls[0]?.args).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-ledger-security"));
    await waitFor(() => {
      expect(screen.getByTestId("book-status-hosted")).toHaveTextContent(
        "https://phone.home.arpa:8443",
      );
    });
  });

  it("shows ONLY Disconnected screen with Retry when unreachable (zero registers) and enforces Schema Mismatch read-only banner naming upgrade side", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      isMobile: true,
      mode: "hosted",
      hostUrl: "https://offline.home.arpa:8443",
      disconnected: true,
      keychainHasToken: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);

    // Disconnected screen ONLY - no registers, no nav, no local copy
    const disc = await screen.findByTestId("disconnected-screen");
    expect(disc).toHaveTextContent(/Server unreachable/i);
    expect(disc).toHaveTextContent(/no local writable copy/i);
    expect(screen.queryByTestId("register-grid")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Register/i })).not.toBeInTheDocument();

    // Server comes back with a schema mismatch (client v14 vs server book v15 -> upgrade client)
    backend.setDisconnected(false);
    backend.setSchemaMismatch({
      client_version: 14,
      book_version: 15,
      upgrade_side: "client",
    });

    await user.click(within(disc).getByTestId("disconnected-retry-btn"));
    const keychainCard = await screen.findByTestId("mobile-keychain-unlock-card");
    await user.click(within(keychainCard).getByTestId("mobile-os-unlock-btn"));

    // Schema mismatch banner names v14, v15, and client side - and disables editing actions!
    const banner = await screen.findByTestId("schema-mismatch-banner");
    expect(banner).toHaveTextContent("v14");
    expect(banner).toHaveTextContent("v15");
    expect(banner).toHaveTextContent(/Upgrade this app \(client\)/i);
    expect(banner).toHaveTextContent(/Editing is disabled/i);

    expect(screen.getByRole("button", { name: "Add person" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add account" })).toBeDisabled();

    // Needs Review balance controls are disabled while schema mismatch is active
    const saveButtons = screen.getAllByRole("button", { name: "Save" });
    for (const btn of saveButtons) {
      expect(btn).toBeDisabled();
    }

    // Hosted Backup button inside Settings is also disabled under schema mismatch
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-backup-export"));
    expect(await screen.findByTestId("bk-hosted-backup-btn")).toBeDisabled();
    await user.click(screen.getByTestId("settings-back-btn"));

    // Flip mismatch to upgrade_side: "server" and refresh -> banner names caishen host (server)
    backend.setSchemaMismatch({
      client_version: 15,
      book_version: 14,
      upgrade_side: "server",
    });
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(screen.getByTestId("schema-mismatch-banner")).toHaveTextContent(
        /Upgrade caishen host \(server\)/i,
      );
    });
  });

  it("keeps pinned PEM as the default and connects without PEM only after opting into public CA trust", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      isMobile: false,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByTestId("auth-tab-hosted"));
    const form = await screen.findByTestId("hosted-connect-form");

    const trustBox = within(form).getByTestId(
      "hosted-trust-public-roots-checkbox",
    ) as HTMLInputElement;
    expect(trustBox.checked).toBe(false);
    expect(within(form).getByLabelText("Trusted TLS certificate (PEM)")).toBeInTheDocument();
    expect(form).toHaveTextContent(/Leave off to require a pinned PEM certificate/i);

    await user.type(within(form).getByTestId("hosted-url-input"), "https://ledger.home.arpa:8443");
    await user.type(within(form).getByTestId("hosted-token-input"), "qa-verify-bearer-token");
    expect(within(form).getByTestId("hosted-connect-submit-btn")).toBeDisabled();
    expect(backend.calls.filter((c) => c.command === "connect_hosted")).toHaveLength(0);

    await user.click(trustBox);
    expect(trustBox.checked).toBe(true);
    expect(
      within(form).getByLabelText(
        "Trusted TLS certificate (PEM, optional when trusting public CAs)",
      ),
    ).toBeInTheDocument();
    expect(within(form).getByTestId("hosted-connect-submit-btn")).toBeEnabled();

    await user.click(trustBox);
    expect(trustBox.checked).toBe(false);
    expect(within(form).getByLabelText("Trusted TLS certificate (PEM)")).toBeInTheDocument();
    expect(within(form).getByTestId("hosted-connect-submit-btn")).toBeDisabled();

    await user.click(trustBox);
    await user.click(within(form).getByTestId("hosted-connect-submit-btn"));

    await screen.findByRole("heading", { name: "Needs review" });
    const connectCalls = backend.calls.filter((c) => c.command === "connect_hosted");
    expect(connectCalls).toHaveLength(1);
    expect(connectCalls[0]?.args).toEqual({
      req: {
        url: "https://ledger.home.arpa:8443",
        token: "qa-verify-bearer-token",
        trusted_cert_pem: "",
        trust_public_roots: true,
        save_to_keychain: false,
      },
    });
  });

  it("rejects a private CA host when public WebPKI trust is enabled", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      isMobile: false,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByTestId("auth-tab-hosted"));
    const form = await screen.findByTestId("hosted-connect-form");

    await user.click(within(form).getByTestId("hosted-trust-public-roots-checkbox"));
    await user.type(within(form).getByTestId("hosted-url-input"), "https://private-ca.test");
    await user.type(within(form).getByTestId("hosted-token-input"), "qa-verify-bearer-token");
    expect(within(form).getByTestId("hosted-connect-submit-btn")).toBeEnabled();
    await user.click(within(form).getByTestId("hosted-connect-submit-btn"));

    expect(await screen.findByTestId("auth-error-banner")).toHaveTextContent(
      /did not match your trusted certificate/i,
    );
    expect(screen.getByTestId("hosted-connect-form")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Needs review" })).not.toBeInTheDocument();
    const connectCalls = backend.calls.filter((c) => c.command === "connect_hosted");
    expect(connectCalls).toHaveLength(1);
    expect(connectCalls[0]?.args).toEqual({
      req: {
        url: "https://private-ca.test",
        token: "qa-verify-bearer-token",
        trusted_cert_pem: "",
        trust_public_roots: true,
        save_to_keychain: false,
      },
    });
  });
});
