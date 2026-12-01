use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use caishen_core::{decode_base64, encode_base64, Book, Date, RegisterFilter, Uuid};
use caishen_desktop::commands::{
    validate_external_url, AddAccountSubtypeReq, AddQuoteReq, BalanceEditDto, BeneficiaryInputDto,
    BookStatusDto, ClipboardFactory, CreateAccountReq, CreateBenefitsRecordReq, CreateBookReq,
    CreatePersonReq, CreatePropertyReq, DesktopClipboardBackend, DesktopService, IpcError,
    NetWorthFilterDto, OpenBookReq, RegisterFilterDto, RevealSecretReq, SaveBalanceReq,
    SavePropertyValueReq, SetAccountBeneficiariesReq, SetExpectedInflowDetailReq, SetLoanDetailReq,
    SetReceivableDetailReq, SetRetirementEducationDetailReq, UpdateBenefitsRecordReq,
    UpsertCurrencyReq,
};
use caishen_desktop::commands_agenda::RecordingNotificationDispatcher;
use caishen_desktop::settings::{load_window_state, window_state_path_for_settings, WindowState};
use caishen_desktop::{run_orderly_shutdown, DesktopWindowController};
use caishen_desktop::commands_budget::{
    CopyBudgetLineSourceReq, CreateBudgetLineReq, CreateEmploymentReq, CreateIncomeLineReq,
    CreateServiceReq, PayrollSplitInputDto, SetPayrollSplitsReq, SetStatedAnnualIncomeReq,
};
use caishen_desktop::commands_cards::{
    CardPriorProductInputDto, CardRewardRuleInputDto, SetCardAuthorizedUsersReq, SetCardExtrasReq,
    SetCardPriorProductsReq, SetCardRewardRulesReq, SetCashAccountExtrasReq,
};
use caishen_desktop::commands_contributions::{
    AddContributionEntryReq, UpsertContributionLimitReq,
};
use caishen_desktop::commands_identity::{AddCreditScoreReq, CreateIdentityDocumentReq};
use caishen_desktop::commands_loyalty::{
    CreateLoyaltyProgramReq, SaveLoyaltyBalanceReq, TransferLoyaltyPointsReq,
};
use caishen_desktop::commands_policies::{
    AddVehicleOdometerReq, CreatePolicyReq, CreateVehicleReq, PolicyCoverageInputDto,
    SavePolicyCashValueReq, SaveVehicleValueReq, SetPolicyCoveragesReq, SetVehicleWarrantiesReq,
    VehicleWarrantyInputDto,
};
use caishen_desktop::commands_tax::{
    AddTaxPaymentReq, CreatePinnedLinkReq, CreateTaxYearReq, UpdateTaxInstallmentReq,
};
use caishen_desktop::settings::{DeviceSettings, GREXA_THEMES};
use serde_json::json;

#[test]
fn desktop_balance_check_loop_end_to_end() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("config").join("settings.json");
    let book_path = dir.path().join("qa-verify-desktop-book");
    let today = Date::from_ymd(2026, 3, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));

    // 1. Passphrase validation gate and loss acknowledgement check.
    assert_eq!(svc.validate_passphrase("", "").error.as_deref(), Some("empty"));
    assert_eq!(
        svc.validate_passphrase("too-sht", "too-sht")
            .error
            .as_deref(),
        Some("too_short")
    );
    assert!(svc.validate_passphrase("pass1234", "pass1234").ok);
    assert_eq!(
        svc.validate_passphrase("correct-horse", "other-horse-1")
            .error
            .as_deref(),
        Some("mismatch")
    );
    assert!(svc.validate_passphrase("correct-horse", "correct-horse").ok);

    let unack = svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: false,
        time_zone: "America/Chicago".to_string(),
    });
    assert_eq!(unack.unwrap_err().code, "loss_not_acknowledged");

    let status = svc
        .create_book(CreateBookReq {
            path: book_path.to_string_lossy().into_owned(),
            passphrase: "correct-horse".to_string(),
            confirmed: "correct-horse".to_string(),
            acknowledged_loss: true,
            time_zone: "America/Chicago".to_string(),
        })
        .unwrap();
    assert!(status.unlocked);
    assert_eq!(status.idle_minutes, 5);
    assert_eq!(status.reporting_currency, "USD");
    assert_eq!(status.today.as_deref(), Some("2026-03-15"));

    // 2. Add person and credit card (plus optional secret note and login URL).
    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-adult-legal".to_string(),
            preferred_name: "qa-verify-adult".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();
    assert_eq!(svc.list_people().unwrap().len(), 1);

    let card = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: Some("500000".to_string()),
            annual_fee_minor: Some("10000".to_string()),
            due_day: Some(15),
            statement_close_day: Some(20),
            login_url: Some("https://bank.invalid/login".to_string()),
            login_username: Some("qa-verify-user".to_string()),
            notes: Some("qa-verify-card-note".to_string()),
            secret_note: Some("qa-verify-secret-memo".to_string()),
            last4: Some("4242".to_string()),
            business: None,
        })
        .unwrap();
    assert_eq!(card.bucket, "liability");
    assert_eq!(card.staleness, "unknown");
    assert!(card.has_secret_note);
    assert_eq!(card.login_url.as_deref(), Some("https://bank.invalid/login"));

    // Card starts in needs-review as Unknown.
    let review = svc.needs_review().unwrap();
    assert_eq!(review.rows.len(), 1);
    assert_eq!(review.rows[0].staleness, "unknown");

    // 3. Parse 1000.00 -> "100000" minor units and save on the card.
    let minor_str = svc.parse_money_input("1000.00", "USD").unwrap();
    assert_eq!(minor_str, "100000");

    let saved = svc
        .save_balance(SaveBalanceReq {
            account_id: card.id,
            expected_version: card.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: Some(minor_str),
                as_of: "2026-03-15".to_string(),
            },
        })
        .unwrap();
    assert_eq!(saved.outcome, "applied");
    assert_eq!(saved.row.balance_minor.as_deref(), Some("100000"));
    assert_eq!(saved.row.staleness, "fresh");
    assert_eq!(saved.row.utilization, Some(0.2));
    assert_eq!(saved.footer.visible_total_minor, "100000");
    assert_eq!(saved.footer.visible_excluded_count, 0);
    // Today's net-worth snapshot subtracts card debt: -100000.
    let snap = saved.snapshot.expect("today snapshot");
    assert_eq!(snap.total_minor, "-100000");

    // 4. Confirm unchanged stamps last_checked without appending an observation or changing total.
    let confirmed = svc
        .save_balance(SaveBalanceReq {
            account_id: card.id,
            expected_version: saved.row.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::ConfirmUnchanged,
        })
        .unwrap();
    assert_eq!(confirmed.outcome, "confirmed");
    assert_eq!(confirmed.row.balance_minor.as_deref(), Some("100000"));

    // 5. Clear balance (None) -> total drops the card, excluded count rises to 1, snapshot has gap.
    let cleared = svc
        .save_balance(SaveBalanceReq {
            account_id: card.id,
            expected_version: confirmed.row.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: None,
                as_of: "2026-03-15".to_string(),
            },
        })
        .unwrap();
    assert_eq!(cleared.outcome, "applied");
    assert_eq!(cleared.row.balance_minor, None);
    assert_eq!(cleared.row.staleness, "unknown");
    assert_eq!(cleared.footer.visible_total_minor, "0");
    assert_eq!(cleared.footer.visible_excluded_count, 1);
    let cleared_snap = cleared.snapshot.expect("today snapshot after clear");
    assert_eq!(cleared_snap.total_minor, "0");
    assert_eq!(cleared_snap.gaps.len(), 1);
    assert_eq!(cleared_snap.gaps[0].reason, "unknown_balance");

    // Undo restores the 1000.00 balance and snapshot cleanly.
    let undone = svc.undo_last().unwrap();
    assert_eq!(undone.status, "undone");
    assert_eq!(
        undone.row.as_ref().and_then(|r| r.balance_minor.as_deref()),
        Some("100000")
    );
    assert_eq!(
        undone.snapshot.as_ref().map(|s| s.total_minor.as_str()),
        Some("-100000")
    );

    // Add cash 10000.00 + house 100000.00 alongside card 1000.00 -> net worth 109000.00 ("10900000").
    let cash = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-cash".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: Some("cash".to_string()),
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let house = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-house".to_string(),
            kind: "other_asset".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: Some("real_estate".to_string()),
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: cash.id,
        expected_version: cash.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some(svc.parse_money_input("10000.00", "USD").unwrap()),
            as_of: "2026-03-15".to_string(),
        },
    })
    .unwrap();
    let nw_res = svc
        .save_balance(SaveBalanceReq {
            account_id: house.id,
            expected_version: house.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: Some(svc.parse_money_input("100000.00", "USD").unwrap()),
                as_of: "2026-03-15".to_string(),
            },
        })
        .unwrap();
    assert_eq!(nw_res.snapshot.unwrap().total_minor, "10900000");

    // Column filter narrows visible_total_minor while keeping household_total_minor unfiltered (SPEC.md:177).
    let unfiltered = svc.list_accounts(None).unwrap();
    assert_eq!(unfiltered.rows.len(), 3);
    assert_eq!(unfiltered.footer.visible_total_minor, "11100000");
    assert_eq!(unfiltered.footer.household_total_minor, "11100000");

    let filtered = svc
        .list_accounts(Some(RegisterFilterDto {
            filter_field: Some("name".to_string()),
            filter_value: Some("qa-verify-cash".to_string()),
            ..Default::default()
        }))
        .unwrap();
    assert_eq!(filtered.rows.len(), 1);
    assert_eq!(filtered.rows[0].name, "qa-verify-cash");
    assert_eq!(filtered.footer.visible_total_minor, "1000000");
    assert_eq!(
        filtered.footer.household_total_minor,
        unfiltered.footer.household_total_minor
    );

    // Secret note is NOT in search, and IS revealed only via explicit reveal_secret.
    assert!(svc.search_book("qa-verify-secret-memo").unwrap().is_empty());
    assert!(!svc.search_book("qa-verify-card-note").unwrap().is_empty());
    let revealed = svc
        .reveal_secret(RevealSecretReq {
            entity: "account".to_string(),
            id: card.id,
            field: "secret_note".to_string(),
        })
        .unwrap();
    assert_eq!(revealed.value.as_deref(), Some("qa-verify-secret-memo"));

    // Filtering by secret column is refused with structured error code.
    let bad_filter = svc.list_accounts(Some(RegisterFilterDto {
        filter_field: Some("secret_note".to_string()),
        ..Default::default()
    }));
    assert_eq!(bad_filter.unwrap_err().code, "secret_field_not_filterable");

    // 6. Lock closes handle and rejects all subsequent queries with "locked".
    svc.lock_book();
    assert!(!svc.book_status().unwrap().unlocked);
    assert_eq!(svc.list_accounts(None).unwrap_err().code, "locked");
    assert_eq!(svc.needs_review().unwrap_err().code, "locked");
    assert_eq!(svc.search_book("qa-verify").unwrap_err().code, "locked");
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "account".to_string(),
            id: card.id,
            field: "secret_note".to_string(),
        })
        .unwrap_err()
        .code,
        "locked"
    );

    // Wrong passphrase fails closed; correct passphrase unlocks again.
    let wrong = svc.open_book(OpenBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "wrong-passphrase-value".to_string(),
        remember_passphrase: None,

    });
    assert_eq!(wrong.unwrap_err().code, "wrong_passphrase");

    let reopened = svc
        .open_book(OpenBookReq {
            path: book_path.to_string_lossy().into_owned(),
            passphrase: "correct-horse".to_string(),
            remember_passphrase: None,

        })
        .unwrap();
    assert!(reopened.unlocked);
    assert_eq!(svc.list_accounts(None).unwrap().rows.len(), 3);
}

#[test]
fn device_settings_persist_all_13_grexa_themes_i18n_and_layouts_outside_book() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let svc = DesktopService::new(settings_path.clone());

    // Defaults load before file exists.
    let defaults = svc.get_device_settings().unwrap();
    assert_eq!(defaults.theme, "system");
    assert_eq!(defaults.language, "en");
    assert_eq!(defaults.density, "normal");
    assert_eq!(defaults.view_mode, "boxes");
    assert_eq!(defaults.default_start_screen, "needs-review");
    assert_eq!(defaults.default_account_status, "open");
    assert!(defaults.show_zero_balances);
    assert!(defaults.show_sidebar_counts);
    assert!(defaults.confirm_before_delete);
    assert!(defaults.inline_quick_save_on_enter);
    assert_eq!(defaults.date_format, "locale");
    assert!(!defaults.mask_amounts);
    assert_eq!(defaults.mask_amounts_mode, "hover_peek");
    assert_eq!(defaults.clipboard_clear_seconds, 20);

    // Every one of the 13 Grexa themes persists and reloads cleanly along with workflow prefs.
    assert_eq!(GREXA_THEMES.len(), 13);
    for &theme in GREXA_THEMES {
        let mut s = DeviceSettings {
            theme: theme.to_string(),
            language: "th".to_string(),
            high_contrast: true,
            reduced_motion: true,
            density: "compact".to_string(),
            view_mode: "spreadsheet".to_string(),
            default_start_screen: "credit-cards".to_string(),
            default_account_status: "all".to_string(),
            show_zero_balances: false,
            show_sidebar_counts: false,
            confirm_before_delete: false,
            inline_quick_save_on_enter: false,
            date_format: "iso".to_string(),
            mask_amounts: true,
            mask_amounts_mode: "no_peek".to_string(),
            clipboard_clear_seconds: 15,
            ..Default::default()
        };
        s.register_layouts.insert(
            "accounts".to_string(),
            json!({
                "order": ["name", "balance", "staleness"],
                "hidden": ["last4"],
                "widths": { "name": 220, "balance": 140 }
            }),
        );
        svc.save_device_settings(s.clone()).unwrap();
        let reloaded = svc.get_device_settings().unwrap();
        assert_eq!(reloaded, s);
    }
    assert!(settings_path.exists());

    // Invalid theme is rejected cleanly.
    let bad = DeviceSettings {
        theme: "nonexistent-theme".to_string(),
        ..Default::default()
    };
    assert_eq!(
        svc.save_device_settings(bad).unwrap_err().code,
        "invalid_constraint"
    );

    // URL validation accepts http/https and rejects javascript/file/empty.
    assert!(validate_external_url("https://bank.invalid/login").is_ok());
    assert!(validate_external_url("http://localhost:8080").is_ok());
    assert_eq!(
        validate_external_url("javascript:alert(1)").unwrap_err().code,
        "invalid_url"
    );
    assert_eq!(
        validate_external_url("file:///etc/passwd").unwrap_err().code,
        "invalid_url"
    );
    assert_eq!(validate_external_url("").unwrap_err().code, "invalid_url");
}

