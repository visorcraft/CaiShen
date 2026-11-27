import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Create-book validation gate, needs-review loop, secrets, and lock curtain", () => {
  it("keeps Create button disabled until passphrase >= 8 chars matches and loss box is checked, and never shows a keychain checkbox", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    // Unlock tab must have NO keychain checkbox
    expect(screen.queryByText(/keychain/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Create new book" }));

    const createBtn = screen.getByRole("button", { name: "Create encrypted book" });
    expect(createBtn).toBeDisabled();
    expect(
      screen.getByText(
        "A lost passphrase is a lost book. There is no plaintext mode and no recovery path.",
      ),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Book location"), "/tmp/qa-verify-book");
    await user.type(screen.getByLabelText("Passphrase"), "too-sht");
    await user.type(screen.getByLabelText("Confirm passphrase"), "too-sht");
    expect(createBtn).toBeDisabled();
    expect(screen.getByText("Passphrase must be at least 8 characters.")).toBeInTheDocument();

    // Fix length == 8, mismatch first
    await user.clear(screen.getByLabelText("Passphrase"));
    await user.clear(screen.getByLabelText("Confirm passphrase"));
    await user.type(screen.getByLabelText("Passphrase"), "pass1234");
    await user.type(screen.getByLabelText("Confirm passphrase"), "pass5678");
    expect(createBtn).toBeDisabled();

    // Match 8-char passphrase, still unchecked loss box -> still disabled
    await user.clear(screen.getByLabelText("Confirm passphrase"));
    await user.type(screen.getByLabelText("Confirm passphrase"), "pass1234");
    await waitFor(() => {
      expect(createBtn).toBeDisabled();
    });

    // Check loss acknowledgement -> enabled!
    await user.click(screen.getByRole("checkbox"));
    await waitFor(() => {
      expect(createBtn).toBeEnabled();
    });

    await user.click(createBtn);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Needs review" })).toBeInTheDocument();
    });

    expect(backend.calls.some((c) => c.command === "create_book")).toBe(true);
  });

  it("completes needs-review balance set, confirm unchanged, and clear-to-unknown with live footer and snapshot", async () => {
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
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    const cardRow = await screen.findByTestId("review-row-2");
    expect(within(cardRow).getByText("Unknown")).toBeInTheDocument();

    const checkingRow = screen.getByTestId("review-row-1");
    expect(within(checkingRow).getByText("Stale")).toBeInTheDocument();

    // Enter "$1,000.00" owed on the credit card and save
    const cardInput = within(cardRow).getByRole("textbox");
    await user.type(cardInput, "$1,000.00");
    await user.click(within(cardRow).getByRole("button", { name: "Save" }));

    // Checking $10,000 - Card $1,000 = $9,000 net worth!
    await waitFor(() => {
      expect(screen.getByTestId("snapshot-total")).toHaveTextContent("$9,000.00");
    });

    // Confirm unchanged on checking row sends confirm_unchanged with no amount
    const refreshedChecking = screen.getByTestId("review-row-1");
    await user.click(within(refreshedChecking).getByRole("button", { name: "Confirm unchanged" }));

    await waitFor(() => {
      expect(screen.getByText("All balances are up to date.")).toBeInTheDocument();
    });

    const confirmCall = backend.calls.find(
      (c) =>
        c.command === "save_balance" &&
        (c.args?.req as { edit?: { kind?: string } })?.edit?.kind === "confirm_unchanged",
    );
    expect(confirmCall).toBeDefined();

    // Switch to Register and clear card balance to unknown -> total returns to $10,000 and excluded rises to 1
    await user.click(screen.getByRole("button", { name: /Register/i }));
    const balCell = await screen.findByTestId("balance-cell-2");
    await user.dblClick(balCell);
    const editor = await screen.findByTestId("balance-editor-2");
    await user.clear(editor);
    fireEvent.keyDown(editor, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("footer-excluded-count")).toHaveTextContent("1");
      expect(screen.getByTestId("snapshot-total")).toHaveTextContent("$10,000.00");
    });
  });

  it("reveals secrets, displays auto-clear AND manual-clear clipboard notices, and wipes secrets on lock behind privacy curtain", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, autoClearSupported: true });

    render(<App client={backend.client} />);

    const cardRow = await screen.findByTestId("review-row-2");
    await user.click(within(cardRow).getByRole("button", { name: "Details" }));

    const drawer = await screen.findByTestId("row-detail-drawer");
    expect(within(drawer).getByTestId("secret-login-password")).toHaveTextContent("••••••••");

    // Reveal login password
    const revealButtons = within(drawer).getAllByRole("button", { name: "Reveal" });
    await user.click(revealButtons[0]!);
    await waitFor(() => {
      expect(within(drawer).getByTestId("secret-login-password")).toHaveTextContent(
        "qa-verify-secret-pw",
      );
    });

    // Copy with OS auto-clear supported
    const copyButtons = within(drawer).getAllByRole("button", { name: "Copy" });
    await user.click(copyButtons[0]!);
    await waitFor(() => {
      expect(within(drawer).getByTestId("clipboard-notice")).toHaveTextContent(
        "Clipboard will clear automatically in 30 seconds",
      );
    });

    // Copy when OS cannot auto-clear -> explicit warning shown
    backend.setAutoClearSupported(false);
    await user.click(copyButtons[1]!);
    await waitFor(() => {
      expect(within(drawer).getByTestId("clipboard-notice")).toHaveTextContent(
        "cannot clear the clipboard automatically after 30 seconds",
      );
    });

    // Close drawer, click Lock book -> calls lock_book, shows privacy curtain, clears secrets & rows
    await user.click(within(drawer).getByRole("button", { name: "Close details" }));
    await user.click(screen.getByRole("button", { name: "Lock book" }));

    const curtain = await screen.findByTestId("lock-privacy-curtain");
    expect(curtain).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-secret-pw")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-card")).not.toBeInTheDocument();
    expect(backend.calls.some((c) => c.command === "lock_book")).toBe(true);

    // Proceed to unlock screen
    await user.click(within(curtain).getByRole("button", { name: "Enter passphrase to unlock" }));
    expect(await screen.findByRole("button", { name: "Unlock book" })).toBeInTheDocument();
  });
});
