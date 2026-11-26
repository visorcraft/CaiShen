import type { MinorUnitsString } from "@/ipc/types";

const ISO_CURRENCY_SCALES: Record<string, number> = {
  USD: 2,
  THB: 2,
  EUR: 2,
  GBP: 2,
  CAD: 2,
  AUD: 2,
  CHF: 2,
  SGD: 2,
  HKD: 2,
  CNY: 2,
  JPY: 0,
  KRW: 0,
  VND: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
};

export function defaultCurrencyScale(currencyCode: string): number {
  const upper = currencyCode.trim().toUpperCase();
  return ISO_CURRENCY_SCALES[upper] ?? 2;
}

/**
 * Converts a decimal integer string of minor units + currency scale into an
 * exact decimal string using BigInt arithmetic (NEVER JS `number` / float).
 *
 * Examples:
 *   minorUnitsToDecimalString("100000", 2) -> "1000.00"
 *   minorUnitsToDecimalString("-5", 2)     -> "-0.05"
 *   minorUnitsToDecimalString("900719925474099312", 2) -> "9007199254740993.12"
 */
export function minorUnitsToDecimalString(
  minorUnits: MinorUnitsString,
  scale: number,
): string {
  const trimmed = minorUnits.trim();
  const value = BigInt(trimmed);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const digits = abs.toString();

  if (scale <= 0) {
    return `${negative ? "-" : ""}${digits}`;
  }

  const padded = digits.padStart(scale + 1, "0");
  const intPart = padded.slice(0, padded.length - scale);
  const fracPart = padded.slice(padded.length - scale);
  return `${negative ? "-" : ""}${intPart}.${fracPart}`;
}

function isIsoCurrency(currencyCode: string, locale: string): boolean {
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    return false;
  }
  try {
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currencyCode,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Formats integer minor units (as a decimal string) for display using
 * `BigInt` -> exact decimal string -> ES2023 `Intl.NumberFormat.format(decimalString)`.
 * Never converts money to JS `number` or binary float.
 */
export function formatMoneyExact(
  minorUnits: MinorUnitsString | null | undefined,
  currencyCode: string,
  scale: number,
  locale: string,
  unknownFallback = "—",
): string {
  if (minorUnits === null || minorUnits === undefined || minorUnits.trim() === "") {
    return unknownFallback;
  }

  const decimalStr = minorUnitsToDecimalString(minorUnits, scale);
  const upperCode = currencyCode.trim().toUpperCase();

  if (isIsoCurrency(upperCode, locale)) {
    const formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: upperCode,
      minimumFractionDigits: scale,
      maximumFractionDigits: scale,
    });
    // ES2023 StringNumericLiteral overload preserves arbitrary BigInt decimal precision.
    return formatter.format(decimalStr as unknown as number);
  }

  const decimalFormatter = new Intl.NumberFormat(locale, {
    style: "decimal",
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  });
  return `${decimalFormatter.format(decimalStr as unknown as number)} ${upperCode}`;
}

/**
 * Formats an exact decimal input value for editing (no currency symbol or thousands separators).
 */
export function minorUnitsToEditableString(
  minorUnits: MinorUnitsString | null | undefined,
  scale: number,
): string {
  if (minorUnits === null || minorUnits === undefined || minorUnits.trim() === "") {
    return "";
  }
  return minorUnitsToDecimalString(minorUnits, scale);
}

/**
 * Sanitizes pasted or typed money input by stripping currency symbols, currency codes,
 * whitespace, and locale thousands separators before calling `parse_money_input` in Rust.
 *
 * Examples:
 *   "$1,234.56"      -> "1234.56"
 *   "฿12,500.00"     -> "12500.00"
 *   "($1,000.00)"    -> "-1000.00"
 *   "EUR 1.234,56"   -> "1234.56"
 *   "USD 10 000.50"  -> "10000.50"
 */
export function sanitizeMoneyInputForParse(raw: string, uiLocale: string): string {
  let text = raw.trim();
  if (!text) {
    return "";
  }

  // Handle accounting negatives like "($1,000.00)"
  let accountingNegative = false;
  if (text.startsWith("(") && text.endsWith(")")) {
    accountingNegative = true;
    text = text.slice(1, -1).trim();
  }

  // Strip unicode currency symbols ($, ฿, €, £, ¥, etc.) and leading/trailing ISO codes.
  text = text.replace(/\p{Sc}/gu, "");
  text = text.replace(/^[A-Za-z]{2,5}\s+/u, "").replace(/\s+[A-Za-z]{2,5}$/u, "");
  // Strip whitespace / non-breaking spaces / thin spaces / underscores used as grouping.
  text = text.replace(/[\s\u00A0\u202F_]+/g, "");

  // Normalize unicode minus signs (U+2212, en/em dash) to ASCII hyphen.
  text = text.replace(/[\u2212\u2013\u2014]/g, "-");

  // Detect active locale's decimal/group separators.
  let localeDecimal = ".";
  try {
    const parts = new Intl.NumberFormat(uiLocale).formatToParts(1234.5);
    const dec = parts.find((p) => p.type === "decimal")?.value;
    if (dec) {
      localeDecimal = dec;
    }
  } catch {
    localeDecimal = ".";
  }

  const hasComma = text.includes(",");
  const hasDot = text.includes(".");

  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal separator.
    const lastComma = text.lastIndexOf(",");
    const lastDot = text.lastIndexOf(".");
    if (lastComma > lastDot) {
      // European style: 1.234,56
      text = text.replaceAll(".", "").replace(",", ".");
    } else {
      // Anglo / Thai style: 1,234.56
      text = text.replaceAll(",", "");
    }
  } else if (hasComma) {
    const commaParts = text.split(",");
    const looksLikeThousands =
      commaParts.length > 2 ||
      (commaParts.length === 2 &&
        (commaParts[1]?.length ?? 0) === 3 &&
        localeDecimal !== ",");
    if (looksLikeThousands) {
      text = text.replaceAll(",", "");
    } else if (localeDecimal === "," && commaParts.length === 2) {
      text = text.replace(",", ".");
    } else {
      text = text.replaceAll(",", "");
    }
  }

  if (accountingNegative && !text.startsWith("-")) {
    text = `-${text}`;
  }

  return text;
}

