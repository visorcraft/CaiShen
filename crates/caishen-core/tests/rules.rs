use caishen_core::*;

#[test]
fn half_away_ties_move_away_from_zero() {
    assert_eq!(round_half_away(5, 2).unwrap(), 3);
    assert_eq!(round_half_away(-5, 2).unwrap(), -3);
    assert_eq!(round_half_away(1, 2).unwrap(), 1);
}

#[test]
fn each_amount_rounds_before_the_sum() {
    let left = convert_minor(1, 1, 2).unwrap();
    let right = convert_minor(1, 1, 2).unwrap();
    assert_eq!(left, 1);
    assert_eq!(right, 1);
    assert_eq!(left + right, 2);
}

#[test]
fn scales_apply_before_the_single_rounding() {
    // 67/10000 of a major unit, base scale 0, quote scale 2 -> 67 quote minor per 100 native minor.
    let (num, den) = minor_ratio(67, 10_000, 0, 2).unwrap();
    assert_eq!(
        convert_minor(1, num, den).unwrap(),
        round_half_away(67, 100).unwrap()
    );
}

#[test]
fn joint_split_of_i64_max_does_not_overflow() {
    let parts = split_joint(i64::MAX, &[2, 2]).unwrap();
    let sum: i128 = parts.iter().map(|part| *part as i128).sum();
    assert_eq!(sum, i64::MAX as i128);
}

#[test]
fn joint_leftover_minor_unit_goes_to_the_primary() {
    assert_eq!(split_joint(100, &[1, 1, 1]).unwrap(), vec![34, 33, 33]);
}

#[test]
fn weekly_share_is_amount_times_52_over_12_rounded_once() {
    assert_eq!(
        monthly_share(100, Cadence::Weekly).unwrap(),
        round_half_away(100 * 52, 12).unwrap()
    );
    assert_eq!(
        monthly_share(100, Cadence::Quarterly).unwrap(),
        round_half_away(100, 3).unwrap()
    );
    assert_eq!(
        monthly_share(100, Cadence::Yearly).unwrap(),
        round_half_away(100, 12).unwrap()
    );
    assert_eq!(
        monthly_share(100, Cadence::TimesPerYear(2)).unwrap(),
        round_half_away(200, 12).unwrap()
    );
    assert_eq!(monthly_share(100, Cadence::Monthly).unwrap(), 100);
}

#[test]
fn passphrase_rules() {
    assert_eq!(passphrase_accepted("", ""), Err(PassphraseReject::Empty));
    assert_eq!(
        passphrase_accepted("too-sht", "too-sht"),
        Err(PassphraseReject::TooShort)
    );
    assert!(passphrase_accepted("pass1234", "pass5678").is_err());
    assert!(passphrase_accepted("pass1234", "pass1234").is_ok());
    assert!(passphrase_accepted("correct-horse", "other-horse").is_err());
    assert!(passphrase_accepted("correct-horse", "correct-horse").is_ok());
}

#[test]
fn unknown_balance_overrides_a_fresh_date() {
    assert_eq!(staleness(false, Some(0), 14, 30), Staleness::Unknown);
    assert_eq!(staleness(true, Some(14), 14, 30), Staleness::Fresh);
    assert_eq!(staleness(true, Some(15), 14, 30), Staleness::Aging);
    assert_eq!(staleness(true, Some(31), 14, 30), Staleness::Stale);
    assert_eq!(staleness(true, None, 14, 30), Staleness::Stale);
}

#[test]
fn prepaid_and_employment_use_the_selected_month() {
    let march = Date::from_ymd(2026, 3, 1);
    let march_end = Date::from_ymd(2026, 3, 31);
    assert!(!prepaid_skips_month(Date::from_ymd(2026, 3, 15), march_end));
    assert!(prepaid_skips_month(march_end, march_end));
    assert!(employment_counts(
        Date::from_ymd(2026, 3, 20),
        Some(Date::from_ymd(2026, 3, 2)),
        march,
        march_end
    ));
    assert!(!employment_counts(
        Date::from_ymd(2026, 4, 1),
        None,
        march,
        march_end
    ));
}

#[test]
fn unlinked_tax_payment_skips_an_unknown_installment() {
    let mut rows = vec![
        Installment {
            due: Date::from_ymd(2026, 4, 15),
            amount_due: None,
            linked_net: 0,
        },
        Installment {
            due: Date::from_ymd(2026, 6, 15),
            amount_due: Some(100),
            linked_net: 40,
        },
    ];
    allocate_unlinked(&mut rows, 80);
    assert_eq!(rows[0].linked_net, 0);
    assert_eq!(rows[1].linked_net, 100);
}

#[test]
fn year_credit_uses_all_net_paid_against_known_dues() {
    // Linked 150 against a 100 due, plus unlinked 80, and a second known due of 100.
    // Known dues are 200. Net paid is 230. Credit is 30, not the spill leftover.
    assert_eq!(year_credit(200, 230), 30);
    assert_eq!(year_credit(200, 80), 0);
}

