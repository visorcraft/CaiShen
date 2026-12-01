// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { PersonFilterBar } from "@/components/PersonFilterBar";
import { CollapsibleHeaderSection, ScreenHeader, withScreenChrome } from "@/components/ScreenHeader";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { PersonDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const HEADER_KEY = "caishen.headerCollapsed";
const SIDEBAR_KEY = "caishen.sidebarCollapsed";
const headerButton = () => screen.getByTestId("screen-header-collapse-btn");
const press = (key: string, mac = false) => {
  fireEvent.keyDown(window, { key, ctrlKey: !mac, metaKey: mac, shiftKey: true });
};

afterEach(() => {
  localStorage.removeItem(HEADER_KEY);
  localStorage.removeItem(SIDEBAR_KEY);
});

describe("Ribbon collapse", () => {
  it("shares local collapse state between a standalone screen header and its sections", () => {
    const Standalone = withScreenChrome(function Standalone() {
      return (
        <>
          <ScreenHeader title="QA Register" subtitle="QA subtitle" collapsible compactSummary="QA summary" />
          <CollapsibleHeaderSection>QA filters</CollapsibleHeaderSection>
        </>
      );
    });
    render(<I18nProvider initialLocale="en"><Standalone /></I18nProvider>);

    expect(headerButton()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("QA filters")).toBeVisible();
    fireEvent.click(headerButton());
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("QA subtitle")).toBeNull();
    expect(screen.queryByText("QA filters")).toBeNull();
    expect(screen.getByText("QA summary")).toBeVisible();
    fireEvent.click(headerButton());
    expect(screen.getByText("QA filters")).toBeVisible();
    expect(screen.queryByText("QA summary")).toBeNull();
  });

  it("persists manual collapse across screens and remounts and masks the compact card total", async () => {
    const backend = createMockBackend({
      unlocked: true,
      settings: { default_start_screen: "register", mask_amounts: true },
      accounts: [
        makeQaRow({
          id: 1, name: "qa-verify-card", kind: "credit_card", bucket: "credit_card",
          balance_minor: "12345", converted_balance_minor: "12345",
        }),
      ],
    });
    const app = render(<App client={backend.client} />);
    await screen.findByTestId("register-grid");

    press("H", true);
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("register-kind-filter-all")).toBeNull();
    expect(screen.getByTestId("register-quick-search")).toBeVisible();
    expect(screen.getByRole("button", { name: /Table tools/ })).toBeVisible();
    expect(localStorage.getItem(HEADER_KEY)).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("cards-kpi-strip")).toBeNull();
    expect(screen.queryByTestId("cards-status-filter")).toBeNull();
    const summary = screen.getByText("Total debt", { exact: false });
    const total = summary.querySelector(".amount-masked") as HTMLElement;
    expect(total).toHaveAttribute("data-mask-dots", "true");
    expect(total).toHaveTextContent("••••");
    fireEvent.mouseEnter(total);
    expect(total).toHaveTextContent("$123.45");

    app.unmount();
    render(<App client={backend.client} />);
    await screen.findByTestId("register-grid");
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(headerButton());
    expect(screen.getByTestId("register-kind-filter-all")).toBeVisible();
  });

  it("keeps each Phase B spreadsheet mounted and restores its filters and summaries", async () => {
    const today = "2026-11-26";
    const backend = createMockBackend({
      unlocked: true,
      today,
      settings: { view_mode: "spreadsheet", mask_amounts: true },
      accounts: [makeQaRow({
        id: 1, name: "qa-verify-retirement", kind: "retirement", bucket: "retirement",
        subtype: "traditional_ira", owner_ids: [1],
      })],
    });
    const { client } = backend;
    const property = await client.createProperty({
      nickname: "qa-verify-property", kind: "primary_residence", primary_owner_id: 1,
    });
    await client.savePropertyValue({
      property_id: property.id, expected_version: property.version, amount_minor: "12345", as_of: today,
    });
    await client.createPolicy({
      policy_type: "auto", carrier_name: "qa-verify-carrier", primary_owner_id: 1,
      premium_amount_minor: "1000", premium_cadence: "monthly",
    });
    await client.createBudgetLine({
      name: "qa-verify-bill", category: "utilities", amount_minor: "1000",
      amount_kind: "fixed", cadence: "monthly", due_day: 27,
    });
    await client.upsertContributionLimit({
      person_id: 1, subtype_id: 1, tax_year: 2026, limit_amount_minor: "30000",
    });
    await client.addContributionEntry({
      account_id: 1, tax_year: 2026, contributed_on: today, amount_minor: "10000", source: "employee",
    });
    const taxYear = await client.createTaxYear({
      year: 2026, label: "qa-verify-tax-year", seed_us_quarterly: false,
    });
    await client.addTaxInstallment({
      tax_year_id: taxYear.id, period_label: "qa-verify-installment",
      due_date: "2026-11-24", amount_due_minor: "25000",
    });
    await client.addTaxPayment({ tax_year_id: taxYear.id, paid_on: today, amount_minor: "5000" });
    const program = await client.createLoyaltyProgram({
      name: "qa-verify-loyalty", kind: "airline", unit: "miles", primary_owner_id: 1,
    });
    await client.saveLoyaltyBalance({
      program_id: program.id, expected_version: program.version, balance: "1234", as_of: today,
    });
    await client.createIdentityDocument({ person_id: 1, doc_type: "passport" });

    render(<App client={client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const sidebar = within(screen.getByTestId("main-sidebar"));

    const cases = [
      {
        nav: /^Assets & property/, content: "assets-property-spreadsheet-wrap",
        hidden: ["assets-kpi-strip", "properties-status-filter"],
        summary: ["Properties", "1 row"], masked: ["$123.45"],
        personFilter: "assets-person-filter",
      },
      {
        nav: /^Insurance/, content: "insurance-spreadsheet-wrap",
        hidden: ["ins-kpi-strip", "policies-status-filter", "ins-filters-bar"],
        summary: ["Active", "1 row"], masked: ["$120.00"],
        personFilter: "ins-person-filter",
      },
      {
        nav: /^Budget/, content: "budget-spreadsheet-wrap",
        hidden: [
          "budget-month-stepper", "budget-kpi-strip", "budget-headlines", "budget-category-breakdown",
          "budget-bills-filter-bar", "budget-bills-timeline-strip",
        ],
        summary: ["November 2026", "Annualized (x12)", "Bills", "1 row"], masked: ["-$120.00"],
        beforeCollapse: () => fireEvent.click(screen.getByTestId("budget-period-annualized")),
        afterExpand: () => expect(screen.getByTestId("budget-period-annualized")).toHaveAttribute("aria-pressed", "true"),
      },
      {
        nav: /^Contributions/, content: "contributions-rooms-spreadsheet",
        hidden: ["contrib-year-stepper", "contrib-kpi-strip"],
        summary: ["2026", "1 row"], masked: ["$100.00", "$200.00"],
        personFilter: "contrib-person-filter",
      },
      {
        nav: /^Tax payments/, content: "tax-payments-spreadsheet-wrap",
        hidden: ["tax-year-stepper", "tax-year-selector", "tax-create-year-form", "tax-year-summary"],
        summary: [/2026.*qa-verify-tax-year/, "1 row"], masked: ["$50.00", "$250.00"],
        beforeCollapse: () => fireEvent.click(screen.getByRole("tab", { name: /^Payments/ })),
      },
      {
        nav: /^Loyalty programs/, content: "loyalty-spreadsheet-wrap",
        hidden: ["loy-kpi-strip", "loy-filters-bar", "loy-nw-note"],
        summary: ["Airline", "1 row"], masked: ["1,234"],
        personFilter: "loy-person-filter",
        beforeCollapse: () => fireEvent.click(screen.getByTestId("loy-category-pill-airline")),
      },
      {
        nav: /^Identity & credit scores/, content: "identity-docs-spreadsheet",
        hidden: ["id-filters-bar", "id-doc-expiry-filter-bar"], summary: ["Identity documents", "1 row"],
        personFilter: "id-person-filter",
      },
      {
        nav: /^Reminders/, content: "agenda-sheet-toolbar",
        hidden: ["ag-summary-bar", "ag-kind-filter", "ag-horizon-filter"],
        summary: [/^As of/, "1 items", "1 overdue", "Tax"],
        beforeCollapse: () => fireEvent.click(screen.getByTestId("ag-cat-filter-tax")),
      },
    ];

    for (const { nav, content, hidden, summary, masked, personFilter, beforeCollapse, afterExpand } of cases) {
      fireEvent.click(sidebar.getByRole("button", { name: nav }));
      await screen.findByTestId(hidden[0]!);
      if (personFilter) {
        expect(screen.queryByTestId(personFilter)).toBeNull();
        fireEvent.click(screen.getByTestId("global-person-filter-trigger"));
        fireEvent.click(screen.getByTestId("global-person-option-1"));
        expect(screen.getByTestId("global-person-filter-trigger")).toHaveTextContent("qa-verify-adult-1");
      }
      beforeCollapse?.();
      const sheet = await screen.findByTestId(content);
      for (const id of hidden) expect(screen.getByTestId(id)).toBeVisible();

      fireEvent.click(headerButton());
      expect(headerButton()).toHaveAttribute("aria-expanded", "false");
      for (const id of hidden) expect(screen.queryByTestId(id)).toBeNull();
      expect(screen.getByTestId(content)).toBe(sheet);
      const compact = headerButton().closest(".screen-header")!.querySelector<HTMLElement>(".screen-header-summary")!;
      for (const label of summary) expect(within(compact).getByText(label)).toBeVisible();
      if (personFilter) expect(within(compact).getByText("qa-verify-adult-1")).toBeVisible();
      const values = compact.querySelectorAll(".amount-masked");
      expect(values).toHaveLength(masked?.length ?? 0);
      masked?.forEach((value, index) => {
        const el = values[index] as HTMLElement;
        expect(el).toHaveTextContent("••••");
        fireEvent.mouseEnter(el);
        expect(el).toHaveTextContent(value);
      });

      fireEvent.click(headerButton());
      expect(headerButton()).toHaveAttribute("aria-expanded", "true");
      expect(compact).not.toBeInTheDocument();
      for (const id of hidden) expect(screen.getByTestId(id)).toBeVisible();
      afterExpand?.();
      if (personFilter) {
        fireEvent.click(screen.getByTestId("global-person-filter-clear"));
      }
    }
  });

  it("still collapses and expands the nine Phase A screens in Boxes mode", async () => {
    const backend = createMockBackend({ unlocked: true });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const sidebar = within(screen.getByTestId("main-sidebar"));

    for (const label of [
      "Needs review", "Net worth", "Register", "Credit cards", "Bank accounts",
      "Investments", "Retirement", "Education", "Benefits",
    ]) {
      fireEvent.click(sidebar.getByRole("button", { name: new RegExp(`^${label}`) }));
      const button = await screen.findByTestId("screen-header-collapse-btn");
      expect(button).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-expanded", "true");
    }
  });

  it("restores the previous sidebar and header states after focus mode and disables shortcuts while locked", async () => {
    localStorage.setItem(SIDEBAR_KEY, "true");
    const backend = createMockBackend({ unlocked: true });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const sidebar = screen.getByTestId("main-sidebar");

    press("Z");
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    press("Z", true);
    expect(headerButton()).toHaveAttribute("aria-expanded", "true");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");

    fireEvent.click(screen.getByTestId("sidebar-collapse-btn"));
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    fireEvent.change(within(palette).getByTestId("command-palette-input"), {
      target: { value: "toggle full-sheet focus mode" },
    });
    fireEvent.click(within(palette).getByText("Enter full-sheet focus mode"));
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    press("Z");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");

    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    const headerPalette = await screen.findByTestId("command-palette");
    fireEvent.change(within(headerPalette).getByTestId("command-palette-input"), {
      target: { value: "toggle page header" },
    });
    fireEvent.click(within(headerPalette).getByText("Collapse header"));
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");

    fireEvent.keyDown(window, { key: "?" });
    const shortcuts = within(await screen.findByTestId("shortcuts-modal"));
    expect(shortcuts.getByText("Toggle page header & summary")).toBeVisible();
    expect(shortcuts.getByText("Toggle full-sheet focus mode")).toBeVisible();
    fireEvent.click(shortcuts.getByRole("button", { name: "Close" }));

    press("L");
    await screen.findByTestId("lock-privacy-curtain");
    press("H");
    press("Z");
    expect(localStorage.getItem(HEADER_KEY)).toBe("true");
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe("false");
  });

  it("persists the Workflow preference and gives Spreadsheet mode a session-only override", async () => {
    const backend = createMockBackend({ unlocked: true, settings: { view_mode: "spreadsheet" } });
    const app = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    expect(headerButton()).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    fireEvent.click(await screen.findByTestId("settings-blade-workflow"));
    const checkbox = screen.getByTestId("settings-auto-collapse-header");
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect((await backend.client.getDeviceSettings()).auto_collapse_header_in_spreadsheet).toBe(true);
    fireEvent.click(screen.getByTestId("settings-back-btn"));

    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(headerButton());
    expect(headerButton()).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem(HEADER_KEY)).toBeNull();

    app.unmount();
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Boxes" }));
    expect(headerButton()).toHaveAttribute("aria-expanded", "true");
  });

  it("exits focus mode from the topbar button, page menu, and bare Escape only", async () => {
    const backend = createMockBackend({ unlocked: true });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    const sidebar = screen.getByTestId("main-sidebar");

    expect(screen.queryByTestId("topbar-exit-focus-btn")).not.toBeInTheDocument();
    expect(headerButton()).toHaveAttribute("aria-expanded", "true");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");

    fireEvent.contextMenu(headerButton());
    const closedMenu = await screen.findByTestId("context-menu");
    expect(within(closedMenu).getByTestId("ctx-item-page-toggle-header")).toHaveTextContent(
      "Collapse header",
    );
    expect(within(closedMenu).getByTestId("ctx-item-page-toggle-header")).toHaveTextContent(
      "Ctrl+Shift+H",
    );
    expect(within(closedMenu).getByTestId("ctx-item-page-toggle-full-sheet-focus")).toHaveTextContent(
      "Enter full-sheet focus mode",
    );
    fireEvent.click(within(closedMenu).getByTestId("ctx-item-page-toggle-full-sheet-focus"));

    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "true");
    expect(screen.getByTestId("live-announcer")).toHaveTextContent("Full-sheet focus mode on");
    expect(screen.queryByTestId("toast-card")).not.toBeInTheDocument();

    const exitBtn = screen.getByTestId("topbar-exit-focus-btn");
    expect(exitBtn).toHaveTextContent("Exit focus");
    expect(exitBtn).toHaveAttribute(
      "aria-label",
      "Exit full-sheet focus mode (Esc / Ctrl+Shift+Z)",
    );

    const searchInput = document.querySelector<HTMLInputElement>("header.topbar input");
    expect(searchInput).not.toBeNull();
    searchInput!.focus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("topbar-exit-focus-btn")).toBeInTheDocument();
    searchInput!.blur();

    fireEvent.contextMenu(headerButton());
    const openMenu = await screen.findByTestId("context-menu");
    expect(within(openMenu).getByTestId("ctx-item-page-toggle-header")).toHaveTextContent(
      "Expand header",
    );
    expect(within(openMenu).getByTestId("ctx-item-page-toggle-full-sheet-focus")).toHaveTextContent(
      "Exit full-sheet focus mode",
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");

    fireEvent.keyDown(window, { key: "?" });
    expect(await screen.findByTestId("shortcuts-modal")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("shortcuts-modal")).toBeInTheDocument();
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(within(screen.getByTestId("shortcuts-modal")).getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getAllByRole("button", { name: "Details" })[0]!);
    expect(await screen.findByTestId("row-detail-drawer")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("row-detail-drawer")).toBeInTheDocument();
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(within(screen.getByTestId("row-detail-drawer")).getByRole("button", { name: "Close details" }));
    expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");

    const editor = document.createElement("input");
    editor.setAttribute("data-editing-cell", "true");
    document.body.appendChild(editor);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    editor.remove();

    const popover = document.createElement("div");
    popover.setAttribute("data-testid", "register-column-popover");
    document.body.appendChild(popover);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(headerButton()).toHaveAttribute("aria-expanded", "false");
    popover.remove();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(headerButton()).toHaveAttribute("aria-expanded", "true");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");
    expect(screen.queryByTestId("topbar-exit-focus-btn")).not.toBeInTheDocument();
    expect(screen.getByTestId("live-announcer")).toHaveTextContent("Full-sheet focus mode off");
    expect(screen.queryByTestId("toast-card")).not.toBeInTheDocument();

    press("Z");
    expect(screen.getByTestId("topbar-exit-focus-btn")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("topbar-exit-focus-btn"));
    expect(headerButton()).toHaveAttribute("aria-expanded", "true");
    expect(sidebar).toHaveAttribute("data-sidebar-collapsed", "false");
    expect(screen.queryByTestId("toast-card")).not.toBeInTheDocument();

    press("Z");
    press("L");
    await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByTestId("topbar-exit-focus-btn")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    press("Z");
    expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Needs review" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Enter password to unlock" }));
    expect(await screen.findByTestId("unlock-screen")).toBeInTheDocument();
    expect(screen.queryByTestId("lock-privacy-curtain")).not.toBeInTheDocument();
    expect(screen.queryByTestId("topbar-exit-focus-btn")).not.toBeInTheDocument();
  });
});

