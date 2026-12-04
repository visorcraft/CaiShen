// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const EN_FTL_PATH = path.join(REPO_ROOT, "locales", "en", "caishen.ftl");
const TH_FTL_PATH = path.join(REPO_ROOT, "locales", "th", "caishen.ftl");
const KEYS_TS_PATH = path.join(REPO_ROOT, "ui", "src", "i18n", "keys.ts");
const UI_SRC_DIR = path.join(REPO_ROOT, "ui", "src");
const UI_COMPONENTS_DIR = path.join(UI_SRC_DIR, "components");

interface FtlEntry {
  line: number;
  key: string;
  value: string;
  vars: string[];
}

function extractFtlVars(value: string): string[] {
  const vars = new Set<string>();
  const re = /\$([A-Za-z_][A-Za-z0-9_]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value)) !== null) {
    vars.add(m[1]!);
  }
  return Array.from(vars).sort();
}

function parseFtlCatalog(source: string): FtlEntry[] {
  const entries: FtlEntry[] = [];
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let current: { line: number; key: string; value: string } | null = null;

  const flush = () => {
    if (current) {
      entries.push({
        line: current.line,
        key: current.key,
        value: current.value,
        vars: extractFtlVars(current.value),
      });
      current = null;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith("#") || line.trim().length === 0) {
      flush();
      continue;
    }
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (match) {
      flush();
      current = {
        line: i + 1,
        key: match[1]!,
        value: match[2]!,
      };
    } else if (current) {
      current.value += `\n${line}`;
    }
  }
  flush();
  return entries;
}

function parseKeysTsMap(source: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const bodyMatch = /export\s+interface\s+MessageVariableMap\s*\{([\s\S]*?)\n\}/.exec(source);
  if (!bodyMatch) {
    throw new Error("MessageVariableMap interface not found in keys.ts");
  }
  const body = bodyMatch[1]!;
  const entryRe = /"([A-Za-z0-9_-]+)"\s*:\s*(undefined|\{[^}]*\})\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(body)) !== null) {
    const key = m[1]!;
    const rhs = m[2]!.trim();
    if (rhs === "undefined") {
      map.set(key, []);
    } else {
      const vars: string[] = [];
      const varRe = /([A-Za-z_][A-Za-z0-9_]*)\s*:/g;
      let vm: RegExpExecArray | null;
      while ((vm = varRe.exec(rhs)) !== null) {
        vars.push(vm[1]!);
      }
      map.set(key, vars.sort());
    }
  }
  return map;
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === "test" || name === "node_modules" || name === "dist") {
        continue;
      }
      walkTsFiles(full, out);
    } else if (
      (name.endsWith(".ts") || name.endsWith(".tsx")) &&
      !name.endsWith(".test.ts") &&
      !name.endsWith(".test.tsx")
    ) {
      out.push(full);
    }
  }
  return out;
}

// All Round 2 (Waves 11-19) feature key prefixes.
const ROUND2_NAMESPACE_PREFIXES: readonly string[] = [
  "nw-bucket-",
  "nw-compare-",
  "nw-series-",
  "inv-currency-",
  "inv-filter-",
  "ret-tax-mix-",
  "ret-filter-",
  "prop-equity-",
  "loan-due-",
  "loan-maturity-",
  "budget-period-",
  "budget-bills-timeline-",
  "budget-income-",
  "budget-kpi-annual-",
  "contrib-deadline-",
  "contrib-filter-",
  "tax-jurisdiction-",
  "tax-year-",
  "tax-person-",
  "tax-pay-form-toggle-",
  "ctr-limit-form-toggle-",
  "ctr-entry-form-toggle-",
  "edu-degree-",
  "edu-funding-",
  "edu-courses-filter-term-",
  "ins-renewal-",
  "ins-form-toggle-",
  "loy-expiry-",
  "loy-quick-adjust-",
  "loy-prog-form-toggle-",
  "id-score-sparkline-",
  "id-score-trends-",
  "id-expiry-filter-",
  "ag-cat-",
  "ag-urgency-",
  "ag-filter-",
  "bk-freshness-",
  "bk-csv-",
  "ben-kpi-",
  "ben-search-",
  "ben-copy-",
  "ben-copied-",
  "ben-form-toggle-",
  "settings-people-",
  "settings-reminders-preview-",
  "settings-reset-layout-",
  "settings-security-",
  "settings-hosted-",
  "settings-audit-copy-tsv",
  "settings-audit-tsv-",
  "settings-audit-page-size-",
  "settings-audit-pagination-",
  "settings-audit-load-more",
  "settings-audit-end-of-log",
  "folder-path-",
  "back-to-top-",
  "announce-",
  "skip-",
  "mobile-nav-",
  "mobile-more-sheet-",
  "collapsible-",
  "card-autopay-",
  "card-close-",
  "card-af-",
  "cards-filter-",
  "bank-filter-",
  "bank-est-interest-",
  "bank-kpi-est-interest",
  "drawer-nav-",
  "passphrase-strength-",
  "passphrase-check-",
  "person-gate-",
  "sub-quick-spend-",
  "acct-notes-",
  "topbar-autolock-",
];

