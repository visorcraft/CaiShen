// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

describe("Topbar book context and utility controls", () => {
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
    expect(pill).toHaveTextContent(/CaiShen\s*·\s*5m/);
    expect(pill.textContent).not.toContain("/srv/ledgers");
    expect(pill.title).toContain("/srv/ledgers/qa-verify-household/CaiShen/");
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
    expect(pill.title).toContain("https://ledger.caishen.local:8443");
    expect(within(screen.getByTestId("header-utility-cluster")).getByRole("button", {
      name: "Refresh",
    })).toBeEnabled();
  });

  it("keeps only privacy and Settings utility buttons in local mode", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, mode: "embedded" });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const cluster = screen.getByTestId("header-utility-cluster");
    const topbar = within(cluster.closest("header")!);
    expect(topbar.queryByRole("button", { name: "EN" })).not.toBeInTheDocument();
    expect(topbar.queryByTestId("topbar-autolock-pill")).not.toBeInTheDocument();
    expect(topbar.queryByTestId("topbar-add-account-btn")).not.toBeInTheDocument();
    expect(topbar.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
    expect(within(cluster).getAllByRole("button")).toHaveLength(2);
    expect(within(cluster).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(cluster).getByRole("button", { name: "Settings" })).toBeEnabled();

    const mask = within(cluster).getByTestId("topbar-mask-amounts-btn");
    await user.click(mask);
    expect(mask).toHaveAttribute("aria-pressed", "true");

    expect(screen.queryByTestId("topbar-exit-focus-btn")).not.toBeInTheDocument();
    expect(within(cluster).getAllByRole("button")).toHaveLength(2);

    fireEvent.keyDown(window, { key: "Z", ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId("topbar-exit-focus-btn")).toBeInTheDocument();
    expect(within(cluster).getAllByRole("button")).toHaveLength(2);

    fireEvent.click(screen.getByTestId("topbar-exit-focus-btn"));
    expect(screen.queryByTestId("topbar-exit-focus-btn")).not.toBeInTheDocument();
    expect(within(cluster).getAllByRole("button")).toHaveLength(2);
  });
});
