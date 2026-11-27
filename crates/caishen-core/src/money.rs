use std::error::Error;
use std::fmt;

use serde::{Deserialize, Serialize};

/// Maximum supported decimal scale for any currency or user-defined unit.
pub const MAX_CURRENCY_SCALE: u32 = 18;

/// Returns the canonical ISO 4217 decimal scale for known fiat currency codes, or `None` for
/// user-defined units (such as `BTC`, `ETH`, or custom commodities).
pub fn iso4217_currency_scale(code: &str) -> Option<u32> {
    match code.trim().to_ascii_uppercase().as_str() {
        // 0-decimal ISO 4217 currencies.
        "BIF" | "CLP" | "DJF" | "GNF" | "ISK" | "JPY" | "KMF" | "KRW" | "PYG" | "RWF"
        | "UGX" | "UYI" | "VND" | "VUV" | "XAF" | "XOF" | "XPF" => Some(0),
        // 3-decimal ISO 4217 currencies.
        "BHD" | "IQD" | "JOD" | "KWD" | "LYD" | "OMR" | "TND" => Some(3),
        // 4-decimal ISO 4217 unit of account codes.
        "CLF" | "UYW" => Some(4),
        // Standard 2-decimal ISO 4217 currencies.
        "AED" | "AFN" | "ALL" | "AMD" | "ANG" | "AOA" | "ARS" | "AUD" | "AWG" | "AZN"
        | "BAM" | "BBD" | "BDT" | "BGN" | "BMD" | "BND" | "BOB" | "BRL" | "BSD" | "BTN"
        | "BWP" | "BYN" | "BZD" | "CAD" | "CDF" | "CHF" | "CNY" | "COP" | "CRC" | "CUP"
        | "CVE" | "CZK" | "DKK" | "DOP" | "DZD" | "EGP" | "ERN" | "ETB" | "EUR" | "FJD"
        | "FKP" | "GBP" | "GEL" | "GHS" | "GIP" | "GMD" | "GTQ" | "GYD" | "HKD" | "HNL"
        | "HRK" | "HTG" | "HUF" | "IDR" | "ILS" | "INR" | "IRR" | "JMD" | "KES" | "KGS"
        | "KHR" | "KPW" | "KYD" | "KZT" | "LAK" | "LBP" | "LKR" | "LRD" | "LSL" | "MAD"
        | "MDL" | "MGA" | "MKD" | "MMK" | "MNT" | "MOP" | "MRU" | "MUR" | "MVR" | "MWK"
        | "MXN" | "MYR" | "MZN" | "NAD" | "NGN" | "NIO" | "NOK" | "NPR" | "NZD" | "PAB"
        | "PEN" | "PGK" | "PHP" | "PKR" | "PLN" | "QAR" | "RON" | "RSD" | "RUB" | "SAR"
        | "SBD" | "SCR" | "SDG" | "SEK" | "SGD" | "SHP" | "SLE" | "SLL" | "SOS" | "SRD"
        | "SSP" | "STN" | "SVC" | "SYP" | "SZL" | "THB" | "TJS" | "TMT" | "TOP" | "TRY"
        | "TTD" | "TWD" | "TZS" | "UAH" | "USD" | "UYU" | "UZS" | "VES" | "WST" | "XCD"
        | "YER" | "ZAR" | "ZMW" | "ZWL" => Some(2),
        _ => None,
    }
}

/// Errors returned by exact minor-unit money calculations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MoneyError {
    /// The result or an intermediate value does not fit in the target integer range.
    Overflow,
    /// A denominator, rate, or share weight is invalid (e.g. zero, negative, or empty).
    BadRatio,
}

impl fmt::Display for MoneyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MoneyError::Overflow => write!(f, "money calculation overflowed"),
            MoneyError::BadRatio => write!(f, "invalid ratio or share weights"),
        }
    }
}

impl Error for MoneyError {}

/// Payment or income cadence for monthly share calculations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Cadence {
    Weekly,
    Monthly,
    Quarterly,
    Yearly,
    TimesPerYear(u32),
}

fn gcd_u128(mut a: u128, mut b: u128) -> u128 {
    while b != 0 {
        let r = a % b;
        a = b;
        b = r;
    }
    a
}

fn scale_numerator_by_pow10(
    mut num: i128,
    mut den: i128,
    exp: u32,
) -> Result<(i128, i128), MoneyError> {
    let mut twos = exp;
    while twos > 0 && den % 2 == 0 {
        den /= 2;
        twos -= 1;
    }
    if twos >= 127 {
        return Err(MoneyError::Overflow);
    }
    num = num
        .checked_mul(1i128 << twos)
        .ok_or(MoneyError::Overflow)?;

    let mut fives = exp;
    while fives > 0 && den % 5 == 0 {
        den /= 5;
        fives -= 1;
    }
    if fives > 54 {
        return Err(MoneyError::Overflow);
    }
    let pow5 = 5i128.checked_pow(fives).ok_or(MoneyError::Overflow)?;
    num = num.checked_mul(pow5).ok_or(MoneyError::Overflow)?;

    Ok((num, den))
}

