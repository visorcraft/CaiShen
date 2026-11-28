// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

describe("QoL Iteration 006: Topbar Context Indicator Pill & Quick + Account Button", () => {
  it("shows embedded book folder basename with full path tooltip and opens Settings -> Ledger & Security on click", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      mode: "embedded",
      bookPath: "/srv/ledgers/qa-verify-household/CaiShen/",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const pill = screen.getByTestId("topbar-book-context");
    expect(pill).toHaveTextContent("CaiShen");
    expect(pill.textContent).not.toContain("/srv/ledgers");
    expect(pill).toHaveAttribute("title", "/srv/ledgers/qa-verify-household/CaiShen/");
    expect(pill).not.toHaveClass("topbar-book-pill--hosted");

    await user.click(pill);

    // Opens Settings directly to the Ledger & Security blade
    const ledgerPanel = await screen.findByTestId("settings-panel-ledger-security");
    expect(ledgerPanel).toBeInTheDocument();
    expect(within(ledgerPanel).getByTestId("settings-book-status-unlocked")).toBeInTheDocument();
  });

  it("shows the Hosted badge with host URL tooltip in hosted mode", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      mode: "hosted",
      hostUrl: "https://ledger.caishen.local:8443",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const pill = screen.getByTestId("topbar-book-context");
    expect(pill).toHaveTextContent("Hosted");
    expect(pill).toHaveClass("topbar-book-pill--hosted");
    expect(pill).toHaveAttribute("title", "https://ledger.caishen.local:8443");
  });

  it("renders quick + Account button when unlocked with active people and opens AddAccountDialog", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const addBtn = screen.getByTestId("topbar-add-account-btn");
    expect(addBtn).toBeEnabled();
    expect(addBtn).toHaveAttribute("aria-label", "Quick add account");
    expect(addBtn).toHaveTextContent("Account");

    await user.click(addBtn);
    const dialog = await screen.findByRole("dialog", { name: "Add account or card" });
    expect(dialog).toBeInTheDocument();
  });

  it("hides quick + Account button when there are zero active people or on read-only schema mismatch", async () => {
    const zeroPeopleBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: [],
      accounts: [],
    });

    const { unmount } = render(<App client={zeroPeopleBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    expect(screen.queryByTestId("topbar-add-account-btn")).not.toBeInTheDocument();
    unmount();

    const readOnlyBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      schemaMismatch: {
        client_version: 17,
        book_version: 18,
        upgrade_side: "client",
      },
    });

    render(<App client={readOnlyBackend.client} />);
    await screen.findByTestId("schema-mismatch-banner");
    expect(screen.queryByTestId("topbar-add-account-btn")).not.toBeInTheDocument();
  });
});
