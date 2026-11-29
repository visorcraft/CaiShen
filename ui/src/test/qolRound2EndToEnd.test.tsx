// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { clearAnnouncement } from "@/components/LiveAnnouncer";
import type {
  AccountSubtypeDto,
  AuditLogEntryDto,
  PersonDto,
  PolicyRowDto,
  PropertyRowDto,
  SnapshotDto,
  VehicleRowDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const SIDEBAR_STORAGE_KEY = "caishen.sidebarCollapsed";
const SIDEBAR_SECTIONS_KEY = "caishen.sidebar.collapsedSections";

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-alice",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-bob",
    kind: "adult",
    color: "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-entity-1",
    preferred_name: "qa-verify-trust",
    kind: "entity",
    color: "#8B5CF6",
    relationship: "trust",
    archived: false,
  },
];

const QA_SUBTYPES: AccountSubtypeDto[] = [
  { id: 101, account_kind: "retirement", code: "401k", label: "401(k)", seeded: true },
  { id: 102, account_kind: "retirement", code: "roth_ira", label: "Roth IRA", seeded: true },
  { id: 103, account_kind: "retirement", code: "hsa", label: "HSA", seeded: true },
];

function makeSnapshot(
  id: number,
  asOf: string,
  cashMinor: string,
  investedMinor: string,
  liabilityMinor: string,
  totalMinor: string,
): SnapshotDto {
  return {
    id,
    as_of: asOf,
    origin: "computed",
    revised: false,
    include_entities: true,
    unallocated_minor: "0",
    buckets: [
      { bucket: "cash", total_minor: cashMinor },
      { bucket: "invested", total_minor: investedMinor },
      { bucket: "liability", total_minor: liabilityMinor },
    ],
    total_minor: totalMinor,
    gaps: [],
  };
}

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

