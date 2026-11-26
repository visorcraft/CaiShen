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
        let max_day = Self::days_in_month(year, month);
        if day < 1 || day > max_day {
            return None;
        }
        Some(Self { year, month, day })
    }

    /// Parses a strict `YYYY-MM-DD` civil date string.
    pub fn parse_iso(value: &str) -> Option<Self> {
        let bytes = value.as_bytes();
        if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
            return None;
        }
        let year: i32 = value[0..4].parse().ok()?;
        let month: u8 = value[5..7].parse().ok()?;
        let day: u8 = value[8..10].parse().ok()?;
        Self::try_from_ymd(year, month, day)
    }

    pub const fn year(self) -> i32 {
        self.year
    }

    pub const fn month(self) -> u8 {
        self.month
    }

    pub const fn day(self) -> u8 {
        self.day
    }

    pub const fn is_leap_year(year: i32) -> bool {
        (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
    }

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