// Intentional symbol-only / placeholder-only Round 2 keys in TH.
const ALLOWED_NON_THAI_ROUND2_KEYS = new Set<string>([
  "drawer-nav-position", // "{ $current } / { $total }"
]);

function ThaiRound2SmokeHarness() {
  const { locale, t } = useI18n();
  return createElement(
    "div",
    { "data-testid": "r2-th-smoke-root", "data-locale": locale },
    createElement("span", { "data-testid": "r2-nw-bucket" }, t("nw-bucket-debt-ratio", { pct: "18.5%" })),
    createElement("span", { "data-testid": "r2-nw-compare" }, t("nw-compare-title")),
    createElement("span", { "data-testid": "r2-nw-series" }, t("nw-series-liabilities")),
    createElement("span", { "data-testid": "r2-inv-currency" }, t("inv-currency-missing-fx", { count: 2 })),
    createElement("span", { "data-testid": "r2-ret-tax-mix" }, t("ret-tax-mix-title")),
    createElement("span", { "data-testid": "r2-prop-equity" }, t("prop-equity-pct-label", { pct: "64.2%" })),
    createElement("span", { "data-testid": "r2-budget-period" }, t("budget-period-annualized")),
    createElement("span", { "data-testid": "r2-budget-timeline" }, t("budget-bills-timeline-week")),
    createElement("span", { "data-testid": "r2-contrib-deadline" }, t("contrib-deadline-filing-window", { days: 14, date: "15 เม.ย. 2570" })),
    createElement("span", { "data-testid": "r2-tax-jurisdiction" }, t("tax-jurisdiction-federal")),
    createElement("span", { "data-testid": "r2-edu-degree" }, t("edu-degree-progress-pct", { pct: 75 })),
    createElement("span", { "data-testid": "r2-edu-funding" }, t("edu-funding-breakdown-title")),
    createElement("span", { "data-testid": "r2-ins-renewal" }, t("ins-renewal-in-days", { days: 21 })),
    createElement("span", { "data-testid": "r2-loy-expiry" }, t("loy-expiry-in-days", { days: 30 })),
    createElement("span", { "data-testid": "r2-id-sparkline" }, t("id-score-sparkline-range", { min: 710, max: 790 })),
    createElement("span", { "data-testid": "r2-ag-cat" }, t("ag-cat-cards")),
    createElement("span", { "data-testid": "r2-ag-urgency" }, t("ag-urgency-this-week")),
    createElement("span", { "data-testid": "r2-settings-reset" }, t("settings-reset-layout-title")),
    createElement("span", { "data-testid": "r2-settings-security" }, t("settings-security-overview-title")),
    createElement("span", { "data-testid": "r2-settings-hosted" }, t("settings-hosted-diagnostics-title")),
    createElement("span", { "data-testid": "r2-folder-path" }, t("folder-path-status-create-ready")),
    createElement("span", { "data-testid": "r2-back-to-top" }, t("back-to-top-label")),
    createElement("span", { "data-testid": "r2-announce" }, t("announce-screen-changed", { screen: "บัญชี" })),
    createElement("span", { "data-testid": "r2-skip" }, t("skip-to-main")),
  );
}

