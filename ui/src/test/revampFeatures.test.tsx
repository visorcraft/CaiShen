import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { LockCurtain } from "@/components/LockCurtain";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend } from "./mockTransport";

describe("UI Revamp Features (#1-#14): Copy, Person Gate, Setup Wizard, Nav Order, Dedicated Settings, About/Licenses/Credits, and MCP Blade", () => {
  it("#1, #12, #14: shows updated passphrase copy, brand subtitle, and lock curtain copy in English and Thai", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    const { unmount } = render(<App client={backend.client} />);

    // #12 Brand subtitle on Unlock screen
    expect(await screen.findByText("Your Encrypted Ledger")).toBeInTheDocument();

    // #1 Passphrase copy on Create new book tab
    await user.click(screen.getByRole("tab", { name: "Create new book" }));
    expect(
      screen.getByText("Choose a password you won't forget - there is no recovery path."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/There is no plaintext mode and no recovery path/i),
    ).not.toBeInTheDocument();

    // Switch live to Thai via Settings -> Language and verify localized #1 and #12
    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-language"));
    await user.selectOptions(
      within(await screen.findByTestId("settings-panel-language")).getByLabelText("Language"),
      "th",
    );
    await user.click(screen.getByTestId("settings-back-btn"));
    await user.click(await screen.findByRole("tab", { name: "สร้างสมุดบัญชีใหม่" }));
    await waitFor(() => {
      expect(screen.getByText("สมุดบัญชีเข้ารหัสของคุณ")).toBeInTheDocument();
      expect(
        screen.getByText("กรุณาตั้งรหัสผ่านที่คุณจำได้ - ระบบไม่มีช่องทางกู้คืนรหัสผ่าน"),
      ).toBeInTheDocument();
    });
    unmount();

    // #14 Lock curtain subtitle when locked (English and Thai) without manual "Locked on demand." detail
    const unlockedEn = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { unmount: unmountEn } = render(<App client={unlockedEn.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    expect(screen.getByText("Your Encrypted Ledger")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    const curtainEn = await screen.findByTestId("lock-privacy-curtain");
    expect(within(curtainEn).getByText("The ledger is now locked.")).toBeInTheDocument();
    expect(within(curtainEn).queryByText(/Locked on demand/i)).not.toBeInTheDocument();
    expect(curtainEn.querySelector(".curtain-detail")).toBeNull();
    expect(
      within(curtainEn).queryByText(/Revealed secrets were cleared from memory/i),
    ).not.toBeInTheDocument();
    unmountEn();

    const unlockedTh = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { language: "th" },
    });
    render(<App client={unlockedTh.client} />);
    await screen.findByRole("heading", { name: "รายการที่ต้องตรวจสอบ" });
    await user.click(screen.getByRole("button", { name: "ล็อกสมุดบัญชี" }));
    const curtainTh = await screen.findByTestId("lock-privacy-curtain");
    expect(within(curtainTh).getByText("สมุดบัญชีถูกล็อกแล้ว")).toBeInTheDocument();
    expect(within(curtainTh).queryByText(/ล็อกโดยผู้ใช้/)).not.toBeInTheDocument();
    expect(curtainTh.querySelector(".curtain-detail")).toBeNull();
  });

  it("#2, #5, #6, #10, #11: enforces exact left sidebar nav order and moves status metadata & Backup/export into Settings", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const sidebar = screen.getByTestId("main-sidebar");
    const nav = within(sidebar).getByRole("navigation", { name: "Navigation" });
    const navButtons = within(nav)
      .getAllByRole("button")
      .filter((btn) => btn.classList.contains("nav-item"));
    const labels = navButtons.map((btn) => btn.querySelector("span")?.textContent?.trim() ?? "");

    expect(labels).toEqual([
      "Needs review",
      "Net worth",
      "Register",
      "Credit cards",
      "Bank accounts",
      "Investments",
      "Retirement",
      "Education",
      "Benefits",
      "Assets & property",
      "Insurance",
      "Budget",
      "Contributions",
      "Tax payments",
      "Loyalty programs",
      "Identity & scores",
      "Reminders",
    ]);

    // #6 Credit cards and Bank accounts are right below Register
    expect(labels.indexOf("Credit cards")).toBe(labels.indexOf("Register") + 1);
    expect(labels.indexOf("Bank accounts")).toBe(labels.indexOf("Credit cards") + 1);
    // #5 Net worth is above Reminders, and Reminders is below Identity & scores
    expect(labels.indexOf("Net worth")).toBeLessThan(labels.indexOf("Reminders"));
    expect(labels.indexOf("Reminders")).toBeGreaterThan(labels.indexOf("Identity & scores"));

    // #10 & #11 Removed from main left sidebar
    expect(labels).not.toContain("Backup & export");
    expect(within(sidebar).queryByText(/Unlocked:/i)).not.toBeInTheDocument();
    expect(within(sidebar).queryByText(/Reporting:/i)).not.toBeInTheDocument();
    expect(within(sidebar).queryByText(/Currency:/i)).not.toBeInTheDocument();
    expect(within(sidebar).queryByText(/Auto-lock:/i)).not.toBeInTheDocument();

    // #2 & #10 Verify Unlocked, Default Currency ("Currency: USD"), and Auto-lock live in Settings -> Ledger & Security
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-ledger-security"));
    expect(screen.getByTestId("settings-book-status-unlocked")).toHaveTextContent(
      /Unlocked:\s*\/tmp\/qa-verify-book/i,
    );
    expect(screen.getByTestId("settings-default-currency-label")).toHaveTextContent(
      "Default Currency",
    );
    expect(screen.getByTestId("settings-default-currency-value")).toHaveTextContent(
      "Currency: USD",
    );
    expect(screen.getByTestId("settings-autolock-value")).toHaveTextContent("Auto-lock: 5 min");
  });

  it("#3: gates all 14 person-requiring screens behind PersonRequiredGate with ONLY a primary Add Person button when 0 people exist", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: [],
      accounts: [],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const personRequiringNavLabels = [
      "Register",
      "Credit cards",
      "Bank accounts",
      "Investments",
      "Retirement",
      "Education",
      "Benefits",
      "Assets & property",
      "Insurance",
      "Budget",
      "Contributions",
      "Tax payments",
      "Loyalty programs",
      "Identity & scores",
    ];

    for (const label of personRequiringNavLabels) {
      const nav = within(screen.getByTestId("main-sidebar")).getByRole("navigation");
      await user.click(within(nav).getByRole("button", { name: new RegExp(`^${label}`, "i") }));
      const gate = await screen.findByTestId("person-required-gate");
      const quickSubmit = within(gate).getByTestId("person-gate-quick-submit");
      expect(quickSubmit, `${label} gate must render primary quick-add CTA`).toHaveClass(
        "btn-primary",
      );
      const addBtn = within(gate).getByTestId("person-required-add-btn");
      expect(addBtn).toHaveTextContent(/Add Person/i);
    }

    // Clicking "Add Person" opens AddPersonDialog and adding a person unlocks the screen immediately
    await user.click(screen.getByTestId("person-required-add-btn"));
    const dialog = await screen.findByRole("dialog", { name: "Add person" });
    await user.type(within(dialog).getByLabelText("Legal name"), "Somsak Chai");
    await user.type(within(dialog).getByLabelText("Preferred name"), "Somsak");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByTestId("person-required-gate")).not.toBeInTheDocument();
    });
    // Still on Identity & scores, now unlocked!
    expect(
      await screen.findByRole("heading", { name: /Identity & credit scores/i }),
    ).toBeInTheDocument();
  });

  it("#4: launches 8-step Account Setup Wizard on createBook, requires first person, supports adding/skipping across all 8 steps, and lands on Budget", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false, today: "2026-11-26" });

    render(<App client={backend.client} />);

    // Create a brand-new book -> SetupWizard opens automatically
    await user.click(await screen.findByRole("tab", { name: "Create new book" }));
    await user.type(screen.getByLabelText("Book location"), "/tmp/new-household.caishen");
    await user.type(screen.getByLabelText("Passphrase"), "strongpass123");
    await user.type(screen.getByLabelText("Confirm passphrase"), "strongpass123");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Create encrypted book" }));

    const wizard = await screen.findByTestId("setup-wizard");
    expect(within(wizard).getByTestId("wizard-step-counter")).toHaveTextContent("Step 1 of 8");

    // Step 1 (First Person): required - Next disabled until >= 1 person added, NO skip buttons
    expect(within(wizard).getByTestId("wizard-next-btn")).toBeDisabled();
    expect(within(wizard).queryByTestId("wizard-skip-step-btn")).not.toBeInTheDocument();
    expect(within(wizard).queryByTestId("wizard-skip-all-btn")).not.toBeInTheDocument();

    // Add first person AND a second person
    await user.type(within(wizard).getByLabelText("Legal name"), "Ada Lovelace");
    await user.type(within(wizard).getByLabelText("Preferred name"), "Ada");
    await user.click(within(wizard).getByTestId("wizard-add-person-btn"));
    await waitFor(() => {
      expect(within(wizard).getByTestId("wizard-next-btn")).toBeEnabled();
    });
    await user.type(within(wizard).getByLabelText("Legal name"), "Grace Hopper");
    await user.type(within(wizard).getByLabelText("Preferred name"), "Grace");
    await user.click(within(wizard).getByTestId("wizard-add-person-btn"));
    await waitFor(() => {
      expect(within(wizard).getByTestId("wizard-people-list")).toHaveTextContent("Grace");
    });

    // Advance to Step 2: Property
    await user.click(within(wizard).getByTestId("wizard-next-btn"));
    await screen.findByTestId("wizard-panel-property");
    expect(screen.getByTestId("wizard-step-counter")).toHaveTextContent("Step 2 of 8");
    await user.type(screen.getByLabelText("Property nickname"), "Main Home");
    await user.type(screen.getByLabelText("Estimated value (optional)"), "450000");
    await user.click(screen.getByTestId("wizard-add-property-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("wizard-properties-list")).toHaveTextContent("Main Home");
    });
    expect(backend.calls.some((c) => c.command === "create_property")).toBe(true);

    // Step 3: Vehicles (test Back + Next + add)
    await user.click(screen.getByTestId("wizard-next-btn"));
    await screen.findByTestId("wizard-panel-vehicles");
    await user.click(screen.getByTestId("wizard-back-btn"));
    await screen.findByTestId("wizard-panel-property");
    await user.click(screen.getByTestId("wizard-next-btn"));
    await screen.findByTestId("wizard-panel-vehicles");
    await user.type(screen.getByLabelText("Vehicle nickname"), "Family EV");
    await user.click(screen.getByTestId("wizard-add-vehicle-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("wizard-vehicles-list")).toHaveTextContent("Family EV");
    });
    expect(backend.calls.some((c) => c.command === "create_vehicle")).toBe(true);

    // Step 4: Loyalty programs (add one)
    await user.click(screen.getByTestId("wizard-next-btn"));
    await screen.findByTestId("wizard-panel-loyalty");
    await user.type(screen.getByLabelText("Program name"), "SkyMiles");
    await user.type(screen.getByLabelText("Starting points balance (optional)"), "50000");
    await user.click(screen.getByTestId("wizard-add-loyalty-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("wizard-loyalty-list")).toHaveTextContent("SkyMiles");
    });
    expect(backend.calls.some((c) => c.command === "create_loyalty_program")).toBe(true);

    // Step 5: Retirement accounts (skip step)
    await user.click(screen.getByTestId("wizard-next-btn"));
    await screen.findByTestId("wizard-panel-retirement");
    await user.click(screen.getByTestId("wizard-skip-step-btn"));

    // Step 6: Investment accounts (add brokerage with balance)
    await screen.findByTestId("wizard-panel-investments");
    await user.type(screen.getByLabelText("Account name"), "Index Brokerage");
    await user.type(screen.getByLabelText("Starting balance (optional)"), "15000.50");
    await user.click(screen.getByTestId("wizard-add-investment-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("wizard-investments-list")).toHaveTextContent("Index Brokerage");
    });

    // Step 7: Checking accounts (add checking with balance)
    await user.click(screen.getByTestId("wizard-next-btn"));
    await screen.findByTestId("wizard-panel-checking");
    await user.type(screen.getByLabelText("Account name"), "Primary Checking");
    await user.type(screen.getByLabelText("Starting balance (optional)"), "4200.00");
    await user.click(screen.getByTestId("wizard-add-checking-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("wizard-checking-list")).toHaveTextContent("Primary Checking");
    });

    // Step 8: Credit cards (add card with credit limit & balance, then click Finish setup)
    await user.click(screen.getByTestId("wizard-next-btn"));
    await screen.findByTestId("wizard-panel-credit-cards");
    expect(screen.getByTestId("wizard-step-counter")).toHaveTextContent("Step 8 of 8");
    await user.type(screen.getByLabelText("Account name"), "Everyday Rewards");
    await user.type(screen.getByLabelText("Credit limit (optional)"), "10000");
    await user.type(screen.getByLabelText("Starting balance (optional)"), "350.25");
    await user.click(screen.getByTestId("wizard-add-card-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("wizard-cards-list")).toHaveTextContent("Everyday Rewards");
    });

    // Finish setup -> exits wizard and lands directly on Budget screen!
    await user.click(screen.getByTestId("wizard-finish-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("setup-wizard")).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("heading", { name: "Budget" })).toBeInTheDocument();
  });

  it("#9, #7, #13: dedicated SettingsPage hides main nav, restores exact previous screen on Back to ledger, serves functional About/Licenses/Credits & AI/MCP blades", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      hostUrl: "https://ledger.example.com:8443",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Loyalty programs first so we can verify Back to ledger restores exact screen
    await user.click(screen.getByRole("button", { name: /^Loyalty programs/i }));
    await screen.findByRole("heading", { name: /Loyalty/i });
    expect(screen.getByTestId("main-sidebar")).toBeInTheDocument();

    // Open dedicated Settings page -> main ledger sidebar MUST be hidden!
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByTestId("settings-page");
    expect(screen.queryByTestId("main-sidebar")).not.toBeInTheDocument();

    // #13 AI & MCP blade (embedded mode)
    await user.click(screen.getByTestId("settings-blade-ai-mcp"));
    const mcpPanel = await screen.findByTestId("settings-panel-ai-mcp");
    expect(within(mcpPanel).getByTestId("mcp-protocol-version")).toHaveTextContent("2025-03-26");
    expect(within(mcpPanel).getByTestId("mcp-tool-count")).toHaveTextContent("38");
    expect(within(mcpPanel).getByTestId("mcp-resource-count")).toHaveTextContent("12");
    expect(within(mcpPanel).getByTestId("mcp-resource-template-count")).toHaveTextContent("12");
    expect(within(mcpPanel).getByTestId("mcp-prompt-count")).toHaveTextContent("12");
    expect(within(mcpPanel).getByTestId("mcp-default-scopes")).toHaveTextContent("ledger:read");
    expect(within(mcpPanel).getByTestId("mcp-default-scopes")).toHaveTextContent("ledger:write");
    expect(within(mcpPanel).getByTestId("mcp-opt-in-scopes")).toHaveTextContent("ledger:secrets");
    expect(within(mcpPanel).getByTestId("mcp-opt-in-scopes")).toHaveTextContent("ledger:delete");
    expect(within(mcpPanel).getByTestId("mcp-oauth-discovery-url")).toHaveTextContent(
      "/.well-known/oauth-protected-resource",
    );
    expect(within(mcpPanel).getByTestId("mcp-client-snippet-json")).toHaveTextContent("mcpServers");
    await user.click(within(mcpPanel).getByTestId("mcp-client-tab-chatgpt"));
    expect(within(mcpPanel).getByTestId("mcp-client-snippet-json")).toHaveTextContent(
      "oauth_discovery_url",
    );
    await user.click(within(mcpPanel).getByTestId("mcp-client-tab-gemini"));
    expect(within(mcpPanel).getByTestId("mcp-client-snippet-json")).toHaveTextContent("mcpServers");
    await user.click(within(mcpPanel).getByTestId("mcp-client-tab-grok"));
    expect(within(mcpPanel).getByTestId("mcp-client-snippet-json")).toHaveTextContent(
      "streamable-http",
    );
    expect(within(mcpPanel).getByTestId("mcp-remote-endpoint")).toHaveTextContent(
      "https://ledger.example.com:8443/mcp",
    );
    expect(within(mcpPanel).getByTestId("mcp-stdio-command")).toHaveTextContent(
      /caishen mcp --book/i,
    );
    expect(within(mcpPanel).getByTestId("mcp-stdio-config-json")).toHaveTextContent(
      "CAISHEN_PASSPHRASE_FILE",
    );
    expect(backend.calls.some((c) => c.command === "get_mcp_info")).toBe(true);

    // #7 Grexa-style About page + Licenses + Credits
    await user.click(screen.getByTestId("settings-blade-about"));
    const aboutPage = await screen.findByTestId("about-page");
    expect(within(aboutPage).getByTestId("about-version")).toHaveTextContent("v1.1.0");
    expect(within(aboutPage).getByTestId("about-license")).toHaveTextContent("GPL-3.0-only");
    expect(within(aboutPage).getByTestId("about-schema-version")).toHaveTextContent("Schema v18");
    expect(within(aboutPage).getByText("Encrypted household vault")).toBeInTheDocument();
    expect(within(aboutPage).getByText("Local & remote MCP")).toBeInTheDocument();

    // Open Licenses sub-view (while About blade remains active!)
    await user.click(within(aboutPage).getByTestId("about-open-licenses-btn"));
    const licensesPage = await screen.findByTestId("licenses-page");
    expect(screen.getByTestId("settings-blade-about")).toHaveAttribute("aria-current", "page");
    await waitFor(() => {
      expect(within(licensesPage).getByTestId("licenses-document-viewer")).toHaveTextContent(
        /GNU GENERAL PUBLIC LICENSE/i,
      );
    });
    expect(backend.calls.some((c) => c.command === "get_license_text")).toBe(true);

    // Switch to Third-party tab and filter
    await user.click(within(licensesPage).getByTestId("licenses-tab-1"));
    expect(within(licensesPage).getByTestId("licenses-document-viewer")).toHaveTextContent(
      /mongreldb-kit/i,
    );
    await user.type(within(licensesPage).getByTestId("licenses-filter-input"), "tauri");
    expect(within(licensesPage).getByTestId("licenses-line-counter")).toHaveTextContent(/matches/i);
    await user.click(within(licensesPage).getByTestId("licenses-wrap-checkbox"));
    expect(within(licensesPage).getByTestId("licenses-document-viewer")).toHaveClass(
      "licenses-viewer--wrap",
    );
    await user.click(within(licensesPage).getByTestId("licenses-clear-btn"));
    expect(within(licensesPage).getByTestId("licenses-filter-input")).toHaveValue("");

    // Switch back to Tab 0 and open GPL-3.0-only dialog
    await user.click(within(licensesPage).getByTestId("licenses-tab-0"));
    await user.click(within(licensesPage).getByTestId("licenses-open-dialog-btn"));
    const gplDialog = await screen.findByTestId("license-text-dialog");
    expect(within(gplDialog).getByTestId("license-dialog-body")).toHaveTextContent(
      /GNU GENERAL PUBLIC LICENSE/i,
    );
    await user.click(within(gplDialog).getByTestId("license-dialog-close-btn"));

    // Back to About -> Open Credits sub-view
    await user.click(within(licensesPage).getByTestId("licenses-back-btn"));
    await screen.findByTestId("about-page");
    await user.click(screen.getByTestId("about-open-credits-btn"));
    const creditsPage = await screen.findByTestId("credits-page");
    expect(screen.getByTestId("settings-blade-about")).toHaveAttribute("aria-current", "page");
    expect(within(creditsPage).getByTestId("credits-runtime-card")).toHaveTextContent(
      "MongrelDB-Kit",
    );

    // Filter Credits by ecosystem (npm) and search
    await user.click(within(creditsPage).getByTestId("credits-eco-npm"));
    await user.type(within(creditsPage).getByTestId("credits-filter-input"), "@fluent/bundle");
    expect(within(creditsPage).getByTestId("credits-filter-counter")).toHaveTextContent(/^1 \//);
    await user.click(within(creditsPage).getByRole("button", { name: "Apache-2.0" }));
    const depLicenseDialog = await screen.findByTestId("license-text-dialog");
    expect(within(depLicenseDialog).getByTestId("license-dialog-body")).toHaveTextContent(
      /Apache License/i,
    );
    await user.click(within(depLicenseDialog).getByTestId("license-dialog-close-btn"));

    // Back to ledger returns to EXACT previous screen (Loyalty programs!)
    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByTestId("main-sidebar")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /Loyalty/i })).toBeInTheDocument();
  });

  it("#9 (locked): opens dedicated SettingsPage with Appearance, Language, and About blades from UnlockScreen and returns on Back", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);
    await screen.findByTestId("unlock-screen");

    await user.click(screen.getByRole("button", { name: "Settings" }));
    const settingsPage = await screen.findByTestId("settings-page");
    expect(within(settingsPage).getByTestId("settings-blade-appearance")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-language")).toBeInTheDocument();
    expect(within(settingsPage).getByTestId("settings-blade-about")).toBeInTheDocument();
    // Unlocked-only blades hidden while locked
    expect(
      within(settingsPage).queryByTestId("settings-blade-ledger-security"),
    ).not.toBeInTheDocument();
    expect(
      within(settingsPage).queryByTestId("settings-blade-backup-export"),
    ).not.toBeInTheDocument();
    expect(within(settingsPage).queryByTestId("settings-blade-ai-mcp")).not.toBeInTheDocument();

    // Back button returns directly to UnlockScreen
    expect(within(settingsPage).getByTestId("settings-back-btn")).toHaveTextContent("Back");
    await user.click(within(settingsPage).getByTestId("settings-back-btn"));
    expect(await screen.findByTestId("unlock-screen")).toBeInTheDocument();
  });

  it("#13 (hosted mode): AI & MCP blade emits --url and CAISHEN_TOKEN_FILE/CAISHEN_CERT_FILE (never CAISHEN_PASSPHRASE_FILE)", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      mode: "hosted",
      hostUrl: "https://hosted.example.com:8443",
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(await screen.findByTestId("settings-blade-ai-mcp"));
    const mcpPanel = await screen.findByTestId("settings-panel-ai-mcp");

    expect(within(mcpPanel).getByTestId("mcp-tool-count")).toHaveTextContent("38");
    expect(within(mcpPanel).getByTestId("mcp-stdio-command")).toHaveTextContent(
      "caishen mcp --url https://hosted.example.com:8443",
    );
    const stdioJson = within(mcpPanel).getByTestId("mcp-stdio-config-json");
    expect(stdioJson).toHaveTextContent('"--url"');
    expect(stdioJson).toHaveTextContent("https://hosted.example.com:8443");
    expect(stdioJson).toHaveTextContent("CAISHEN_TOKEN_FILE");
    expect(stdioJson).toHaveTextContent("CAISHEN_CERT_FILE");
    expect(stdioJson).not.toHaveTextContent("CAISHEN_PASSPHRASE_FILE");
    expect(stdioJson).not.toHaveTextContent('"--book"');
  });

  it("polish pass: removes topbar language dropdown, renders icon-only Settings & About buttons across all topbars, removes sidebar About & About GPL main button, styles Licenses like Credits, and omits manual lock reason", async () => {
    const user = userEvent.setup();

    const assertCompactTopbarIcons = (cluster: HTMLElement) => {
      // No language dropdown in topbar utility cluster
      expect(within(cluster).queryByLabelText(/Language/i)).not.toBeInTheDocument();
      expect(cluster.querySelector(".utility-select--lang")).toBeNull();
      expect(within(cluster).getByLabelText("Theme")).toBeInTheDocument();

      // Icon-only Settings button (gear SVG, accessible name + title, zero visible text)
      const settingsBtn = within(cluster).getByTestId("topbar-settings-btn");
      expect(settingsBtn).toHaveClass("utility-icon-btn");
      expect(settingsBtn).toHaveAttribute("aria-label", "Settings");
      expect(settingsBtn).toHaveAttribute("title", "Settings");
      expect(settingsBtn.textContent?.trim()).toBe("");
      expect(settingsBtn.querySelector("svg")).not.toBeNull();

      // Icon-only About button to the right of Settings (circled "i" SVG, zero visible text)
      const aboutBtn = within(cluster).getByTestId("topbar-about-btn");
      expect(aboutBtn).toHaveClass("utility-icon-btn");
      expect(aboutBtn).toHaveAttribute("aria-label", "About");
      expect(aboutBtn).toHaveAttribute("title", "About");
      expect(aboutBtn.textContent?.trim()).toBe("");
      expect(aboutBtn.querySelector('svg circle[r="9.5"]')).not.toBeNull();
      expect(
        settingsBtn.compareDocumentPosition(aboutBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
    };

    // 1. UnlockScreen topbar + clean footer
    const lockedBackend = createMockBackend({ unlocked: false, today: "2026-11-26" });
    const { unmount: unmountLocked } = render(<App client={lockedBackend.client} />);
    await screen.findByTestId("unlock-screen");
    assertCompactTopbarIcons(screen.getByTestId("header-utility-cluster"));
    expect(screen.queryByTestId("unlock-about-btn")).not.toBeInTheDocument();
    expect(document.querySelector(".auth-origin button")).toBeNull();

    await user.click(screen.getByTestId("topbar-about-btn"));
    await screen.findByTestId("about-page");
    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByTestId("unlock-screen")).toBeInTheDocument();

    // 2. SetupWizard topbar -> About -> Back returns to SetupWizard
    await user.click(screen.getByRole("tab", { name: "Create new book" }));
    await user.type(screen.getByLabelText("Book location"), "/tmp/wizard-about-check.caishen");
    await user.type(screen.getByLabelText("Passphrase"), "strongpass123");
    await user.type(screen.getByLabelText("Confirm passphrase"), "strongpass123");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Create encrypted book" }));
    await screen.findByTestId("setup-wizard");
    assertCompactTopbarIcons(screen.getByTestId("header-utility-cluster"));

    await user.click(screen.getByTestId("topbar-about-btn"));
    await screen.findByTestId("about-page");
    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByTestId("setup-wizard")).toBeInTheDocument();
    unmountLocked();

    // 3. DisconnectedScreen topbar + clean footer -> About -> Back returns to DisconnectedScreen
    const discBackend = createMockBackend({
      unlocked: false,
      mode: "hosted",
      hostUrl: "https://offline.example.com:8443",
      disconnected: true,
    });
    const { unmount: unmountDisc } = render(<App client={discBackend.client} />);
    await screen.findByTestId("disconnected-screen");
    assertCompactTopbarIcons(screen.getByTestId("header-utility-cluster"));
    expect(document.querySelector(".auth-origin button")).toBeNull();

    await user.click(screen.getByTestId("topbar-about-btn"));
    await screen.findByTestId("about-page");
    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByTestId("disconnected-screen")).toBeInTheDocument();
    unmountDisc();

    // 4. Unlocked main shell: no sidebar About button, About legal buttons polish, Back restores exact screen
    const unlockedBackend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { unmount: unmountUnlocked } = render(<App client={unlockedBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    assertCompactTopbarIcons(screen.getByTestId("header-utility-cluster"));

    const sidebar = screen.getByTestId("main-sidebar");
    expect(within(sidebar).queryByTestId("sidebar-about-btn")).not.toBeInTheDocument();
    expect(within(sidebar).queryByRole("button", { name: "About" })).not.toBeInTheDocument();
    const sidebarFooter = sidebar.querySelector(".sidebar-footer") as HTMLElement;
    expect(within(sidebarFooter).getAllByRole("button")).toHaveLength(1);
    expect(within(sidebarFooter).getByRole("button", { name: "Lock book" })).toBeInTheDocument();

    // Navigate to Register, open About from topbar icon, inspect legal card & hero pill, then Back
    await user.click(within(sidebar).getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("register-grid");
    await user.click(screen.getByTestId("topbar-about-btn"));

    const aboutPage = await screen.findByTestId("about-page");
    const legalCard = within(aboutPage).getByTestId("about-legal-card");
    expect(within(legalCard).queryByTestId("about-view-gpl-btn")).not.toBeInTheDocument();
    expect(within(legalCard).queryByRole("button", { name: /View GPL/i })).not.toBeInTheDocument();

    const licensesBtn = within(legalCard).getByTestId("about-open-licenses-btn");
    const creditsBtn = within(legalCard).getByTestId("about-open-credits-btn");
    expect(licensesBtn).not.toHaveClass("btn-primary");
    expect(licensesBtn.className).toBe(creditsBtn.className);

    // Clickable hero GPL-3.0-only pill still opens the license text dialog
    await user.click(within(aboutPage).getByTestId("about-license"));
    const gplDialog = await screen.findByTestId("license-text-dialog");
    expect(within(gplDialog).getByTestId("license-dialog-body")).toHaveTextContent(
      /GNU GENERAL PUBLIC LICENSE/i,
    );
    await user.click(within(gplDialog).getByTestId("license-dialog-close-btn"));

    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByTestId("register-grid")).toBeInTheDocument();
    unmountUnlocked();

    // 5. LockCurtain: manual omits detail line; idle & background retain automatic explanations
    const onProceed = vi.fn();
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <LockCurtain reason="manual" idleMinutes={5} onProceedToUnlock={onProceed} />
      </I18nProvider>,
    );
    let curtain = screen.getByTestId("lock-privacy-curtain");
    expect(within(curtain).getByText("The ledger is now locked.")).toBeInTheDocument();
    expect(within(curtain).queryByText(/Locked on demand/i)).not.toBeInTheDocument();
    expect(curtain.querySelector(".curtain-detail")).toBeNull();

    rerender(
      <I18nProvider initialLocale="en">
        <LockCurtain reason="idle" idleMinutes={5} onProceedToUnlock={onProceed} />
      </I18nProvider>,
    );
    curtain = screen.getByTestId("lock-privacy-curtain");
    expect(curtain.querySelector(".curtain-detail")).toHaveTextContent(
      "Locked automatically after 5 minutes of inactivity.",
    );

    rerender(
      <I18nProvider initialLocale="en">
        <LockCurtain reason="background" idleMinutes={5} onProceedToUnlock={onProceed} />
      </I18nProvider>,
    );
    curtain = screen.getByTestId("lock-privacy-curtain");
    expect(curtain.querySelector(".curtain-detail")).toHaveTextContent(/left the foreground/i);
  });

  it("places Back to ledger / Back button in .settings-topbar at top right (outside .settings-sidebar) with exact 34px utility styling across all Settings blades and About/Licenses/Credits", async () => {
    const user = userEvent.setup();

    const assertBackInSettingsTopbar = (expectedLabel: string) => {
      const settingsPage = screen.getByTestId("settings-page");
      const sidebar = settingsPage.querySelector(".settings-sidebar") as HTMLElement;
      const sidebarTop = sidebar.querySelector(".settings-sidebar-top") as HTMLElement;
      const main = settingsPage.querySelector(".settings-main") as HTMLElement;
      const topbar = within(main).getByTestId("settings-topbar");

      expect(sidebar).not.toBeNull();
      expect(sidebarTop).not.toBeNull();
      expect(within(sidebar).queryByTestId("settings-back-btn")).not.toBeInTheDocument();
      expect(sidebarTop.querySelector("button")).toBeNull();
      expect(sidebarTop.querySelector(".settings-brand-lockup")).not.toBeNull();

      expect(topbar).toHaveClass("settings-topbar");
      expect(main.firstElementChild).toBe(topbar);

      const backBtn = within(topbar).getByTestId("settings-back-btn");
      expect(backBtn).toHaveClass("settings-back-btn");
      expect(backBtn.closest(".topbar-actions")).not.toBeNull();
      expect(backBtn).toHaveTextContent(expectedLabel);
      return backBtn;
    };

    // 1. Verify exact CSS height/alignment parity with .topbar & .utility-standalone-btn
    const appCss = readFileSync(resolve(process.cwd(), "src/styles/app.css"), "utf8");
    expect(appCss).toMatch(
      /\.settings-topbar\s*\{[^}]*justify-content:\s*flex-end;[^}]*padding:\s*var\(--space-m\)\s+var\(--space-l\);/s,
    );
    expect(appCss).toMatch(
      /\.settings-back-btn\s*\{[^}]*display:\s*inline-flex;[^}]*width:\s*auto;[^}]*height:\s*34px;[^}]*box-sizing:\s*border-box;[^}]*border-radius:\s*9px;/s,
    );
    expect(appCss).not.toMatch(/\.settings-back-btn\s*\{[^}]*width:\s*100%;/s);
    expect(appCss).toMatch(/\.settings-back-btn:hover:not\(:disabled\)/);
    expect(appCss).toMatch(/\.settings-back-btn:active:not\(:disabled\)/);

    // 2. Unlocked: visible at top right across ALL 5 Settings blades + About / Licenses / Credits
    const unlockedBackend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { unmount: unmountUnlocked } = render(<App client={unlockedBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Budget so Back must restore Budget specifically
    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    await screen.findByRole("heading", { name: "Budget" });

    await user.click(screen.getByTestId("topbar-settings-btn"));
    await screen.findByTestId("settings-page");

    const unlockedBlades = [
      "settings-blade-appearance",
      "settings-blade-language",
      "settings-blade-ledger-security",
      "settings-blade-backup-export",
      "settings-blade-ai-mcp",
      "settings-blade-about",
    ] as const;

    for (const bladeTestId of unlockedBlades) {
      await user.click(screen.getByTestId(bladeTestId));
      assertBackInSettingsTopbar("Back to ledger");
    }

    // About -> Licenses sub-view keeps Back to ledger in .settings-topbar
    await user.click(screen.getByTestId("about-open-licenses-btn"));
    await screen.findByTestId("licenses-page");
    assertBackInSettingsTopbar("Back to ledger");

    // Licenses -> About -> Credits sub-view keeps Back to ledger in .settings-topbar
    await user.click(screen.getByTestId("licenses-back-btn"));
    await screen.findByTestId("about-page");
    await user.click(screen.getByTestId("about-open-credits-btn"));
    await screen.findByTestId("credits-page");
    const backFromCredits = assertBackInSettingsTopbar("Back to ledger");

    // Clicking Back directly from Credits restores exact previous screen (Budget)
    await user.click(backFromCredits);
    expect(await screen.findByRole("heading", { name: "Budget" })).toBeInTheDocument();
    unmountUnlocked();

    // 3. Locked: shows "Back" in .settings-topbar across Appearance, Language, About, Licenses, Credits
    const lockedBackend = createMockBackend({ unlocked: false, today: "2026-11-26" });
    render(<App client={lockedBackend.client} />);
    await screen.findByTestId("unlock-screen");

    await user.click(screen.getByTestId("topbar-settings-btn"));
    await screen.findByTestId("settings-page");
    assertBackInSettingsTopbar("Back");

    await user.click(screen.getByTestId("settings-blade-language"));
    assertBackInSettingsTopbar("Back");

    await user.click(screen.getByTestId("settings-blade-about"));
    await screen.findByTestId("about-page");
    assertBackInSettingsTopbar("Back");

    await user.click(screen.getByTestId("about-open-licenses-btn"));
    await screen.findByTestId("licenses-page");
    const backFromLockedLicenses = assertBackInSettingsTopbar("Back");

    await user.click(backFromLockedLicenses);
    expect(await screen.findByTestId("unlock-screen")).toBeInTheDocument();
  });
});