/// Divides `numerator` by a positive `denominator`, rounding half away from zero into `i64`.
pub fn round_half_away(numerator: i128, denominator: i128) -> Result<i64, MoneyError> {
    if denominator <= 0 {
        return Err(MoneyError::BadRatio);
    }
    let negative = numerator < 0;
    let abs_num = numerator.unsigned_abs();
    let den = denominator as u128;

    let mut quotient = abs_num / den;
    let remainder = abs_num % den;
    // `den <= i128::MAX as u128`, so `remainder * 2` cannot overflow `u128`.
    if remainder * 2 >= den {
        quotient += 1;
    }

    if negative {
        if quotient == 0 {
            Ok(0)
        } else if quotient == i64::MIN.unsigned_abs() as u128 {
            Ok(i64::MIN)
        } else if quotient <= i64::MAX as u128 {
            Ok(-(quotient as i64))
        } else {
            Err(MoneyError::Overflow)
        }
    } else {
        i64::try_from(quotient).map_err(|_| MoneyError::Overflow)
    }
}

/// Converts a major-unit quote rate (`rate_num / rate_den`) into a reduced minor-unit ratio
/// `(reporting_minor_per_native_minor_num, reporting_minor_per_native_minor_den)` by applying
/// `10^quote_scale / 10^base_scale` before any rounding.
pub fn minor_ratio(
    rate_num: i128,
    rate_den: i128,
    base_scale: u32,
    quote_scale: u32,
) -> Result<(i128, i128), MoneyError> {
    if rate_den <= 0 || rate_num < 0 {
        return Err(MoneyError::BadRatio);
    }
    if base_scale > MAX_CURRENCY_SCALE || quote_scale > MAX_CURRENCY_SCALE {
        return Err(MoneyError::Overflow);
    }
    if rate_num == 0 {
        return Ok((0, 1));
    }

    let g = gcd_u128(rate_num as u128, rate_den as u128) as i128;
    let num = rate_num / g;
    let den = rate_den / g;

    if quote_scale >= base_scale {
        scale_numerator_by_pow10(num, den, quote_scale - base_scale)
    } else {
        let (new_den, new_num) = scale_numerator_by_pow10(den, num, base_scale - quote_scale)?;
        Ok((new_num, new_den))
    }
}

/// Converts a single native minor-unit amount using a minor-unit ratio, rounding once
/// half away from zero.
pub fn convert_minor(
    native_minor: i64,
    reporting_per_native_num: i128,
    reporting_per_native_den: i128,
) -> Result<i64, MoneyError> {
    if reporting_per_native_den <= 0 || reporting_per_native_num < 0 {
        return Err(MoneyError::BadRatio);
    }
    if native_minor == 0 || reporting_per_native_num == 0 {
        return Ok(0);
    }

    let g1 = gcd_u128(
        reporting_per_native_num as u128,
        reporting_per_native_den as u128,
    ) as i128;
    let num = reporting_per_native_num / g1;
    let den = reporting_per_native_den / g1;

    let g2 = gcd_u128(native_minor.unsigned_abs() as u128, den as u128) as i128;
    let reduced_native = (native_minor as i128) / g2;
    let reduced_den = den / g2;

    let scaled = reduced_native
        .checked_mul(num)
        .ok_or(MoneyError::Overflow)?;
    round_half_away(scaled, reduced_den)
}

/// Splits an already-rounded total across strictly positive owner weights.
/// Any leftover minor units go to index 0 (the primary owner) so the shares sum to `total_minor`.
pub fn split_joint(total_minor: i64, shares: &[i64]) -> Result<Vec<i64>, MoneyError> {
    if shares.is_empty() || shares.iter().any(|&share| share <= 0) {
        return Err(MoneyError::BadRatio);
    }

    let weight: i128 = shares.iter().map(|&share| share as i128).sum();
    let total = total_minor as i128;

    let mut parts = Vec::with_capacity(shares.len());
    let mut sum: i128 = 0;
    for &share in shares {
        let part = (total * (share as i128)) / weight;
        let part_i64 = i64::try_from(part).map_err(|_| MoneyError::Overflow)?;
        sum += part;
        parts.push(part_i64);
    }

    let leftover = total - sum;
    let primary = (parts[0] as i128)
        .checked_add(leftover)
        .ok_or(MoneyError::Overflow)?;
    parts[0] = i64::try_from(primary).map_err(|_| MoneyError::Overflow)?;
    Ok(parts)
}

/// Computes the monthly share of a budget or income amount, rounding once half away from zero.
pub fn monthly_share(amount_minor: i64, cadence: Cadence) -> Result<i64, MoneyError> {
    let amount = amount_minor as i128;
    match cadence {
        Cadence::Monthly => Ok(amount_minor),
        Cadence::Weekly => round_half_away(amount * 52, 12),
        Cadence::Quarterly => round_half_away(amount, 3),
        Cadence::Yearly => round_half_away(amount, 12),
        Cadence::TimesPerYear(n) => round_half_away(amount * (n as i128), 12),
    }
}