#[test]
fn desktop_investments_and_quotes_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-inv-book");
    let today = Date::from_ymd(2026, 3, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-inv-legal".to_string(),
            preferred_name: "qa-verify-inv".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();

    // Register BTC (scale 8) and create a BTC crypto_wallet + USD expected_inflow + USD receivable.
    let btc = svc
        .upsert_currency(UpsertCurrencyReq {
            code: "BTC".to_string(),
            scale: 8,
        })
        .unwrap();
    assert_eq!(btc.code, "BTC");
    assert_eq!(btc.scale, 8);
    assert!(svc.list_currencies().unwrap().iter().any(|c| c.code == "BTC"));

    let wallet = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-btc".to_string(),
            kind: "crypto_wallet".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: Vec::new(),
            currency: "BTC".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let inflow = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-refund".to_string(),
            kind: "expected_inflow".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let receivable = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-receivable".to_string(),
            kind: "receivable".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    svc.set_receivable_detail(SetReceivableDetailReq {
        account_id: receivable.id,
        counterparty_name: "qa-verify-friend".to_string(),
    })
    .unwrap();
    svc.set_expected_inflow_detail(SetExpectedInflowDetailReq {
        account_id: inflow.id,
        reason: Some("qa-verify-tax-refund".to_string()),
        tax_year: Some(2025),
        status: "open".to_string(),
        received_on: None,
    })
    .unwrap();

    // Save balances: 2.00000000 BTC (missing quote), $3,000 inflow, $1,000 receivable.
    let btc_minor = svc.parse_money_input("2.00000000", "BTC").unwrap();
    assert_eq!(btc_minor, "200000000");
    svc.save_balance(SaveBalanceReq {
        account_id: wallet.id,
        expected_version: wallet.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some(btc_minor),
            as_of: "2026-03-15".to_string(),
        },
    })
    .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: inflow.id,
        expected_version: inflow.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("300000".to_string()),
            as_of: "2026-03-15".to_string(),
        },
    })
    .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: receivable.id,
        expected_version: receivable.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("100000".to_string()),
            as_of: "2026-03-15".to_string(),
        },
    })
    .unwrap();

    let view = svc.list_investments(None).unwrap();
    assert_eq!(view.rows.len(), 3);
    assert_eq!(view.footer.visible_total_minor, "400000");
    assert_eq!(view.footer.visible_excluded_count, 1);
    let btc_row = view.rows.iter().find(|r| r.account.id == wallet.id).unwrap();
    assert!(btc_row.missing_quote);
    assert_eq!(btc_row.account.balance_minor.as_deref(), Some("200000000"));

    // Mark inflow received -> footer drops to $1,000 (receivable only) and BTC still excluded.
    let updated = svc
        .set_expected_inflow_detail(SetExpectedInflowDetailReq {
            account_id: inflow.id,
            reason: Some("qa-verify-tax-refund".to_string()),
            tax_year: Some(2025),
            status: "received".to_string(),
            received_on: Some("2026-03-15".to_string()),
        })
        .unwrap();
    assert_eq!(updated.detail.status, "received");
    assert_eq!(updated.footer.visible_total_minor, "100000");
    assert_eq!(updated.snapshot.unwrap().total_minor, "100000");

    // Add BTC -> USD quote (50000 / 1) and verify list_quotes + delete_quote work.
    let q = svc
        .add_quote(AddQuoteReq {
            base_code: "BTC".to_string(),
            quote_currency: "USD".to_string(),
            numerator: "50000".to_string(),
            denominator: "1".to_string(),
            as_of: "2026-03-15".to_string(),
        })
        .unwrap();
    assert_eq!(svc.list_quotes().unwrap().len(), 1);
    let view_with_quote = svc.list_investments(None).unwrap();
    let btc_after = view_with_quote
        .rows
        .iter()
        .find(|r| r.account.id == wallet.id)
        .unwrap();
    assert!(!btc_after.missing_quote);
    assert_eq!(
        btc_after.account.converted_balance_minor.as_deref(),
        Some("10000000") // 2 BTC * $50,000 = $100,000.00
    );
    svc.delete_quote(q.id).unwrap();
    assert!(svc.list_quotes().unwrap().is_empty());
}

#[test]
fn desktop_retirement_education_benefits_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-ret-book");
    let today = Date::from_ymd(2026, 3, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let owner = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-ret-owner-legal".to_string(),
            preferred_name: "qa-verify-ret-owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();
    let custodian = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-ret-cust-legal".to_string(),
            preferred_name: "qa-verify-ret-cust".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let child = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-ret-child-legal".to_string(),
            preferred_name: "qa-verify-ret-child".to_string(),
            kind: "minor".to_string(),
            color: None,
            relationship: Some("child".to_string()),
        })
        .unwrap();

    // Seeded subtypes load and custom subtype can be added.
    assert_eq!(
        svc.list_account_subtypes(Some("retirement".to_string()))
            .unwrap()
            .len(),
        8
    );
    let custom = svc
        .add_account_subtype(AddAccountSubtypeReq {
            account_kind: "retirement".to_string(),
            code: "sep_ira".to_string(),
            label: "SEP IRA".to_string(),
        })
        .unwrap();
    assert!(!custom.seeded);

    // Create education 529 account -> defaults to retirement bucket.
    let edu = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-529-plan".to_string(),
            kind: "education".to_string(),
            subtype: Some("529".to_string()),
            primary_owner_id: owner.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    assert_eq!(edu.bucket, "retirement");

    svc.set_retirement_education_detail(SetRetirementEducationDetailReq {
        account_id: edu.id,
        account_number: Some("qa-verify-529-1234".to_string()),
        clear_account_number: false,
        last4: None,
        custodian_person_id: Some(custodian.id),
        accepts_employer_contributions: false,
    })
    .unwrap();
    svc.set_account_beneficiaries(SetAccountBeneficiariesReq {
        account_id: edu.id,
        beneficiaries: vec![BeneficiaryInputDto {
            person_id: child.id,
            percent_bps: Some(10_000),
        }],
    })
    .unwrap();

    let view = svc.list_retirement_and_education(None).unwrap();
    assert_eq!(view.rows.len(), 1);
    assert!(view.rows[0].has_account_number);
    assert_eq!(view.rows[0].account.last4.as_deref(), Some("1234"));
    assert_eq!(
        view.rows[0].custodian_name.as_deref(),
        Some("qa-verify-ret-cust")
    );
    assert_eq!(view.rows[0].beneficiaries.len(), 1);
    assert_eq!(view.rows[0].ytd_employee_contributions_minor, "0");

    // Account number is revealed only via explicit reveal_secret.
    let revealed = svc
        .reveal_secret(RevealSecretReq {
            entity: "retirement_education_detail".to_string(),
            id: edu.id,
            field: "account_number".to_string(),
        })
        .unwrap();
    assert_eq!(revealed.value.as_deref(), Some("qa-verify-529-1234"));

    // Benefits record CRUD has no balance and does not touch net worth.
    let ben = svc
        .create_benefits_record(CreateBenefitsRecordReq {
            person_id: owner.id,
            program_name: "qa-verify-social-security".to_string(),
            login_url: Some("https://ssa.invalid".to_string()),
            login_username: Some("qa-verify-user".to_string()),
            notes: Some("qa-verify-benefit-note".to_string()),
        })
        .unwrap();
    assert_eq!(svc.list_benefits_records(None).unwrap().len(), 1);
    let ben2 = svc
        .update_benefits_record(UpdateBenefitsRecordReq {
            id: ben.id,
            expected_version: ben.version,
            person_id: owner.id,
            program_name: "qa-verify-social-security-v2".to_string(),
            login_url: Some("https://ssa.invalid".to_string()),
            login_username: Some("qa-verify-user".to_string()),
            notes: None,
        })
        .unwrap();
    assert_eq!(ben2.version, 2);
    svc.delete_benefits_record(ben2.id).unwrap();
    assert!(svc.list_benefits_records(None).unwrap().is_empty());
}

#[test]
fn desktop_loans_and_property_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-prop-book");
    let today = Date::from_ymd(2026, 3, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let owner = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-prop-legal".to_string(),
            preferred_name: "qa-verify-prop-owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();

    let mortgage = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-mortgage".to_string(),
            kind: "loan".to_string(),
            subtype: Some("mortgage".to_string()),
            primary_owner_id: owner.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: mortgage.id,
        expected_version: mortgage.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("30000000".to_string()),
            as_of: "2026-03-15".to_string(),
        },
    })
    .unwrap();

    let prop = svc
        .create_property(CreatePropertyReq {
            nickname: "qa-verify-home".to_string(),
            kind: "primary_residence".to_string(),
            street: Some("100 Main St".to_string()),
            locality: Some("Austin".to_string()),
            region: Some("TX".to_string()),
            postal_code: Some("78701".to_string()),
            country: Some("US".to_string()),
            primary_owner_id: owner.id,
            additional_owner_ids: Vec::new(),
            acquired_on: Some("2024-01-01".to_string()),
            closed_on: None,
            value_basis: Some("appraisal".to_string()),
            hoa_amount_minor: Some("25000".to_string()),
            hoa_cadence: Some("monthly".to_string()),
            property_tax_amount_minor: Some("600000".to_string()),
            property_tax_cadence: Some("annual".to_string()),
            linked_loan_id: Some(mortgage.id),
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .unwrap();

    svc.set_loan_detail(SetLoanDetailReq {
        account_id: mortgage.id,
        interest_rate_bps: Some(625),
        payment_amount_minor: Some("200000".to_string()),
        payment_cadence: Some("monthly".to_string()),
        next_due_on: Some("2026-04-01".to_string()),
        original_amount_minor: Some("35000000".to_string()),
        payoff_payment_amount_minor: Some("250000".to_string()),
        payoff_cadence: Some("monthly".to_string()),
        payoff_target_date: Some("2045-01-01".to_string()),
        linked_property_id: Some(prop.id),
        linked_vehicle_id: None,
    })
    .unwrap();

    let saved = svc
        .save_property_value(SavePropertyValueReq {
            property_id: prop.id,
            expected_version: prop.version,
            amount_minor: Some("50000000".to_string()),
            as_of: "2026-03-15".to_string(),
        })
        .unwrap();
    assert_eq!(saved.row.equity_minor.as_deref(), Some("20000000"));
    assert_eq!(saved.footer.visible_equity_total_minor, "20000000");
    assert_eq!(saved.snapshot.unwrap().total_minor, "20000000");

    let loans = svc.list_loans(None).unwrap();
    assert_eq!(loans.rows.len(), 1);
    assert_eq!(
        loans.rows[0].linked_property_nickname.as_deref(),
        Some("qa-verify-home")
    );
    assert_eq!(loans.footer.visible_total_minor, "30000000");
}

#[test]
fn desktop_net_worth_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-nw-book");
    let day1 = Date::from_ymd(2026, 3, 15);
    let day2 = Date::from_ymd(2026, 3, 20);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(day1));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let p1 = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-nw-p1-legal".to_string(),
            preferred_name: "qa-verify-nw-p1".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();
    let p2 = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-nw-p2-legal".to_string(),
            preferred_name: "qa-verify-nw-p2".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let llc = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-nw-llc-legal".to_string(),
            preferred_name: "qa-verify-nw-llc".to_string(),
            kind: "entity".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    // Joint checking ($1.00 = 100) -> 50/50 split; LLC checking ($500 = 50_000); unknown savings (gap).
    let joint = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-joint".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p1.id,
            additional_owner_ids: vec![p2.id],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let biz = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-biz".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: llc.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let _unknown = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-gap-acc".to_string(),
            kind: "savings".to_string(),
            subtype: None,
            primary_owner_id: p1.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    svc.save_balance(SaveBalanceReq {
        account_id: joint.id,
        expected_version: joint.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("100".to_string()),
            as_of: "2026-03-15".to_string(),
        },
    })
    .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: biz.id,
        expected_version: biz.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("50000".to_string()),
            as_of: "2026-03-15".to_string(),
        },
    })
    .unwrap();

    // Live view with include_entities=true vs false, and person filter using shares.
    let hh_on = svc.net_worth_overview(None).unwrap();
    assert_eq!(hh_on.live.total_minor, "50100");
    assert_eq!(hh_on.live.gaps.len(), 1);
    assert_eq!(
        hh_on.live.gaps[0].label.as_deref(),
        Some("qa-verify-gap-acc")
    );
    assert_eq!(hh_on.snapshots.len(), 1);

    let hh_off = svc
        .net_worth_overview(Some(NetWorthFilterDto {
            person_id: None,
            include_entities: Some(false),
            ignored_person_ids: Vec::new(),
        }))
        .unwrap();
    assert_eq!(hh_off.live.total_minor, "100");

    let p1_view = svc
        .net_worth_overview(Some(NetWorthFilterDto {
            person_id: Some(p1.id),
            include_entities: Some(true),
            ignored_person_ids: Vec::new(),
        }))
        .unwrap();
    assert_eq!(p1_view.live.total_minor, "50");

    let filtered = svc
        .net_worth_overview(Some(NetWorthFilterDto {
            ignored_person_ids: vec![p1.id, llc.id],
            ..Default::default()
        }))
        .unwrap();
    assert_eq!(filtered.live.total_minor, "100");
    assert!(filtered.live.gaps.is_empty());
    assert_eq!(filtered.snapshots, hh_on.snapshots);

    // Snapshot now on day2 creates a second household snapshot; delete removes it.
    svc.set_today_override(Some(day2));
    let snap2 = svc.snapshot_now().unwrap();
    assert_eq!(snap2.as_of, "2026-03-20");
    assert_eq!(snap2.total_minor, "50100");
    assert_eq!(svc.net_worth_overview(None).unwrap().snapshots.len(), 2);

    let revised = svc.revise_snapshot("2026-03-15").unwrap();
    assert!(revised.revised);

    svc.delete_snapshot(snap2.id).unwrap();
    assert_eq!(svc.net_worth_overview(None).unwrap().snapshots.len(), 1);
}