#[test]
fn contribution_room_is_shared_by_the_primary_owner() {
    let roth = SubtypeId(1);
    let custom = SubtypeId(9);
    let posted = vec![
        Contribution {
            primary_owner: PersonId(1),
            subtype: roth,
            tax_year: 2026,
            source: Source::Employee,
            amount: 400,
        },
        Contribution {
            primary_owner: PersonId(1),
            subtype: roth,
            tax_year: 2026,
            source: Source::Employer,
            amount: 900,
        },
        Contribution {
            primary_owner: PersonId(1),
            subtype: roth,
            tax_year: 2026,
            source: Source::Rollover,
            amount: 5000,
        },
        Contribution {
            primary_owner: PersonId(2),
            subtype: roth,
            tax_year: 2026,
            source: Source::Employee,
            amount: 100,
        },
        Contribution {
            primary_owner: PersonId(1),
            subtype: custom,
            tax_year: 2026,
            source: Source::Employee,
            amount: 50,
        },
    ];
    assert_eq!(employee_room(7000, &posted, PersonId(1), roth, 2026), 6600);
    assert_eq!(employee_room(1000, &posted, PersonId(1), custom, 2026), 950);
}

// --- Edge-case tests ---

#[test]
fn round_half_away_edge_cases_and_overflow() {
    // Zero and negative denominators are rejected.
    assert_eq!(round_half_away(5, 0), Err(MoneyError::BadRatio));
    assert_eq!(round_half_away(5, -2), Err(MoneyError::BadRatio));
    assert_eq!(round_half_away(0, 0), Err(MoneyError::BadRatio));
    assert_eq!(round_half_away(0, -1), Err(MoneyError::BadRatio));

    // Negative ties and non-ties.
    assert_eq!(round_half_away(-1, 2), Ok(-1));
    assert_eq!(round_half_away(-3, 2), Ok(-2));
    assert_eq!(round_half_away(1, 3), Ok(0));
    assert_eq!(round_half_away(-1, 3), Ok(0));
    assert_eq!(round_half_away(2, 3), Ok(1));
    assert_eq!(round_half_away(-2, 3), Ok(-1));
    assert_eq!(round_half_away(0, 5), Ok(0));

    // i128::MIN safety: must never panic on abs().
    assert_eq!(round_half_away(i128::MIN, 1), Err(MoneyError::Overflow));
    assert_eq!(round_half_away(i128::MIN, 1i128 << 64), Ok(i64::MIN));

    // Large denominators must not overflow remainder * 2.
    assert_eq!(round_half_away(i128::MAX - 1, i128::MAX), Ok(1));
    assert_eq!(round_half_away(i128::MIN + 1, i128::MAX), Ok(-1));
    assert_eq!(round_half_away(i128::MAX, 1), Err(MoneyError::Overflow));

    // Exact i64 boundaries and rounding past them.
    assert_eq!(round_half_away(i64::MAX as i128, 1), Ok(i64::MAX));
    assert_eq!(round_half_away(i64::MIN as i128, 1), Ok(i64::MIN));
    assert_eq!(
        round_half_away((i64::MAX as i128) * 2 + 1, 2),
        Err(MoneyError::Overflow)
    );
    assert_eq!(
        round_half_away((i64::MIN as i128) * 2 - 1, 2),
        Err(MoneyError::Overflow)
    );
}

#[test]
fn minor_ratio_and_convert_minor_scales_and_errors() {
    // Bad ratios.
    assert_eq!(minor_ratio(100, 0, 2, 2), Err(MoneyError::BadRatio));
    assert_eq!(minor_ratio(100, -1, 2, 2), Err(MoneyError::BadRatio));
    assert_eq!(minor_ratio(-100, 1, 2, 2), Err(MoneyError::BadRatio));
    assert_eq!(convert_minor(100, 1, 0), Err(MoneyError::BadRatio));
    assert_eq!(convert_minor(100, 1, -2), Err(MoneyError::BadRatio));
    assert_eq!(convert_minor(100, -1, 2), Err(MoneyError::BadRatio));

    // Equal scales preserve ratio.
    let (num, den) = minor_ratio(125, 100, 2, 2).unwrap();
    assert_eq!(convert_minor(1000, num, den), Ok(1250));

    // Larger base_scale than quote_scale (e.g. 8-decimal unit at 50000 USD -> 2-decimal cents).
    // 100_000_000 base minor = 1 major = 5_000_000 quote minor.
    let (num, den) = minor_ratio(50_000, 1, 8, 2).unwrap();
    assert_eq!(convert_minor(100_000_000, num, den), Ok(5_000_000));
    assert_eq!(convert_minor(10, num, den), Ok(1)); // 10 * 50000 / 10^6 = 0.5 -> 1

    // Negative native minor rounds half away from zero.
    assert_eq!(convert_minor(-1, 1, 2), Ok(-1));
    assert_eq!(convert_minor(-5, 1, 2), Ok(-3));

    // Scale overflow returns Overflow, never panics or wraps.
    assert_eq!(minor_ratio(1, 1, 0, 40), Err(MoneyError::Overflow));
    assert_eq!(minor_ratio(1, 1, 40, 0), Err(MoneyError::Overflow));
    assert_eq!(minor_ratio(1, 1, 0, u32::MAX), Err(MoneyError::Overflow));
    assert_eq!(minor_ratio(1, 1, u32::MAX, 0), Err(MoneyError::Overflow));

    // Conversion overflow.
    assert_eq!(convert_minor(i64::MAX, 2, 1), Err(MoneyError::Overflow));
    assert_eq!(convert_minor(i64::MIN, 2, 1), Err(MoneyError::Overflow));
    assert_eq!(convert_minor(i64::MAX, 1, 1), Ok(i64::MAX));
    assert_eq!(convert_minor(i64::MIN, 1, 1), Ok(i64::MIN));
}

