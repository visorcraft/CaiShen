use std::error::Error;
use std::fmt;

use serde::{Deserialize, Serialize};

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
