// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const EN_FTL_PATH = path.join(REPO_ROOT, "locales", "en", "caishen.ftl");
const TH_FTL_PATH = path.join(REPO_ROOT, "locales", "th", "caishen.ftl");
const KEYS_TS_PATH = path.join(REPO_ROOT, "ui", "src", "i18n", "keys.ts");

interface FtlMessageEntry {
  line: number;
  key: string;
  value: string;
}

function parseSimpleFtlMessages(source: string): FtlMessageEntry[] {
  const entries: FtlMessageEntry[] = [];
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let current: FtlMessageEntry | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith("#") || line.trim().length === 0) {
      if (current) {
        entries.push(current);
        current = null;
      }
      continue;
    }
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (match) {
      if (current) {
        entries.push(current);
      }
      current = {
        line: i + 1,
        key: match[1]!,
        value: match[2]!,
      };
    } else if (current) {
      current.value += `\n${line}`;
    }
  }
  if (current) {
    entries.push(current);
  }
  return entries;
}

// Intentional purely numeric, acronym, or placeholder-only Wave 1-10 keys in TH.
const ALLOWED_NON_THAI_WAVE_KEYS = new Set<string>([
  "balance-expression-preview", // "= { $value }"
  "nw-tf-ytd", // "YTD"
  "assets-kpi-ltv-pill", // "LTV { $pct }"
  "loan-apr-pill", // "APR { $rate }"
  "loan-payment-cadence", // "{ $amount } { $cadence }"
  "tax-quarter-label", // "Q{ $quarter }"
  "loy-cpp-value", // "{ $cpp } cpp"
]);

function ThaiWaveSmokeHarness() {
  const { locale, t } = useI18n();
  return createElement(
    "div",
    { "data-testid": "th-smoke-root", "data-locale": locale },
    createElement("span", { "data-testid": "th-palette" }, t("palette-title")),
    createElement("span", { "data-testid": "th-shortcuts" }, t("shortcuts-title")),
    createElement("span", { "data-testid": "th-toast-copied" }, t("toast-copied")),
    createElement(
      "span",
      { "data-testid": "th-cards-due" },
      t("card-due-in-days", { days: 5 }),
    ),
    createElement(
      "span",
      { "data-testid": "th-bank-promo" },
      t("bank-promo-ends-in-days", { days: 12 }),
    ),
    createElement(
      "span",
      { "data-testid": "th-nw-from-peak" },
      t("nw-kpi-from-peak", { delta: "-$500.00" }),
    ),
    createElement("span", { "data-testid": "th-assets-equity" }, t("assets-kpi-equity")),
    createElement(
      "span",
      { "data-testid": "th-loan-payoff" },
      t("loan-payoff-pct", { pct: 42.5 }),
    ),
    createElement("span", { "data-testid": "th-budget-kpi" }, t("budget-kpi-net-cashflow")),
    createElement(
      "span",
      { "data-testid": "th-contrib-fill" },
      t("contrib-fill-remaining", { amount: "$1,500.00" }),
    ),
    createElement(
      "span",
      { "data-testid": "th-tax-quarter" },
      t("tax-quarter-filter-active", { quarter: 2, shown: 3, total: 8 }),
    ),
    createElement("span", { "data-testid": "th-edu-gpa" }, t("edu-kpi-gpa")),
    createElement(
      "span",
      { "data-testid": "th-ins-overdue" },
      t("ins-kpi-overdue-count", { count: 2 }),
    ),
    createElement(
      "span",
      { "data-testid": "th-loy-sold" },
      t("loy-sold-count", { count: 4 }),
    ),
    createElement(
      "span",
      { "data-testid": "th-ag-urgent" },
      t("ag-urgent-overdue", { count: 3 }),
    ),
    createElement(
      "span",
      { "data-testid": "th-backup-toast" },
      t("backup-guide-toast-csv-ok", { register: "Accounts", rows: 19 }),
    ),
    createElement("span", { "data-testid": "th-mcp-copied" }, t("settings-mcp-copied")),
    createElement("span", { "data-testid": "th-loading" }, t("loading-screen")),
    createElement("span", { "data-testid": "th-hide-zero" }, t("hide-zero-balances-chip")),
  );
}