#[test]
fn desktop_insurance_and_vehicles_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-pol-book");
    let today = Date::from_ymd(2026, 3, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let owner = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-pol-legal".to_string(),
            preferred_name: "qa-verify-pol-owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();

    let veh = svc
        .create_vehicle(CreateVehicleReq {
            nickname: "qa-verify-suv".to_string(),
            year: Some(2025),
            make: Some("Honda".to_string()),
            model: Some("CR-V".to_string()),
            vin: Some("qa-verify-vin-5566".to_string()),
            vin_last: None,
            plate: Some("QA5566".to_string()),
            plate_region: Some("TX".to_string()),
            owner_person_id: owner.id,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .unwrap();
    assert!(!veh.counts_toward_net_worth);
    assert_eq!(veh.vin_last.as_deref(), Some("5566"));

    svc.add_vehicle_odometer(AddVehicleOdometerReq {
        vehicle_id: veh.id,
        miles: 10_000,
        as_of: "2026-03-15".to_string(),
    })
    .unwrap();
    let warranties = svc
        .set_vehicle_warranties(SetVehicleWarrantiesReq {
            vehicle_id: veh.id,
            warranties: vec![VehicleWarrantyInputDto {
                name: "basic".to_string(),
                end_date: Some("2028-03-15".to_string()),
                mileage_cap: Some(36_000),
                notes: None,
            }],
        })
        .unwrap();
    assert_eq!(warranties[0].remaining_miles, Some(26_000));

    let v_val = svc
        .save_vehicle_value(SaveVehicleValueReq {
            vehicle_id: veh.id,
            expected_version: veh.version,
            amount_minor: Some("3000000".to_string()),
            as_of: "2026-03-15".to_string(),
        })
        .unwrap();
    assert!(!v_val.row.counts_toward_net_worth);

    let pol = svc
        .create_policy(CreatePolicyReq {
            policy_type: "life".to_string(),
            carrier_name: "qa-verify-mutual".to_string(),
            policy_number: Some("qa-verify-pol-3344".to_string()),
            last4: None,
            primary_owner_id: owner.id,
            additional_owner_ids: Vec::new(),
            term_start: None,
            term_end: None,
            renewal_date: Some("2027-01-01".to_string()),
            premium_amount_minor: Some("15000".to_string()),
            premium_cadence: Some("monthly".to_string()),
            next_premium_on: Some("2026-04-01".to_string()),
            autopay: false,
            pay_from_account_id: None,
            agent_name: None,
            agent_email: None,
            agent_phone: None,
            agent_company: None,
            login_url: None,
            login_username: None,
            linked_property_id: None,
            linked_vehicle_ids: vec![veh.id],
            death_benefit_minor: Some("50000000".to_string()),
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: true,
            business: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(pol.last4.as_deref(), Some("3344"));
    svc.set_policy_coverages(SetPolicyCoveragesReq {
        policy_id: pol.id,
        coverages: vec![PolicyCoverageInputDto {
            name: "collision".to_string(),
            limit_amount_minor: Some("5000000".to_string()),
            deductible_amount_minor: Some("50000".to_string()),
            premium_allocation_minor: None,
            vehicle_id: Some(veh.id),
        }],
    })
    .unwrap();

    // Death benefit excluded; entering cash value adds to `retirement`.
    assert_eq!(svc.net_worth_overview(None).unwrap().live.total_minor, "0");
    let cv = svc
        .save_policy_cash_value(SavePolicyCashValueReq {
            policy_id: pol.id,
            expected_version: pol.version,
            amount_minor: Some("1200000".to_string()),
            as_of: "2026-03-15".to_string(),
        })
        .unwrap();
    assert!(cv.row.cash_value_counts_toward_net_worth);
    assert_eq!(
        svc.net_worth_overview(None).unwrap().live.total_minor,
        "1200000"
    );

    // Reveal secrets explicitly.
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "policy".to_string(),
            id: pol.id,
            field: "policy_number".to_string(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("qa-verify-pol-3344")
    );
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "vehicle".to_string(),
            id: veh.id,
            field: "vin".to_string(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("qa-verify-vin-5566")
    );
}

#[test]
fn desktop_card_and_cash_extras_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-cards-book");
    let today = Date::from_ymd(2026, 3, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let owner = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-card-legal".to_string(),
            preferred_name: "qa-verify-card-owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();
    let au = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-au-legal".to_string(),
            preferred_name: "qa-verify-au".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let checking = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-cash-main".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let card = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-card-extra".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: Some("1000000".to_string()),
            annual_fee_minor: Some("25000".to_string()),
            due_day: Some(15),
            statement_close_day: Some(20),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    let updated_card = svc
        .set_card_extras(SetCardExtrasReq {
            account_id: card.id,
            full_number: Some("4111-1111-1111-8899".to_string()),
            clear_full_number: false,
            expiration: Some("11/28".to_string()),
            clear_expiration: false,
            cvv: Some("321".to_string()),
            clear_cvv: false,
            pin: Some("9988".to_string()),
            clear_pin: false,
            last4: None,
            network: Some("Visa".to_string()),
            product: Some("qa-verify-platinum".to_string()),
            annual_fee_due_on: Some("2026-08-01".to_string()),
            promo_apr_ends_on: Some("2026-10-01".to_string()),
            payoff_payment_amount_minor: Some("50000".to_string()),
            payoff_cadence: Some("monthly".to_string()),
            payoff_target_date: Some("2027-01-01".to_string()),
            signup_bonus_status: "in_progress".to_string(),
            signup_bonus_spend_required_minor: Some("400000".to_string()),
            signup_bonus_spend_so_far_minor: Some("200000".to_string()),
            signup_bonus_deadline: Some("2026-04-10".to_string()),
            signup_bonus_reward_text: Some("50k pts".to_string()),
            autopay_kind: Some("statement".to_string()),
            autopay_day: Some(14),
            pay_from_account_id: Some(checking.id),
            debit_draws_from_account_id: None,
        })
        .unwrap();
    assert!(updated_card.signup_bonus_urgent);
    assert_eq!(updated_card.account.last4.as_deref(), Some("8899"));

    svc.set_card_prior_products(SetCardPriorProductsReq {
        account_id: card.id,
        items: vec![CardPriorProductInputDto {
            changed_on: "2024-06-01".to_string(),
            prior_name: "qa-verify-old-tier".to_string(),
        }],
    })
    .unwrap();
    svc.set_card_authorized_users(SetCardAuthorizedUsersReq {
        account_id: card.id,
        person_ids: vec![au.id],
    })
    .unwrap();
    svc.set_card_reward_rules(SetCardRewardRulesReq {
        account_id: card.id,
        rules: vec![CardRewardRuleInputDto {
            category: "travel".to_string(),
            rate_bps: 300,
            cap_amount_minor: None,
            ends_on: None,
        }],
    })
    .unwrap();

    let cards = svc.list_cards(None).unwrap();
    assert_eq!(cards.rows.len(), 1);
    assert!(cards.rows[0].signup_bonus_urgent);
    assert_eq!(cards.rows[0].authorized_users.len(), 1);

    let cash = svc
        .set_cash_account_extras(SetCashAccountExtrasReq {
            account_id: checking.id,
            apy_bps: Some(400),
            account_number: Some("qa-verify-acct-2233".to_string()),
            clear_account_number: false,
            last4: None,
            routing_number: Some("021000021".to_string()),
            member_number: Some("qa-verify-mbr-7766".to_string()),
            clear_member_number: false,
            min_balance_waive_fee_minor: Some("100000".to_string()),
            monthly_fee_minor: Some("1000".to_string()),
            fee_waived_when: Some("$1000 min".to_string()),
            direct_deposit_req: None,
            overdraft_limit_minor: None,
            promo_text: Some("4.5% promo".to_string()),
            promo_ends_on: Some("2026-07-01".to_string()),
            atm_rebate: None,
        })
        .unwrap();
    assert_eq!(cash.routing_number.as_deref(), Some("021000021"));
    assert_eq!(cash.promo_ends_on.as_deref(), Some("2026-07-01"));
    assert_eq!(svc.list_cash_accounts(None).unwrap().rows.len(), 1);

    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "card_extras".to_string(),
            id: card.id,
            field: "full_number".to_string(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("4111-1111-1111-8899")
    );
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "cash_account_extras".to_string(),
            id: checking.id,
            field: "account_number".to_string(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("qa-verify-acct-2233")
    );
}

#[test]
fn desktop_budget_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-budget-book");
    let today = Date::from_ymd(2026, 6, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-budget-legal".to_string(),
            preferred_name: "qa-verify-budget".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let checking = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    let card = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: Some("500000".to_string()),
            annual_fee_minor: None,
            due_day: Some(15),
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: Some("4242".to_string()),
            business: None,
        })
        .unwrap();

    svc.set_card_extras(SetCardExtrasReq {
        account_id: card.id,
        full_number: None,
        clear_full_number: false,
        expiration: None,
        clear_expiration: false,
        cvv: None,
        clear_cvv: false,
        pin: None,
        clear_pin: false,
        last4: Some("4242".to_string()),
        network: Some("Visa".to_string()),
        product: None,
        annual_fee_due_on: None,
        promo_apr_ends_on: None,
        payoff_payment_amount_minor: Some("40000".to_string()),
        payoff_cadence: Some("monthly".to_string()),
        payoff_target_date: Some("2027-06-01".to_string()),
        signup_bonus_status: "not_applicable".to_string(),
        signup_bonus_spend_required_minor: None,
        signup_bonus_spend_so_far_minor: None,
        signup_bonus_deadline: None,
        signup_bonus_reward_text: None,
        autopay_kind: None,
        autopay_day: None,
        pay_from_account_id: None,
        debit_draws_from_account_id: None,
    })
    .unwrap();

    let emp = svc
        .create_employment(CreateEmploymentReq {
            person_id: p.id,
            employer_name: "qa-verify-corp".to_string(),
            job_title: Some("Lead".to_string()),
            hired_on: "2026-06-20".to_string(),
            ended_on: None,
            work_phone: None,
            work_address: None,
            pay_amount_minor: "500000".to_string(),
            pay_cadence: "monthly".to_string(),
            pay_times_per_year: None,
            pay_basis: "net".to_string(),
            included: true,
            payroll_url: Some("https://payroll.example.invalid".to_string()),
            retirement_plan_url: None,
            employee_deferral_bps: Some(600),
            retirement_account_id: None,
            match_description: Some("6% match".to_string()),
            match_percent_bps: Some(600),
            annual_match_cap_minor: None,
            notes: None,
        })
        .unwrap();

    let splits = svc
        .set_payroll_splits(SetPayrollSplitsReq {
            employment_id: emp.id,
            splits: vec![PayrollSplitInputDto {
                account_id: checking.id,
                split_kind: "remainder".to_string(),
                amount_or_bps: None,
            }],
        })
        .unwrap();
    assert_eq!(splits.len(), 1);
    assert_eq!(splits[0].split_kind, "remainder");

    svc.create_income_line(CreateIncomeLineReq {
        name: "qa-verify-gift".to_string(),
        person_id: Some(p.id),
        amount_minor: "100000".to_string(),
        cadence: "monthly".to_string(),
        times_per_year: None,
        included: true,
        notes: None,
    })
    .unwrap();

    let svc_rec = svc
        .create_service(CreateServiceReq {
            name: "qa-verify-power".to_string(),
            provider_name: "qa-verify-util".to_string(),
            account_number: Some("UTIL-SEC-9988".to_string()),
            last4: Some("9988".to_string()),
            login_url: Some("https://util.example.invalid".to_string()),
            login_username: Some("qa-verify-util-user".to_string()),
            service_address: None,
            property_id: None,
            started_on: Some("2026-01-01".to_string()),
            rate_text: Some("12c/kWh".to_string()),
            rate_detail: None,
            rate_numeric_bps: None,
            rate_lock_ends_on: Some("2026-12-31".to_string()),
            autopay: true,
            pay_from_account_id: Some(checking.id),
            autopay_day: Some(15),
            prepaid_through: Some("2026-06-30".to_string()),
            url: None,
            notes: None,
        })
        .unwrap();
    assert!(svc_rec.has_account_number);
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "service".to_string(),
            id: svc_rec.id,
            field: "account_number".to_string(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("UTIL-SEC-9988")
    );

    let line = svc
        .create_budget_line(CreateBudgetLineReq {
            name: "qa-verify-card-payoff".to_string(),
            amount_minor: "30000".to_string(),
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(checking.id),
            autopay: true,
            url: None,
            category: "debt".to_string(),
            tag: Some("debt_paydown".to_string()),
            included: true,
            prepaid_through: None,
            link_kind: Some("card_payoff".to_string()),
            linked_account_id: Some(card.id),
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();
    assert!(line.source_differs);
    assert_eq!(line.source_monthly_minor.as_deref(), Some("40000"));
    assert_eq!(line.payoff_target_date.as_deref(), Some("2027-06-01"));

    let copied = svc
        .copy_budget_line_from_source(CopyBudgetLineSourceReq {
            id: line.id,
            expected_version: line.version,
        })
        .unwrap();
    assert_eq!(copied.amount_minor, "40000");
    assert!(!copied.source_differs);

    svc.set_stated_annual_after_tax_income(SetStatedAnnualIncomeReq {
        amount_minor: Some("9000000".to_string()),
        expected_version: 1,
    })
    .unwrap();

    let view = svc.get_budget_view(2026, 6).unwrap();
    assert_eq!(view.income_monthly_minor, "600000");
    assert_eq!(view.bills_monthly_minor, "40000");
    assert_eq!(view.spending_monthly_minor, "0");
    assert_eq!(view.after_bills_monthly_minor, "560000");
    assert_eq!(view.annualized_income_minor, "7200000");
    assert_eq!(
        view.stated_annual_after_tax_income_minor.as_deref(),
        Some("9000000")
    );
}

#[test]
fn desktop_contributions_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-contrib-book");
    let today = Date::from_ymd(2026, 6, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-contrib-legal".to_string(),
            preferred_name: "qa-verify-contrib".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let roth1 = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-roth-a".to_string(),
            kind: "retirement".to_string(),
            subtype: Some("roth_ira".to_string()),
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let roth2 = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-roth-b".to_string(),
            kind: "retirement".to_string(),
            subtype: Some("roth_ira".to_string()),
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    let ov0 = svc.get_contributions_overview(2026).unwrap();
    assert!(ov0.starter_notice_visible);
    svc.acknowledge_contribution_starter_notice(2026).unwrap();

    let roth_lim = ov0
        .limits
        .iter()
        .find(|l| l.person_id == p.id && l.subtype_code == "roth_ira")
        .unwrap();
    svc.upsert_contribution_limit(UpsertContributionLimitReq {
        person_id: p.id,
        subtype_id: roth_lim.subtype_id,
        tax_year: 2026,
        limit_amount_minor: "700000".to_string(),
        note: Some("qa-verify-cap".to_string()),
    })
    .unwrap();

    svc.add_contribution_entry(AddContributionEntryReq {
        account_id: roth1.id,
        contributed_on: "2026-03-01".to_string(),
        tax_year: 2026,
        amount_minor: "400000".to_string(),
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();
    let over = svc
        .add_contribution_entry(AddContributionEntryReq {
            account_id: roth2.id,
            contributed_on: "2026-04-01".to_string(),
            tax_year: 2026,
            amount_minor: "400000".to_string(),
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    assert!(over.over_limit);
    assert_eq!(over.shared_remaining_room_minor.as_deref(), Some("-100000"));

    // Retirement register & Budget fact panel reflect live shared negative room and per-account YTD.
    let ret = svc.list_retirement_and_education(None).unwrap();
    let ra = ret.rows.iter().find(|r| r.account.id == roth1.id).unwrap();
    let rb = ret.rows.iter().find(|r| r.account.id == roth2.id).unwrap();
    assert_eq!(ra.ytd_employee_contributions_minor, "400000");
    assert_eq!(rb.ytd_employee_contributions_minor, "400000");
    assert_eq!(ra.shared_owner_room_minor.as_deref(), Some("-100000"));
    assert_eq!(rb.shared_owner_room_minor.as_deref(), Some("-100000"));

    let bgt = svc.get_budget_view(2026, 6).unwrap();
    let bf = bgt
        .contribution_facts
        .iter()
        .find(|f| f.account_id == roth1.id)
        .unwrap();
    assert!(bf.over_limit);
    assert_eq!(bf.shared_remaining_room_minor.as_deref(), Some("-100000"));
}

#[test]
fn desktop_tax_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-tax-book");
    let today = Date::from_ymd(2026, 6, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-tax-legal".to_string(),
            preferred_name: "qa-verify-tax".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let checking = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-tax-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    let ty = svc
        .create_tax_year(CreateTaxYearReq {
            year: 2026,
            person_id: None,
            label: Some("qa-verify-2026-fed".to_string()),
            seed_us_quarterly: true,
            notes: None,
        })
        .unwrap();
    assert_eq!(ty.installments.len(), 4);
    assert!(ty.has_unknown_installments);
    assert_eq!(ty.remaining_due_minor, None);

    for inst in &ty.installments {
        svc.update_tax_installment(UpdateTaxInstallmentReq {
            id: inst.id,
            expected_version: inst.version,
            period_label: inst.period_label.clone(),
            due_date: inst.due_date.clone(),
            amount_due_minor: Some("100000".to_string()),
            notes: None,
        })
        .unwrap();
    }

    let pay = svc
        .add_tax_payment(AddTaxPaymentReq {
            tax_year_id: ty.id,
            installment_id: None,
            paid_on: "2026-04-10".to_string(),
            amount_minor: "450000".to_string(),
            processor_fee_minor: Some("2000".to_string()),
            method_account_id: Some(checking.id),
            processor_name: Some("qa-verify-pay1040".to_string()),
            site_url: Some("https://pay1040.example.invalid".to_string()),
            confirmation_number: Some("CONF-IPC-9999".to_string()),
            eft_number: Some("EFT-IPC-8888".to_string()),
            notes: None,
        })
        .unwrap();
    assert_eq!(pay.amount_minor, "450000");
    assert_eq!(pay.net_minor, "450000");
    assert_eq!(pay.processor_fee_minor, "2000");
    assert_eq!(pay.total_charged_minor, "452000");
    assert!(pay.has_confirmation_number);
    assert!(pay.has_eft_number);

    let refreshed = svc.get_tax_year(ty.id).unwrap();
    assert_eq!(refreshed.total_net_paid_minor, "450000");
    assert_eq!(refreshed.total_fees_minor, "2000");
    assert_eq!(refreshed.total_gross_paid_minor, "452000");
    assert_eq!(refreshed.year_credit_minor, "50000");
    assert_eq!(refreshed.remaining_due_minor.as_deref(), Some("0"));
    assert_eq!(
        refreshed.installments[3].remainder_minor.as_deref(),
        Some("0")
    );

    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "tax_payment".to_string(),
            id: pay.id,
            field: "confirmation_number".to_string(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("CONF-IPC-9999")
    );

    svc.create_pinned_link(CreatePinnedLinkReq {
        label: "qa-verify-1098t".to_string(),
        url: "https://1098t.example.invalid".to_string(),
        tax_year_id: Some(ty.id),
        person_id: Some(p.id),
        notes: None,
    })
    .unwrap();
    let bgt = svc.get_budget_view(2026, 6).unwrap();
    assert!(bgt
        .links
        .iter()
        .any(|l| l.url == "https://1098t.example.invalid"));
}

#[test]
fn desktop_loyalty_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-loyalty-book");
    let today = Date::from_ymd(2026, 6, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-loy-legal".to_string(),
            preferred_name: "qa-verify-loy".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let card = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-rewards-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: Some("1000000".to_string()),
            annual_fee_minor: None,
            due_day: Some(15),
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: Some("4242".to_string()),
            business: None,
        })
        .unwrap();

    let prog_a = svc
        .create_loyalty_program(CreateLoyaltyProgramReq {
            name: "qa-verify-points-pool".to_string(),
            kind: "card_program".to_string(),
            unit: "points".to_string(),
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: vec![card.id],
            expiration_policy: Some("Never".to_string()),
            next_expiration_on: Some("2027-06-30".to_string()),
            next_expiration_amount: Some("5000".to_string()),
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    let prog_b = svc
        .create_loyalty_program(CreateLoyaltyProgramReq {
            name: "qa-verify-miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: Vec::new(),
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();

    let a2 = svc
        .save_loyalty_balance(SaveLoyaltyBalanceReq {
            program_id: prog_a.id,
            expected_version: prog_a.version,
            balance: Some("60000".to_string()),
            as_of: None,
        })
        .unwrap();
    assert_eq!(a2.balance.as_deref(), Some("60000"));

    // Card row displays linked loyalty program name & balance without altering card debt or net worth!
    let cards = svc.list_cards(None).unwrap();
    assert_eq!(
        cards.rows[0].loyalty_program_name.as_deref(),
        Some("qa-verify-points-pool")
    );
    assert_eq!(
        cards.rows[0].loyalty_points_balance.as_deref(),
        Some("60000")
    );
    assert_eq!(svc.net_worth_overview(None).unwrap().live.total_minor, "0");

    let xfer = svc
        .transfer_loyalty_points(TransferLoyaltyPointsReq {
            from_program_id: a2.id,
            to_program_id: prog_b.id,
            activity_on: "2026-06-15".to_string(),
            from_points: "20000".to_string(),
            to_points: "20000".to_string(),
            expected_from_version: a2.version,
            expected_to_version: prog_b.version,
            notes: Some("qa-verify-ipc-xfer".to_string()),
        })
        .unwrap();
    assert_eq!(xfer.from_program.balance.as_deref(), Some("40000"));
    assert_eq!(xfer.to_program.balance.as_deref(), Some("20000"));
    assert_eq!(svc.list_loyalty_activities(None).unwrap().len(), 2);
}

#[test]
fn desktop_identity_and_scores_ipc_loop() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-id-book");
    let today = Date::from_ymd(2026, 6, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "correct-horse".to_string(),
        confirmed: "correct-horse".to_string(),
        acknowledged_loss: true,
        time_zone: "America/Chicago".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-id-legal".to_string(),
            preferred_name: "qa-verify-id".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let doc = svc
        .create_identity_document(CreateIdentityDocumentReq {
            person_id: p.id,
            doc_type: "passport".to_string(),
            issuing_region: Some("US".to_string()),
            document_number: Some("DOC-IPC-55443322".to_string()),
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some("2021-07-01".to_string()),
            expires_on: Some("2026-09-01".to_string()),
            name_on_document: None,
            notes: None,
        })
        .unwrap();
    assert!(doc.has_document_number);
    assert_eq!(doc.last4.as_deref(), Some("3322"));
    assert_eq!(doc.expires_on.as_deref(), Some("2026-09-01"));
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "identity_document".to_string(),
            id: doc.id,
            field: "document_number".to_string(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("DOC-IPC-55443322")
    );

    svc.add_credit_score(AddCreditScoreReq {
        person_id: p.id,
        bureau: "FICO".to_string(),
        score: 780,
        recorded_on: "2026-01-01".to_string(),
        notes: None,
    })
    .unwrap();
    svc.add_credit_score(AddCreditScoreReq {
        person_id: p.id,
        bureau: "FICO".to_string(),
        score: 805,
        recorded_on: "2026-06-01".to_string(),
        notes: None,
    })
    .unwrap();
    let latest = svc.list_latest_credit_scores(Some(p.id)).unwrap();
    assert_eq!(latest.len(), 1);
    assert_eq!(latest[0].score, 805);
    assert_eq!(svc.net_worth_overview(None).unwrap().live.total_minor, "0");
}

#[test]
fn desktop_agenda_and_notifications_ipc_loop() {
    use std::sync::Arc;

    use caishen_desktop::commands_agenda::{
        RecordingNotificationDispatcher, UpdateAgendaSettingsReq,
    };
    use caishen_desktop::commands_identity::CreateIdentityDocumentReq;

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-agenda-book");
    let settings_file = tmp.path().join("settings.json");
    let notifier = Arc::new(RecordingNotificationDispatcher::new());
    let svc = DesktopService::new_with_notifier(settings_file, notifier.clone());

    let today = Date::from_ymd(2026, 4, 1);
    svc.set_today_override(Some(today));

    svc.create_book(CreateBookReq {
        path: book_dir.to_string_lossy().to_string(),
        passphrase: "qa-verify-passphrase-1234".to_string(),
        confirmed: "qa-verify-passphrase-1234".to_string(),
        acknowledged_loss: true,
        time_zone: "UTC".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-agenda-person".to_string(),
            preferred_name: "qa-verify-agenda".to_string(),
            kind: "adult".to_string(),
            color: Some("#2563eb".to_string()),
            relationship: None,
        })
        .unwrap();

    // Create a deeply stale card account (MUST appear in needs_review, NEVER in agenda or notifications).
    svc.set_today_override(Some(Date::from_ymd(2025, 1, 1)));
    let stale_acc = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-stale-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: Some("promo ends 2026-04-10 prose only".to_string()),
            secret_note: None,
            last4: None,
            business: Some(false),
        })
        .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: stale_acc.id,
        expected_version: stale_acc.version,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("100000".to_string()),
            as_of: "2025-01-01".to_string(),
        },
    })
    .unwrap();
    svc.set_today_override(Some(today));

    // Create an expiring passport (+90d <= 180d default).
    let doc = svc
        .create_identity_document(CreateIdentityDocumentReq {
            person_id: p.id,
            doc_type: "passport".to_string(),
            issuing_region: Some("US".to_string()),
            document_number: Some("QA-DOC-9999".to_string()),
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some("2016-07-01".to_string()),
            expires_on: Some("2026-06-30".to_string()),
            name_on_document: None,
            notes: None,
        })
        .unwrap();

    // Verify stale account IS in needs_review, yet agenda contains ONLY the passport.
    let review = svc.needs_review().unwrap();
    assert!(review.rows.iter().any(|r| r.id == stale_acc.id));

    let agenda = svc.get_agenda(None, Some(p.id)).unwrap();
    assert!(agenda.settings.notifications_enabled);
    assert_eq!(agenda.items.len(), 1);
    assert_eq!(agenda.items[0].kind, "document_expiration");
    assert_eq!(agenda.items[0].source_id, doc.id);

    // Sync OS notifications: mirrors the 1 agenda item, NEVER stale balances, never secrets!
    let sync1 = svc.sync_agenda_notifications(None).unwrap();
    assert!(sync1.notifications_enabled);
    assert_eq!(sync1.evaluated_count, 1);
    assert_eq!(sync1.dispatched_count, 1);
    let sent = notifier.snapshot();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].item_key, format!("document_expiration:{}", doc.id));
    assert!(!sent[0].body.contains("QA-DOC-9999"));
    assert!(!sent[0].title.contains("stale"));

    // Second sync deduplicates in-session.
    let sync2 = svc.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync2.dispatched_count, 0);
    assert_eq!(notifier.snapshot().len(), 1);

    // Disable notifications and shrink document lead time to 30d.
    let s1 = svc
        .update_agenda_settings(UpdateAgendaSettingsReq {
            expected_version: agenda.settings.version,
            document_expiry_days: 30,
            policy_renewal_days: 45,
            warranty_days: 60,
            warranty_miles: 1000,
            promo_rate_days: 45,
            signup_bonus_days: 45,
            annual_fee_days: 45,
            tax_installment_days: 21,
            rate_lock_days: 60,
            manual_premium_days: 21,
            notifications_enabled: false,
        })
        .unwrap();
    assert!(!s1.notifications_enabled);
    assert_eq!(svc.get_agenda(None, None).unwrap().items.len(), 0);
    let sync3 = svc.sync_agenda_notifications(None).unwrap();
    assert!(!sync3.notifications_enabled);
    assert_eq!(sync3.dispatched_count, 0);
}

#[test]
fn desktop_custom_columns_and_attachments_ipc_loop() {
    use caishen_core::{decode_base64, encode_base64};
    use caishen_desktop::commands_custom::{
        AddAttachmentReq, CreateCustomColumnDefReq, SetCustomColumnValueReq,
        UpdateCustomColumnDefReq,
    };

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-custom-book");
    let svc = DesktopService::new(tmp.path().join("settings.json"));
    svc.set_today_override(Some(Date::from_ymd(2026, 4, 1)));

    svc.create_book(CreateBookReq {
        path: book_dir.to_string_lossy().to_string(),
        passphrase: "qa-verify-passphrase-1234".to_string(),
        confirmed: "qa-verify-passphrase-1234".to_string(),
        acknowledged_loss: true,
        time_zone: "UTC".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-custom-ipc".to_string(),
            preferred_name: "qa-verify-custom".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let acc = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-custom-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(false),
        })
        .unwrap();

    let col = svc
        .create_custom_column_def(CreateCustomColumnDefReq {
            register: "account".to_string(),
            name: "qa-verify-tag".to_string(),
            col_type: "text".to_string(),
            sort_order: 0,
        })
        .unwrap();
    let col2 = svc
        .update_custom_column_def(UpdateCustomColumnDefReq {
            id: col.id,
            expected_version: col.version,
            name: "qa-verify-tier".to_string(),
            sort_order: 1,
        })
        .unwrap();
    assert_eq!(col2.name, "qa-verify-tier");

    let cell = svc
        .set_custom_column_value(SetCustomColumnValueReq {
            column_def_id: col2.id,
            record_id: acc.id,
            value_text: Some("Gold".to_string()),
            expected_version: Some(acc.version),
            expected_cell_version: Some(None),
        })
        .unwrap()
        .unwrap();
    assert_eq!(cell.value_text.as_deref(), Some("Gold"));
    assert_eq!(
        svc.list_custom_column_values("account".to_string(), Some(acc.id))
            .unwrap()
            .len(),
        1
    );

    let raw = vec![0x25, 0x50, 0x44, 0x46, 0x00, 0xFF, 0x42, 0x10];
    let meta = svc
        .add_attachment(AddAttachmentReq {
            record_table: "account".to_string(),
            record_id: acc.id,
            filename: "qa-verify-doc.pdf".to_string(),
            mime_type: "application/pdf".to_string(),
            bytes_base64: encode_base64(&raw),
            notes: Some("qa-verify-note".to_string()),
        })
        .unwrap();
    assert_eq!(meta.byte_len, raw.len() as i64);

    svc.reset_attachment_blob_read_count().unwrap();
    let _ = svc.list_accounts(None).unwrap();
    let _ = svc.needs_review().unwrap();
    let metas = svc
        .list_attachments_meta(Some("account".to_string()), Some(acc.id))
        .unwrap();
    assert_eq!(metas.len(), 1);
    assert_eq!(svc.attachment_blob_read_count().unwrap(), 0);

    let payload = svc.read_attachment_bytes(meta.id).unwrap();
    assert_eq!(svc.attachment_blob_read_count().unwrap(), 1);
    assert_eq!(decode_base64(&payload.bytes_base64).unwrap(), raw);

    svc.delete_attachment(meta.id).unwrap();
    assert!(svc
        .list_attachments_meta(Some("account".to_string()), Some(acc.id))
        .unwrap()
        .is_empty());
    svc.delete_custom_column_def(col2.id).unwrap();
    assert!(svc
        .list_custom_column_defs(Some("account".to_string()))
        .unwrap()
        .is_empty());
}

#[test]
fn desktop_about_csv_and_backup_ipc_loop() {
    use caishen_core::Book;
    use caishen_desktop::commands_backup::ExportRegisterCsvReq;

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-ledger");
    let backup_dir = tmp.path().join("qa-verify-backup-copy");
    let csv_file = tmp.path().join("qa-verify-accounts.csv");
    let passphrase = "qa-verify-passphrase-1234";
    let svc = DesktopService::new(tmp.path().join("settings.json"));
    svc.set_today_override(Some(Date::from_ymd(2026, 4, 1)));

    // About info is available even before unlocking a book.
    let about = svc.get_about_info();
    assert_eq!(about.product_name, "CaiShen");
    assert_eq!(about.technical_id, "caishen");
    assert_eq!(about.pronunciation, "cash in");
    assert_eq!(about.license, "GPL-3.0-only");
    assert!(about.origin.contains("ไฉ่ซิงเอี๊ย"));
    assert!(!about.origin.contains('\u{2014}'));

    svc.create_book(CreateBookReq {
        path: book_dir.to_string_lossy().to_string(),
        passphrase: passphrase.to_string(),
        confirmed: passphrase.to_string(),
        acknowledged_loss: true,
        time_zone: "UTC".to_string(),
    })
    .unwrap();

    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-csv-person".to_string(),
            preferred_name: "qa-verify-csv".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let acc = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-export-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: Some("500000".to_string()),
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: Some("qa-verify-public-note".to_string()),
            secret_note: Some("QA-SECRET-NOTE-9090".to_string()),
            last4: Some("9090".to_string()),
            business: Some(false),
        })
        .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: acc.id,
        expected_version: acc.version,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("42000".to_string()),
            as_of: "2026-04-01".to_string(),
        },
    })
    .unwrap();

    // Exportable registers include account and exclude all __kit_* tables.
    let exportable = svc.list_exportable_registers().unwrap();
    assert_eq!(exportable.book_name, "qa-verify-ledger");
    assert!(exportable.registers.iter().any(|r| r == "account"));
    assert!(!exportable.registers.iter().any(|r| r.starts_with("__kit_")));

    // Default CSV (include_secrets=false) omits secret_note.
    let safe_csv = svc
        .export_register_csv(ExportRegisterCsvReq {
            register: "account".to_string(),
            include_secrets: false,
            typed_book_name: None,
            plaintext_confirmed: false,
            output_path: None,
        })
        .unwrap();
    assert!(!safe_csv.csv.contains("QA-SECRET-NOTE-9090"));
    assert!(safe_csv.csv.contains("qa-verify-public-note"));

    // include_secrets=true MUST be rejected when typed_book_name mismatches or plaintext not confirmed.
    assert_eq!(
        svc.export_register_csv(ExportRegisterCsvReq {
            register: "account".to_string(),
            include_secrets: true,
            typed_book_name: Some("wrong-name".to_string()),
            plaintext_confirmed: true,
            output_path: None,
        })
        .unwrap_err()
        .code,
        "secrets_export_confirmation_required"
    );
    assert_eq!(
        svc.export_register_csv(ExportRegisterCsvReq {
            register: "account".to_string(),
            include_secrets: true,
            typed_book_name: Some("qa-verify-ledger".to_string()),
            plaintext_confirmed: false,
            output_path: None,
        })
        .unwrap_err()
        .code,
        "secrets_export_confirmation_required"
    );

    // Matching book name + plaintext confirmation succeeds and writes optional output_path.
    let full_csv = svc
        .export_register_csv(ExportRegisterCsvReq {
            register: "account".to_string(),
            include_secrets: true,
            typed_book_name: Some("qa-verify-ledger".to_string()),
            plaintext_confirmed: true,
            output_path: Some(csv_file.to_string_lossy().to_string()),
        })
        .unwrap();
    assert!(full_csv.csv.contains("QA-SECRET-NOTE-9090"));
    assert_eq!(
        std::fs::read_to_string(&csv_file).unwrap(),
        full_csv.csv
    );

    // Encrypted backup succeeds, opens with same passphrase, and writes no passphrase file.
    let backup = svc
        .backup_book(backup_dir.to_string_lossy().to_string())
        .unwrap();
    assert!(backup.files_copied > 0);
    let reopened = Book::open(&backup_dir, passphrase).unwrap();
    let rows = reopened.list_accounts(caishen_core::RegisterFilter::default()).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].balance_minor, Some(42_000));
    reopened.close().unwrap();
}

