use caishen_core::*;

fn open_migrated_book(today: Date) -> (tempfile::TempDir, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-policies");
    let mut book = Book::create(
        &path,
        &book_schema(),
        "correct-horse",
        "correct-horse",
        true,
        "America/Chicago",
    )
    .unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(today));
    (dir, book)
}

fn add_person(book: &mut Book, name: &str, kind: &str) -> i64 {
    book.create_person(NewPerson {
        legal_name: format!("{name}-legal"),
        preferred_name: name.to_string(),
        kind: kind.to_string(),
        color: Some("#2D7FF9".to_string()),
        relationship: None,
    })
    .unwrap()
    .id
}

#[test]
fn policy_death_benefit_excluded_cash_value_counts_after_entered_and_next_premium_stored() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-insured", "adult");
    let ben = add_person(&mut book, "qa-verify-beneficiary", "adult");

    // Negative premium must be rejected.
    assert!(book
        .create_policy(NewPolicy {
            policy_type: "life".to_string(),
            carrier_name: "qa-verify-carrier".to_string(),
            policy_number: None,
            last4: None,
            primary_owner_id: owner,
            additional_owner_ids: Vec::new(),
            term_start: None,
            term_end: None,
            renewal_date: None,
            premium_amount: Some(-100),
            premium_cadence: Some("monthly".to_string()),
            next_premium_on: None,
            autopay: false,
            pay_from_account_id: None,
            agent_name: None,
            agent_email: None,
            agent_phone: None,
            agent_company: None,
            login_url: None,
            login_username: None,
            linked_property_id: None,
            linked_vehicle_ids: Vec::new(),
            death_benefit: Some(50_000_000),
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: false,
            business: None,
            notes: None,
        })
        .is_err());

    let pol = book
        .create_policy(NewPolicy {
            policy_type: "life".to_string(),
            carrier_name: "qa-verify-life-carrier".to_string(),
            policy_number: Some("qa-verify-pol-7788".to_string()),
            last4: None,
            primary_owner_id: owner,
            additional_owner_ids: Vec::new(),
            term_start: Some(Date::from_ymd(2020, 1, 1)),
            term_end: Some(Date::from_ymd(2040, 1, 1)),
            renewal_date: Some(Date::from_ymd(2027, 1, 1)),
            premium_amount: Some(10_000),
            premium_cadence: Some("monthly".to_string()),
            next_premium_on: Some(Date::from_ymd(2026, 4, 1)),
            autopay: false,
            pay_from_account_id: None,
            agent_name: Some("qa-verify-agent".to_string()),
            agent_email: Some("agent@example.invalid".to_string()),
            agent_phone: Some("555-0100".to_string()),
            agent_company: Some("qa-verify-agency".to_string()),
            login_url: Some("https://insurer.invalid/login".to_string()),
            login_username: Some("qa-verify-pol-user".to_string()),
            linked_property_id: None,
            linked_vehicle_ids: Vec::new(),
            death_benefit: Some(50_000_000), // $500,000 death benefit
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: true,
            business: None,
            notes: Some("qa-verify-life-note".to_string()),
        })
        .unwrap();

    assert_eq!(pol.cash_value_bucket, Bucket::Retirement);
    assert!(!pol.cash_value_counts_toward_net_worth);
    assert_eq!(pol.next_premium_on, Some(Date::from_ymd(2026, 4, 1)));
    assert_eq!(pol.death_benefit, Some(50_000_000));
    assert_eq!(pol.last4.as_deref(), Some("7788"));
    assert!(pol.has_policy_number);

    book.set_policy_beneficiaries(
        pol.id,
        vec![PolicyBeneficiaryInput {
            person_id: ben,
            percent_bps: Some(10_000),
        }],
    )
    .unwrap();
    book.set_policy_coverages(
        pol.id,
        vec![PolicyCoverageInput {
            name: "life_base".to_string(),
            limit_amount: Some(50_000_000),
            deductible_amount: None,
            premium_allocation: Some(10_000),
            vehicle_id: None,
        }],
    )
    .unwrap();

    // Death benefit MUST NEVER count toward net worth; cash value off until entered.
    assert_eq!(book.live_net_worth(None, true).unwrap().total_minor, 0);
    let snap0 = book.snapshot_now().unwrap();
    assert_eq!(snap0.total_minor, 0);

    // Entering a cash value observation enables cash value in default `retirement` bucket.
    let valued = book
        .save_policy_cash_value(PolicyCashValueEdit {
            policy_id: pol.id,
            expected_version: pol.version,
            amount: Some(2_500_000), // $25,000 cash value
            as_of: today,
        })
        .unwrap();
    assert!(valued.cash_value_counts_toward_net_worth);
    assert_eq!(valued.cash_value_minor, Some(2_500_000));

    let live = book.live_net_worth(None, true).unwrap();
    assert_eq!(live.total_minor, 2_500_000);
    assert_eq!(live.buckets, vec![("retirement".to_string(), 2_500_000)]);

    let snap1 = book.snapshot_on(today).unwrap().expect("today snapshot");
    assert_eq!(snap1.total_minor, 2_500_000);
    assert_eq!(snap1.buckets, vec![("retirement".to_string(), 2_500_000)]);
}

