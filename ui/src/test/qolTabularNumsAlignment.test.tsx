// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openGlobalPersonFilter } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { CreditCardsSpreadsheet } from "@/components/spreadsheet/CreditCardsSpreadsheet";
import { NetWorthSpreadsheet } from "@/components/spreadsheet/NetWorthSpreadsheet";
import { TaxPaymentsSpreadsheet } from "@/components/spreadsheet/TaxPaymentsSpreadsheet";
import { BudgetSpreadsheet } from "@/components/spreadsheet/BudgetSpreadsheet";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  BudgetLineDto,
  CardRowDto,
  NetWorthOverviewDto,
  TaxPaymentDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function getRulesForSelector(css: string, selectorToken: string): string[] {
  const matches: string[] = [];
  const ruleRegex = /([^{}@]+)\{([^{}]+)\}/g;
  for (const match of css.matchAll(ruleRegex)) {
    const selector = (match[1] ?? "").trim();
    const body = (match[2] ?? "").trim();
    const parts = selector.split(",").map((s) => s.trim());
    if (parts.some((p) => p === selectorToken)) {
      matches.push(body);
    }
  }
  return matches;
}

describe("Tabular numerals (mono-num) and numeric right-alignment audit", () => {
  it("enforces font-variant-numeric: tabular-nums across all numeric typography selectors in app.css", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));
    const selfSrc = readFileSync(__filename, "utf-8");
    expect(appCss).not.toContain("\u2014");
    expect(selfSrc).not.toContain("\u2014");

    const requiredTabularSelectors = [
      ".mono-num",
      ".spreadsheet-td--num",
      ".spreadsheet-th--num",
      ".kpi-card-value",
      ".kpi-tone-badge",
      ".nw-delta--up",
      ".nw-delta--down",
      ".nw-delta--flat",
      ".drawer-history-table td.mono-num",
      ".data-table td.num",
      ".data-table th.num",
      ".health-table-count",
      ".status-filter-count",
      ".person-chip-count",
      ".nav-count",
      ".nav-count-pill",
      ".grid-cell--numeric",
      ".grid-header-cell--numeric",
      ".mcp-toolset-count",
    ];

    for (const selector of requiredTabularSelectors) {
      const bodies = getRulesForSelector(appCss, selector);
      const combined = bodies.join("\n");
      expect(
        combined,
        `Expected font-variant-numeric: tabular-nums on selector "${selector}"`,
      ).toMatch(/font-variant-numeric:\s*tabular-nums\s*;/);
    }
  });

  it("enforces right-alignment, nowrap, and flex-end sort headers for numeric columns and tfoot summary rows", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));

    const thNumBody = getRulesForSelector(appCss, ".spreadsheet-th--num").join("\n");
    expect(thNumBody).toMatch(/text-align:\s*right\s*!important\s*;/);
    expect(thNumBody).toMatch(/white-space:\s*nowrap\s*;/);

    const tdNumBody = getRulesForSelector(appCss, ".spreadsheet-td--num").join("\n");
    expect(tdNumBody).toMatch(/text-align:\s*right\s*;/);
    expect(tdNumBody).toMatch(/white-space:\s*nowrap\s*;/);

    const tfootNumBody = getRulesForSelector(
      appCss,
      ".spreadsheet-table tfoot td.spreadsheet-td--num",
    ).join("\n");
    expect(tfootNumBody).toMatch(/text-align:\s*right\s*;/);
    expect(tfootNumBody).toMatch(/font-variant-numeric:\s*tabular-nums\s*;/);

    const sortBtnNumBody = getRulesForSelector(
      appCss,
      ".spreadsheet-th--num .spreadsheet-sort-btn",
    ).join("\n");
    expect(sortBtnNumBody).toMatch(/justify-content:\s*flex-end\s*;/);
    expect(sortBtnNumBody).toMatch(/text-align:\s*right\s*;/);

    const sortBtnModBody = getRulesForSelector(appCss, ".spreadsheet-sort-btn--num").join("\n");
    expect(sortBtnModBody).toMatch(/justify-content:\s*flex-end\s*;/);

    const dataTableThNum = getRulesForSelector(appCss, ".data-table th.num").join("\n");
    expect(dataTableThNum).toMatch(/text-align:\s*right\s*;/);
    expect(dataTableThNum).toMatch(/white-space:\s*nowrap\s*;/);

    const gridHeaderNum = getRulesForSelector(appCss, ".grid-header-cell--numeric").join("\n");
    expect(gridHeaderNum).toMatch(/justify-content:\s*flex-end\s*;/);
    expect(gridHeaderNum).toMatch(/text-align:\s*right\s*;/);
  });

  it("renders CreditCardsSpreadsheet numeric headers, cells, and totals with numeric alignment classes", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const cardRow: CardRowDto = {
      account: makeQaRow({
        id: 11,
        name: "qa-verify-sapphire",
        kind: "credit_card",
        bucket: "liability",
        balance_minor: "150000",
        converted_balance_minor: "150000",
        credit_limit_minor: "1000000",
        annual_fee_minor: "9500",
        due_day: 15,
        staleness: "fresh",
        last_checked: "2026-11-20",
      }),
      has_full_number: false,
      has_expiration: false,
      has_cvv: false,
      has_pin: false,
      autopay_kind: "statement_balance",
      autopay_day: 15,
      signup_bonus_status: "none",
      signup_bonus_urgent: false,
      prior_products: [],
      authorized_users: [],
      reward_rules: [],
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <CreditCardsSpreadsheet
              client={backend.client}
              rows={[cardRow]}
              signupBonuses={[]}
              today="2026-11-26"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const table = screen
      .getByTestId("credit-cards-spreadsheet")
      .querySelector('table[data-spreadsheet-table="credit-cards"]') as HTMLTableElement;
    expect(table).toBeTruthy();

    const headers = Array.from(table.querySelectorAll("thead th"));
    // Due (5), Limit (6), Balance (7), Util (8), AF (11): Expiration and CVV sit at 2 and 3
    // while Privacy Mode is off.
    for (const idx of [5, 6, 7, 8, 11]) {
      expect(headers[idx]).toHaveClass("spreadsheet-th--num");
      const sortBtn = headers[idx]?.querySelector("button.spreadsheet-sort-btn");
      expect(sortBtn).toHaveClass("spreadsheet-sort-btn--num");
    }

    const row = within(table).getByTestId("cc-sheet-row-11");
    const cells = Array.from(row.querySelectorAll("td"));
    for (const idx of [5, 6, 7, 8, 11]) {
      expect(cells[idx]).toHaveClass("spreadsheet-td--num");
    }

    const totalsRow = within(table).getByTestId("cc-sheet-totals");
    const totalNumCells = totalsRow.querySelectorAll("td.spreadsheet-td--num");
    expect(totalNumCells.length).toBe(4);
  });

  it("renders NetWorthSpreadsheet live and snapshot tables with numeric alignment classes", () => {
    const overview: NetWorthOverviewDto = {
      default_include_entities: true,
      live: {
        as_of: "2026-11-26",
        include_entities: true,
        person_id: null,
        total_minor: "25000000",
        buckets: [
          { bucket: "cash", total_minor: "5000000" },
          { bucket: "invested", total_minor: "15000000" },
          { bucket: "retirement", total_minor: "7000000" },
          { bucket: "real_estate", total_minor: "0" },
          { bucket: "other_asset", total_minor: "0" },
          { bucket: "liability", total_minor: "-2000000" },
        ],
        gaps: [],
      },
      snapshots: [
        {
          id: 1,
          as_of: "2026-10-01",
          origin: "computed",
          revised: false,
          include_entities: true,
          unallocated_minor: "0",
          buckets: [{ bucket: "cash", total_minor: "20000000" }],
          total_minor: "20000000",
          gaps: [],
        },
        {
          id: 2,
          as_of: "2026-11-01",
          origin: "computed",
          revised: false,
          include_entities: true,
          unallocated_minor: "0",
          buckets: [{ bucket: "cash", total_minor: "25000000" }],
          total_minor: "25000000",
          gaps: [],
        },
      ],
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <NetWorthSpreadsheet
              overview={overview}
              activePerson={null}
              effectiveIncludeEntities={true}
              reportingCurrency="USD"
              reportingScale={2}
              busy={false}
              onRevise={vi.fn()}
              onDelete={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const liveTable = screen.getByTestId("nw-sheet-live-table");
    expect(liveTable.querySelectorAll("thead th.spreadsheet-th--num").length).toBe(7);
    expect(liveTable.querySelectorAll("tbody td.spreadsheet-td--num").length).toBe(7);

    const snapTable = screen
      .getByTestId("net-worth-spreadsheet")
      .querySelector('table[data-spreadsheet-table="net-worth"]') as HTMLTableElement;
    expect(snapTable).toBeTruthy();

    const numHeaders = Array.from(snapTable.querySelectorAll("thead th.spreadsheet-th--num"));
    expect(numHeaders.length).toBe(9);
    for (const th of numHeaders) {
      expect(th.querySelector("button.spreadsheet-sort-btn")).toHaveClass(
        "spreadsheet-sort-btn--num",
      );
    }

    const row2 = within(snapTable).getByTestId("nw-snapshot-row-2");
    expect(row2.querySelectorAll("td.spreadsheet-td--num").length).toBe(9);
    expect(within(row2).getByTestId("nw-sheet-delta-2")).toHaveClass(
      "spreadsheet-td--num",
      "mono-num",
      "nw-delta--up",
    );
  });

  it("renders TaxPaymentsSpreadsheet and BudgetSpreadsheet numeric columns and totals right-aligned", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const taxRow: TaxPaymentDto = {
      id: 1,
      tax_year_id: 2026,
      installment_id: null,
      installment_label: "Q1 Estimated",
      paid_on: "2026-04-15",
      amount_minor: "500000",
      processor_fee_minor: "9350",
      net_minor: "500000",
      total_charged_minor: "509350",
      method_account_name: "qa-verify-card",
      processor_name: "Pay1040",
      has_confirmation_number: false,
      has_eft_number: false,
      notes: null,
      version: 1,
    };

    const budgetLine: BudgetLineDto = {
      id: 2,
      name: "qa-verify-fiber",
      category: "Utilities",
      amount_minor: "7999",
      amount_kind: "fixed",
      cadence: "monthly",
      monthly_share_minor: "7999",
      effective_monthly_minor: "7999",
      due_day: 12,
      autopay: true,
      included: true,
      prepaid_skips_this_month: false,
      linked_policy_ids: [],
      source_differs: false,
      notes: null,
      version: 1,
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <TaxPaymentsSpreadsheet
              client={backend.client}
              rows={[taxRow]}
              reportingCurrency="USD"
              reportingScale={2}
              onLockedError={vi.fn()}
            />
            <BudgetSpreadsheet
              client={backend.client}
              lines={[budgetLine]}
              services={[]}
              today="2026-11-26"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const taxTable = screen
      .getByTestId("tax-payments-spreadsheet")
      .querySelector('table[data-spreadsheet-table="tax-payments"]') as HTMLTableElement;
    expect(taxTable.querySelectorAll("thead th.spreadsheet-th--num").length).toBe(3);
    expect(
      within(taxTable).getByTestId("tax-pay-sheet-row-1").querySelectorAll("td.spreadsheet-td--num")
        .length,
    ).toBe(3);
    expect(
      within(taxTable)
        .getByTestId("tax-pay-sheet-totals")
        .querySelectorAll("td.spreadsheet-td--num").length,
    ).toBe(3);

    const budgetTable = screen
      .getByTestId("budget-spreadsheet")
      .querySelector('table[data-spreadsheet-table="budget"]') as HTMLTableElement;
    expect(budgetTable.querySelectorAll("thead th.spreadsheet-th--num").length).toBe(2);
    const included = within(budgetTable).getByRole("checkbox", { name: /Included/ });
    expect(included).toBeChecked();
    expect(included).toHaveClass("spreadsheet-confirm-btn", "spreadsheet-confirm-btn--done");
    expect(
      within(budgetTable)
        .getByTestId("bgt-sheet-bill-2")
        .querySelectorAll("td.spreadsheet-td--num").length,
    ).toBe(2);
    expect(
      within(budgetTable)
        .getByTestId("bgt-sheet-totals")
        .querySelectorAll("td.spreadsheet-td--num").length,
    ).toBe(2);
  });

  it("right-aligns numeric column headers in RegisterGrid", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "123456",
          converted_balance_minor: "123456",
          staleness: "fresh",
        }),
      ],
    });

    const user = userEvent.setup();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    const grid = await screen.findByRole("grid");
    const numericHeaders = grid.querySelectorAll(
      '[role="columnheader"].grid-header-cell--numeric',
    );
    expect(numericHeaders.length).toBeGreaterThanOrEqual(1);
    const headerLabels = Array.from(numericHeaders).map((el) => el.textContent ?? "");
    expect(headerLabels.some((label) => /Balance/i.test(label))).toBe(true);
    const personOptions = await openGlobalPersonFilter(user);
    expect(within(personOptions).getByTestId("person-chip-count-all")).toHaveClass("mono-num");

  });
});