#[test]
fn desktop_pick_book_directory_helpers_validate_modes_and_start_dirs() {
    use caishen_desktop::commands::{
        picker_title_for_mode, resolve_picked_book_directory, resolve_picker_start_dir,
    };

    assert_eq!(
        picker_title_for_mode("open").unwrap(),
        "Select CaiShen book folder"
    );
    assert_eq!(
        picker_title_for_mode("create").unwrap(),
        "Choose folder for new CaiShen book"
    );
    assert_eq!(
        picker_title_for_mode("backup").unwrap(),
        "Choose backup destination folder"
    );
    assert_eq!(
        picker_title_for_mode("unknown").unwrap_err().code,
        "invalid_constraint"
    );

    let tmp = tempfile::tempdir().unwrap();
    let existing_book = tmp.path().join("my-book");
    std::fs::create_dir_all(&existing_book).unwrap();

    // In "open" mode, an existing book directory starts in its parent so siblings are visible.
    assert_eq!(
        resolve_picker_start_dir("open", Some(&existing_book.to_string_lossy())),
        Some(tmp.path().to_path_buf())
    );

    // In "create" mode, a non-existent child path resolves to the nearest existing ancestor.
    let pending_book = tmp.path().join("nested").join("new-book");
    assert_eq!(
        resolve_picker_start_dir("create", Some(&pending_book.to_string_lossy())),
        Some(tmp.path().to_path_buf())
    );

    // In "backup" mode, an existing directory starts right inside it.
    assert_eq!(
        resolve_picker_start_dir("backup", Some(&existing_book.to_string_lossy())),
        Some(existing_book.clone())
    );

    // In "create" mode, picking a regular folder appends `CaiShen`, without doubling
    // `CaiShen/CaiShen` or `foo.caishen/CaiShen` (case-insensitively).
    assert_eq!(
        resolve_picked_book_directory("create", tmp.path().join("qa-verify-docs")),
        tmp.path().join("qa-verify-docs").join("CaiShen")
    );
    assert_eq!(
        resolve_picked_book_directory("create", tmp.path().join("CaiShen")),
        tmp.path().join("CaiShen")
    );
    assert_eq!(
        resolve_picked_book_directory("create", tmp.path().join("caishen")),
        tmp.path().join("caishen")
    );
    assert_eq!(
        resolve_picked_book_directory("create", tmp.path().join("CAISHEN")),
        tmp.path().join("CAISHEN")
    );
    assert_eq!(
        resolve_picked_book_directory("create", tmp.path().join("qa-verify-ledger.caishen")),
        tmp.path().join("qa-verify-ledger.caishen")
    );
    assert_eq!(
        resolve_picked_book_directory("create", tmp.path().join("qa-verify-ledger.CAISHEN")),
        tmp.path().join("qa-verify-ledger.CAISHEN")
    );
    // "open" and "backup" modes return the chosen directory untouched.
    assert_eq!(
        resolve_picked_book_directory("open", existing_book.clone()),
        existing_book.clone()
    );
    assert_eq!(
        resolve_picked_book_directory("backup", existing_book.clone()),
        existing_book
    );
}