/// Computes credit-card utilization (`balance / limit`) when balance is known and limit is
/// strictly positive. Returns `None` when limit is absent or zero, or balance is unknown.
pub fn credit_utilization(
    balance_minor: Option<i64>,
    credit_limit_minor: Option<i64>,
) -> Option<f64> {
    let balance = balance_minor?;
    let limit = credit_limit_minor?;
    if limit <= 0 {
        return None;
    }
    Some(balance as f64 / limit as f64)
}

/// Parses a normalized ASCII decimal string into exact `i64` minor units for `scale` decimal
/// places using checked integer arithmetic (never binary floats).
///
/// Accepts optional leading/trailing ASCII whitespace and an optional `+` or `-` sign.
/// Rejects empty strings, non-digit characters, multiple decimal points, more than `scale`
/// fractional digits (`MoneyError::BadRatio`), or values outside `i64::MIN..=i64::MAX`
/// (`MoneyError::Overflow`).
pub fn parse_minor_units(input: &str, scale: u32) -> Result<i64, MoneyError> {
    if scale > MAX_CURRENCY_SCALE {
        return Err(MoneyError::BadRatio);
    }
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(MoneyError::BadRatio);
    }

    let (negative, rest) = if let Some(stripped) = trimmed.strip_prefix('-') {
        (true, stripped)
    } else if let Some(stripped) = trimmed.strip_prefix('+') {
        (false, stripped)
    } else {
        (false, trimmed)
    };

    if rest.is_empty() {
        return Err(MoneyError::BadRatio);
    }

    let mut parts = rest.split('.');
    let whole_str = parts.next().unwrap_or("");
    let frac_str = parts.next();
    if parts.next().is_some() {
        return Err(MoneyError::BadRatio);
    }

    let frac = frac_str.unwrap_or("");
    if whole_str.is_empty() && frac.is_empty() {
        return Err(MoneyError::BadRatio);
    }
    if !whole_str.bytes().all(|b| b.is_ascii_digit())
        || !frac.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(MoneyError::BadRatio);
    }
    if frac.len() > scale as usize {
        return Err(MoneyError::BadRatio);
    }

    let mut whole: u128 = 0;
    for b in whole_str.bytes() {
        let digit = (b - b'0') as u128;
        whole = whole
            .checked_mul(10)
            .and_then(|v| v.checked_add(digit))
            .ok_or(MoneyError::Overflow)?;
    }

    let mut mag: u128 = whole;
    if scale > 0 {
        let mut frac_val: u128 = 0;
        for b in frac.bytes() {
            let digit = (b - b'0') as u128;
            frac_val = frac_val
                .checked_mul(10)
                .and_then(|v| v.checked_add(digit))
                .ok_or(MoneyError::Overflow)?;
        }
        let pad = (scale as usize) - frac.len();
        for _ in 0..pad {
            frac_val = frac_val.checked_mul(10).ok_or(MoneyError::Overflow)?;
        }
        if mag > 0 {
            let pow10 = 10u128.checked_pow(scale).ok_or(MoneyError::Overflow)?;
            mag = mag.checked_mul(pow10).ok_or(MoneyError::Overflow)?;
        }
        mag = mag.checked_add(frac_val).ok_or(MoneyError::Overflow)?;
    }

    if negative {
        if mag == 0 {
            Ok(0)
        } else if mag == i64::MIN.unsigned_abs() as u128 {
            Ok(i64::MIN)
        } else if mag <= i64::MAX as u128 {
            Ok(-(mag as i64))
        } else {
            Err(MoneyError::Overflow)
        }
    } else {
        i64::try_from(mag).map_err(|_| MoneyError::Overflow)
    }
}

/// Formats exact `i64` minor units as a canonical ASCII decimal string with `scale` fractional
/// digits, without using binary floats. Rejects `scale > MAX_CURRENCY_SCALE`.
pub fn try_format_minor_units(amount: i64, scale: u32) -> Result<String, MoneyError> {
    if scale > MAX_CURRENCY_SCALE {
        return Err(MoneyError::BadRatio);
    }
    if scale == 0 {
        return Ok(amount.to_string());
    }
    let sign = if amount < 0 { "-" } else { "" };
    let digits = amount.unsigned_abs().to_string();
    let scale_usize = scale as usize;
    if digits.len() <= scale_usize {
        let zeros = "0".repeat(scale_usize - digits.len());
        Ok(format!("{sign}0.{zeros}{digits}"))
    } else {
        let split_at = digits.len() - scale_usize;
        let (whole, frac) = digits.split_at(split_at);
        Ok(format!("{sign}{whole}.{frac}"))
    }
}

/// Formats exact `i64` minor units as a canonical ASCII decimal string with `scale` fractional
/// digits, without using binary floats.
///
/// Panics if `scale > MAX_CURRENCY_SCALE` (`18`) to prevent unbounded zero-padding allocation.
pub fn format_minor_units(amount: i64, scale: u32) -> String {
    try_format_minor_units(amount, scale)
        .expect("currency scale must not exceed MAX_CURRENCY_SCALE")
}
