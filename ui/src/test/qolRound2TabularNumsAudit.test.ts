// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");
const TOKENS_CSS_PATH = path.resolve(__dirname, "../styles/tokens.css");
const COMPONENTS_DIR = path.resolve(__dirname, "../components");

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function getRulesForSelector(css: string, selectorToken: string): string[] {
  const matches: string[] = [];
  const ruleRegex = /([^{}@]+)\{([^{}]+)\}/g;
  for (const match of css.matchAll(ruleRegex)) {
    const selector = (match[1] ?? "").trim();
    const body = (match[2] ?? "").trim();
    const parts = selector
      .split(",")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (parts.some((p) => p === selectorToken)) {
      matches.push(body);
    }
  }
  return matches;
}

function extractTfootBlocks(source: string): string[] {
  const blocks: string[] = [];
  const re = /<tfoot\b[\s\S]*?<\/tfoot>/g;
  for (const match of source.matchAll(re)) {
    blocks.push(match[0]);
  }
  return blocks;
}

describe("Round 2 (Waves 11-19) tabular numerals (tabular-nums) & right-alignment audit", () => {
  it("preserves zero U+2014 em-dashes and zero undefined CSS custom properties", () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf-8");
    const appCss = readFileSync(APP_CSS_PATH, "utf-8");
    const selfSrc = readFileSync(__filename, "utf-8");

    expect(tokensCss).not.toContain("\u2014");
    expect(appCss).not.toContain("\u2014");
    expect(selfSrc).not.toContain("\u2014");

    const combined = `${stripCssComments(tokensCss)}\n${stripCssComments(appCss)}`;
    const defined = new Set<string>();
    for (const match of combined.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
      if (match[1]) {
        defined.add(match[1]);
      }
    }

    const undefinedVars: string[] = [];
    for (const match of combined.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g)) {
      if (match[1] && !defined.has(match[1])) {
        undefinedVars.push(match[1]);
      }
    }
    expect(undefinedVars).toEqual([]);
  });

  it("enforces font-variant-numeric: tabular-nums across all Round 2 KPI strips, comparison tables, sparklines, breakdown bars, and footers", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));

    const round2TabularSelectors = [
      // Spreadsheet tfoot & totals
      ".spreadsheet-tfoot td",
      ".spreadsheet-td--num",
      ".spreadsheet-tfoot td.spreadsheet-td--num",
      ".spreadsheet-table tfoot td.spreadsheet-td--num",
      ".spreadsheet-totals-row td.spreadsheet-td--num",
      ".spreadsheet-total-inline",
      // NetWorthSnapshotCompare
      ".nw-compare-th--num",
      ".nw-compare-td--num",
      ".nw-compare-select",
      // NetWorthBucketBar
      ".nw-bucket-debt-pill",
      ".nw-bucket-pill-amount",
      ".nw-bucket-pill-pct",
      // InvestmentsCurrencyStrip
      ".inv-currency-acct-count",
      ".inv-currency-native",
      ".inv-currency-converted",
      ".inv-currency-share",
      ".inv-currency-warn-pill",
      ".inv-currency-unknown-pill",
      // RetirementTaxMixBar
      ".ret-tax-mix-pill-amount",
      ".ret-tax-mix-pill-pct",
      // PropertyEquityBar
      ".prop-equity-compact-ltv",
      ".prop-equity-ratio",
      ".prop-equity-figure-value",
      // EducationFundingBreakdownBar
      ".edu-funding-mix-total",
      ".edu-funding-mix-pill-count",
      ".edu-funding-mix-pill-amount",
      ".edu-funding-mix-pill-pct",
      // EducationProgressAndFilters
      ".edu-degree-progress-target",
      ".edu-degree-progress-pill",
      // CreditScoreSparkline
      ".credit-sparkline-score",
      // TaxJurisdictionStrip
      ".tax-jurisdiction-count",
      ".tax-jurisdiction-amount",
      ".tax-jurisdiction-fee",
      // BudgetBillsTimelineStrip
      ".budget-timeline-count-pill",
      ".budget-timeline-subtotal",
      ".budget-timeline-chip-due",
      ".budget-timeline-chip--more",
      // SettingsRemindersPreview
      ".settings-reminders-preview-scale",
      ".settings-reminders-preview-days",
      ".settings-reminders-preview-miles",
      ".settings-reminders-preview-date",
      // BeneficiariesEditor
      ".beneficiary-tier-progress-text",
      ".beneficiary-fill-remaining-btn",
      // KPI strips
      ".kpi-card-value",
      ".kpi-card-sub",
      ".kpi-card-excluded",
      ".kpi-tone-badge",
    ] as const;

    for (const selector of round2TabularSelectors) {
      const combined = getRulesForSelector(appCss, selector).join("\n");
      expect(
        combined,
        `Expected font-variant-numeric: tabular-nums on Round 2 selector "${selector}"`,
      ).toMatch(/font-variant-numeric:\s*tabular-nums\s*;/);
    }
  });

  it("enforces text-align: right and tabular-nums on all tabular numeric columns and tfoot summary cells", () => {
    const appCss = stripCssComments(readFileSync(APP_CSS_PATH, "utf-8"));

    const rightAlignedTabularSelectors = [
      ".spreadsheet-td--num",
      ".spreadsheet-tfoot td.spreadsheet-td--num",
      ".spreadsheet-table tfoot td.spreadsheet-td--num",
      ".spreadsheet-totals-row td.spreadsheet-td--num",
      ".nw-compare-th--num",
      ".nw-compare-td--num",
    ] as const;

    for (const selector of rightAlignedTabularSelectors) {
      const combined = getRulesForSelector(appCss, selector).join("\n");
      expect(
        combined,
        `Expected text-align: right on "${selector}"`,
      ).toMatch(/text-align:\s*right(?:\s*!important)?\s*;/);
      expect(
        combined,
        `Expected font-variant-numeric: tabular-nums on "${selector}"`,
      ).toMatch(/font-variant-numeric:\s*tabular-nums\s*;/);
    }
  });

  it("ensures every Round 2 spreadsheet tfoot numeric summary cell uses spreadsheet-td--num and mono-num", () => {
    const tfootFiles = [
      { relPath: "spreadsheet/BudgetSpreadsheet.tsx", minTfoots: 2 },
      { relPath: "spreadsheet/TaxPaymentsSpreadsheet.tsx", minTfoots: 1 },
      { relPath: "spreadsheet/InsuranceSpreadsheet.tsx", minTfoots: 1 },
      { relPath: "spreadsheet/LoyaltySpreadsheet.tsx", minTfoots: 1 },
      { relPath: "spreadsheet/EducationCoursesSpreadsheet.tsx", minTfoots: 1 },
      { relPath: "ContributionsScreen.tsx", minTfoots: 3 },
      { relPath: "spreadsheet/AssetsPropertySpreadsheet.tsx", minTfoots: 3 },
    ] as const;

    for (const entry of tfootFiles) {
      const fullPath = path.join(COMPONENTS_DIR, entry.relPath);
      const src = readFileSync(fullPath, "utf-8");
      const tfoots = extractTfootBlocks(src);
      expect(
        tfoots.length,
        `Expected at least ${entry.minTfoots} <tfoot> blocks in ${entry.relPath}`,
      ).toBeGreaterThanOrEqual(entry.minTfoots);

      for (const block of tfoots) {
        expect(block, `Expected spreadsheet-tfoot class in ${entry.relPath}`).toContain(
          'className="spreadsheet-tfoot"',
        );
        // Inspect every non-sticky, non-empty <td ...> in tfoot that holds numeric/summary data.
        const tdMatches = [...block.matchAll(/<td\b([^>]*?)(?<!\/)>([\s\S]*?)<\/td>/g)];
        let numericCellCount = 0;
        for (const tdMatch of tdMatches) {
          const attrs = tdMatch[1] ?? "";
          const inner = (tdMatch[2] ?? "").trim();
          if (!inner || attrs.includes("spreadsheet-col-sticky")) {
            continue;
          }
          numericCellCount += 1;
          expect(
            attrs,
            `Expected spreadsheet-td--num on tfoot numeric cell in ${entry.relPath}:\n${tdMatch[0]}`,
          ).toContain("spreadsheet-td--num");
          expect(
            attrs,
            `Expected mono-num on tfoot numeric cell in ${entry.relPath}:\n${tdMatch[0]}`,
          ).toContain("mono-num");
        }
        expect(
          numericCellCount,
          `Expected at least one numeric summary cell in <tfoot> of ${entry.relPath}`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("ensures NetWorthSnapshotCompare, CreditScoreSparkline, and BeneficiariesEditor apply numeric alignment and mono-num classes", () => {
    const compareSrc = readFileSync(
      path.join(COMPONENTS_DIR, "NetWorthSnapshotCompare.tsx"),
      "utf-8",
    );
    expect(compareSrc).toContain("nw-compare-th--num");
    expect(compareSrc).toContain("nw-compare-td--num mono-num");
    // 4 numeric header columns (From, To, Delta, %) and 4 numeric body cells per row.
    expect((compareSrc.match(/nw-compare-th--num/g) ?? []).length).toBe(4);
    expect((compareSrc.match(/nw-compare-td--num mono-num/g) ?? []).length).toBe(4);

    const sparklineSrc = readFileSync(
      path.join(COMPONENTS_DIR, "CreditScoreSparkline.tsx"),
      "utf-8",
    );
    expect(sparklineSrc).toContain("credit-sparkline-score mono-num");
    expect(sparklineSrc).toContain('className="field-hint mono-num"');

    const beneficiariesSrc = readFileSync(
      path.join(COMPONENTS_DIR, "BeneficiariesEditor.tsx"),
      "utf-8",
    );
    expect(beneficiariesSrc).toContain("beneficiary-tier-progress-text mono-num");
    expect(beneficiariesSrc).toContain("tag-badge mono-num");
  });
});
