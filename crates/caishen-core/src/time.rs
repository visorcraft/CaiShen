use std::fmt;

use serde::{Deserialize, Serialize};

/// A civil calendar date (year, month, day) with no time zone or timestamp.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Date {
    year: i32,
    month: u8,
    day: u8,
}

impl Date {
    /// Constructs a validated civil date.
    ///
    /// # Panics
    ///
    /// Panics if `month` is outside `1..=12` or `day` is outside `1..=days_in_month(year, month)`.
    pub fn from_ymd(year: i32, month: u8, day: u8) -> Self {
        Self::try_from_ymd(year, month, day).expect("invalid civil date")
    }

    /// Constructs a civil date if `(year, month, day)` is a valid Gregorian calendar date.
    pub fn try_from_ymd(year: i32, month: u8, day: u8) -> Option<Self> {
        if !(1..=12).contains(&month) {
            return None;
        }
        if !(1..=Self::days_in_month(year, month)).contains(&day) {
            return None;
        }
        Some(Self { year, month, day })
    }

    /// Parses a strict `YYYY-MM-DD` civil date string (4 ASCII year digits, 2 ASCII month digits,
    /// 2 ASCII day digits; rejects signed tokens such as `+` or `-` in numeric fields).
    pub fn parse_iso(value: &str) -> Option<Self> {
        let b = value.as_bytes();
        if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
            return None;
        }
        let (year_digits, month_digits, day_digits) = (&b[..4], &b[5..7], &b[8..10]);
        if !year_digits.iter().all(u8::is_ascii_digit)
            || !month_digits.iter().all(u8::is_ascii_digit)
            || !day_digits.iter().all(u8::is_ascii_digit)
        {
            return None;
        }
        let year = year_digits
            .iter()
            .fold(0i32, |acc, &d| acc * 10 + i32::from(d - b'0'));
        let month = month_digits
            .iter()
            .fold(0u8, |acc, &d| acc * 10 + (d - b'0'));
        let day = day_digits
            .iter()
            .fold(0u8, |acc, &d| acc * 10 + (d - b'0'));
        Self::try_from_ymd(year, month, day)
    }

    /// Returns the proleptic Gregorian year.
    pub const fn year(self) -> i32 {
        self.year
    }

    /// Returns the month in `1..=12`.
    pub const fn month(self) -> u8 {
        self.month
    }

    /// Returns the day of month in `1..=days_in_month(year, month)`.
    pub const fn day(self) -> u8 {
        self.day
    }

    /// Returns `true` when `year` is a leap year in the proleptic Gregorian calendar.
    pub const fn is_leap_year(year: i32) -> bool {
        (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
    }

    /// Returns the number of days in `month` for `year`, or `0` when `month` is outside `1..=12`.
    pub const fn days_in_month(year: i32, month: u8) -> u8 {
        match month {
            1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
            4 | 6 | 9 | 11 => 30,
            2 => {
                if Self::is_leap_year(year) {
                    29
                } else {
                    28
                }
            }
            _ => 0,
        }
    }

    /// Returns `(month_start, month_end)` for a valid `(year, month)`.
    pub fn month_bounds(year: i32, month: u8) -> Option<(Self, Self)> {
        let start = Self::try_from_ymd(year, month, 1)?;
        let end = Self::try_from_ymd(year, month, Self::days_in_month(year, month))?;
        Some((start, end))
    }

    /// Number of civil days since `1970-01-01` (signed).
    pub fn days_since_unix_epoch(self) -> i64 {
        let y = self.year as i64 - if self.month <= 2 { 1 } else { 0 };
        let era = y.div_euclid(400);
        let yoe = y.rem_euclid(400);
        let m = self.month as i64;
        let d = self.day as i64;
        let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146_097 + doe - 719_468
    }

    /// Signed whole days elapsed from `earlier` to `self`.
    pub fn days_since(self, earlier: Self) -> i64 {
        self.days_since_unix_epoch() - earlier.days_since_unix_epoch()
    }

    /// Reconstructs a civil calendar date from signed whole days since `1970-01-01`
    /// (Howard Hinnant's exact Gregorian civil-from-days algorithm).
    ///
    /// Returns `None` if the resulting year falls outside valid 4-digit ISO years (`0..=9999`).
    pub fn from_days_since_unix_epoch(days: i64) -> Option<Self> {
        let z = days.checked_add(719_468)?;
        let era = z.div_euclid(146_097);
        let doe = z.rem_euclid(146_097) as u64; // [0, 146096]
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
        let y = (yoe as i64).checked_add(era.checked_mul(400)?)?;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
        let mp = (5 * doy + 2) / 153; // [0, 11]
        let d = doy - (153 * mp + 2) / 5 + 1; // [1, 31]
        let m = if mp < 10 { mp + 3 } else { mp - 9 }; // [1, 12]
        let year = y.checked_add(if m <= 2 { 1 } else { 0 })?;
        if !(0..=9999).contains(&year) {
            return None;
        }
        Self::try_from_ymd(year as i32, m as u8, d as u8)
    }

    /// Adds signed whole calendar `days` to `self`, returning `None` on overflow or out-of-range year.
    pub fn add_days(self, days: i64) -> Option<Self> {
        self.days_since_unix_epoch()
            .checked_add(days)
            .and_then(Self::from_days_since_unix_epoch)
    }
}

impl fmt::Display for Date {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:04}-{:02}-{:02}", self.year, self.month, self.day)
    }
}

/// Computes civil "today" in the given IANA time zone (e.g. `"America/Chicago"`).
#[cfg(feature = "engine")]
pub fn today_in_time_zone(time_zone: &str) -> Result<Date, crate::BookError> {
    use chrono::{Datelike, Utc};
    let tz: chrono_tz::Tz = time_zone
        .parse()
        .map_err(|_| crate::BookError::Other(format!("unknown time zone: {time_zone}")))?;
    let local = Utc::now().with_timezone(&tz);
    Ok(Date::from_ymd(
        local.year(),
        local.month() as u8,
        local.day() as u8,
    ))
}

#[cfg(test)]
mod tests {
    use super::Date;

    #[test]
    fn parse_iso_and_month_lengths_follow_the_proleptic_gregorian_calendar() {
        assert_eq!(Date::parse_iso("2024-02-29").unwrap().day(), 29);
        assert_eq!(Date::parse_iso("2026-02-29"), None);
        assert_eq!(Date::parse_iso("2026-00-01"), None);
        assert_eq!(Date::parse_iso("2026-13-01"), None);
        assert_eq!(Date::parse_iso("2026-4-01"), None);
        assert_eq!(Date::parse_iso("2026-+1-01"), None);
        assert_eq!(Date::days_in_month(2024, 2), 29);
        assert_eq!(Date::days_in_month(1900, 2), 28);
        assert_eq!(Date::days_in_month(2000, 2), 29);
        assert_eq!(Date::days_in_month(2026, 0), 0);
    }
}