#[test]
fn desktop_create_and_open_book_record_recent_books_and_guard_non_empty_dirs() {
    let tmp = tempfile::tempdir().unwrap();
    let settings_path = tmp.path().join("config").join("settings.json");
    let svc = DesktopService::new(settings_path.clone());

    // 1. Non-empty directory must be refused with "directory_not_empty" without writing files.
    let non_empty_dir = tmp.path().join("qa-verify-existing-docs");
    std::fs::create_dir_all(&non_empty_dir).unwrap();
    std::fs::write(non_empty_dir.join("notes.txt"), "keep me safe").unwrap();

    let err = svc
        .create_book(CreateBookReq {
            path: non_empty_dir.to_string_lossy().into_owned(),
            passphrase: "qa-verify-passphrase-1234".to_string(),
            confirmed: "qa-verify-passphrase-1234".to_string(),
            acknowledged_loss: true,
            time_zone: "UTC".to_string(),
        })
        .unwrap_err();
    assert_eq!(err.code, "directory_not_empty");

    // Existing folder must still contain only the original user file, and recent_books stays empty.
    let entries: Vec<String> = std::fs::read_dir(&non_empty_dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(entries, vec!["notes.txt".to_string()]);
    assert!(svc.get_device_settings().unwrap().recent_books.is_empty());

    // 2. Non-existent subfolder inside that directory succeeds and records recent_books[0].
    let book_one = non_empty_dir.join("CaiShen");
    let book_one_str = book_one.to_string_lossy().into_owned();
    let st1 = svc
        .create_book(CreateBookReq {
            path: book_one_str.clone(),
            passphrase: "qa-verify-passphrase-1234".to_string(),
            confirmed: "qa-verify-passphrase-1234".to_string(),
            acknowledged_loss: true,
            time_zone: "UTC".to_string(),
        })
        .unwrap();
    assert!(st1.unlocked);
    assert_eq!(
        svc.get_device_settings().unwrap().recent_books,
        vec![book_one_str.clone()]
    );
    svc.lock_book();

    // 3. Existing EMPTY directory succeeds and becomes recent_books[0] (most recent first).
    let book_two = tmp.path().join("qa-verify-empty-dir");
    std::fs::create_dir_all(&book_two).unwrap();
    let book_two_str = book_two.to_string_lossy().into_owned();
    let st2 = svc
        .create_book(CreateBookReq {
            path: book_two_str.clone(),
            passphrase: "qa-verify-passphrase-5678".to_string(),
            confirmed: "qa-verify-passphrase-5678".to_string(),
            acknowledged_loss: true,
            time_zone: "UTC".to_string(),
        })
        .unwrap();
    assert!(st2.unlocked);
    assert_eq!(
        svc.get_device_settings().unwrap().recent_books,
        vec![book_two_str.clone(), book_one_str.clone()]
    );
    svc.lock_book();

    // 4. Failed open_book does NOT reorder recent_books.
    let bad_open = svc.open_book(OpenBookReq {
        path: book_one_str.clone(),
        passphrase: "wrong-passphrase-value".to_string(),
        remember_passphrase: None,

    });
    assert_eq!(bad_open.unwrap_err().code, "wrong_passphrase");
    assert_eq!(
        svc.get_device_settings().unwrap().recent_books,
        vec![book_two_str.clone(), book_one_str.clone()]
    );

    // 5. Successful open_book moves book_one back to recent_books[0] (deduped).
    let reopened = svc
        .open_book(OpenBookReq {
            path: book_one_str.clone(),
            passphrase: "qa-verify-passphrase-1234".to_string(),
            remember_passphrase: None,

        })
        .unwrap();
    assert!(reopened.unlocked);
    assert_eq!(
        svc.get_device_settings().unwrap().recent_books,
        vec![book_one_str.clone(), book_two_str.clone()]
    );
    svc.lock_book();

    // 6. Trying to create_book again on an already-created book dir is refused with directory_not_empty.
    let dup_err = svc
        .create_book(CreateBookReq {
            path: book_one_str.clone(),
            passphrase: "qa-verify-passphrase-9999".to_string(),
            confirmed: "qa-verify-passphrase-9999".to_string(),
            acknowledged_loss: true,
            time_zone: "UTC".to_string(),
        })
        .unwrap_err();
    assert_eq!(dup_err.code, "directory_not_empty");

    // 7. Best-effort settings save: an unwritable/invalid settings path (directory) never breaks open_book.
    let bad_settings_dir = tmp.path().join("settings_is_a_dir");
    std::fs::create_dir_all(&bad_settings_dir).unwrap();
    let svc_bad_settings = DesktopService::new(bad_settings_dir);
    let opened_anyway = svc_bad_settings
        .open_book(OpenBookReq {
            path: book_one_str,
            passphrase: "qa-verify-passphrase-1234".to_string(),
            remember_passphrase: None,

        })
        .unwrap();
    assert!(opened_anyway.unlocked);
    svc_bad_settings.lock_book();
}

#[test]
fn desktop_needs_review_dismisses_unknown_on_confirm_or_clear_and_nav_counts_match() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("config").join("settings.json");
    let book_path = dir.path().join("qa-verify-nav-review-book");
    let day0 = Date::from_ymd(2026, 2, 1);
    let today = Date::from_ymd(2026, 3, 15);

    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(day0));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "qa-verify-passphrase-1234".to_string(),
        confirmed: "qa-verify-passphrase-1234".to_string(),
        acknowledged_loss: true,
        time_zone: "UTC".to_string(),
    })
    .unwrap();

    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-owner-legal".to_string(),
            preferred_name: "qa-verify-owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();

    // Account 1: Stale checking (saved on day0, 42 days before `today`).
    let checking = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-stale-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();
    let saved_checking = svc
        .save_balance(SaveBalanceReq {
            account_id: checking.id,
            expected_version: checking.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: Some("250000".to_string()),
                as_of: "2026-02-01".to_string(),
            },
        })
        .unwrap();

    // Advance to `today` and create Account 2 (never-checked Unknown card) + extras for nav_counts.
    svc.set_today_override(Some(today));
    let card = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-unknown-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: Some("500000".to_string()),
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    svc.create_property(CreatePropertyReq {
        nickname: "qa-verify-home".to_string(),
        kind: "primary_residence".to_string(),
        street: None,
        locality: None,
        region: None,
        postal_code: None,
        country: None,
        primary_owner_id: person.id,
        additional_owner_ids: vec![],
        acquired_on: Some("2025-01-01".to_string()),
        closed_on: None,
        value_basis: None,
        hoa_amount_minor: None,
        hoa_cadence: None,
        property_tax_amount_minor: None,
        property_tax_cadence: None,
        linked_loan_id: None,
        linked_policy_id: None,
        bucket: None,
        counts_toward_net_worth: Some(true),
        business: Some(false),
        notes: None,
    })
    .unwrap();
    svc.create_budget_line(CreateBudgetLineReq {
        name: "qa-verify-rent".to_string(),
        amount_minor: "150000".to_string(),
        amount_kind: "fixed".to_string(),
        cadence: "monthly".to_string(),
        times_per_year: None,
        due_rule_kind: None,
        due_day: None,
        due_date: None,
        pay_from_account_id: None,
        autopay: false,
        url: None,
        category: "housing".to_string(),
        tag: None,
        included: true,
        prepaid_through: None,
        link_kind: None,
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: None,
        linked_policy_ids: vec![],
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();
    svc.create_tax_year(CreateTaxYearReq {
        year: 2026,
        person_id: Some(person.id),
        label: Some("Federal".to_string()),
        seed_us_quarterly: false,
        notes: None,
    })
    .unwrap();
    svc.create_loyalty_program(CreateLoyaltyProgramReq {
        name: "qa-verify-loyalty".to_string(),
        kind: "airline".to_string(),
        unit: "miles".to_string(),
        primary_owner_id: person.id,
        additional_owner_ids: vec![],
        linked_account_ids: vec![],
        expiration_policy: None,
        next_expiration_on: None,
        next_expiration_amount: None,
        login_url: None,
        login_username: None,
        notes: None,
    })
    .unwrap();
    svc.create_identity_document(CreateIdentityDocumentReq {
        person_id: person.id,
        doc_type: "passport".to_string(),
        issuing_region: Some("US".to_string()),
        document_number: None,
        last4: None,
        license_class: None,
        endorsements: None,
        restrictions: None,
        issued_on: Some("2016-04-01".to_string()),
        expires_on: Some("2026-04-01".to_string()),
        name_on_document: None,
        notes: None,
    })
    .unwrap();

    // Initially BOTH checking (Stale) and card (Unknown) are in Needs review, and nav_counts matches!
    let initial_review = svc.needs_review().unwrap();
    assert_eq!(initial_review.rows.len(), 2);
    let initial_counts = svc.get_nav_counts().unwrap();
    assert_eq!(initial_counts.review_count, 2);
    assert_eq!(initial_counts.register_count, 2);
    assert_eq!(initial_counts.credit_cards_count, 1);
    assert_eq!(initial_counts.bank_accounts_count, 1);
    assert_eq!(initial_counts.investments_count, 0);
    assert_eq!(initial_counts.retirement_count, 0);
    assert_eq!(initial_counts.education_count, 0);
    assert_eq!(initial_counts.benefits_count, 0);
    assert_eq!(initial_counts.assets_property_count, 1);
    assert_eq!(initial_counts.insurance_count, 0);
    assert_eq!(initial_counts.budget_count, 1);
    assert_eq!(initial_counts.tax_count, 1);
    assert_eq!(initial_counts.loyalty_count, 1);
    assert_eq!(initial_counts.identity_count, 1);
    assert_eq!(initial_counts.agenda_count, 1);
    assert_eq!(initial_counts.net_worth_count, 1);

    // 1. Confirm unchanged on Unknown card removes it from svc.needs_review() and updates nav_counts.
    let confirmed = svc
        .save_balance(SaveBalanceReq {
            account_id: card.id,
            expected_version: card.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::ConfirmUnchanged,
        })
        .unwrap();
    assert_eq!(confirmed.outcome, "confirmed");
    assert_eq!(confirmed.row.staleness, "unknown");
    assert_eq!(confirmed.row.balance_minor, None);
    let after_confirm = svc.needs_review().unwrap();
    assert_eq!(after_confirm.rows.len(), 1);
    assert_eq!(after_confirm.rows[0].id, checking.id);
    assert_eq!(svc.get_nav_counts().unwrap().review_count, 1);

    // 2. Clear to unknown on Stale checking removes it from svc.needs_review() too!
    let cleared = svc
        .save_balance(SaveBalanceReq {
            account_id: checking.id,
            expected_version: saved_checking.row.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: None,
                as_of: "2026-03-15".to_string(),
            },
        })
        .unwrap();
    assert_eq!(cleared.outcome, "applied");
    assert_eq!(cleared.row.staleness, "unknown");
    assert_eq!(cleared.row.balance_minor, None);
    assert!(svc.needs_review().unwrap().rows.is_empty());
    assert_eq!(svc.get_nav_counts().unwrap().review_count, 0);

    // Locked service rejects get_nav_counts.
    svc.lock_book();
    assert_eq!(svc.get_nav_counts().unwrap_err().code, "locked");
}