#[test]
fn vehicle_value_defaults_off_warranty_and_remaining_miles_stored() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-driver", "adult");

    let veh = book
        .create_vehicle(NewVehicle {
            nickname: "qa-verify-sedan".to_string(),
            year: Some(2024),
            make: Some("Toyota".to_string()),
            model: Some("Camry".to_string()),
            vin: Some("qa-verify-vin-9911".to_string()),
            vin_last: None,
            plate: Some("QA1234".to_string()),
            plate_region: Some("TX".to_string()),
            owner_person_id: owner,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: Some("qa-verify-car-note".to_string()),
        })
        .unwrap();
    assert!(!veh.counts_toward_net_worth);
    assert_eq!(veh.bucket, Bucket::OtherAsset);
    assert_eq!(veh.vin_last.as_deref(), Some("9911"));
    assert!(veh.has_vin);

    // Entering a vehicle value does NOT auto-enable net worth inclusion (defaults off).
    let valued = book
        .save_vehicle_value(VehicleValueEdit {
            vehicle_id: veh.id,
            expected_version: veh.version,
            amount: Some(2_000_000), // $20,000
            as_of: today,
        })
        .unwrap();
    assert!(!valued.counts_toward_net_worth);
    assert_eq!(valued.value_minor, Some(2_000_000));
    assert_eq!(book.live_net_worth(None, true).unwrap().total_minor, 0);

    // Explicitly turning counts_toward_net_worth on adds vehicle value to `other_asset`.
    let enabled = book
        .update_vehicle(UpdateVehicle {
            id: valued.id,
            expected_version: valued.version,
            nickname: valued.nickname.clone(),
            year: valued.year,
            make: valued.make.clone(),
            model: valued.model.clone(),
            vin: None,
            clear_vin: false,
            vin_last: valued.vin_last.clone(),
            plate: valued.plate.clone(),
            plate_region: valued.plate_region.clone(),
            owner_person_id: owner,
            bucket: Bucket::OtherAsset,
            counts_toward_net_worth: true,
            business: false,
            notes: valued.notes.clone(),
        })
        .unwrap();
    assert!(enabled.counts_toward_net_worth);
    let snap = book.snapshot_now().unwrap();
    assert_eq!(snap.total_minor, 2_000_000);
    assert_eq!(snap.buckets, vec![("other_asset".to_string(), 2_000_000)]);

    // Odometer readings: latest is current; warranties compute remaining miles = cap - odometer.
    book.add_vehicle_odometer(VehicleOdometerInput {
        vehicle_id: veh.id,
        miles: 12_000,
        as_of: Date::from_ymd(2026, 1, 1),
    })
    .unwrap();
    book.add_vehicle_odometer(VehicleOdometerInput {
        vehicle_id: veh.id,
        miles: 35_200,
        as_of: today,
    })
    .unwrap();

    book.set_vehicle_warranties(
        veh.id,
        vec![
            VehicleWarrantyInput {
                name: "basic".to_string(),
                end_date: Some(Date::from_ymd(2026, 5, 1)),
                mileage_cap: Some(36_000),
                notes: None,
            },
            VehicleWarrantyInput {
                name: "powertrain".to_string(),
                end_date: Some(Date::from_ymd(2028, 5, 1)),
                mileage_cap: Some(60_000),
                notes: None,
            },
            VehicleWarrantyInput {
                name: "rust".to_string(),
                end_date: Some(Date::from_ymd(2030, 1, 1)),
                mileage_cap: None,
                notes: None,
            },
        ],
    )
    .unwrap();

    // Link an auto policy and a vehicle-specific coverage.
    let auto_pol = book
        .create_policy(NewPolicy {
            policy_type: "auto".to_string(),
            carrier_name: "qa-verify-auto-carrier".to_string(),
            policy_number: None,
            last4: None,
            primary_owner_id: owner,
            additional_owner_ids: Vec::new(),
            term_start: None,
            term_end: None,
            renewal_date: Some(Date::from_ymd(2026, 9, 1)),
            premium_amount: Some(120_000),
            premium_cadence: Some("annual".to_string()),
            next_premium_on: None,
            autopay: true,
            pay_from_account_id: None,
            agent_name: None,
            agent_email: None,
            agent_phone: None,
            agent_company: None,
            login_url: None,
            login_username: None,
            linked_property_id: None,
            linked_vehicle_ids: vec![veh.id],
            death_benefit: None,
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: false,
            business: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(auto_pol.linked_vehicle_ids, vec![veh.id]);
    book.set_policy_coverages(
        auto_pol.id,
        vec![PolicyCoverageInput {
            name: "collision".to_string(),
            limit_amount: Some(5_000_000),
            deductible_amount: Some(50_000),
            premium_allocation: Some(60_000),
            vehicle_id: Some(veh.id),
        }],
    )
    .unwrap();

    let vehicles = book.list_vehicles(None, None).unwrap();
    assert_eq!(vehicles.len(), 1);
    assert_eq!(vehicles[0].current_odometer_miles, Some(35_200));
    assert_eq!(vehicles[0].linked_policy_ids, vec![auto_pol.id]);
    let basic = vehicles[0]
        .warranties
        .iter()
        .find(|w| w.name == "basic")
        .unwrap();
    assert_eq!(basic.end_date, Some(Date::from_ymd(2026, 5, 1)));
    assert_eq!(basic.mileage_cap, Some(36_000));
    assert_eq!(basic.remaining_miles, Some(800));
    let powertrain = vehicles[0]
        .warranties
        .iter()
        .find(|w| w.name == "powertrain")
        .unwrap();
    assert_eq!(powertrain.remaining_miles, Some(24_800));
    let rust = vehicles[0]
        .warranties
        .iter()
        .find(|w| w.name == "rust")
        .unwrap();
    assert_eq!(rust.remaining_miles, None);
}

#[test]
fn policy_number_and_vin_are_secret_non_indexable_and_excluded_from_search_and_filters() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-sec-owner", "adult");

    // Verify metadata and schema encryption settings.
    assert!(is_secret_column("policy", "policy_number"));
    assert!(is_secret_column("vehicle", "vin"));
    assert!(!filterable_columns("policy").contains(&"policy_number"));
    assert!(!filterable_columns("vehicle").contains(&"vin"));

    let schema = book_schema();
    let pol_col = schema.table("policy").unwrap().column("policy_number").unwrap();
    assert!(pol_col.encrypted && !pol_col.encrypted_indexable);
    let vin_col = schema.table("vehicle").unwrap().column("vin").unwrap();
    assert!(vin_col.encrypted && !vin_col.encrypted_indexable);

    let pol = book
        .create_policy(NewPolicy {
            policy_type: "home".to_string(),
            carrier_name: "qa-verify-home-ins".to_string(),
            policy_number: Some("qa-verify-secret-pol-4321".to_string()),
            last4: None,
            primary_owner_id: owner,
            additional_owner_ids: Vec::new(),
            term_start: None,
            term_end: None,
            renewal_date: None,
            premium_amount: None,
            premium_cadence: None,
            next_premium_on: None,
            autopay: false,
            pay_from_account_id: None,
            agent_name: None,
            agent_email: None,
            agent_phone: None,
            agent_company: None,
            login_url: None,
            login_username: None,
            linked_property_id: None,
            linked_vehicle_ids: Vec::new(),
            death_benefit: None,
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: false,
            business: None,
            notes: None,
        })
        .unwrap();
    let veh = book
        .create_vehicle(NewVehicle {
            nickname: "qa-verify-truck".to_string(),
            year: Some(2023),
            make: Some("Ford".to_string()),
            model: Some("F-150".to_string()),
            vin: Some("qa-verify-secret-vin-8765".to_string()),
            vin_last: None,
            plate: None,
            plate_region: None,
            owner_person_id: owner,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .unwrap();

    // Secrets are NEVER matched by search; non-secret last4/vin_last ARE findable.
    assert!(book.search("qa-verify-secret-pol-4321").unwrap().is_empty());
    assert!(book.search("qa-verify-secret-vin-8765").unwrap().is_empty());
    assert!(book
        .search("4321")
        .unwrap()
        .iter()
        .any(|h| h.table == "policy" && h.field == "last4"));
    assert!(book
        .search("8765")
        .unwrap()
        .iter()
        .any(|h| h.table == "vehicle" && h.field == "vin_last"));

    // Explicit reveal returns the exact secret values.
    assert_eq!(
        book.reveal_secret("policy", pol.id, "policy_number")
            .unwrap()
            .as_deref(),
        Some("qa-verify-secret-pol-4321")
    );
    assert_eq!(
        book.reveal_secret("vehicle", veh.id, "vin")
            .unwrap()
            .as_deref(),
        Some("qa-verify-secret-vin-8765")
    );

    // Deleting owner person is blocked by FK Restrict (PersonInUse).
    assert_eq!(
        book.run_txn(|tx| tx.delete("person", &serde_json::json!(owner)))
            .err(),
        Some(BookError::PersonInUse)
    );
}

#[test]
fn vehicle_scoped_mutations_preserve_owner_odometer_and_warranty_remaining_miles() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "driver-one", "adult");

    let veh = book
        .create_vehicle(NewVehicle {
            nickname: "Civic".to_string(),
            year: Some(2024),
            make: Some("Honda".to_string()),
            model: Some("Civic".to_string()),
            vin: Some("1HGCV1F34RA001234".to_string()),
            vin_last: None,
            plate: Some("ABC123".to_string()),
            plate_region: Some("TX".to_string()),
            owner_person_id: owner,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(veh.owner_name, "driver-one");
    assert_eq!(veh.owner_color.as_deref(), Some("#2D7FF9"));
    assert_eq!(veh.vin_last.as_deref(), Some("1234"));
    assert!(veh.warranties.is_empty());

    book.add_vehicle_odometer(VehicleOdometerInput {
        vehicle_id: veh.id,
        miles: 18_500,
        as_of: today,
    })
    .unwrap();

    let warranties = book
        .set_vehicle_warranties(
            veh.id,
            vec![
                VehicleWarrantyInput {
                    name: "Powertrain".to_string(),
                    end_date: Some(Date::from_ymd(2029, 6, 15)),
                    mileage_cap: Some(60_000),
                    notes: None,
                },
                VehicleWarrantyInput {
                    name: "Bumper-to-Bumper".to_string(),
                    end_date: Some(Date::from_ymd(2027, 6, 15)),
                    mileage_cap: Some(36_000),
                    notes: None,
                },
            ],
        )
        .unwrap();
    assert_eq!(warranties.len(), 2);
    assert_eq!(warranties[0].name, "Bumper-to-Bumper");
    assert_eq!(warranties[0].remaining_miles, Some(17_500));
    assert_eq!(warranties[1].name, "Powertrain");
    assert_eq!(warranties[1].remaining_miles, Some(41_500));

    let valued = book
        .save_vehicle_value(VehicleValueEdit {
            vehicle_id: veh.id,
            expected_version: veh.version,
            amount: Some(2_400_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(valued.value_minor, Some(2_400_000));
    assert_eq!(valued.current_odometer_miles, Some(18_500));
    assert_eq!(valued.warranties, warranties);
    assert_eq!(valued.owner_name, "driver-one");
}