#[test]
fn split_joint_validation_and_edge_cases() {
    assert_eq!(split_joint(100, &[]), Err(MoneyError::BadRatio));
    assert_eq!(split_joint(100, &[0]), Err(MoneyError::BadRatio));
    assert_eq!(split_joint(100, &[1, 0]), Err(MoneyError::BadRatio));
    assert_eq!(split_joint(100, &[5, -2]), Err(MoneyError::BadRatio));
    assert_eq!(split_joint(100, &[-1, -1]), Err(MoneyError::BadRatio));

    assert_eq!(split_joint(100, &[1, 3]).unwrap(), vec![25, 75]);
    assert_eq!(split_joint(100, &[5]).unwrap(), vec![100]);
    assert_eq!(split_joint(0, &[1, 1]).unwrap(), vec![0, 0]);
    assert_eq!(split_joint(-100, &[1, 1, 1]).unwrap(), vec![-34, -33, -33]);

    let min_parts = split_joint(i64::MIN, &[1, 1, 1]).unwrap();
    let min_sum: i128 = min_parts.iter().map(|&p| p as i128).sum();
    assert_eq!(min_sum, i64::MIN as i128);

    assert_eq!(
        split_joint(100, &[i64::MAX, i64::MAX]).unwrap(),
        vec![50, 50]
    );
}

#[test]
fn monthly_share_edge_cases_and_overflow() {
    assert_eq!(monthly_share(0, Cadence::Weekly), Ok(0));
    assert_eq!(monthly_share(0, Cadence::TimesPerYear(0)), Ok(0));
    assert_eq!(monthly_share(100, Cadence::TimesPerYear(0)), Ok(0));
    assert_eq!(monthly_share(-100, Cadence::Quarterly), Ok(-33));
    assert_eq!(monthly_share(-50, Cadence::Quarterly), Ok(-17));
    assert_eq!(monthly_share(i64::MAX, Cadence::Monthly), Ok(i64::MAX));
    assert_eq!(monthly_share(i64::MIN, Cadence::Monthly), Ok(i64::MIN));
    assert_eq!(
        monthly_share(i64::MAX, Cadence::TimesPerYear(12)),
        Ok(i64::MAX)
    );
    assert_eq!(
        monthly_share(i64::MAX, Cadence::Weekly),
        Err(MoneyError::Overflow)
    );
    assert_eq!(
        monthly_share(i64::MAX, Cadence::TimesPerYear(13)),
        Err(MoneyError::Overflow)
    );
}

#[test]
fn passphrase_precedence_and_character_length() {
    // Empty checked before length and mismatch.
    assert_eq!(
        passphrase_accepted("", "correct-horse"),
        Err(PassphraseReject::Empty)
    );
    // Length checked before mismatch.
    assert_eq!(
        passphrase_accepted("too-sht", "different"),
        Err(PassphraseReject::TooShort)
    );
    assert_eq!(
        passphrase_accepted("1234567", "1234567"),
        Err(PassphraseReject::TooShort)
    );
    // Exactly 8 characters accepted when matching; mismatch otherwise.
    assert_eq!(passphrase_accepted("12345678", "12345678"), Ok(()));
    assert_eq!(
        passphrase_accepted("12345678", ""),
        Err(PassphraseReject::Mismatch)
    );
    assert_eq!(
        passphrase_accepted("12345678", "12345679"),
        Err(PassphraseReject::Mismatch)
    );
    // Multi-byte Unicode counts characters, not UTF-8 byte length.
    let six_thai = "ไฉ่ซิง"; // 6 Unicode chars, 18 UTF-8 bytes
    assert_eq!(six_thai.chars().count(), 6);
    assert_eq!(
        passphrase_accepted(six_thai, six_thai),
        Err(PassphraseReject::TooShort)
    );
    let eight_thai = "ไฉ่ซิงเอ"; // 8 Unicode chars
    assert_eq!(eight_thai.chars().count(), 8);
    assert_eq!(passphrase_accepted(eight_thai, eight_thai), Ok(()));
}

#[test]
fn staleness_boundaries_and_custom_thresholds() {
    assert_eq!(staleness(false, None, 14, 30), Staleness::Unknown);
    assert_eq!(staleness(false, Some(100), 14, 30), Staleness::Unknown);
    assert_eq!(staleness(true, Some(0), 14, 30), Staleness::Fresh);
    assert_eq!(staleness(true, Some(-1), 14, 30), Staleness::Fresh);
    assert_eq!(staleness(true, Some(30), 14, 30), Staleness::Aging);
    assert_eq!(staleness(true, Some(7), 7, 14), Staleness::Fresh);
    assert_eq!(staleness(true, Some(8), 7, 14), Staleness::Aging);
    assert_eq!(staleness(true, Some(15), 7, 14), Staleness::Stale);
}