#[test]
fn embedded_update_book_settings_refreshes_book_status_immediately() {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("settings.json");
    let book_path = dir.path().join("qa-verify-book-settings");
    let svc = DesktopService::new(settings_path);

    let initial = svc
        .create_book(CreateBookReq {
            path: book_path.to_string_lossy().into_owned(),
            passphrase: "correct-horse-battery".to_string(),
            confirmed: "correct-horse-battery".to_string(),
            acknowledged_loss: true,
            time_zone: "UTC".to_string(),
        })
        .unwrap();
    assert_eq!(initial.fresh_days, Some(14));
    assert_eq!(initial.aging_days, Some(30));
    assert_eq!(initial.idle_minutes, 5);
    assert_eq!(initial.include_entities, Some(true));

    svc.upsert_currency(UpsertCurrencyReq {
        code: "EUR".to_string(),
        scale: 2,
    })
    .unwrap();

    let saved = svc
        .update_book_settings(caishen_core::UpdateBookSettings {
            reporting_currency: Some("EUR".to_string()),
            time_zone: Some("America/Chicago".to_string()),
            fresh_days: Some(7),
            aging_days: Some(21),
            idle_minutes: Some(30),
            include_entities: Some(false),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(saved.reporting_currency, "EUR");
    assert_eq!(saved.time_zone, "America/Chicago");
    assert_eq!(saved.fresh_days, 7);
    assert_eq!(saved.aging_days, 21);
    assert_eq!(saved.idle_minutes, 30);
    assert!(!saved.include_entities);

    let status = svc.book_status().unwrap();
    assert_eq!(status.reporting_currency, "EUR");
    assert_eq!(status.time_zone.as_deref(), Some("America/Chicago"));
    assert_eq!(status.fresh_days, Some(7));
    assert_eq!(status.aging_days, Some(21));
    assert_eq!(status.idle_minutes, 30);
    assert_eq!(status.include_entities, Some(false));

    // Out-of-range idle_minutes (-1 and 1441) are rejected cleanly.
    for bad_idle in [-1, 1441] {
        let err = svc
            .update_book_settings(caishen_core::UpdateBookSettings {
                idle_minutes: Some(bad_idle),
                ..Default::default()
            })
            .unwrap_err();
        assert_eq!(err.code, "invalid_constraint");
    }

    // `idle_minutes = 0` ("never auto-lock") succeeds and persists across lock -> reopen.
    let saved_never = svc
        .update_book_settings(caishen_core::UpdateBookSettings {
            idle_minutes: Some(0),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(saved_never.idle_minutes, 0);
    assert_eq!(svc.book_status().unwrap().idle_minutes, 0);

    svc.lock_book();
    assert!(!svc.book_status().unwrap().unlocked);

    let reopened = svc
        .open_book(OpenBookReq {
            path: book_path.to_string_lossy().into_owned(),
            passphrase: "correct-horse-battery".to_string(),
            remember_passphrase: None,

        })
        .unwrap();
    assert!(reopened.unlocked);
    assert_eq!(reopened.idle_minutes, 0);
    assert_eq!(svc.book_status().unwrap().idle_minutes, 0);
}

#[test]
fn desktop_agenda_notifications_dedup_across_lock_restart_edits_overdue_and_coalesce_bursts() {
    use std::sync::Arc;
    use caishen_desktop::commands_accounts_people::UpdateAccountPatch;
    use caishen_desktop::commands_agenda::{
        RecordingNotificationDispatcher, UpdateAgendaSettingsReq,
    };

    let tmp = tempfile::tempdir().unwrap();
    let settings_path = tmp.path().join("settings.json");
    let notif_path = caishen_remote::notification_state_path_for_settings(&settings_path);
    let book_path = tmp.path().join("qa-verify-notif-dedup-book");
    let pass = "qa-verify-passphrase-1234";
    let today = Date::from_ymd(2026, 4, 1);

    let notifier = Arc::new(RecordingNotificationDispatcher::new());
    let svc = DesktopService::new_with_notifier(settings_path.clone(), notifier.clone());
    svc.set_today_override(Some(today));

    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().to_string(),
        passphrase: pass.to_string(),
        confirmed: pass.to_string(),
        acknowledged_loss: true,
        time_zone: "UTC".to_string(),
    })
    .unwrap();

    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-notif-person".to_string(),
            preferred_name: "qa-verify-notif".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let acc = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-notif-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(false),
        })
        .unwrap();

    // doc1 (+90d) is inside default 180d window; doc2 (+228d) starts outside the window.
    let doc1 = svc
        .create_identity_document(CreateIdentityDocumentReq {
            person_id: person.id,
            doc_type: "passport".to_string(),
            issuing_region: Some("US".to_string()),
            document_number: Some("QA-VERIFY-PASS-001".to_string()),
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some("2016-07-01".to_string()),
            expires_on: Some("2026-06-30".to_string()),
            name_on_document: None,
            notes: None,
        })
        .unwrap();

    let doc2 = svc
        .create_identity_document(CreateIdentityDocumentReq {
            person_id: person.id,
            doc_type: "driver_license".to_string(),
            issuing_region: Some("WA".to_string()),
            document_number: Some("QA-VERIFY-DL-002".to_string()),
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some("2020-11-15".to_string()),
            expires_on: Some("2026-11-15".to_string()),
            name_on_document: None,
            notes: None,
        })
        .unwrap();

    // 1. Initial sync -> 1 notification; Lock -> Unlock -> 0 duplicate notifications!
    let sync1 = svc.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync1.evaluated_count, 1);
    assert_eq!(sync1.dispatched_count, 1);
    assert_eq!(
        sync1.dispatched_keys,
        vec![format!("document_expiration:{}", doc1.id)]
    );
    assert_eq!(notifier.snapshot().len(), 1);
    assert!(notif_path.exists());
    let persisted_raw = std::fs::read_to_string(&notif_path).unwrap();
    assert!(!persisted_raw.contains("qa-verify-notif-dedup-book"));
    assert!(!persisted_raw.contains("QA-VERIFY-PASS-001"));
    assert!(!persisted_raw.contains("document_expiration"));

    svc.lock_book();
    svc.open_book(OpenBookReq {
        path: book_path.to_string_lossy().to_string(),
        passphrase: pass.to_string(),
        remember_passphrase: None,

    })
    .unwrap();
    svc.set_today_override(Some(today));

    let sync_after_unlock = svc.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_after_unlock.evaluated_count, 1);
    assert_eq!(sync_after_unlock.dispatched_count, 0);
    assert_eq!(notifier.snapshot().len(), 1);

    // 2. Restart (new DesktopService with same settings_path) -> Unlock -> 0 duplicate notifications!
    svc.lock_book();
    drop(svc);

    let notifier2 = Arc::new(RecordingNotificationDispatcher::new());
    let svc2 = DesktopService::new_with_notifier(settings_path, notifier2.clone());
    svc2.set_today_override(Some(today));
    svc2.open_book(OpenBookReq {
        path: book_path.to_string_lossy().to_string(),
        passphrase: pass.to_string(),
        remember_passphrase: None,

    })
    .unwrap();

    let sync_after_restart = svc2.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_after_restart.evaluated_count, 1);
    assert_eq!(sync_after_restart.dispatched_count, 0);
    assert!(notifier2.snapshot().is_empty());

    // 3. Account update & agenda lead-time change: already-seen doc1 stays 0, newly eligible doc2 dispatches 1!
    svc2.update_account(
        acc.id,
        UpdateAccountPatch {
            expected_version: acc.version,
            name: Some("qa-verify-notif-checking-renamed".to_string()),
            ..Default::default()
        },
    )
    .unwrap();
    let sync_after_acct_edit = svc2.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_after_acct_edit.dispatched_count, 0);
    assert!(notifier2.snapshot().is_empty());

    let settings_before = svc2.get_agenda_settings().unwrap();
    svc2.update_agenda_settings(UpdateAgendaSettingsReq {
        expected_version: settings_before.version,
        document_expiry_days: 250,
        policy_renewal_days: settings_before.policy_renewal_days,
        warranty_days: settings_before.warranty_days,
        warranty_miles: settings_before.warranty_miles,
        promo_rate_days: settings_before.promo_rate_days,
        signup_bonus_days: settings_before.signup_bonus_days,
        annual_fee_days: settings_before.annual_fee_days,
        tax_installment_days: settings_before.tax_installment_days,
        rate_lock_days: settings_before.rate_lock_days,
        manual_premium_days: settings_before.manual_premium_days,
        notifications_enabled: true,
    })
    .unwrap();

    let sync_after_lead_change = svc2.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_after_lead_change.evaluated_count, 2);
    assert_eq!(sync_after_lead_change.dispatched_count, 1);
    assert_eq!(
        sync_after_lead_change.dispatched_keys,
        vec![format!("document_expiration:{}", doc2.id)]
    );
    assert_eq!(notifier2.snapshot().len(), 1);

    // 4. Upcoming -> overdue transition notifies once, then lock -> unlock dispatches 0!
    let overdue_day = Date::from_ymd(2026, 7, 2);
    svc2.set_today_override(Some(overdue_day));
    let sync_overdue = svc2.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_overdue.evaluated_count, 2);
    assert_eq!(sync_overdue.dispatched_count, 1);
    assert_eq!(
        sync_overdue.dispatched_keys,
        vec![format!("document_expiration:{}", doc1.id)]
    );
    assert_eq!(notifier2.snapshot().len(), 2);

    svc2.lock_book();
    svc2.open_book(OpenBookReq {
        path: book_path.to_string_lossy().to_string(),
        passphrase: pass.to_string(),
        remember_passphrase: None,

    })
    .unwrap();
    svc2.set_today_override(Some(overdue_day));
    let sync_overdue_relock = svc2.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_overdue_relock.dispatched_count, 0);
    assert_eq!(notifier2.snapshot().len(), 2);

    // 5. 5+ new items at once -> coalesced into 1 OS notification, then lock -> unlock dispatches 0!
    for idx in 1..=5 {
        svc2.create_policy(CreatePolicyReq {
            policy_type: "auto".to_string(),
            carrier_name: format!("qa-verify-carrier-{idx}"),
            policy_number: None,
            last4: None,
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            term_start: None,
            term_end: None,
            renewal_date: Some("2026-07-20".to_string()),
            premium_amount_minor: Some("100000".to_string()),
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
            linked_vehicle_ids: vec![],
            death_benefit_minor: None,
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: false,
            business: Some(false),
            notes: None,
        })
        .unwrap();
    }

    let sync_burst = svc2.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_burst.evaluated_count, 7);
    assert_eq!(sync_burst.dispatched_count, 5);
    assert_eq!(sync_burst.dispatched_keys.len(), 5);
    let sent_after_burst = notifier2.snapshot();
    assert_eq!(sent_after_burst.len(), 3);
    let summary_toast = sent_after_burst.last().unwrap();
    assert_eq!(summary_toast.item_key, "agenda_summary");
    assert_eq!(summary_toast.title, "CaiShen reminders (5)");
    assert!(
        summary_toast.body.ends_with(" · +2 more"),
        "unexpected coalesced summary body: {:?}",
        summary_toast.body
    );

    svc2.lock_book();
    svc2.open_book(OpenBookReq {
        path: book_path.to_string_lossy().to_string(),
        passphrase: pass.to_string(),
        remember_passphrase: None,

    })
    .unwrap();
    svc2.set_today_override(Some(overdue_day));
    let sync_burst_relock = svc2.sync_agenda_notifications(None).unwrap();
    assert_eq!(sync_burst_relock.dispatched_count, 0);
    assert_eq!(notifier2.snapshot().len(), 3);
}

