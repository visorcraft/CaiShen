import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { countCsvDataRows } from "@/components/BackupExportScreen";
import { BudgetScreen } from "@/components/BudgetScreen";
import { FooterAndSnapshot } from "@/components/FooterAndSnapshot";
import { InvestmentsQuotesScreen } from "@/components/InvestmentsQuotesScreen";
import { compareByField, computeFilteredFooter } from "@/components/RegisterGrid";
import { SetupWizard } from "@/components/SetupWizard";
import {
  bpsToEditablePercent,
  formatByteSize,
  parseOptionalInt,
  parsePercentToBps,
  parseStrictPointsInteger,
} from "@/components/formHelpers";
import { emptyBudgetView } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  computeUtilizationDecimalString,
  decimalRateToRationalStrings,
  defaultCurrencyScale,
  formatMoneyExact,
  formatUtilization,
  formatUtilizationFromMinorUnits,
  localTodayIsoDate,
  localYearMonth,
  minorUnitsToEditableString,
} from "@/i18n/format";
import type { AccountRowDto, FooterDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeAccountRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 1,
    name: "Account",
    kind: "checking",
    subtype: null,
    currency: "USD",
    currency_scale: 2,
    bucket: "cash",
    business: false,
    counts_toward_net_worth: true,
    opened_on: "2024-01-01",
    closed_on: null,
    last_checked: "2026-11-20",
    balance_minor: "10000",
    converted_balance_minor: "10000",
    staleness: "fresh",
    version: 1,
    last4: null,
    credit_limit_minor: null,
    pending_amount_minor: null,
    annual_fee_minor: null,
    utilization: null,
    due_day: null,
    statement_close_day: null,
    login_id: null,
    login_url: null,
    login_username: null,
    notes: null,
    has_secret_note: false,
    owner_ids: [1],
    owner_names: ["Alice"],
    primary_owner_color: "#2D7FF9",
    is_joint: false,
    ...overrides,
  };
}

const EMPTY_FOOTER: FooterDto = {
  visible_total_minor: "0",
  person_share_minor: null,
  household_total_minor: "999999",
  visible_excluded_count: 0,
  household_excluded_count: 1,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
  open_card_balance_total_minor: null,
};