describe("Round 2 Comprehensive End-to-End Integration Journeys (Waves 11-19)", () => {
  beforeEach(() => {
    clearAnnouncement();
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
    window.localStorage.removeItem(SIDEBAR_SECTIONS_KEY);
    document.documentElement.removeAttribute("data-mask-amounts");
    document.documentElement.removeAttribute("data-density");
  });

  afterEach(() => {
    clearAnnouncement();
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
    window.localStorage.removeItem(SIDEBAR_SECTIONS_KEY);
    vi.restoreAllMocks();
  });

  it("Journey 1: unlocks book, verifies skip links, CommandPalette live account jump + Drawer Prev/Next, SearchBar recent, EN/TH locale + LiveAnnouncer, and Ctrl+Shift+L lock-purge", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: false,
      today: "2026-11-28",
      settings: {
        recent_books: ["/tmp/qa-verify-book"],
      },
      people: QA_PEOPLE,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-sapphire-card",
          kind: "credit_card",
          bucket: "liability",
          last4: "4242",
          balance_minor: "125000",
          converted_balance_minor: "125000",
          staleness: "stale",
          last_checked: "2026-09-01",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-checking-primary",
          kind: "checking",
          bucket: "cash",
          last4: "8811",
          balance_minor: "450000",
          converted_balance_minor: "450000",
          staleness: "stale",
          last_checked: "2026-09-10",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-savings-reserve",
          kind: "savings",
          bucket: "cash",
          last4: "9922",
          balance_minor: "900000",
          converted_balance_minor: "900000",
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
        }),
      ],
    });

    render(<App client={backend.client} />);

    // 1. Locked UnlockScreen: skip links must not be mounted
    const passInput = await screen.findByLabelText("Passphrase");
    expect(screen.queryByTestId("skip-links")).not.toBeInTheDocument();

    // Unlock book
    await user.type(passInput, "qa-verify-passphrase");
    await user.click(screen.getByRole("button", { name: "Unlock book" }));
    await screen.findByRole("heading", { name: "Needs review" });

    // 2. Skip links present and move focus cleanly
    const skipLinks = screen.getByTestId("skip-links");
    expect(skipLinks).toBeInTheDocument();
    const skipMain = screen.getByTestId("skip-link-main");
    fireEvent.click(skipMain);
    expect(document.activeElement).toBe(document.getElementById("main-content"));

    // 3. Record an in-memory recent search in SearchBar
    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.focus(searchInput);
    fireEvent.change(searchInput, { target: { value: "checking" } });
    const searchResults = await screen.findByTestId("search-results");
    fireEvent.click(within(searchResults).getAllByRole("option")[0]!);

    // Clear and re-focus to confirm recent search popover is populated
    fireEvent.change(searchInput, { target: { value: "" } });
    fireEvent.focus(searchInput);
    expect(screen.getByTestId("search-recent-popover")).toBeInTheDocument();
    fireEvent.keyDown(searchInput, { key: "Escape" });

    // 4. Open CommandPalette (Ctrl+J), search a live account, jump straight to RowDetailDrawer
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    const paletteInput = within(palette).getByTestId("command-palette-input");
    fireEvent.change(paletteInput, { target: { value: "4242" } });

    const accountOption = within(palette).getByTestId("palette-item-account-1");
    expect(accountOption).toHaveTextContent("qa-verify-sapphire-card");
    fireEvent.keyDown(paletteInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });

    // Drawer opens on qa-verify-sapphire-card and supports Prev / Next stepping
    const drawer = await screen.findByTestId("row-detail-drawer");
    expect(drawer).toHaveTextContent("qa-verify-sapphire-card");
    expect(within(drawer).getByTestId("drawer-row-nav")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-nav-position")).toHaveTextContent("1 / 3");
    expect(within(drawer).getByTestId("drawer-nav-prev")).toBeDisabled();
    expect(within(drawer).getByTestId("drawer-nav-next")).toBeEnabled();

    await user.click(within(drawer).getByTestId("drawer-nav-next"));
    expect(within(drawer).getByTestId("drawer-nav-position")).toHaveTextContent("2 / 3");
    expect(drawer).toHaveTextContent("qa-verify-checking-primary");

    await user.click(within(drawer).getByTestId("drawer-nav-prev"));
    expect(within(drawer).getByTestId("drawer-nav-position")).toHaveTextContent("1 / 3");
    expect(drawer).toHaveTextContent("qa-verify-sapphire-card");

    // Close drawer via Escape
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    });

    // Reopen CommandPalette with empty query -> Recent group contains the jumped account
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const paletteWithRecent = await screen.findByTestId("command-palette");
    expect(within(paletteWithRecent).getByTestId("palette-group-recent")).toBeInTheDocument();
    expect(within(paletteWithRecent).getByTestId("palette-recent-account-1")).toBeInTheDocument();
    fireEvent.keyDown(within(paletteWithRecent).getByTestId("command-palette-input"), {
      key: "Escape",
    });
    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });

    // 5. Switch languages through the Command Palette.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    await user.click(await screen.findByTestId("palette-item-action-locale"));

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("th");
      expect(screen.getByTestId("live-announcer").textContent).toContain("Thai");
    });

    // 6. Lock via Ctrl+Shift+L -> LockCurtain active, skip links removed, LiveAnnouncer cleared, shortcuts inert
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
      expect(screen.queryByTestId("skip-links")).not.toBeInTheDocument();
      expect(screen.getByTestId("live-announcer").textContent).toBe("");
      expect(screen.getByTestId("toast-stack").children.length).toBe(0);
    });

    // Global shortcuts are completely inert while locked
    for (const evt of [
      { key: "f", ctrlKey: true },
      { key: "j", ctrlKey: true },
      { key: "k", ctrlKey: true },
      { key: "b", ctrlKey: true },
      { key: "?" },
      { key: "M", ctrlKey: true, shiftKey: true },
    ]) {
      const keyboardEvent = new KeyboardEvent("keydown", {
        ...evt,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(keyboardEvent);
      expect(keyboardEvent.defaultPrevented).toBe(false);
    }
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();

    // 7. Re-unlock -> verify recent commands & recent searches were synchronously purged on lock
    await user.click(screen.getByTestId("lock-privacy-curtain").querySelector("button")!);
    const unlockScreen = await screen.findByTestId("unlock-screen");
    const relockPassInput = unlockScreen.querySelector(
      'input[type="password"]',
    ) as HTMLInputElement;
    expect(relockPassInput).not.toBeNull();
    await user.type(relockPassInput, "qa-verify-passphrase");
    await user.click(
      within(unlockScreen).getByRole("button", { name: /ปลดล็อกสมุดบัญชี|Unlock book/i }),
    );
    await screen.findByTestId("main-sidebar");

    // Recent commands purged
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const paletteAfterUnlock = await screen.findByTestId("command-palette");
    expect(
      within(paletteAfterUnlock).queryByTestId("palette-group-recent"),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(within(paletteAfterUnlock).getByTestId("command-palette-input"), {
      key: "Escape",
    });

    // Recent searches purged
    const searchAfterUnlock = document.getElementById("global-search-input") as HTMLInputElement;
    expect(searchAfterUnlock).not.toBeNull();
    expect(searchAfterUnlock.value).toBe("");
    fireEvent.focus(searchAfterUnlock);
    expect(screen.queryByTestId("search-recent-popover")).not.toBeInTheDocument();
  });

  it("Journey 2: exercises Register kind chips & mask-safe Copy TSV, Needs Review sort & login filter, Credit Cards AF/filters/autopay/close, and Bank Accounts kind/yield/interest + mask", async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: QA_PEOPLE,
      accounts: [
        // Credit cards
        makeQaRow({
          id: 1,
          name: "qa-verify-visa-high",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "400000", // $4,000 / $10,000 = 40% (>30% high util)
          converted_balance_minor: "400000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
          due_day: 28,
          statement_close_day: 26, // Closes today
          staleness: "stale",
          last_checked: "2026-08-01",
          login_url: "https://card.example.com/visa",
          notes: "=SUM(A1:A2)",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-amex-manual",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "150000", // $1,500 / $10,000 = 15%
          converted_balance_minor: "150000",
          credit_limit_minor: "1000000",
          annual_fee_minor: "25000",
          due_day: 30,
          statement_close_day: 30, // Closes in 4d
          staleness: "fresh",
          last_checked: "2026-11-26",
          login_url: null,
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        // Bank accounts
        makeQaRow({
          id: 3,
          name: "qa-verify-hysa-top",
          kind: "savings",
          bucket: "cash",
          balance_minor: "1250000", // $12,500 @ 4.50% -> $562.50/yr
          converted_balance_minor: "1250000",
          staleness: "stale",
          last_checked: "2026-07-01",
          login_url: "https://bank.example.com/hysa",
          notes: "+cmd|' /C calc'!A0",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-checking-std",
          kind: "checking",
          bucket: "cash",
          balance_minor: "320000", // $3,200 @ 0.10% -> $3.20/yr
          converted_balance_minor: "320000",
          staleness: "stale",
          last_checked: "2026-09-15",
          login_url: null,
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
        }),
      ],
    });

    await backend.client.setCardExtras({
      account_id: 1,
      network: "Visa",
      annual_fee_due_on: "2026-12-10", // +14d
      autopay_kind: "statement",
      autopay_day: 20,
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCardExtras({
      account_id: 2,
      network: "Amex",
      annual_fee_due_on: "2026-11-26", // due today
      autopay_kind: "none",
      signup_bonus_status: "not_applicable",
    });
    await backend.client.setCashAccountExtras({
      account_id: 3,
      apy_bps: 450,
      promo_text: "HYSA teaser APY",
      promo_ends_on: "2026-12-20", // active + expiring <= 30d
    });
    await backend.client.setCashAccountExtras({
      account_id: 4,
      apy_bps: 10,
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // --- Part A: Register (Account Kind chip + mask-safe Copy TSV) ---
    fireEvent.keyDown(window, { key: "3", altKey: true });
    await screen.findByRole("tablist", { name: "Filter register by account kind" });

    await user.click(screen.getByTestId("register-kind-filter-cash"));
    expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");
    expect(screen.getByTestId("balance-cell-3")).toBeInTheDocument();
    expect(screen.getByTestId("balance-cell-4")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-1")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const copyTsvBtn = screen.getByTestId("register-copy-tsv-btn");
    expect(copyTsvBtn).toBeEnabled();
    await user.click(copyTsvBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copiedTsv = writeText.mock.calls[0]?.[0] ?? "";
    expect(copiedTsv).toContain("qa-verify-hysa-top");
    expect(copiedTsv).toContain("qa-verify-checking-std");
    expect(copiedTsv).not.toContain("qa-verify-visa-high");
    expect(copiedTsv).toContain("'+cmd|' /C calc'!A0");

    // Mask-safe: enabling Privacy Mask disables Copy TSV
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    expect(screen.getByTestId("register-copy-tsv-btn")).toBeDisabled();
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    expect(screen.getByTestId("register-copy-tsv-btn")).toBeEnabled();

    // --- Part B: Needs review (Highest balance sort + Has login URL filter) ---
    await user.click(screen.getByRole("button", { name: /^Needs review/i }));
    await screen.findByTestId("review-sort-presets");

    const getReviewIds = () =>
      Array.from(document.querySelectorAll('[data-testid^="review-row-"]')).map((el) =>
        Number((el.getAttribute("data-testid") ?? "").replace("review-row-", "")),
      );

    await user.click(screen.getByTestId("review-sort-balance"));
    expect(screen.getByTestId("review-sort-balance")).toHaveAttribute("aria-pressed", "true");
    // $12,500 (3) > $4,000 (1) > $3,200 (4)
    expect(getReviewIds()).toEqual([3, 1, 4]);

    await user.click(screen.getByTestId("review-filter-has-login"));
    expect(screen.getByTestId("review-filter-has-login")).toHaveAttribute("aria-pressed", "true");
    // Account 4 has null login_url -> filtered out
    expect(getReviewIds()).toEqual([3, 1]);

    // --- Part C: Credit cards (Annual Fees KPI, Utilization & Network filters, Autopay & Close pills) ---
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Annual fees KPI chip: $95 + $250 = $345.00 across 2 cards, both due <= 30d
    const afKpi = screen.getByTestId("cards-kpi-annual-fees");
    expect(within(afKpi).getByTestId("cards-kpi-annual-fees-value")).toHaveTextContent("$345.00");
    expect(within(afKpi).getByTestId("cards-kpi-annual-fees-due")).toHaveTextContent("2 due <= 30d");

    // Autopay & Statement-Close pills
    expect(screen.getByTestId("card-autopay-badge-1")).toHaveTextContent("Autopay");
    expect(screen.getByTestId("card-autopay-badge-2")).toHaveTextContent("Manual pay");
    expect(screen.getByTestId("card-close-pill-1")).toHaveTextContent("Closes today");
    expect(screen.getByTestId("card-close-pill-2")).toHaveTextContent("Closes in 4d");

    // Utilization (>30%) & Network filters
    await user.click(screen.getByTestId("cards-quick-filter-high-util"));
    expect(screen.getByTestId("card-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("card-row-2")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("cards-network-filter-amex"));
    expect(screen.getByTestId("cards-filter-empty")).toBeInTheDocument();
    await user.click(screen.getByTestId("cards-filter-empty-clear"));
    expect(screen.getByTestId("card-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("card-row-2")).toBeInTheDocument();

    // --- Part D: Bank accounts (Kind & Yield filters + Estimated Annual Interest KPI + maskAmounts) ---
    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    // Estimated annual interest: $562.50 + $3.20 = $565.70 (~$47.14/mo)
    const interestKpi = screen.getByTestId("bank-kpi-est-interest");
    expect(within(interestKpi).getByTestId("bank-kpi-est-interest-value")).toHaveTextContent(
      "$565.70",
    );
    expect(within(interestKpi).getByTestId("bank-kpi-est-interest-monthly")).toHaveTextContent(
      "~$47.14/mo",
    );
    expect(screen.getByTestId("cash-est-interest-3")).toHaveTextContent("~$562.50/yr");

    // Kind = Savings + Yield = High-yield -> only account 3
    await user.click(screen.getByTestId("bank-kind-filter-savings"));
    await user.click(screen.getByTestId("bank-yield-filter-high-yield"));
    expect(screen.getByTestId("cash-row-3")).toBeInTheDocument();
    expect(screen.queryByTestId("cash-row-4")).not.toBeInTheDocument();
    expect(screen.getByTestId("bank-kpi-est-interest-value")).toHaveTextContent("$562.50");

    // Toggle maskAmounts ON -> Estimated Annual Interest KPI & per-account pill redact cleanly
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(screen.getByTestId("bank-kpi-est-interest-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("bank-kpi-est-interest-value")).toHaveTextContent("••••");
    expect(screen.getByTestId("bank-kpi-est-interest-value")).not.toHaveTextContent("$562.50");
    expect(screen.getByTestId("cash-est-interest-3")).toHaveClass("amount-masked");
    expect(screen.getByTestId("cash-est-interest-3")).not.toHaveTextContent("$562.50");
  });

  it("Journey 3: exercises Net Worth bucket bar/overlays/snapshot compare, Investments person+kind+multi-currency, Retirement tax mix, and Assets person/equity/collapsible form", async () => {
    const user = userEvent.setup();

    const properties: PropertyRowDto[] = [
      {
        id: 1,
        nickname: "qa-verify-primary-home",
        kind: "primary_home",
        value_minor: "60000000", // $600,000
        value_as_of: "2026-11-28",
        linked_loan_balance_minor: "30000000", // $300,000 -> 50% equity / 50% LTV
        equity_minor: "30000000",
        bucket: "real_estate",
        counts_toward_net_worth: true,
        business: false,
        owner_ids: [1, 2],
        owner_names: ["qa-verify-alice", "qa-verify-bob"],
        primary_owner_color: "#2D7FF9",
        is_joint: true,
        version: 1,
      },
      {
        id: 2,
        nickname: "qa-verify-bob-lot",
        kind: "land",
        value_minor: "20000000", // $200,000
        value_as_of: "2026-11-28",
        linked_loan_balance_minor: "0",
        equity_minor: "20000000",
        bucket: "real_estate",
        counts_toward_net_worth: true,
        business: false,
        owner_ids: [2],
        owner_names: ["qa-verify-bob"],
        primary_owner_color: "#00A878",
        is_joint: false,
        version: 1,
      },
    ];

    const vehicles: VehicleRowDto[] = [
      {
        id: 10,
        nickname: "qa-verify-alice-ev",
        has_vin: false,
        owner_person_id: 1,
        owner_name: "qa-verify-alice",
        owner_color: "#2D7FF9",
        value_minor: "3000000",
        value_as_of: "2026-11-28",
        bucket: "vehicle",
        counts_toward_net_worth: true,
        business: false,
        version: 1,
        linked_policy_ids: [],
        warranties: [],
      },
    ];

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: QA_PEOPLE,
      currencies: [
        { code: "USD", scale: 2 },
        { code: "THB", scale: 2 },
        { code: "QAUNIT", scale: 4 },
      ],
      quotes: [
        {
          id: 1,
          base_code: "THB",
          quote_currency: "USD",
          numerator: "1",
          denominator: "35",
          as_of: "2026-11-28",
        },
      ],
      snapshots: [
        makeSnapshot(10, "2026-01-01", "2000000", "6000000", "-1000000", "7000000"),
        makeSnapshot(11, "2026-06-01", "2500000", "7500000", "-500000", "9500000"),
      ],
      properties,
      vehicles,
      accounts: [
        // Cash
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "3000000",
          converted_balance_minor: "3000000",
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        // Investments (multi-currency + missing FX)
        makeQaRow({
          id: 2,
          name: "qa-verify-usd-brokerage",
          kind: "brokerage",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "750000", // $7,500
          converted_balance_minor: "750000",
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-thb-brokerage",
          kind: "brokerage",
          bucket: "invested",
          currency: "THB",
          currency_scale: 2,
          balance_minor: "8750000", // THB 87,500
          converted_balance_minor: "250000", // $2,500
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-crypto-wallet",
          kind: "crypto_wallet",
          bucket: "invested",
          currency: "QAUNIT",
          currency_scale: 4,
          balance_minor: "20000",
          converted_balance_minor: null,
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
        }),
        // Retirement (tax-deferred + tax-free)
        makeQaRow({
          id: 5,
          name: "qa-verify-401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "600000",
          converted_balance_minor: "600000",
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 6,
          name: "qa-verify-roth-ira",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "400000",
          converted_balance_minor: "400000",
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        // Liability for Net Worth debt ratio
        makeQaRow({
          id: 7,
          name: "qa-verify-card-debt",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          staleness: "fresh",
          last_checked: "2026-11-28",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // --- Part A: Net worth (NetWorthBucketBar, Assets & Liabilities overlays, SnapshotCompare swap) ---
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    await screen.findByTestId("nw-bucket-bar");
    expect(screen.getByTestId("nw-bucket-debt-ratio")).toBeInTheDocument();

    // Toggle Assets & Liabilities chart overlay pills
    const assetsToggle = screen.getByTestId("nw-series-toggle-assets");
    const liabToggle = screen.getByTestId("nw-series-toggle-liabilities");
    expect(assetsToggle).toHaveAttribute("aria-pressed", "false");
    expect(liabToggle).toHaveAttribute("aria-pressed", "false");

    await user.click(assetsToggle);
    expect(assetsToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-chart-assets-line")).toBeInTheDocument();

    await user.click(liabToggle);
    expect(liabToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-chart-liabilities-line")).toBeInTheDocument();

    // Open NetWorthSnapshotCompare & click Swap
    await user.click(screen.getByTestId("nw-compare-toggle-btn"));
    expect(screen.getByTestId("nw-compare-panel")).toBeInTheDocument();
    const fromSelect = screen.getByTestId("nw-compare-from-select") as HTMLSelectElement;
    const toSelect = screen.getByTestId("nw-compare-to-select") as HTMLSelectElement;
    expect(fromSelect.value).toBe("10");
    expect(toSelect.value).toBe("11");
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("+$25,000.00");

    await user.click(screen.getByTestId("nw-compare-swap-btn"));
    expect(fromSelect.value).toBe("11");
    expect(toSelect.value).toBe("10");
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("-$25,000.00");

    // --- Part B: Investments (Person + Kind filters + Multi-Currency exposure strip) ---
    await user.click(screen.getByRole("button", { name: /^Investments/i }));
    await screen.findByTestId("investments-screen");

    const invStrip = screen.getByTestId("inv-currency-strip");
    expect(within(invStrip).getByTestId("inv-currency-count")).toHaveTextContent("3 currencies");
    expect(within(invStrip).getByTestId("inv-currency-missing-fx-total")).toHaveTextContent(
      "Missing FX (1)",
    );

    const invPersonBar = screen.getByTestId("investments-person-filter");
    await user.click(within(invPersonBar).getByRole("button", { name: /qa-verify-bob/i }));
    expect(screen.queryByTestId("inv-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("inv-row-4")).toBeInTheDocument();

    await user.click(screen.getByTestId("inv-kind-filter-crypto_wallet"));
    expect(screen.queryByTestId("inv-row-3")).not.toBeInTheDocument();
    expect(screen.getByTestId("inv-row-4")).toBeInTheDocument();

    // --- Part C: Retirement (Tax-Treatment Mix bar + filter pills) ---
    await user.click(screen.getByRole("button", { name: /^Retirement/i }));
    await screen.findByTestId("retirement-screen");

    const mixBar = screen.getByTestId("ret-tax-mix-bar");
    expect(within(mixBar).getByTestId("ret-tax-mix-pct-tax_deferred")).toHaveTextContent("60.0%");
    expect(within(mixBar).getByTestId("ret-tax-mix-pct-tax_free")).toHaveTextContent("40.0%");

    await user.click(screen.getByTestId("ret-filter-pill-tax_free"));
    expect(screen.getByTestId("ret-row-6")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-row-5")).not.toBeInTheDocument();
    expect(screen.getByTestId("ret-kpi-total-value")).toHaveTextContent("$4,000.00");

    // --- Part D: Assets & property (PersonFilterBar + PropertyEquityBar + CollapsibleFormCard) ---
    await user.click(screen.getByRole("button", { name: /^Assets & property/i }));
    await screen.findByTestId("assets-person-filter");

    // PropertyEquityBar renders on property 1
    expect(screen.getByTestId("property-equity-bar-1")).toBeInTheDocument();

    // Filter by Alice -> joint property 1 visible, Bob-only property 2 hidden
    const assetsPersonBar = screen.getByTestId("assets-person-filter");
    await user.click(within(assetsPersonBar).getByRole("button", { name: /qa-verify-alice/i }));
    expect(screen.getByTestId("property-equity-bar-1")).toBeInTheDocument();
    expect(screen.queryByTestId("property-equity-bar-2")).not.toBeInTheDocument();

    // CollapsibleFormCard defaults collapsed when properties exist, expands on click, collapses on Escape
    const propPanel = screen.getByTestId("property-form-panel");
    const propToggle = within(propPanel).getByTestId("toggle-add-property-form");
    expect(propToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(propToggle);
    expect(propToggle).toHaveAttribute("aria-expanded", "true");
    expect(within(propPanel).getByLabelText("Nickname")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(propToggle).toHaveAttribute("aria-expanded", "false");
  });

  it("Journey 4: exercises Budget annualized & timeline, Contributions deadline & buckets, Tax stepper & jurisdictions, Reminders urgency & categories, Settings blades, and ShortcutsModal Ctrl+F filter", async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();

    const policies: PolicyRowDto[] = [
      {
        id: 1,
        policy_type: "auto",
        carrier_name: "qa-verify-insurer",
        has_policy_number: false,
        renewal_date: "2026-11-28", // +18d from 2026-11-10 -> this-month
        premium_amount_minor: "120000",
        premium_cadence: "annual",
        autopay: true,
        linked_vehicle_ids: [],
        cash_value_bucket: "other",
        cash_value_counts_toward_net_worth: false,
        no_autopay_warning: false,
        business: false,
        owner_ids: [1],
        owner_names: ["qa-verify-alice"],
        is_joint: false,
        version: 1,
        coverages: [],
        beneficiaries: [],
      },
    ];

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-10",
      people: QA_PEOPLE,
      subtypes: QA_SUBTYPES,
      policies,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-401k-alice",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "5000000",
          converted_balance_minor: "5000000",
          staleness: "fresh",
          last_checked: "2026-11-10",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-hsa-alice",
          kind: "retirement",
          subtype: "hsa",
          bucket: "retirement",
          balance_minor: "800000",
          converted_balance_minor: "800000",
          staleness: "fresh",
          last_checked: "2026-11-10",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-tax-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          annual_fee_minor: "9500",
          staleness: "fresh",
          last_checked: "2026-11-10",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
        }),
      ],
    });

    // Seed Card annual fee due in 5d (this-week reminder)
    await backend.client.setCardExtras({
      account_id: 3,
      annual_fee_due_on: "2026-11-15",
      signup_bonus_status: "not_applicable",
    });

    // Seed Budget income + bills across timeline windows (today = 2026-11-10)
    await backend.client.createIncomeLine({
      name: "qa-verify-salary",
      amount_minor: "600000",
      cadence: "monthly",
      person_id: 1,
    });
    const billWeek = await backend.client.createBudgetLine({
      name: "qa-verify-electric",
      category: "utilities",
      amount_minor: "12000",
      amount_kind: "fixed",
      cadence: "monthly",
      due_day: 14, // +4d -> week
      autopay: true,
    });
    const billTwoWeeks = await backend.client.createBudgetLine({
      name: "qa-verify-internet",
      category: "utilities",
      amount_minor: "7500",
      amount_kind: "fixed",
      cadence: "monthly",
      due_day: 20, // +10d -> two_weeks
      autopay: false,
    });

    // Seed Contributions limits & entries for 2026 (401k + HSA)
    await backend.client.upsertContributionLimit({
      person_id: 1,
      subtype_id: 101,
      tax_year: 2026,
      limit_amount_minor: "2450000",
    });
    await backend.client.upsertContributionLimit({
      person_id: 1,
      subtype_id: 103,
      tax_year: 2026,
      limit_amount_minor: "440000",
    });
    await backend.client.addContributionEntry({
      account_id: 1,
      tax_year: 2026,
      contributed_on: "2026-05-01",
      amount_minor: "1000000",
      source: "employee",
    });
    await backend.client.addContributionEntry({
      account_id: 2,
      tax_year: 2026,
      contributed_on: "2026-06-01",
      amount_minor: "200000",
      source: "employee",
    });

    // Seed Tax years 2025 & 2026 with Federal + State payments and an overdue tax installment
    const ty2025 = await backend.client.createTaxYear({
      year: 2025,
      label: "qa-verify-2025",
    });
    const pay2025 = await backend.client.addTaxPayment({
      tax_year_id: ty2025.id,
      paid_on: "2025-12-15",
      amount_minor: "150000",
      processor_fee_minor: "0",
      method_account_id: 3,
      processor_name: "IRS Direct Pay",
    });

    const ty2026 = await backend.client.createTaxYear({
      year: 2026,
      label: "qa-verify-2026",
    });
    const instFed = await backend.client.addTaxInstallment({
      tax_year_id: ty2026.id,
      period_label: "Federal Q1",
      due_date: "2026-11-05", // -5d -> overdue reminder
      amount_due_minor: "500000",
    });
    const instState = await backend.client.addTaxInstallment({
      tax_year_id: ty2026.id,
      period_label: "CA State Q1",
      due_date: "2026-12-15",
      amount_due_minor: "300000",
    });
    const payFed = await backend.client.addTaxPayment({
      tax_year_id: ty2026.id,
      installment_id: instFed.id,
      paid_on: "2026-04-10",
      amount_minor: "500000",
      processor_fee_minor: "9100",
      method_account_id: 3,
      processor_name: "PayUSATax",
    });
    const payState = await backend.client.addTaxPayment({
      tax_year_id: ty2026.id,
      installment_id: instState.id,
      paid_on: "2026-04-12",
      amount_minor: "300000",
      processor_fee_minor: "0",
      method_account_id: 3,
      processor_name: "FTB Web Pay",
    });

    // Seed deterministic audit log entries for Settings -> Audit Log Copy TSV
    const auditEntries: AuditLogEntryDto[] = [
      {
        id: 1,
        recorded_at: "2026-11-10T10:00:00Z",
        actor_token_id: "qa-verify-tok",
        mcp_session_id: "qa-secret-session-never-export",
        tool_name: "rekey_book",
        entity_table: "book_settings",
        record_id: "1",
        action: "rekey_book",
        summary: "=CMD() rotated passphrase",
      },
    ];
    vi.spyOn(backend.client, "listAuditLog").mockResolvedValue(auditEntries);

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // --- Part A: Budget (Annualized x12 toggle + Upcoming Bills timeline window) ---
    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    await screen.findByTestId("budget-period-toggle");

    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$6,000.00");
    await user.click(screen.getByTestId("budget-period-annualized"));
    expect(screen.getByTestId("budget-period-annualized")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("budget-kpi-income-value")).toHaveTextContent("$72,000.00");

    // Click Upcoming Bills "Next 8-14 days" timeline card -> filters to billTwoWeeks only
    const twoWeeksCard = screen.getByTestId("budget-bills-timeline-card-two_weeks");
    await user.click(twoWeeksCard);
    expect(twoWeeksCard).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId(`budget-line-row-${billTwoWeeks.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`budget-line-row-${billWeek.id}`)).not.toBeInTheDocument();

    // --- Part B: Contributions (filing-window countdown pill + bucket filters) ---
    await user.click(screen.getByRole("button", { name: /^Contributions/i }));
    const deadlinePill = await screen.findByTestId("contrib-deadline-pill");
    expect(deadlinePill).toHaveAttribute("data-deadline-status", "year-end-soon");
    expect(deadlinePill).toHaveTextContent(/Year-end in 51d/);

    const hsaBucketBtn = screen.getByTestId("contrib-bucket-filter-retirement:hsa");
    await user.click(hsaBucketBtn);
    expect(hsaBucketBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$2,000.00");

    // --- Part C: Tax payments (step tax year + click Jurisdiction breakdown chip) ---
    await user.click(screen.getByRole("button", { name: /^Tax payments/i }));
    await screen.findByTestId("tax-year-stepper");

    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    expect(screen.getByTestId(`tax-pay-row-${payFed.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`tax-pay-row-${payState.id}`)).toBeInTheDocument();

    // Step < Prev to 2025 and back to Current (2026)
    await user.click(screen.getByTestId("tax-year-prev"));
    expect(screen.getByTestId(`tax-pay-row-${pay2025.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`tax-pay-row-${payFed.id}`)).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tax-year-current"));
    expect(screen.getByTestId(`tax-pay-row-${payFed.id}`)).toBeInTheDocument();

    // Click Federal jurisdiction breakdown chip
    const jurStrip = screen.getByTestId("tax-jurisdiction-strip");
    await user.click(within(jurStrip).getByTestId("tax-jurisdiction-chip-federal"));
    expect(screen.getByTestId(`tax-pay-row-${payFed.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`tax-pay-row-${payState.id}`)).not.toBeInTheDocument();

    // --- Part D: Reminders (urgency group headers + category filter chips) ---
    await user.click(screen.getByRole("button", { name: /^Reminders/i }));
    await screen.findByTestId("ag-urgency-groups");

    expect(screen.getByTestId("ag-urgency-group-overdue")).toBeInTheDocument();
    expect(screen.getByTestId("ag-urgency-group-this-week")).toBeInTheDocument();
    expect(screen.getByTestId("ag-urgency-group-this-month")).toBeInTheDocument();

    const catBar = screen.getByTestId("ag-category-filter-bar");
    await user.click(within(catBar).getByTestId("ag-cat-filter-tax"));
    expect(screen.getByTestId("ag-urgency-group-overdue")).toBeInTheDocument();
    expect(screen.queryByTestId("ag-urgency-group-this-week")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ag-urgency-group-this-month")).not.toBeInTheDocument();

    // --- Part E: Settings blades (People, Reminders & Alerts, Ledger & Security, Audit Log) ---
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const settingsPage = await screen.findByTestId("settings-page");

    // 1. People blade usage badge
    await user.click(within(settingsPage).getByTestId("settings-blade-people"));
    const peoplePanel = await within(settingsPage).findByTestId("settings-panel-people");
    expect(within(peoplePanel).getByTestId("settings-person-usage-1")).toHaveTextContent(
      "3 open accounts",
    );

    // 2. Reminders & Alerts blade horizon preview
    await user.click(within(settingsPage).getByTestId("settings-blade-reminders"));
    const remPanel = await within(settingsPage).findByTestId("settings-panel-reminders");
    const previewCard = within(remPanel).getByTestId("settings-reminders-preview-card");
    const taxDaysInput = within(remPanel).getByTestId("settings-rem-tax-days");
    await user.clear(taxDaysInput);
    await user.type(taxDaysInput, "60");
    expect(
      within(previewCard).getByTestId("settings-reminders-preview-days-tax_installment_days"),
    ).toHaveTextContent("60d");

    // 3. Ledger & Security blade: Encryption overview + Hosted Diagnostics
    await user.click(within(settingsPage).getByTestId("settings-blade-ledger-security"));
    const secPanel = await within(settingsPage).findByTestId("settings-panel-ledger-security");
    const overviewCard = within(secPanel).getByTestId("settings-security-overview-card");
    expect(within(overviewCard).getByTestId("settings-security-badge-cipher")).toHaveTextContent(
      /Argon2id \+ AES-256-GCM/i,
    );

    const hostedCard = within(secPanel).getByTestId("hosted-diagnostics-card");
    const urlInput = within(hostedCard).getByTestId("hosted-url-validator-input");
    await user.type(urlInput, "http://ledger.example.com");
    expect(within(hostedCard).getByTestId("hosted-url-validation-pill")).toHaveAttribute(
      "data-validation-status",
      "insecure-http",
    );
    await user.clear(urlInput);
    await user.type(urlInput, "https://ledger.example.com:8443");
    expect(within(hostedCard).getByTestId("hosted-url-validation-pill")).toHaveAttribute(
      "data-validation-status",
      "valid-https",
    );

    // 4. Audit Log section (inside Ledger & Security): Copy TSV (formula-safe & strips mcp_session_id)
    await within(secPanel).findByTestId("audit-filter-bar");
    const auditCopyBtn = within(secPanel).getByTestId("audit-copy-tsv-btn");
    await user.click(auditCopyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const auditTsv = writeText.mock.calls[0]?.[0] ?? "";
    expect(auditTsv).toContain("'=CMD() rotated passphrase");
    expect(auditTsv).not.toContain("qa-secret-session-never-export");

    // Close Settings and open ShortcutsModal (?) -> filter by "Ctrl+F"
    await user.click(within(settingsPage).getByTestId("settings-back-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("settings-page")).not.toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    const shortcutsModal = await screen.findByTestId("shortcuts-modal");
    const filterInput = within(shortcutsModal).getByTestId("shortcuts-filter-input");
    fireEvent.change(filterInput, { target: { value: "Ctrl+F" } });

    expect(
      within(shortcutsModal).getByTestId("shortcuts-row-global-screen-filter"),
    ).toBeInTheDocument();
    expect(within(shortcutsModal).queryByTestId("shortcuts-section-register")).not.toBeInTheDocument();
    expect(within(shortcutsModal).queryByTestId("shortcuts-section-menus")).not.toBeInTheDocument();
  });
});