describe("Compact person filters", () => {
  const people: PersonDto[] = Array.from({ length: 6 }, (_, index) => ({
    id: index + 1,
    legal_name: `qa-verify-person-${index + 1}`,
    preferred_name: `qa-verify-person-${index + 1}`,
    kind: "adult",
    color: "#2D7FF9",
    relationship: null,
    archived: false,
  }));

  it("keeps the selected empty person and preserves small or uncounted households", () => {
    const onSelectPerson = vi.fn();
    const renderFilter = (members: PersonDto[], counts?: Record<number, number>) => (
      <I18nProvider initialLocale="en">
        <PersonFilterBar
          people={members}
          selectedPersonId={2}
          allLabel="Everyone"
          ariaLabel="People"
          onSelectPerson={onSelectPerson}
          countsByPersonId={counts}
        />
      </I18nProvider>
    );

    const view = render(renderFilter(people, { 1: 4 }));
    const toggle = screen.getByTestId("person-filter-toggle-empty");
    expect(toggle).toHaveTextContent("+4 empty");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Everyone")).toBeVisible();
    expect(screen.getByText("qa-verify-person-1")).toBeVisible();
    expect(screen.getByText("qa-verify-person-2").closest("button")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("qa-verify-person-3")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveTextContent("Hide empty");
    fireEvent.click(screen.getByText("qa-verify-person-3"));
    expect(onSelectPerson).toHaveBeenCalledWith(3);
    fireEvent.click(toggle);
    expect(screen.queryByText("qa-verify-person-3")).toBeNull();

    view.rerender(renderFilter(people.slice(0, 5), { 1: 4 }));
    expect(screen.queryByTestId("person-filter-toggle-empty")).toBeNull();
    expect(screen.getByText("qa-verify-person-5")).toBeVisible();
    view.rerender(renderFilter(people));
    expect(screen.queryByTestId("person-filter-toggle-empty")).toBeNull();
    expect(screen.getByText("qa-verify-person-6")).toBeVisible();
  });
});