#[test]
fn needs_review_for_account_respects_last_checked_for_unknown_balances() {
    // Fresh and Aging never need review.
    for days in [None, Some(0), Some(14), Some(30), Some(100)] {
        assert!(!needs_review_for_account(Staleness::Fresh, days, 30));
        assert!(!needs_review_for_account(Staleness::Aging, days, 30));
    }

    // Stale always needs review.
    for days in [None, Some(0), Some(30), Some(31), Some(365)] {
        assert!(needs_review_for_account(Staleness::Stale, days, 30));
    }

    // Unknown needs review only when never checked or checked more than aging_through days ago.
    assert!(needs_review_for_account(Staleness::Unknown, None, 30));
    assert!(!needs_review_for_account(Staleness::Unknown, Some(0), 30));
    assert!(!needs_review_for_account(Staleness::Unknown, Some(-1), 30));
    assert!(!needs_review_for_account(Staleness::Unknown, Some(14), 30));
    assert!(!needs_review_for_account(Staleness::Unknown, Some(30), 30));
    assert!(needs_review_for_account(Staleness::Unknown, Some(31), 30));

    // Custom aging threshold.
    assert!(!needs_review_for_account(Staleness::Unknown, Some(14), 14));
    assert!(needs_review_for_account(Staleness::Unknown, Some(15), 14));
}

#[test]
fn budget_month_boundary_cases() {
    let feb_start = Date::from_ymd(2024, 2, 1);
    let feb_end = Date::from_ymd(2024, 2, 29);

    assert!(!prepaid_skips_month(Date::from_ymd(2024, 2, 28), feb_end));
    assert!(prepaid_skips_month(feb_end, feb_end));
    assert!(prepaid_skips_month(Date::from_ymd(2024, 3, 1), feb_end));

    assert!(employment_counts(
        Date::from_ymd(2023, 1, 1),
        None,
        feb_start,
        feb_end
    ));
    assert!(employment_counts(feb_end, None, feb_start, feb_end));
    assert!(!employment_counts(
        Date::from_ymd(2024, 3, 1),
        None,
        feb_start,
        feb_end
    ));
    assert!(!employment_counts(
        Date::from_ymd(2023, 1, 1),
        Some(Date::from_ymd(2024, 1, 31)),
        feb_start,
        feb_end
    ));
    assert!(employment_counts(
        Date::from_ymd(2023, 1, 1),
        Some(feb_start),
        feb_start,
        feb_end
    ));
}

#[test]
fn tax_allocation_walks_by_due_date_and_spills() {
    // Pass installments out of due-date order to confirm allocation respects `due`.
    let mut rows = vec![
        Installment {
            due: Date::from_ymd(2026, 9, 15),
            amount_due: Some(200),
            linked_net: 0,
        },
        Installment {
            due: Date::from_ymd(2026, 4, 15),
            amount_due: Some(100),
            linked_net: 120, // already overpaid via linked payment; must not shrink
        },
        Installment {
            due: Date::from_ymd(2026, 6, 15),
            amount_due: Some(150),
            linked_net: 50,
        },
        Installment {
            due: Date::from_ymd(2027, 1, 15),
            amount_due: None,
            linked_net: 0,
        },
    ];

    allocate_unlinked(&mut rows, 350);
    // 2026-04-15 unchanged (already >= due).
    assert_eq!(rows[1].linked_net, 120);
    // 2026-06-15 takes 100 -> 150.
    assert_eq!(rows[2].linked_net, 150);
    // 2026-09-15 takes 200 -> 200 (excess 50 does NOT spill onto it).
    assert_eq!(rows[0].linked_net, 200);
    // 2027-01-15 skipped (unknown amount due).
    assert_eq!(rows[3].linked_net, 0);

    // Non-positive unlinked payment makes no change.
    allocate_unlinked(&mut rows, 0);
    allocate_unlinked(&mut rows, -100);
    assert_eq!(rows[0].linked_net, 200);

    // Year credit boundaries.
    assert_eq!(year_credit(200, 200), 0);
    assert_eq!(year_credit(0, 150), 150);
    assert_eq!(year_credit(0, 0), 0);
}

#[test]
fn contribution_room_filters_tax_year_and_allows_over_limit() {
    let roth = SubtypeId(1);
    let posted = vec![
        Contribution {
            primary_owner: PersonId(1),
            subtype: roth,
            tax_year: 2025,
            source: Source::Employee,
            amount: 7000,
        },
        Contribution {
            primary_owner: PersonId(1),
            subtype: roth,
            tax_year: 2026,
            source: Source::Employee,
            amount: 4000,
        },
        Contribution {
            primary_owner: PersonId(1),
            subtype: roth,
            tax_year: 2026,
            source: Source::Employee,
            amount: 3500,
        },
    ];
    // Over-limit contribution produces negative remaining room.
    assert_eq!(employee_room(7000, &posted, PersonId(1), roth, 2026), -500);
    assert_eq!(employee_room(7000, &posted, PersonId(1), roth, 2025), 0);
}