describe("UI Math & Calculation Audit Regressions", () => {
  describe("utilization rounding & -0.0% normalization", () => {
    it("avoids double-rounding in 1-decimal percentage display while preserving 4-decimal default API", () => {
      // 4949 / 100000 = 4.949% -> must display 4.9%, NOT double-round via 0.0495 -> 5.0%
      expect(computeUtilizationDecimalString("4949", "100000")).toBe("0.0495");
      expect(computeUtilizationDecimalString("4949", "100000", 3)).toBe("0.049");
      expect(formatUtilizationFromMinorUnits("4949", "100000", "en-US")).toBe("4.9%");

      // Exact midpoint 4950 / 100000 = 4.95% rounds half-away-from-zero to 5.0%
      expect(formatUtilizationFromMinorUnits("4950", "100000", "en-US")).toBe("5.0%");

      // Negative midpoint -4949 / 100000 = -4.949% -> -4.9%
      expect(formatUtilizationFromMinorUnits("-4949", "100000", "en-US")).toBe("-4.9%");

      // Huge BigInt beyond Number.MAX_SAFE_INTEGER preserves precision
      expect(computeUtilizationDecimalString("900719925474099300", "100")).toBe(
        "9007199254740993.0000",
      );
      expect(formatUtilizationFromMinorUnits("100", "0", "en-US")).toBe("-");
      expect(formatUtilizationFromMinorUnits("100", "-500", "en-US")).toBe("-");
    });

    it("never formats -0.0% for tiny negative string or numeric ratios", () => {
      expect(formatUtilization("-0", "en-US")).toBe("0.0%");
      expect(formatUtilization("-0.0000", "en-US")).toBe("0.0%");
      expect(formatUtilization("-0.0004", "en-US")).toBe("0.0%");
      expect(formatUtilization("-0.0004999", "en-US")).toBe("0.0%");
      expect(formatUtilization(-0, "en-US")).toBe("0.0%");
      expect(formatUtilization(-0.0001, "en-US")).toBe("0.0%");
      expect(formatUtilization(-0.00049, "en-US")).toBe("0.0%");

      // -0.0005 (-0.05%) rounds half-away-from-zero to -0.1%
      expect(formatUtilization("-0.0005", "en-US")).toBe("-0.1%");
      expect(formatUtilization(-0.0005, "en-US")).toBe("-0.1%");
      expect(formatUtilization("-0.001", "en-US")).toBe("-0.1%");
    });
  });

  describe("ISO 4217 currency scales, editable strings, and rational quote bounds", () => {
    it("matches caishen-core ISO 4217 non-2-decimal currency scales completely", () => {
      const zeroDecimal = [
        "BIF",
        "CLP",
        "DJF",
        "GNF",
        "ISK",
        "JPY",
        "KMF",
        "KRW",
        "PYG",
        "RWF",
        "UGX",
        "UYI",
        "VND",
        "VUV",
        "XAF",
        "XOF",
        "XPF",
      ];
      for (const code of zeroDecimal) {
        expect(defaultCurrencyScale(code), code).toBe(0);
      }

      const threeDecimal = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"];
      for (const code of threeDecimal) {
        expect(defaultCurrencyScale(code), code).toBe(3);
      }

      const fourDecimal = ["CLF", "UYW"];
      for (const code of fourDecimal) {
        expect(defaultCurrencyScale(code), code).toBe(4);
      }

      expect(formatMoneyExact("12500", "CLP", defaultCurrencyScale("CLP"), "en-US")).not.toContain(
        ".",
      );
      expect(formatMoneyExact("12500", "TND", defaultCurrencyScale("TND"), "en-US")).toContain(
        "12.500",
      );
      expect(formatMoneyExact("12345", "CLF", defaultCurrencyScale("CLF"), "en-US")).toContain(
        "1.2345",
      );
    });

    it("guards minorUnitsToEditableString against malformed values and invalid scales", () => {
      expect(minorUnitsToEditableString("12345", 2)).toBe("123.45");
      expect(minorUnitsToEditableString("not-a-number", 2)).toBe("");
      expect(minorUnitsToEditableString("12345", Number.NaN)).toBe("123.45");
      expect(minorUnitsToEditableString("12345", -5)).toBe("123.45");
    });

    it("enforces signed i64 bounds on reduced quote rationals", () => {
      // 10^20 > i64::MAX must be rejected
      expect(decimalRateToRationalStrings("0.00000000000000000001")).toBeNull();
      // i64::MAX + 1 = 9223372036854775808 must be rejected
      expect(decimalRateToRationalStrings("9223372036854775808")).toBeNull();
      // Reducible trailing zeros simplify within i64::MAX and succeed
      expect(decimalRateToRationalStrings("1.50000000000000000000")).toEqual({
        numerator: "3",
        denominator: "2",
      });
    });

    it("computes local calendar dates without UTC day-shift bugs", () => {
      const localLateNight = new Date(2026, 11, 31, 23, 45, 0);
      expect(localTodayIsoDate(localLateNight)).toBe("2026-12-31");
      expect(localYearMonth(localLateNight)).toEqual({ year: 2026, month: 12 });

      const localEarlyMorning = new Date(2027, 0, 1, 0, 15, 0);
      expect(localTodayIsoDate(localEarlyMorning)).toBe("2027-01-01");
      expect(localYearMonth(localEarlyMorning)).toEqual({ year: 2027, month: 1 });
    });
  });

  describe("formHelpers numeric, percentage, points, and byte-size parsing", () => {
    it("handles bpsToEditablePercent edge cases and parsePercentToBps leading dots, %, Thai digits, and >100% caps", () => {
      expect(bpsToEditablePercent(Number.NaN)).toBe("");
      expect(bpsToEditablePercent(Number.POSITIVE_INFINITY)).toBe("");
      expect(bpsToEditablePercent(-0)).toBe("0");
      expect(bpsToEditablePercent(525)).toBe("5.25");

      expect(parsePercentToBps(".5")).toBe(50);
      expect(parsePercentToBps(".25%")).toBe(25);
      expect(parsePercentToBps("4.25%")).toBe(425);
      expect(parsePercentToBps("๕.๒๕%")).toBe(525);
      expect(parsePercentToBps("150")).toBeNaN();
      expect(parsePercentToBps("150", 1_000_000)).toBe(15000);
      expect(parsePercentToBps("10000", 1_000_000)).toBe(1_000_000);
      expect(parsePercentToBps("5.123")).toBeNaN();
      expect(parsePercentToBps("%")).toBeNaN();
    });

    it("strictly validates optional integers and loyalty points integers", () => {
      expect(parseOptionalInt("", 1, 31)).toBeNull();
      expect(parseOptionalInt("15", 1, 31)).toBe(15);
      expect(parseOptionalInt("๑๕", 1, 31)).toBe(15);
      expect(parseOptionalInt("32", 1, 31)).toBe("INVALID");
      expect(parseOptionalInt("12.5", 1, 31)).toBe("INVALID");
      expect(parseOptionalInt("2024abc", 1886, 2200)).toBe("INVALID");

      expect(parseStrictPointsInteger("")).toBeNull();
      expect(parseStrictPointsInteger("120,000")).toBe("120000");
      expect(parseStrictPointsInteger("-5,000")).toBe("-5000");
      expect(parseStrictPointsInteger("-0")).toBe("0");
      expect(parseStrictPointsInteger("๑๒,๐๐๐")).toBe("12000");
      expect(parseStrictPointsInteger("-500", { allowNegative: false })).toBe("INVALID");
      expect(parseStrictPointsInteger("1,23")).toBe("INVALID");
      expect(parseStrictPointsInteger("12 34")).toBe("INVALID");
      expect(parseStrictPointsInteger("100\t200")).toBe("INVALID");
      expect(parseStrictPointsInteger("100\n200")).toBe("INVALID");
      expect(parseStrictPointsInteger("9223372036854775808")).toBe("INVALID");
    });

    it("guards negative/NaN byte sizes and rounds half-up at KB/MB boundaries", () => {
      const t = ((key: string, params?: Record<string, unknown>) =>
        `${key}:${String(params?.value ?? "")}`) as Parameters<typeof formatByteSize>[1];
      const numFmt = new Intl.NumberFormat("en-US");

      expect(formatByteSize(-10, t, numFmt)).toBe("att-size-bytes:0");
      expect(formatByteSize(Number.NaN, t, numFmt)).toBe("att-size-bytes:0");
      expect(formatByteSize(1048575, t, numFmt)).toBe("att-size-mb:1");
      // 2044723 / 1048576 = 1.9499998 MB -> 1.9 MB; 2044724 / 1048576 = 1.9500007 MB -> 2 MB
      expect(formatByteSize(2044723, t, numFmt)).toBe("att-size-mb:1.9");
      expect(formatByteSize(2044724, t, numFmt)).toBe("att-size-mb:2");
    });
  });

  describe("RegisterGrid sorting & filtered footer parity", () => {
    it("sorts accurately by balance, utilization, staleness, and nullable negative pending amounts", () => {
      const collator = new Intl.Collator("en-US");

      const rBigHigh = makeAccountRow({
        id: 1,
        name: "Alpha",
        converted_balance_minor: "900719925474099302",
        balance_minor: "900719925474099302",
        credit_limit_minor: "1000",
        staleness: "fresh",
        pending_amount_minor: "500",
      });
      const rBigLow = makeAccountRow({
        id: 2,
        name: "Beta",
        converted_balance_minor: "900719925474099301",
        balance_minor: "900719925474099301",
        credit_limit_minor: "1000",
        staleness: "stale",
        pending_amount_minor: "-5000",
      });
      const rNull = makeAccountRow({
        id: 3,
        name: "Charlie",
        converted_balance_minor: null,
        balance_minor: null,
        credit_limit_minor: null,
        staleness: "unknown",
        pending_amount_minor: null,
      });

      const byBalAsc = [rBigHigh, rBigLow, rNull].sort((a, b) =>
        compareByField(a, b, "balance", false, collator),
      );
      expect(byBalAsc.map((r) => r.id)).toEqual([3, 2, 1]);

      const byPendingAsc = [rBigHigh, rBigLow, rNull].sort((a, b) =>
        compareByField(a, b, "pending_amount", false, collator),
      );
      // null must sort below negative -$50.00 (-5000), not above it!
      expect(byPendingAsc.map((r) => r.id)).toEqual([3, 2, 1]);

      const byStaleAsc = [rBigHigh, rBigLow, rNull].sort((a, b) =>
        compareByField(a, b, "staleness", false, collator),
      );
      expect(byStaleAsc.map((r) => r.id)).toEqual([3, 2, 1]);

      const uLow = makeAccountRow({
        id: 10,
        name: "Zebra",
        balance_minor: "1",
        credit_limit_minor: "3",
      });
      const uHigh = makeAccountRow({
        id: 11,
        name: "Aardvark",
        balance_minor: "2",
        credit_limit_minor: "5",
      });
      const uNeg = makeAccountRow({
        id: 12,
        name: "Mid",
        balance_minor: "-2000",
        credit_limit_minor: "1000",
      });
      const byUtilAsc = [uHigh, uLow, uNeg, rNull].sort((a, b) =>
        compareByField(a, b, "utilization", false, collator),
      );
      // null < -200% < 33.3% < 40.0%
      expect(byUtilAsc.map((r) => r.id)).toEqual([3, 12, 10, 11]);
    });

    it("computes filtered footer totals with Rust parity for multi-currency cards, charge cards, closed $0 foreign debt, and future close dates", () => {
      const rows: AccountRowDto[] = [
        // Open USD card with limit: $100 / $1,000
        makeAccountRow({
          id: 1,
          kind: "credit_card",
          bucket: "liability",
          currency: "USD",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          credit_limit_minor: "100000",
        }),
        // Open USD charge card (NO limit): must NOT inflate open_card_balance_total_minor
        makeAccountRow({
          id: 2,
          kind: "credit_card",
          bucket: "liability",
          currency: "USD",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          credit_limit_minor: null,
        }),
        // Open EUR card: native limit cannot be added to USD limit, so balance must NOT inflate USD utilization
        makeAccountRow({
          id: 3,
          kind: "credit_card",
          bucket: "liability",
          currency: "EUR",
          balance_minor: "20000",
          converted_balance_minor: "22000",
          credit_limit_minor: "100000",
        }),
        // Closed $0 foreign card with missing FX quote: settled debt leaves totals -> NOT excluded!
        makeAccountRow({
          id: 4,
          kind: "credit_card",
          bucket: "liability",
          currency: "THB",
          closed_on: "2026-10-01",
          balance_minor: "0",
          converted_balance_minor: null,
          credit_limit_minor: "500000",
        }),
        // Future-dated closed_on > today: still open!
        makeAccountRow({
          id: 5,
          kind: "credit_card",
          bucket: "liability",
          currency: "USD",
          closed_on: "2026-12-31",
          balance_minor: "5000",
          converted_balance_minor: "5000",
          credit_limit_minor: "50000",
        }),
      ];

      const footer = computeFilteredFooter(rows, EMPTY_FOOTER, null, "USD", "2026-11-26");
      expect(footer.visible_excluded_count).toBe(0);
      // 10000 + 50000 + 22000 + 5000 = 87000
      expect(footer.visible_total_minor).toBe("87000");
      // Only USD open cards with limits (id 1 + id 5): 15000 / 150000 = 10.0%
      expect(footer.credit_limit_total_minor).toBe("150000");
      expect(footer.open_card_balance_total_minor).toBe("15000");
      expect(
        formatUtilizationFromMinorUnits(
          footer.open_card_balance_total_minor,
          footer.credit_limit_total_minor,
          "en-US",
        ),
      ).toBe("10.0%");
    });
  });

  describe("RFC 4180 CSV row counting", () => {
    it("counts records accurately across quoted multiline notes and escaped quotes", () => {
      expect(countCsvDataRows("")).toBe(0);
      expect(countCsvDataRows("id,name,notes\n")).toBe(0);

      const multilineCsv = [
        "id,name,notes",
        '1,Checking,"Line 1\nLine 2\nLine 3"',
        '2,Savings,"Has ""quoted"" text\r\nand second line"',
        '3,Card,""',
      ].join("\r\n");
      expect(countCsvDataRows(`${multilineCsv}\r\n`)).toBe(3);
      expect(countCsvDataRows(multilineCsv)).toBe(3);
    });
  });

  describe("Screen validation regressions (Investments, Budget, SetupWizard)", () => {
    it("allows scale 18 currencies (e.g. ETH) in InvestmentsQuotesScreen", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const upsertSpy = vi.spyOn(backend.client, "upsertCurrency");

      render(
        <I18nProvider initialLocale="en">
          <InvestmentsQuotesScreen
            client={backend.client}
            view={{ rows: [], footer: EMPTY_FOOTER, snapshot: null }}
            currencies={[{ code: "USD", scale: 2 }]}
            quotes={[]}
            today="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </I18nProvider>,
      );

      await user.click(screen.getByTestId("inv-tab-quotes"));
      const codeInput = screen.getByLabelText("Unit / currency code");
      const scaleInput = screen.getByLabelText("Decimal scale");
      expect(scaleInput).toHaveAttribute("max", "18");

      await user.type(codeInput, "ETH");
      await user.clear(scaleInput);
      await user.type(scaleInput, "18");
      await user.click(screen.getByRole("button", { name: "Register unit" }));

      await waitFor(() => {
        expect(upsertSpy).toHaveBeenCalledWith({ code: "ETH", scale: 18 });
      });
    });

    it("allows >100% employer match in BudgetScreen without rejecting valid match rates", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const createEmpSpy = vi.spyOn(backend.client, "createEmployment");
      const budgetView = emptyBudgetView(2026, 11);
      const people = await backend.client.listPeople();

      render(
        <I18nProvider initialLocale="en">
          <BudgetScreen
            client={backend.client}
            view={budgetView}
            year={2026}
            month={11}
            onChangeMonth={() => {}}
            people={people}
            accounts={[]}
            properties={[]}
            policies={[]}
            today="2026-11-26"
            lockEpoch={0}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </I18nProvider>,
      );

      await user.click(screen.getByRole("tab", { name: /Income & employment/i }));
      const empForm = screen.getByTestId("budget-employment-form");
      await user.type(empForm.querySelector("#bgt-emp-employer")!, "Acme Corp");
      await user.type(empForm.querySelector("#bgt-emp-amount")!, "4000");
      await user.type(empForm.querySelector("#bgt-emp-match-pct")!, "150");
      await user.click(within(empForm).getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(createEmpSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            employer_name: "Acme Corp",
            match_percent_bps: 15000,
          }),
        );
      });
    });

    it("formats SetupWizard property values using the registered currency scale", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const people = await backend.client.listPeople();

      render(
        <I18nProvider initialLocale="en">
          <SetupWizard
            client={backend.client}
            people={people}
            subtypes={[]}
            currencies={[{ code: "CLF", scale: 4 }]}
            defaultCurrency="CLF"
            today="2026-11-26"
            onEntityAdded={async () => {}}
            onFinish={() => {}}
            onLockedError={() => {}}
          />
        </I18nProvider>,
      );

      // Advance from Step 1 (person already exists) to Step 2 (Property)
      await user.click(screen.getByTestId("wizard-next-btn"));
      await screen.findByTestId("wizard-panel-property");

      await user.type(screen.getByLabelText("Property nickname"), "Andes Cabin");
      await user.type(screen.getByLabelText("Estimated value (optional)"), "12.3456");
      await user.click(screen.getByTestId("wizard-add-property-btn"));

      const list = await screen.findByTestId("wizard-properties-list");
      expect(list).toHaveTextContent("12.3456");
    });

    it("renders FooterAndSnapshot aggregate utilization with single-step rounding (4949/100000 -> 4.9%)", () => {
      const cardRow = makeAccountRow({
        id: 77,
        kind: "credit_card",
        bucket: "liability",
        balance_minor: "4949",
        converted_balance_minor: "4949",
        credit_limit_minor: "100000",
        closed_on: "2026-12-31",
      });
      render(
        <I18nProvider initialLocale="en">
          <FooterAndSnapshot
            footer={{
              ...EMPTY_FOOTER,
              credit_limit_total_minor: "100000",
              open_card_balance_total_minor: null,
            }}
            rows={[cardRow]}
            reportingCurrency="USD"
            reportingScale={2}
            isFiltered={false}
            showCardTotals={true}
            today="2026-11-26"
          />
        </I18nProvider>,
      );

      expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent("4.9%");
    });

    it("does not leak charge-card balances into FooterAndSnapshot utilization when limited cards have unknown balance", () => {
      const cardWithUnknownBal = makeAccountRow({
        id: 81,
        kind: "credit_card",
        bucket: "liability",
        currency: "USD",
        balance_minor: null,
        converted_balance_minor: null,
        credit_limit_minor: "100000",
      });
      const chargeCard = makeAccountRow({
        id: 82,
        kind: "credit_card",
        bucket: "liability",
        currency: "USD",
        balance_minor: "50000",
        converted_balance_minor: "50000",
        credit_limit_minor: null,
      });
      const zeroLimitCard = makeAccountRow({
        id: 83,
        kind: "credit_card",
        bucket: "liability",
        currency: "USD",
        balance_minor: "25000",
        converted_balance_minor: "25000",
        credit_limit_minor: "0",
      });

      const filtered = computeFilteredFooter(
        [cardWithUnknownBal, chargeCard, zeroLimitCard],
        EMPTY_FOOTER,
        null,
        "USD",
        "2026-11-26",
      );
      expect(filtered.credit_limit_total_minor).toBe("100000");
      expect(filtered.open_card_balance_total_minor).toBeNull();

      // Filtered case (open_card_balance_total_minor: null): must show "-" (NOT 50.0%)
      const { rerender } = render(
        <I18nProvider initialLocale="en">
          <FooterAndSnapshot
            footer={filtered}
            rows={[cardWithUnknownBal, chargeCard, zeroLimitCard]}
            reportingCurrency="USD"
            reportingScale={2}
            isFiltered={true}
            showCardTotals={true}
            today="2026-11-26"
          />
        </I18nProvider>,
      );
      expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent(/Card utilization\s*-$/);

      // Unfiltered Rust footer case (open_card_balance_total_minor: "0"): must show "-" (NOT 0.0%)
      rerender(
        <I18nProvider initialLocale="en">
          <FooterAndSnapshot
            footer={{
              ...EMPTY_FOOTER,
              credit_limit_total_minor: "100000",
              open_card_balance_total_minor: "0",
            }}
            rows={[cardWithUnknownBal, chargeCard, zeroLimitCard]}
            reportingCurrency="USD"
            reportingScale={2}
            isFiltered={false}
            showCardTotals={true}
            today="2026-11-26"
          />
        </I18nProvider>,
      );
      expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent(/Card utilization\s*-$/);

      // Contrast: limited card with genuine known $0 balance MUST show "0.0%"
      const cardWithKnownZero = makeAccountRow({
        ...cardWithUnknownBal,
        balance_minor: "0",
        converted_balance_minor: "0",
      });
      rerender(
        <I18nProvider initialLocale="en">
          <FooterAndSnapshot
            footer={{
              ...EMPTY_FOOTER,
              credit_limit_total_minor: "100000",
              open_card_balance_total_minor: "0",
            }}
            rows={[cardWithKnownZero, chargeCard]}
            reportingCurrency="USD"
            reportingScale={2}
            isFiltered={false}
            showCardTotals={true}
            today="2026-11-26"
          />
        </I18nProvider>,
      );
      expect(screen.getByTestId("footer-card-utilization")).toHaveTextContent("0.0%");
    });
  });
});