/**
 * Formats an exact civil date (`YYYY-MM-DD`) in UTC so local device time zones
 * never shift the calendar date (`SPEC.md` section 5, ADR 0001).
 */
export function formatCivilDate(
  isoDate: string | null | undefined,
  locale: string,
  emptyFallback = "—",
): string {
  if (!isoDate) {
    return emptyFallback;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return isoDate;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(utcDate);
  } catch {
    return isoDate;
  }
}

/**
 * Formats credit utilization (0..1+) as a localized percentage string without
 * showing anything when credit limit is absent or zero.
 */
export function formatUtilization(
  utilization: number | null | undefined,
  locale: string,
  emptyFallback = "—",
): string {
  if (utilization === null || utilization === undefined || !Number.isFinite(utilization)) {
    return emptyFallback;
  }
  return new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(utilization);
}

/**
 * Computes exact utilization ratio from BigInt minor units when backend omits it,
 * returning null when credit limit is absent or <= 0 (`SPEC.md` section 8).
 */
export function computeUtilizationRatio(
  balanceMinor: MinorUnitsString | null | undefined,
  creditLimitMinor: MinorUnitsString | null | undefined,
): number | null {
  if (!balanceMinor || !creditLimitMinor) {
    return null;
  }
  try {
    const balance = BigInt(balanceMinor);
    const limit = BigInt(creditLimitMinor);
    if (limit <= 0n) {
      return null;
    }
    // Scale by 10_000 in BigInt first to compute basis points accurately for display.
    const basisPoints = (balance * 10000n) / limit;
    return Number(basisPoints) / 10000;
  } catch {
    return null;
  }
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x === 0n ? 1n : x;
}

/**
 * Parses a positive decimal quote rate string (e.g. "0.03", "60000", "1.25")
 * into reduced positive integer strings `{ numerator, denominator }` using BigInt only.
 */
export function decimalRateToRationalStrings(
  raw: string,
): { numerator: string; denominator: string } | null {
  const cleaned = raw.trim().replaceAll(",", "");
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) {
    return null;
  }
  const intPart = match[1] ?? "0";
  const fracPart = match[2] ?? "";
  const den = 10n ** BigInt(fracPart.length);
  const num = BigInt(intPart) * den + BigInt(fracPart || "0");
  if (num <= 0n || den <= 0n) {
    return null;
  }
  const g = gcdBigInt(num, den);
  return {
    numerator: (num / g).toString(),
    denominator: (den / g).toString(),
  };
}

/**
 * Formats an exact integer ratio (`numerator / denominator`) without binary floats.
 * If the reduced denominator has only factors of 2 and 5, formats as exact decimal;
 * otherwise renders `numerator / denominator`.
 */
export function formatRationalRate(numerator: string, denominator: string): string {
  try {
    const num = BigInt(numerator.trim());
    const den = BigInt(denominator.trim());
    if (den <= 0n) {
      return `${numerator}/${denominator}`;
    }
    const g = gcdBigInt(num, den);
    const rNum = num / g;
    const rDen = den / g;
    if (rDen === 1n) {
      return rNum.toString();
    }
    let tmp = rDen;
    let twos = 0;
    let fives = 0;
    while (tmp % 2n === 0n) {
      tmp /= 2n;
      twos += 1;
    }
    while (tmp % 5n === 0n) {
      tmp /= 5n;
      fives += 1;
    }
    if (tmp !== 1n) {
      return `${rNum.toString()}/${rDen.toString()}`;
    }
    const scale = Math.max(twos, fives);
    const mult = (2n ** BigInt(scale - twos)) * (5n ** BigInt(scale - fives));
    const scaled = (rNum * mult).toString().padStart(scale + 1, "0");
    const whole = scaled.slice(0, scaled.length - scale);
    const frac = scaled.slice(scaled.length - scale).replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : whole;
  } catch {
    return `${numerator}/${denominator}`;
  }
}