#[test]
fn snapshot_rules_net_worth_inclusion_and_freeze() {
    // Cash 10000, house 100000, card 1000 -> net worth 109000.
    let cash = signed_bucket_contribution(Bucket::Cash, 10_000).unwrap();
    let house = signed_bucket_contribution(Bucket::RealEstate, 100_000).unwrap();
    let card = signed_bucket_contribution(Bucket::Liability, 1_000).unwrap();
    assert_eq!(cash + house + card, 109_000);

    // Imported unallocated keeps recorded total exact.
    assert_eq!(imported_unallocated(125_000, 120_000), Ok(5_000));
    assert_eq!(imported_unallocated(115_000, 120_000), Ok(-5_000));

    let today = Date::from_ymd(2026, 3, 15);
    let yesterday = Date::from_ymd(2026, 3, 14);

    // Contributor inclusion rules.
    assert_eq!(
        contributor_status(
            ContributorInput {
                opened_on: Some(Date::from_ymd(2026, 1, 1)),
                closed_on: None,
                is_debt: false,
                counts_toward_net_worth: true,
                business: false,
                balance_minor: Some(10_000),
            },
            today,
            true,
        ),
        ContributorStatus::Included
    );
    // Closed card with non-zero balance still counts.
    assert_eq!(
        contributor_status(
            ContributorInput {
                opened_on: Some(Date::from_ymd(2025, 1, 1)),
                closed_on: Some(Date::from_ymd(2026, 2, 1)),
                is_debt: true,
                counts_toward_net_worth: false, // debt cannot be excluded
                business: false,
                balance_minor: Some(1_000),
            },
            today,
            true,
        ),
        ContributorStatus::Included
    );
    // Closed card with unknown balance is incomplete/gap.
    assert_eq!(
        contributor_status(
            ContributorInput {
                opened_on: Some(Date::from_ymd(2025, 1, 1)),
                closed_on: Some(Date::from_ymd(2026, 2, 1)),
                is_debt: true,
                counts_toward_net_worth: true,
                business: false,
                balance_minor: None,
            },
            today,
            true,
        ),
        ContributorStatus::GapUnknownBalance
    );
    // Closed cash account with zero balance leaves the total.
    assert_eq!(
        contributor_status(
            ContributorInput {
                opened_on: Some(Date::from_ymd(2025, 1, 1)),
                closed_on: Some(Date::from_ymd(2026, 2, 1)),
                is_debt: false,
                counts_toward_net_worth: true,
                business: false,
                balance_minor: Some(0),
            },
            today,
            true,
        ),
        ContributorStatus::Excluded
    );
    // Entity filter uses business flag.
    assert_eq!(
        contributor_status(
            ContributorInput {
                opened_on: Some(Date::from_ymd(2025, 1, 1)),
                closed_on: None,
                is_debt: false,
                counts_toward_net_worth: true,
                business: true,
                balance_minor: Some(5_000),
            },
            today,
            false,
        ),
        ContributorStatus::Excluded
    );

    // Freeze / replace / imported revise rules.
    assert_eq!(
        snapshot_write_action(Some(SnapshotOrigin::Computed), today, today, today, false),
        SnapshotWriteAction::ReplaceComputed { revised: false }
    );
    // Backdated edit does not replace today's or past snapshots.
    assert_eq!(
        snapshot_write_action(Some(SnapshotOrigin::Computed), today, today, yesterday, false),
        SnapshotWriteAction::KeepFrozen
    );
    assert_eq!(
        snapshot_write_action(
            Some(SnapshotOrigin::Computed),
            yesterday,
            today,
            yesterday,
            false
        ),
        SnapshotWriteAction::KeepFrozen
    );
    // Explicit revise replaces a frozen computed snapshot and marks it revised.
    assert_eq!(
        snapshot_write_action(
            Some(SnapshotOrigin::Computed),
            yesterday,
            today,
            yesterday,
            true
        ),
        SnapshotWriteAction::ReplaceComputed { revised: true }
    );
    // Imported snapshot is NEVER replaced by a balance edit, even on today's date.
    assert_eq!(
        snapshot_write_action(Some(SnapshotOrigin::Imported), today, today, today, false),
        SnapshotWriteAction::KeepFrozen
    );
    // Explicit revise on an imported snapshot converts it to computed and marks revised.
    assert_eq!(
        snapshot_write_action(Some(SnapshotOrigin::Imported), today, today, today, true),
        SnapshotWriteAction::ReplaceComputed { revised: true }
    );
}