describe("Round 2 EN + TH Fluent localization audit (Waves 11-19)", () => {
  const enSource = readFileSync(EN_FTL_PATH, "utf8");
  const thSource = readFileSync(TH_FTL_PATH, "utf8");
  const keysTsSource = readFileSync(KEYS_TS_PATH, "utf8");

  const enEntries = parseFtlCatalog(enSource);
  const thEntries = parseFtlCatalog(thSource);
  const keysTsMap = parseKeysTsMap(keysTsSource);

  const enByKey = new Map(enEntries.map((e) => [e.key, e]));
  const thByKey = new Map(thEntries.map((e) => [e.key, e]));

  it("maintains 100% key and $variable signature parity across EN, TH, and ui/src/i18n/keys.ts", () => {
    const enKeys = Array.from(enByKey.keys()).sort();
    const thKeys = Array.from(thByKey.keys()).sort();
    const tsKeys = Array.from(keysTsMap.keys()).sort();

    expect(thKeys).toEqual(enKeys);
    expect(tsKeys).toEqual(enKeys);

    const varMismatches: string[] = [];
    for (const key of enKeys) {
      const enVars = enByKey.get(key)!.vars;
      const thVars = thByKey.get(key)!.vars;
      const tsVars = keysTsMap.get(key)!;
      if (enVars.join(",") !== thVars.join(",")) {
        varMismatches.push(`${key}: EN=[${enVars.join(",")}] vs TH=[${thVars.join(",")}]`);
      }
      if (enVars.join(",") !== tsVars.join(",")) {
        varMismatches.push(`${key}: EN=[${enVars.join(",")}] vs keys.ts=[${tsVars.join(",")}]`);
      }
    }
    expect(varMismatches).toEqual([]);
  });

  it("keeps locales, keys.ts, and all UI components free of U+2014 em-dashes and spaced brand name", () => {
    const spacedBrandRe = new RegExp("Cai\\s+Shen");
    const violations: string[] = [];

    const checkText = (relPath: string, content: string) => {
      if (content.includes("\u2014")) {
        violations.push(`${relPath}: contains U+2014 em-dash`);
      }
      if (spacedBrandRe.test(content)) {
        violations.push(`${relPath}: contains spaced brand name`);
      }
    };

    checkText("locales/en/caishen.ftl", enSource);
    checkText("locales/th/caishen.ftl", thSource);
    checkText("ui/src/i18n/keys.ts", keysTsSource);

    for (const filePath of walkTsFiles(UI_COMPONENTS_DIR)) {
      const rel = path.relative(REPO_ROOT, filePath);
      checkText(rel, readFileSync(filePath, "utf8"));
    }

    expect(violations).toEqual([]);
  });

  it("ensures every Round 2 feature-namespace message in Thai contains Thai script and avoids user-visible 'Agenda'", () => {
    const round2Entries = thEntries.filter((entry) =>
      ROUND2_NAMESPACE_PREFIXES.some((prefix) => entry.key.startsWith(prefix)),
    );
    expect(round2Entries.length).toBeGreaterThan(450);

    const missingThai: string[] = [];
    const identicalToEn: string[] = [];
    const agendaLeaks: string[] = [];

    for (const thEntry of round2Entries) {
      const enEntry = enByKey.get(thEntry.key)!;
      if (/\bagenda\b/i.test(enEntry.value) || /\bagenda\b/i.test(thEntry.value)) {
        agendaLeaks.push(thEntry.key);
      }
      if (ALLOWED_NON_THAI_ROUND2_KEYS.has(thEntry.key)) {
        continue;
      }
      const stripped = thEntry.value.replace(/\{\s*\$[A-Za-z0-9_]+\s*\}/g, "");
      if (!/[\u0E00-\u0E7F]/.test(stripped)) {
        missingThai.push(`${thEntry.key} = ${thEntry.value}`);
      }
      if (thEntry.value.trim() === enEntry.value.trim()) {
        identicalToEn.push(thEntry.key);
      }
    }

    expect(missingThai, "Round 2 Thai keys must contain Thai Unicode script").toEqual([]);
    expect(identicalToEn, "Round 2 Thai keys must not copy raw English verbatim").toEqual([]);
    expect(agendaLeaks, "Reminders keys must use 'Reminders' / Thai equivalent, never 'Agenda'").toEqual([]);
  });

  it("verifies every Round 2 namespace key is referenced in ui/src/ (zero orphaned keys)", () => {
    const nonTestFiles = walkTsFiles(UI_SRC_DIR).filter(
      (filePath) => path.resolve(filePath) !== path.resolve(KEYS_TS_PATH),
    );
    const combinedSrc = nonTestFiles
      .map((filePath) => readFileSync(filePath, "utf8"))
      .join("\n");

    const round2Keys = enEntries
      .map((e) => e.key)
      .filter((key) => ROUND2_NAMESPACE_PREFIXES.some((prefix) => key.startsWith(prefix)));

    const orphaned = round2Keys.filter(
      (key) =>
        !combinedSrc.includes(`"${key}"`) &&
        !combinedSrc.includes(`'${key}'`) &&
        !combinedSrc.includes(`\`${key}\``),
    );

    expect(orphaned, "All Round 2 Fluent keys must be actively referenced in ui/src/").toEqual([]);
  });

  it("renders representative Round 2 widgets cleanly in Thai via I18nProvider", () => {
    render(
      createElement(I18nProvider, {
        initialLocale: "th",
        children: createElement(ThaiRound2SmokeHarness),
      }),
    );

    expect(screen.getByTestId("r2-th-smoke-root")).toHaveAttribute("data-locale", "th");

    const checks: Array<{ testId: string; key: string; expectedSubstring?: string }> = [
      { testId: "r2-nw-bucket", key: "nw-bucket-debt-ratio", expectedSubstring: "18.5%" },
      { testId: "r2-nw-compare", key: "nw-compare-title" },
      { testId: "r2-nw-series", key: "nw-series-liabilities" },
      { testId: "r2-inv-currency", key: "inv-currency-missing-fx", expectedSubstring: "2" },
      { testId: "r2-ret-tax-mix", key: "ret-tax-mix-title" },
      { testId: "r2-prop-equity", key: "prop-equity-pct-label", expectedSubstring: "64.2%" },
      { testId: "r2-budget-period", key: "budget-period-annualized", expectedSubstring: "12" },
      { testId: "r2-budget-timeline", key: "budget-bills-timeline-week", expectedSubstring: "7" },
      { testId: "r2-contrib-deadline", key: "contrib-deadline-filing-window", expectedSubstring: "14" },
      { testId: "r2-tax-jurisdiction", key: "tax-jurisdiction-federal" },
      { testId: "r2-edu-degree", key: "edu-degree-progress-pct", expectedSubstring: "75%" },
      { testId: "r2-edu-funding", key: "edu-funding-breakdown-title" },
      { testId: "r2-ins-renewal", key: "ins-renewal-in-days", expectedSubstring: "21" },
      { testId: "r2-loy-expiry", key: "loy-expiry-in-days", expectedSubstring: "30" },
      { testId: "r2-id-sparkline", key: "id-score-sparkline-range", expectedSubstring: "710" },
      { testId: "r2-ag-cat", key: "ag-cat-cards" },
      { testId: "r2-ag-urgency", key: "ag-urgency-this-week" },
      { testId: "r2-settings-reset", key: "settings-reset-layout-title" },
      { testId: "r2-settings-security", key: "settings-security-overview-title" },
      { testId: "r2-settings-hosted", key: "settings-hosted-diagnostics-title" },
      { testId: "r2-folder-path", key: "folder-path-status-create-ready", expectedSubstring: "CaiShen" },
      { testId: "r2-back-to-top", key: "back-to-top-label" },
      { testId: "r2-announce", key: "announce-screen-changed", expectedSubstring: "บัญชี" },
      { testId: "r2-skip", key: "skip-to-main" },
    ];

    for (const check of checks) {
      const text = screen.getByTestId(check.testId).textContent ?? "";
      expect(text, `${check.key} must not fall back to raw message key`).not.toBe(check.key);
      expect(/[\u0E00-\u0E7F]/.test(text), `${check.key} must render Thai script: ${text}`).toBe(true);
      expect(text.includes("{$"), `${check.key} must not leak raw Fluent placeholders`).toBe(false);
      if (check.expectedSubstring) {
        expect(text).toContain(check.expectedSubstring);
      }
    }
  });

  it("enforces Wave 6 canonical EN & TH glossary invariants across all Fluent catalogs", () => {
    const enViolations: string[] = [];
    for (const entry of enEntries) {
      // Allow literal technical MCP scope identifiers like `ledger:read`, `ledger:write`, etc.
      const withoutMcpScopes = entry.value.replace(
        /\bledger:(?:read|write|secrets|delete|admin)\b/g,
        "",
      );
      if (/\b(?:ledgers?|vaults?)\b/i.test(withoutMcpScopes)) {
        enViolations.push(`${entry.key}: uses Ledger/Vault instead of Book -> ${entry.value}`);
      }
      if (/\bpassphrases?\b/i.test(entry.value)) {
        enViolations.push(`${entry.key}: uses Passphrase instead of Password -> ${entry.value}`);
      }
      if (/\bsignup\s+bonus/i.test(entry.value) || /\bActive\s+SUB\b/.test(entry.value)) {
        enViolations.push(`${entry.key}: uses Signup bonus/Active SUB -> ${entry.value}`);
      }
      if (/\bagenda\b/i.test(entry.value)) {
        enViolations.push(`${entry.key}: uses Agenda instead of Reminders -> ${entry.value}`);
      }
    }
    expect(enViolations, "EN catalog must adhere to canonical Book/Password/Sign-up bonus/Reminders glossary").toEqual([]);

    const thViolations: string[] = [];
    for (const entry of thEntries) {
      if (entry.value.includes("วลีรหัสผ่าน")) {
        thViolations.push(`${entry.key}: uses วลีรหัสผ่าน instead of รหัสผ่าน`);
      }
      if (entry.value.includes("โทเคน")) {
        thViolations.push(`${entry.key}: uses โทเคน instead of โทเค็น`);
      }
      if (entry.value.includes("แถบคำสั่งด่วน")) {
        thViolations.push(`${entry.key}: uses แถบคำสั่งด่วน instead of แผงคำสั่งด่วน`);
      }
      if (entry.value.includes("คีย์ลัด")) {
        thViolations.push(`${entry.key}: uses คีย์ลัด instead of แป้นพิมพ์ลัด`);
      }
      if (entry.value.includes("การ์ด")) {
        thViolations.push(`${entry.key}: uses การ์ด instead of กล่องข้อมูล`);
      }
    }
    expect(thViolations, "TH catalog must adhere to canonical Thai glossary").toEqual([]);
  });
});