describe("QoL localization quality, brand hygiene & Thai coverage", () => {
  it("keeps EN, TH, and keys.ts free of U+2014 em-dashes, spaced brand name, and user-visible 'Agenda'", () => {
    const spacedBrandRe = new RegExp(`Cai\\s+Shen`);
    const files: Array<{ name: string; content: string; isFtl: boolean }> = [
      { name: "locales/en/caishen.ftl", content: readFileSync(EN_FTL_PATH, "utf8"), isFtl: true },
      { name: "locales/th/caishen.ftl", content: readFileSync(TH_FTL_PATH, "utf8"), isFtl: true },
      { name: "ui/src/i18n/keys.ts", content: readFileSync(KEYS_TS_PATH, "utf8"), isFtl: false },
    ];

    for (const file of files) {
      expect(file.content.includes("\u2014"), `${file.name} must not contain U+2014`).toBe(false);
      expect(
        spacedBrandRe.test(file.content),
        `${file.name} must not contain a space in the CaiShen brand name`,
      ).toBe(false);

      if (file.isFtl) {
        const entries = parseSimpleFtlMessages(file.content);
        const agendaLeaks = entries.filter((entry) => /\bagenda\b/i.test(entry.value));
        expect(
          agendaLeaks,
          `${file.name} must use 'Reminders' / Thai equivalent instead of user-visible 'Agenda'`,
        ).toEqual([]);
      }
    }
  });

  it("ensures every Wave 1-10 message in locales/th/caishen.ftl contains Thai script (except approved symbols/acronyms)", () => {
    const thSource = readFileSync(TH_FTL_PATH, "utf8");
    const entries = parseSimpleFtlMessages(thSource);

    const waveStartIdx = entries.findIndex((entry) => entry.key === "nav-sidebar-collapse");
    expect(waveStartIdx).toBeGreaterThan(0);

    const waveEntries = entries.slice(waveStartIdx);
    expect(waveEntries.length).toBeGreaterThan(250);

    const missingThai = waveEntries.filter((entry) => {
      if (ALLOWED_NON_THAI_WAVE_KEYS.has(entry.key)) {
        return false;
      }
      const stripped = entry.value.replace(/\{\s*\$[A-Za-z0-9_]+\s*\}/g, "");
      return !/[\u0E00-\u0E7F]/.test(stripped);
    });

    expect(
      missingThai,
      "All Wave 1-10 Thai messages should contain Thai Unicode script",
    ).toEqual([]);
  });

  it("renders key Wave 1-10 messages cleanly in Thai via I18nProvider without missing-key fallbacks", () => {
    render(
      createElement(I18nProvider, {
        initialLocale: "th",
        children: createElement(ThaiWaveSmokeHarness),
      }),
    );

    expect(screen.getByTestId("th-smoke-root")).toHaveAttribute("data-locale", "th");

    const checks: Array<{ testId: string; key: string; expectedSubstring?: string }> = [
      { testId: "th-palette", key: "palette-title" },
      { testId: "th-shortcuts", key: "shortcuts-title" },
      { testId: "th-toast-copied", key: "toast-copied", expectedSubstring: "คัดลอกแล้ว" },
      { testId: "th-cards-due", key: "card-due-in-days", expectedSubstring: "5" },
      { testId: "th-bank-promo", key: "bank-promo-ends-in-days", expectedSubstring: "12" },
      { testId: "th-nw-from-peak", key: "nw-kpi-from-peak", expectedSubstring: "-$500.00" },
      { testId: "th-assets-equity", key: "assets-kpi-equity", expectedSubstring: "ส่วนทุนสุทธิ" },
      { testId: "th-loan-payoff", key: "loan-payoff-pct", expectedSubstring: "42.5%" },
      { testId: "th-budget-kpi", key: "budget-kpi-net-cashflow" },
      { testId: "th-contrib-fill", key: "contrib-fill-remaining", expectedSubstring: "$1,500.00" },
      { testId: "th-tax-quarter", key: "tax-quarter-filter-active", expectedSubstring: "Q2" },
      { testId: "th-edu-gpa", key: "edu-kpi-gpa", expectedSubstring: "GPA" },
      { testId: "th-ins-overdue", key: "ins-kpi-overdue-count", expectedSubstring: "2" },
      { testId: "th-loy-sold", key: "loy-sold-count", expectedSubstring: "4" },
      { testId: "th-ag-urgent", key: "ag-urgent-overdue", expectedSubstring: "3" },
      { testId: "th-backup-toast", key: "backup-guide-toast-csv-ok", expectedSubstring: "19" },
      { testId: "th-mcp-copied", key: "settings-mcp-copied", expectedSubstring: "คัดลอกแล้ว" },
      { testId: "th-loading", key: "loading-screen" },
      { testId: "th-hide-zero", key: "hide-zero-balances-chip" },
    ];

    for (const check of checks) {
      const text = screen.getByTestId(check.testId).textContent ?? "";
      expect(text, `${check.key} must not fall back to raw message key`).not.toBe(check.key);
      expect(/[\u0E00-\u0E7F]/.test(text), `${check.key} must render Thai script: ${text}`).toBe(
        true,
      );
      expect(text.includes("{$"), `${check.key} must not leak raw Fluent placeholders`).toBe(false);
      if (check.expectedSubstring) {
        expect(text).toContain(check.expectedSubstring);
      }
    }
  });
});