#[test]
fn parse_and_format_minor_units_exact_integers_without_floats() {
    assert_eq!(parse_minor_units("1000.00", 2), Ok(100_000));
    assert_eq!(parse_minor_units("  1000.5 ", 2), Ok(100_050));
    assert_eq!(parse_minor_units("-1000.05", 2), Ok(-100_005));
    assert_eq!(parse_minor_units("+25", 2), Ok(2_500));
    assert_eq!(parse_minor_units(".50", 2), Ok(50));
    assert_eq!(parse_minor_units("-.05", 2), Ok(-5));
    assert_eq!(parse_minor_units("0", 2), Ok(0));
    assert_eq!(parse_minor_units("-0.00", 2), Ok(0));
    assert_eq!(parse_minor_units("500", 0), Ok(500));
    assert_eq!(parse_minor_units("1.00000001", 8), Ok(100_000_001));

    // Exact i64::MIN / i64::MAX round-trips.
    assert_eq!(
        parse_minor_units("-9223372036854775808", 0),
        Ok(i64::MIN)
    );
    assert_eq!(parse_minor_units("9223372036854775807", 0), Ok(i64::MAX));
    assert_eq!(
        parse_minor_units("-92233720368547758.08", 2),
        Ok(i64::MIN)
    );
    assert_eq!(
        parse_minor_units("92233720368547758.07", 2),
        Ok(i64::MAX)
    );
    assert_eq!(
        parse_minor_units("9223372036854775808", 0),
        Err(MoneyError::Overflow)
    );
    assert_eq!(
        parse_minor_units("-92233720368547758.09", 2),
        Err(MoneyError::Overflow)
    );

    // Invalid inputs and excess fractional digits rejected cleanly.
    assert_eq!(parse_minor_units("", 2), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("   ", 2), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("-", 2), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units(".", 2), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("1.2.3", 2), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("1.234", 2), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("1.5", 0), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("$100.00", 2), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("1,000.00", 2), Err(MoneyError::BadRatio));

    // Exact formatting round-trips.
    assert_eq!(format_minor_units(100_000, 2), "1000.00");
    assert_eq!(format_minor_units(-5, 2), "-0.05");
    assert_eq!(format_minor_units(0, 2), "0.00");
    assert_eq!(format_minor_units(500, 0), "500");
    assert_eq!(format_minor_units(i64::MIN, 2), "-92233720368547758.08");
    assert_eq!(format_minor_units(i64::MAX, 2), "92233720368547758.07");
    for sample in [i64::MIN, -100_005, -1, 0, 1, 100_000, i64::MAX] {
        let formatted = format_minor_units(sample, 2);
        assert_eq!(parse_minor_units(&formatted, 2), Ok(sample));
    }

    // M16: scale > MAX_CURRENCY_SCALE (18) must be rejected upfront (no loop DoS or huge alloc).
    assert_eq!(parse_minor_units("0", MAX_CURRENCY_SCALE), Ok(0));
    assert_eq!(parse_minor_units("0", MAX_CURRENCY_SCALE + 1), Err(MoneyError::BadRatio));
    assert_eq!(parse_minor_units("0", u32::MAX), Err(MoneyError::BadRatio));
    assert_eq!(try_format_minor_units(0, MAX_CURRENCY_SCALE + 1), Err(MoneyError::BadRatio));
    assert_eq!(try_format_minor_units(0, u32::MAX), Err(MoneyError::BadRatio));
    assert_eq!(minor_ratio(1, 1, 0, MAX_CURRENCY_SCALE + 1), Err(MoneyError::Overflow));
    assert_eq!(minor_ratio(1, 1, MAX_CURRENCY_SCALE + 1, 0), Err(MoneyError::Overflow));
    assert_eq!(iso4217_currency_scale("JPY"), Some(0));
    assert_eq!(iso4217_currency_scale("KRW"), Some(0));
    assert_eq!(iso4217_currency_scale("VND"), Some(0));
    assert_eq!(iso4217_currency_scale("KWD"), Some(3));
    assert_eq!(iso4217_currency_scale("BHD"), Some(3));
    assert_eq!(iso4217_currency_scale("USD"), Some(2));
    assert_eq!(iso4217_currency_scale("BTC"), None);
}

#[test]
fn credit_score_parser_never_promotes_preceding_pin_and_session_debug_redacts_secrets() {
    // M2: 3-digit PIN appearing before FICO must never become a credit_score.
    assert_eq!(
        parse_obvious_credit_score("PIN 456; FICO 720 on 2026-03-01"),
        Some(("FICO".to_string(), 720, Date::from_ymd(2026, 3, 1)))
    );
    assert_eq!(
        parse_obvious_credit_score("PIN 456 FICO 720 on 2026-03-01"),
        Some(("FICO".to_string(), 720, Date::from_ymd(2026, 3, 1)))
    );
    assert_eq!(parse_obvious_credit_score("PIN 456; FICO on 2026-03-01"), None);
    assert_eq!(parse_obvious_credit_score("FICO PIN 456 on 2026-03-01"), None);
    assert_eq!(parse_obvious_credit_score("FICO on 2026-03-01; PIN 456"), None);
    assert_eq!(
        parse_obvious_credit_score("Experian score 805 (03/15/2026)"),
        Some(("Experian".to_string(), 805, Date::from_ymd(2026, 3, 15)))
    );
    assert_eq!(
        parse_obvious_credit_score("FICO 8: 795 on 2026-03-01; pin 4821"),
        Some(("FICO".to_string(), 795, Date::from_ymd(2026, 3, 1)))
    );

    // M1: Debug on Session, SessionEdit, and LoginConflictResolution redacts secrets.
    let session = Session::new();
    let edit = SessionEdit {
        account_id: 1,
        previous_version: 1,
        written_version: 2,
        previous_last_checked: None,
        inserted_observation_id: None,
        edit_as_of: None,
        previous_notes: Some(Some("public-note".to_string())),
        previous_secret_note: Some(Some("TOP-SECRET-PIN-9944".to_string())),
    };
    let edit_dbg = format!("{edit:?}");
    assert!(!edit_dbg.contains("TOP-SECRET-PIN-9944"));
    assert!(edit_dbg.contains("[REDACTED]"));
    session.note_edit(edit);
    let sess_dbg = format!("{session:?}");
    assert!(!sess_dbg.contains("TOP-SECRET-PIN-9944"));
    assert!(sess_dbg.contains("[REDACTED]"));

    let res = LoginConflictResolution::UsePassword {
        password: "SUPER-SECRET-PW-7788".to_string(),
    };
    let res_dbg = format!("{res:?}");
    assert!(!res_dbg.contains("SUPER-SECRET-PW-7788"));
    assert!(res_dbg.contains("[REDACTED]"));
}