#[test]
fn desktop_pick_book_directory_csv_export_paths_and_confirmation() {
    use caishen_desktop::commands::{
        picker_title_for_mode, resolve_picked_book_directory, resolve_picker_file_name,
        resolve_picker_start_dir,
    };
    use caishen_desktop::commands_backup::ExportRegisterCsvReq;

    assert_eq!(
        picker_title_for_mode("save_csv").unwrap(),
        "Save CSV export"
    );
    let tmp = tempfile::tempdir().unwrap();
    let existing_file = tmp.path().join("qa-verify-existing.txt");
    let existing_csv = tmp.path().join("qa-verify-existing.csv");
    let existing_dir = tmp.path().join("qa-verify-directory");
    std::fs::write(&existing_file, "qa-verify-preserve").unwrap();
    std::fs::write(&existing_csv, "qa-verify-preserve").unwrap();
    std::fs::create_dir(&existing_dir).unwrap();
    for path in [&existing_csv, &tmp.path().join("qa-verify-missing.csv")] {
        assert_eq!(
            resolve_picker_start_dir("save_csv", path.to_str()),
            Some(tmp.path().to_path_buf())
        );
    }
    assert_eq!(
        resolve_picker_start_dir("save_csv", existing_dir.to_str()),
        Some(existing_dir.clone())
    );
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_dir());
    assert_eq!(resolve_picker_start_dir("save_csv", None), home);
    for path in [
        None,
        Some(""),
        Some("   "),
        Some("."),
        Some(".."),
        existing_dir.to_str(),
    ] {
        assert_eq!(resolve_picker_file_name("save_csv", path).as_deref(), Some("caishen-export.csv"));
    }
    for (input, expected) in [
        ("qa-verify-export.csv", "qa-verify-export.csv"),
        ("qa-verify-export.CSV", "qa-verify-export.CSV"),
        ("qa-verify-export", "qa-verify-export.csv"),
        ("  qa-verify-export.v1  ", "qa-verify-export.v1.csv"),
    ] {
        assert_eq!(
            resolve_picker_file_name("save_csv", Some(input)).as_deref(),
            Some(expected)
        );
        assert_eq!(
            resolve_picked_book_directory("save_csv", tmp.path().join(input.trim())),
            tmp.path().join(expected)
        );
    }
    for mode in ["open", "create", "backup"] {
        assert_eq!(
            resolve_picker_file_name(mode, Some("qa-verify-export")),
            None
        );
    }
    for path in [&existing_file, &existing_csv, &existing_dir] {
        assert_eq!(
            resolve_picked_book_directory("save_csv", path.clone()),
            *path
        );
    }
    #[cfg(unix)]
    let symlinks = {
        use std::os::unix::fs::symlink;
        let link = tmp.path().join("qa-verify-link");
        let dangling = tmp.path().join("qa-verify-dangling");
        symlink(&existing_file, &link).unwrap();
        symlink(tmp.path().join("qa-verify-missing"), &dangling).unwrap();
        for path in [&link, &dangling] {
            assert_eq!(
                resolve_picked_book_directory("save_csv", path.clone()),
                *path
            );
        }
        [link, dangling]
    };

    let svc = DesktopService::new(tmp.path().join("qa-verify-settings.json"));
    let book_path = tmp.path().join("qa-verify-book");
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "qa-verify-passphrase".into(),
        confirmed: "qa-verify-passphrase".into(),
        acknowledged_loss: true,
        time_zone: "UTC".into(),
    })
    .unwrap();
    let export = |path: &std::path::Path, include_secrets, name: Option<&str>| {
        svc.export_register_csv(ExportRegisterCsvReq {
            register: "account".into(),
            include_secrets,
            typed_book_name: name.map(str::to_string),
            plaintext_confirmed: true,
            output_path: Some(
                resolve_picked_book_directory("save_csv", path.to_path_buf())
                    .to_string_lossy()
                    .into_owned(),
            ),
        })
    };
    assert_eq!(
        export(&existing_dir, false, None).unwrap_err().code,
        "invalid_constraint"
    );
    #[cfg(unix)]
    for path in &symlinks {
        assert_eq!(
            export(path, false, None).unwrap_err().code,
            "invalid_constraint"
        );
    }
    assert_eq!(
        std::fs::read_to_string(&existing_file).unwrap(),
        "qa-verify-preserve"
    );
    let output = tmp.path().join("qa-verify-output");
    for name in [None, Some("qa-verify-wrong"), Some(" qa-verify-book ")] {
        assert_eq!(
            export(&output, true, name).unwrap_err().code,
            "secrets_export_confirmation_required"
        );
        assert!(!output.with_extension("csv").exists());
    }
    let result = export(&output, true, Some("qa-verify-book")).unwrap();
    assert_eq!(
        std::fs::read_to_string(output.with_extension("csv")).unwrap(),
        result.csv
    );
}