#[test]
fn date_parse_iso_and_slash_dates_reject_signed_and_non_digit_tokens() {
    assert_eq!(Date::parse_iso("2026-04-01"), Some(Date::from_ymd(2026, 4, 1)));
    assert_eq!(Date::parse_iso("2024-02-29"), Some(Date::from_ymd(2024, 2, 29)));
    assert_eq!(Date::parse_iso("2026-02-29"), None);
    // Reject signed tokens that Rust's integer `from_str` would otherwise accept.
    assert_eq!(Date::parse_iso("2026-+1-+2"), None);
    assert_eq!(Date::parse_iso("+202-01-01"), None);
    assert_eq!(Date::parse_iso("-001-01-01"), None);
    assert_eq!(Date::parse_iso("2026-01-+5"), None);
    assert_eq!(Date::parse_iso("2026-4-01"), None);
    assert_eq!(Date::parse_iso("2026/04/01"), None);
    assert_eq!(Date::parse_iso("٢٠٢٦-04-01"), None);

    // Slash dates in credit score parser must also reject signed tokens and 2-digit years.
    assert_eq!(
        parse_obvious_credit_score("Experian score 805 (+3/+15/2026)"),
        None
    );
    assert_eq!(
        parse_obvious_credit_score("Experian score 805 (03/15/26)"),
        None
    );
    assert_eq!(
        parse_obvious_credit_score("Experian score 805 (03/15/2026)"),
        Some(("Experian".to_string(), 805, Date::from_ymd(2026, 3, 15)))
    );
}

#[test]
fn iso4217_scale_and_minor_unit_formatting_boundaries() {
    assert_eq!(iso4217_currency_scale(" usd "), Some(2));
    assert_eq!(iso4217_currency_scale("jpy"), Some(0));
    assert_eq!(iso4217_currency_scale("KwD"), Some(3));
    assert_eq!(iso4217_currency_scale("clf"), Some(4));
    assert_eq!(iso4217_currency_scale(""), None);
    assert_eq!(iso4217_currency_scale("US"), None);
    assert_eq!(iso4217_currency_scale("USDA"), None);
    assert_eq!(iso4217_currency_scale("US1"), None);
    assert_eq!(iso4217_currency_scale("€UR"), None);

    for scale in [0u32, 1, 2, 3, 4, 8, MAX_CURRENCY_SCALE] {
        for sample in [i64::MIN, -1_000_005, -1, 0, 1, 1_000_005, i64::MAX] {
            let formatted = try_format_minor_units(sample, scale).unwrap();
            assert_eq!(
                parse_minor_units(&formatted, scale),
                Ok(sample),
                "round-trip failed for sample={sample} scale={scale} formatted={formatted}"
            );
        }
    }
    assert_eq!(
        try_format_minor_units(-1, MAX_CURRENCY_SCALE).unwrap(),
        "-0.000000000000000001"
    );
    assert_eq!(try_format_minor_units(0, 0).unwrap(), "0");
    assert_eq!(try_format_minor_units(i64::MIN, 0).unwrap(), "-9223372036854775808");
}

#[test]
fn base64_streaming_decoder_handles_whitespace_and_rejects_malformed_padding() {
    for len in 0..=64 {
        let payload: Vec<u8> = (0..len).map(|i| ((i * 37 + 13) & 0xFF) as u8).collect();
        let encoded = encode_base64(&payload);
        assert_eq!(decode_base64(&encoded).unwrap(), payload);

        // Interleave ASCII whitespace across quartet boundaries.
        let mut spaced = String::new();
        for (idx, ch) in encoded.chars().enumerate() {
            if idx % 3 == 0 {
                spaced.push_str(" \r\n\t");
            }
            spaced.push(ch);
        }
        spaced.push_str("\n ");
        assert_eq!(decode_base64(&spaced).unwrap(), payload);
    }

    assert_eq!(decode_base64("   \r\n\t  ").unwrap(), Vec::<u8>::new());
    for bad in ["a", "ab", "abc", "YQ=A", "YQ==YQ==", "YQ==a", "abc$", "====="] {
        assert_eq!(
            decode_base64(bad).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation)),
            "expected Validation error for malformed base64 {bad:?}"
        );
    }
}

#[test]
fn custom_column_url_validation_rejects_empty_hosts_and_control_chars() {
    for good in [
        "https://example.com",
        "http://bank.example.invalid/path?a=1#frag",
        "https://sub.domain.test:8443?x=1",
        "https://[::1]:8443/local",
        "http://[::1]/status",
    ] {
        assert_eq!(validate_custom_column_value("url", good).unwrap(), good);
    }
    for bad in [
        "https://",
        "https:///path",
        "https://?query=1",
        "https://#frag",
        "http://?a=b",
        "https://:8080/path",
        "https://user@/path",
        "https://[]:8080",
        "https://[::1",
        "https://example.com:abc",
        "https://example.com:99999",
        "https://example.com:",
        "https://example.com/\x07bell",
        "https://example.com/a\nb",
        "javascript:alert(1)",
    ] {
        assert_eq!(
            validate_custom_column_value("url", bad).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation)),
            "expected Validation error for url {bad:?}"
        );
    }
}

#[test]
fn annual_fee_anniversary_and_calendar_date_boundaries() {
    // Leap-day opened_on clamps to Feb 28 in non-leap years and restores Feb 29 in leap years.
    let leap_open = Date::from_ymd(2024, 2, 29);
    assert_eq!(
        next_annual_fee_anniversary(leap_open, Date::from_ymd(2024, 2, 29)),
        Date::from_ymd(2025, 2, 28)
    );
    assert_eq!(
        next_annual_fee_anniversary(leap_open, Date::from_ymd(2025, 2, 28)),
        Date::from_ymd(2025, 2, 28)
    );
    assert_eq!(
        next_annual_fee_anniversary(leap_open, Date::from_ymd(2025, 3, 1)),
        Date::from_ymd(2026, 2, 28)
    );
    assert_eq!(
        next_annual_fee_anniversary(leap_open, Date::from_ymd(2028, 2, 29)),
        Date::from_ymd(2028, 2, 29)
    );
    // Future-dated opened_on advances strictly past opened_on.
    assert_eq!(
        next_annual_fee_anniversary(Date::from_ymd(2027, 6, 15), Date::from_ymd(2026, 1, 1)),
        Date::from_ymd(2028, 6, 15)
    );

    // Gregorian century leap-year rules & month_bounds.
    assert!(!Date::is_leap_year(1900));
    assert!(Date::is_leap_year(2000));
    assert!(!Date::is_leap_year(2100));
    assert_eq!(Date::days_in_month(1900, 2), 28);
    assert_eq!(Date::days_in_month(2000, 2), 29);
    assert_eq!(Date::try_from_ymd(2026, 2, 29), None);
    assert_eq!(Date::try_from_ymd(2026, 0, 1), None);
    assert_eq!(Date::try_from_ymd(2026, 13, 1), None);
    assert_eq!(
        Date::from_ymd(2025, 3, 1).days_since(Date::from_ymd(2024, 3, 1)),
        365
    );
    assert_eq!(
        Date::from_ymd(2024, 3, 1).days_since(Date::from_ymd(2023, 3, 1)),
        366
    );
}

#[test]
fn csv_escaping_and_custom_column_type_boundaries() {
    assert_eq!(escape_csv_field(""), "");
    assert_eq!(escape_csv_field("plain-text-123"), "plain-text-123");
    assert_eq!(escape_csv_field("a,b"), "\"a,b\"");
    assert_eq!(escape_csv_field("say \"hi\""), "\"say \"\"hi\"\"\"");
    assert_eq!(escape_csv_field("line1\r\nline2"), "\"line1\r\nline2\"");
    assert_eq!(escape_csv_field("ไฉ่ซิงเอี๊ย"), "ไฉ่ซิงเอี๊ย");

    assert_eq!(validate_custom_column_value("text", "  hello  ").unwrap(), "hello");
    assert_eq!(
        validate_custom_column_value("money", " -9223372036854775808 ").unwrap(),
        i64::MIN.to_string()
    );
    assert_eq!(
        validate_custom_column_value("money", "9223372036854775807").unwrap(),
        i64::MAX.to_string()
    );
    assert!(validate_custom_column_value("money", "12.34").is_err());
    assert!(validate_custom_column_value("money", "9223372036854775808").is_err());
    assert_eq!(
        validate_custom_column_value("date", " 2024-02-29 ").unwrap(),
        "2024-02-29"
    );
    assert!(validate_custom_column_value("date", "2025-02-29").is_err());
    assert_eq!(validate_custom_column_value("boolean", "true").unwrap(), "true");
    assert_eq!(validate_custom_column_value("boolean", "false").unwrap(), "false");
    assert!(validate_custom_column_value("boolean", "TRUE").is_err());
    assert!(validate_custom_column_value("unknown_type", "x").is_err());
}

#[test]
fn backup_gate_drains_in_flight_writes_and_blocks_new_writes_engine_free() {
    use std::sync::{mpsc, Arc};
    use std::thread;
    use std::time::Duration;

    let gate = Arc::new(BackupGate::new());
    let w1 = gate.enter_write();
    let c1 = gate.enter_compaction();

    let (backup_entered_tx, backup_entered_rx) = mpsc::channel();
    let (release_backup_tx, release_backup_rx) = mpsc::channel();
    let gate_b = Arc::clone(&gate);
    let backup_thread = thread::spawn(move || {
        let _bg = gate_b.enter_backup();
        let _ = backup_entered_tx.send(());
        let _ = release_backup_rx.recv();
    });

    // Backup must wait while w1 & c1 are active.
    assert!(backup_entered_rx
        .recv_timeout(Duration::from_millis(60))
        .is_err());

    // Drop w1 and c1 -> backup acquires exclusive gate immediately.
    drop(w1);
    drop(c1);
    backup_entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("backup acquired gate after drain");

    // New write must block while BackupGuard is active.
    let (w2_acquired_tx, w2_acquired_rx) = mpsc::channel();
    let gate_w = Arc::clone(&gate);
    let writer_thread = thread::spawn(move || {
        let _wg = gate_w.enter_write();
        let _ = w2_acquired_tx.send(());
    });
    assert!(w2_acquired_rx
        .recv_timeout(Duration::from_millis(60))
        .is_err());

    // Release backup -> waiting writer unblocks immediately.
    release_backup_tx.send(()).unwrap();
    w2_acquired_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("writer unblocked after backup released");
    backup_thread.join().unwrap();
    writer_thread.join().unwrap();
}