const SHUTDOWN_PASS: &str = "qa-verify-passphrase";
const SHUTDOWN_SECRET: &str = "qa-verify-shutdown-secret";
const SHUTDOWN_BALANCE: &str = "314159";

struct MemClipboard(Arc<Mutex<String>>);

impl DesktopClipboardBackend for MemClipboard {
    fn set_text(&mut self, text: &str) -> Result<(), String> {
        *self.0.lock().expect("clipboard lock") = text.to_string();
        Ok(())
    }

    fn get_text(&mut self) -> Result<String, String> {
        Ok(self.0.lock().expect("clipboard lock").clone())
    }

    fn clear(&mut self) -> Result<(), String> {
        self.0.lock().expect("clipboard lock").clear();
        Ok(())
    }
}

fn mem_clipboard_factory(slot: &Arc<Mutex<String>>) -> ClipboardFactory {
    let slot = Arc::clone(slot);
    Box::new(move || {
        Ok(Box::new(MemClipboard(Arc::clone(&slot))) as Box<dyn DesktopClipboardBackend>)
    })
}

fn service_with_clipboard(settings_path: &Path, slot: &Arc<Mutex<String>>) -> DesktopService {
    DesktopService::new_with_backends(
        settings_path.to_path_buf(),
        Arc::new(RecordingNotificationDispatcher::new()),
        mem_clipboard_factory(slot),
        Duration::from_secs(60),
    )
}

fn shutdown_open_req(path: &Path) -> OpenBookReq {
    OpenBookReq {
        path: path.to_string_lossy().into_owned(),
        passphrase: SHUTDOWN_PASS.to_string(),
        remember_passphrase: None,

    }
}

fn assert_shutdown_ledger(svc: &DesktopService, attachment_id: i64, raw: &[u8]) {
    let people = svc.list_people().expect("people");
    assert_eq!(people.len(), 1);
    assert_eq!(people[0].legal_name, "qa-verify-shutdown-legal");
    assert_eq!(people[0].preferred_name, "qa-verify-shutdown");
    let accounts = svc.list_accounts(None).expect("accounts");
    assert_eq!(accounts.rows.len(), 1);
    assert_eq!(accounts.rows[0].name, "qa-verify-shutdown-checking");
    assert_eq!(
        accounts.rows[0].balance_minor.as_deref(),
        Some(SHUTDOWN_BALANCE)
    );
    let payload = svc
        .read_attachment_bytes(attachment_id)
        .expect("attachment");
    assert_eq!(decode_base64(&payload.bytes_base64).expect("base64"), raw);
    let revealed = svc
        .reveal_secret(RevealSecretReq {
            entity: "account".to_string(),
            id: accounts.rows[0].id,
            field: "secret_note".to_string(),
        })
        .expect("secret");
    assert_eq!(revealed.value.as_deref(), Some(SHUTDOWN_SECRET));
}

fn assert_reopened_book(book_path: &Path, attachment_id: i64, raw: &[u8]) {
    let mut book = Book::open(book_path, SHUTDOWN_PASS).expect("Book::open after shutdown");
    let people = book.list_people().expect("opened people");
    assert_eq!(people.len(), 1);
    assert_eq!(people[0].preferred_name, "qa-verify-shutdown");
    assert_eq!(people[0].legal_name, "qa-verify-shutdown-legal");
    let accounts = book
        .list_accounts(RegisterFilter::default())
        .expect("opened accounts");
    assert_eq!(accounts.len(), 1);
    assert_eq!(accounts[0].name, "qa-verify-shutdown-checking");
    assert_eq!(accounts[0].balance_minor, Some(314159));
    let payload = book
        .read_attachment_bytes(attachment_id)
        .expect("opened attachment");
    assert_eq!(payload.bytes, raw);
    book.lock();
}

/// True while an in-flight `Book::open` / `Book::create` holds the mongreldb directory lock.
/// The lock is taken before Argon2id, which is after `DesktopService` has captured `session_gen`.
#[cfg(target_os = "linux")]
fn mongrel_lock_held(dir: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;

    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    let Ok(locks) = std::fs::read_to_string("/proc/locks") else {
        return false;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with(".mongreldb-") && name.ends_with(".lock")) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let suffix = format!(":{}", meta.ino());
        if locks.lines().any(|line| {
            line.split_whitespace()
                .nth(5)
                .is_some_and(|field| field.ends_with(&suffix))
        }) {
            return true;
        }
    }
    false
}

#[cfg(not(target_os = "linux"))]
fn mongrel_lock_held(_dir: &Path) -> bool {
    std::thread::sleep(Duration::from_millis(20));
    true
}

fn shutdown_rejects_inflight(
    svc: &DesktopService,
    lock_parent: &Path,
    state_path: &Path,
    state: &WindowState,
    start: impl Fn(usize) -> std::thread::JoinHandle<Result<BookStatusDto, IpcError>>,
) {
    for attempt in 0..6 {
        let handle = start(attempt);
        let started = Instant::now();
        let mut saw_lock = false;
        while started.elapsed() < Duration::from_secs(20) {
            if mongrel_lock_held(lock_parent) {
                saw_lock = true;
                break;
            }
            if handle.is_finished() {
                break;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        let interrupted = saw_lock || !handle.is_finished();
        if interrupted {
            run_orderly_shutdown(svc, state_path, state);
        }
        match handle.join().expect("in-flight book thread") {
            Err(err) if err.code == "locked" && interrupted => {
                assert!(!svc.book_status().expect("status").unlocked);
                assert_eq!(svc.list_people().expect_err("stale install").code, "locked");
                return;
            }
            Ok(_) => {
                svc.lock_book();
                assert!(!svc.book_status().expect("status").unlocked);
            }
            Err(err) if err.code == "book_busy" => {}
            Err(err) => panic!("attempt {attempt} failed: {err:?}"),
        }
    }
    panic!("orderly shutdown did not reject the in-flight book session");
}

#[test]
fn desktop_orderly_shutdown_persists_window_state_clears_clipboard_and_reopens_cleanly() {
    use caishen_desktop::commands_custom::AddAttachmentReq;

    let tmp = tempfile::tempdir().unwrap();
    let settings_path = tmp.path().join("settings.json");
    let window_state_path = window_state_path_for_settings(&settings_path);
    let book_path = tmp.path().join("qa-verify-shutdown-book");
    let clip = Arc::new(Mutex::new(String::new()));
    let raw = b"qa-verify-attachment".to_vec();

    let ctrl = DesktopWindowController::new(window_state_path.clone(), WindowState::default());
    assert_eq!(ctrl.state_path(), window_state_path.as_path());
    ctrl.record_resize(1100, 720, false);
    ctrl.record_resize(1920, 1080, true);
    assert_eq!(
        ctrl.snapshot(),
        WindowState {
            width: 1100,
            height: 720,
            maximized: true
        }
    );
    ctrl.set_maximized(false);
    assert_eq!(
        ctrl.snapshot(),
        WindowState {
            width: 1100,
            height: 720,
            maximized: false
        }
    );
    ctrl.record_resize(1100, 720, false);
    ctrl.set_maximized(true);
    let final_state = ctrl.snapshot();
    assert_eq!(
        final_state,
        WindowState {
            width: 1100,
            height: 720,
            maximized: true
        }
    );
    assert!(ctrl.begin_close());
    assert!(!ctrl.begin_close());
    assert!(!ctrl.begin_close());

    let svc = service_with_clipboard(&settings_path, &clip);
    svc.set_today_override(Some(Date::from_ymd(2026, 4, 1)));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: SHUTDOWN_PASS.to_string(),
        confirmed: SHUTDOWN_PASS.to_string(),
        acknowledged_loss: true,
        time_zone: "UTC".to_string(),
    })
    .unwrap();
    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-shutdown-legal".to_string(),
            preferred_name: "qa-verify-shutdown".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let account = svc
        .create_account(CreateAccountReq {
            name: "qa-verify-shutdown-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: Some(SHUTDOWN_SECRET.to_string()),
            last4: None,
            business: None,
        })
        .unwrap();
    let saved = svc
        .save_balance(SaveBalanceReq {
            account_id: account.id,
            expected_version: account.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: Some(SHUTDOWN_BALANCE.to_string()),
                as_of: "2026-04-01".to_string(),
            },
        })
        .unwrap();
    assert_eq!(saved.outcome, "applied");
    let attachment = svc
        .add_attachment(AddAttachmentReq {
            record_table: "account".to_string(),
            record_id: account.id,
            filename: "qa-verify-shutdown.pdf".to_string(),
            mime_type: "application/pdf".to_string(),
            bytes_base64: encode_base64(&raw),
            notes: Some("qa-verify-shutdown-note".to_string()),
        })
        .unwrap();
    let copied = svc
        .copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".to_string(),
            id: account.id,
            field: "secret_note".to_string(),
        })
        .unwrap();
    assert!(copied.copied);
    assert!(svc.has_pending_clipboard_secret());
    assert_eq!(
        clip.lock().expect("clipboard lock").as_str(),
        SHUTDOWN_SECRET
    );

    run_orderly_shutdown(&svc, &window_state_path, &final_state);
    assert_eq!(load_window_state(&window_state_path), Some(final_state));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&window_state_path)
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
    assert!(clip.lock().expect("clipboard lock").is_empty());
    assert!(!svc.has_pending_clipboard_secret());
    assert!(!svc.book_status().unwrap().unlocked);

    run_orderly_shutdown(&svc, &window_state_path, &final_state);
    svc.lock_book();
    assert!(!svc.book_status().unwrap().unlocked);
    assert_eq!(load_window_state(&window_state_path), Some(final_state));

    assert_reopened_book(&book_path, attachment.id, &raw);

    let fresh_clip = Arc::new(Mutex::new(String::new()));
    let fresh = service_with_clipboard(&settings_path, &fresh_clip);
    fresh.set_today_override(Some(Date::from_ymd(2026, 4, 1)));
    let reopened = fresh.open_book(shutdown_open_req(&book_path)).unwrap();
    assert!(reopened.unlocked);
    assert_shutdown_ledger(&fresh, attachment.id, &raw);

    run_orderly_shutdown(&svc, &window_state_path, &final_state);
    svc.lock_book();
    assert_shutdown_ledger(&fresh, attachment.id, &raw);
    assert_eq!(load_window_state(&window_state_path), Some(final_state));
    fresh.lock_book();
    assert!(!fresh.book_status().unwrap().unlocked);

    let svc_for_open = svc.clone();
    let open_path = book_path.clone();
    shutdown_rejects_inflight(
        &svc,
        tmp.path(),
        &window_state_path,
        &final_state,
        move |_| {
            let svc_for_open = svc_for_open.clone();
            let open_path = open_path.clone();
            std::thread::spawn(move || svc_for_open.open_book(shutdown_open_req(&open_path)))
        },
    );
    let after_race = svc.open_book(shutdown_open_req(&book_path)).unwrap();
    assert!(after_race.unlocked);
    assert_shutdown_ledger(&svc, attachment.id, &raw);
    svc.lock_book();

    let svc_for_create = svc.clone();
    let create_root = tmp.path().to_path_buf();
    shutdown_rejects_inflight(
        &svc,
        tmp.path(),
        &window_state_path,
        &final_state,
        move |attempt| {
            let svc = svc_for_create.clone();
            let path = create_root.join(format!("qa-verify-race-create-{attempt}"));
            std::thread::spawn(move || {
                svc.create_book(CreateBookReq {
                    path: path.to_string_lossy().into_owned(),
                    passphrase: SHUTDOWN_PASS.to_string(),
                    confirmed: SHUTDOWN_PASS.to_string(),
                    acknowledged_loss: true,
                    time_zone: "UTC".to_string(),
                })
            })
        },
    );
    let after_create_race = svc.open_book(shutdown_open_req(&book_path)).unwrap();
    assert!(after_create_race.unlocked);
    assert_shutdown_ledger(&svc, attachment.id, &raw);

    let copied_again = svc
        .copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".to_string(),
            id: account.id,
            field: "secret_note".to_string(),
        })
        .unwrap();
    assert!(copied_again.copied);
    assert_eq!(
        clip.lock().expect("clipboard lock").as_str(),
        SHUTDOWN_SECRET
    );
    let bad_state_path = tmp.path().join("qa-verify-not-a-file");
    std::fs::create_dir(&bad_state_path).unwrap();
    run_orderly_shutdown(&svc, &bad_state_path, &final_state);
    assert!(clip.lock().expect("clipboard lock").is_empty());
    assert!(!svc.has_pending_clipboard_secret());
    assert!(!svc.book_status().unwrap().unlocked);
    assert_eq!(load_window_state(&window_state_path), Some(final_state));
    assert_reopened_book(&book_path, attachment.id, &raw);
}
