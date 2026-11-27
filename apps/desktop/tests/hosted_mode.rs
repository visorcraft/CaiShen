use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::Arc;

use caishen_core::{Book, Date, SCHEMA_VERSION};
use caishen_desktop::commands::{
    BalanceEditDto, ConnectHostedReq, CreateAccountReq, CreatePersonReq, DesktopService,
    SaveBalanceReq,
};
use caishen_host::{run_host_for_test, HostConfig, HostServerHandle};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::TlsAcceptor;
use uuid::Uuid;

struct GeneratedCert {
    cert_pem: String,
    cert_der: Vec<u8>,
    key_der: Vec<u8>,
}

fn generate_localhost_cert() -> GeneratedCert {
    let certified = rcgen::generate_simple_self_signed(vec![
        "localhost".to_string(),
        "127.0.0.1".to_string(),
    ])
    .expect("generate self-signed cert");
    GeneratedCert {
        cert_pem: certified.cert.pem(),
        cert_der: certified.cert.der().to_vec(),
        key_der: certified.key_pair.serialize_der(),
    }
}

async fn spawn_tls_proxy(
    cert: &GeneratedCert,
    upstream_addr: std::net::SocketAddr,
) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let certs = vec![CertificateDer::from(cert.cert_der.clone())];
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(cert.key_der.clone()));
    let cfg = rustls::ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .expect("server TLS config");
    let acceptor = TlsAcceptor::from(Arc::new(cfg));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let local_addr = listener.local_addr().unwrap();

    let task = tokio::spawn(async move {
        loop {
            let Ok((tcp, _)) = listener.accept().await else {
                break;
            };
            let acceptor = acceptor.clone();
            tokio::spawn(async move {
                let Ok(mut tls_stream) = acceptor.accept(tcp).await else {
                    return;
                };
                let Ok(mut upstream) = TcpStream::connect(upstream_addr).await else {
                    return;
                };
                let _ = tokio::io::copy_bidirectional(&mut tls_stream, &mut upstream).await;
            });
        }
    });

    (local_addr, task)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn desktop_hosted_mode_connects_over_tls_runs_registers_enforces_schema_and_backups() {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-desktop-hosted-book");
    let backup_dir = tmp.path().join("qa-verify-desktop-hosted-backups");
    let desktop_cfg_dir = tmp.path().join("qa-verify-desktop-cfg");
    fs::create_dir_all(&backup_dir).unwrap();
    fs::create_dir_all(&desktop_cfg_dir).unwrap();

    let pass = "qa-verify-desktop-host-pass-1234";
    let tok = "qa-verify-desktop-host-tok-5678";
    let today = Date::from_ymd(2026, 4, 20);

    let cfg = HostConfig {
        book_dir,
        backup_dir: Some(backup_dir.clone()),
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let host: HostServerHandle = run_host_for_test(cfg, pass, tok, Some(today))
        .await
        .expect("start host");

    let cert_a = generate_localhost_cert();
    let cert_b = generate_localhost_cert();
    let (proxy_addr, proxy_task) = spawn_tls_proxy(&cert_a, host.addr()).await;
    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());
    let http_url = format!("http://127.0.0.1:{}", host.addr().port());

    let svc = DesktopService::new(desktop_cfg_dir.join("settings.json"));

    // 1. Plain http:// and mismatched cert MUST fail closed in hosted desktop mode too!
    assert_eq!(
        svc.connect_hosted(ConnectHostedReq {
            url: http_url,
            token: tok.to_string(),
            trusted_cert_pem: cert_a.cert_pem.clone(),
            save_to_keychain: Some(false),
        })
        .unwrap_err()
        .code,
        "insecure_scheme"
    );
    assert_eq!(
        svc.connect_hosted(ConnectHostedReq {
            url: https_url.clone(),
            token: tok.to_string(),
            trusted_cert_pem: cert_b.cert_pem.clone(),
            save_to_keychain: Some(false),
        })
        .unwrap_err()
        .code,
        "certificate_rejected"
    );

    // 2. Connect cleanly over TLS with pinned cert + bearer token.
    let status = svc
        .connect_hosted(ConnectHostedReq {
            url: https_url.clone(),
            token: tok.to_string(),
            trusted_cert_pem: cert_a.cert_pem.clone(),
            save_to_keychain: Some(false),
        })
        .expect("connect hosted desktop");
    assert!(status.unlocked);
    assert_eq!(status.mode, "hosted");
    assert_eq!(status.host_url.as_deref(), Some(https_url.as_str()));
    assert_eq!(status.path, None); // NEVER opens a local directory!
    assert!(!status.is_mobile);
    assert!(!status.disconnected);
    assert_eq!(status.schema_mismatch, None);
    assert_eq!(status.today.as_deref(), Some("2026-04-20"));

    // Confirm desktop config dir has NO second local book copy!
    assert!(!desktop_cfg_dir.join("_meta").exists());

    // 3. Exercise Task 7 & Task 8 registers through hosted desktop mode!
    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "QA Verify Hosted Desktop".into(),
            preferred_name: "qa-verify-desk".into(),
            kind: "adult".into(),
            color: Some("#2D7FF9".into()),
            relationship: None,
        })
        .expect("create_person hosted");
    assert_eq!(svc.list_people().expect("list_people hosted").len(), 1);

    let acc = svc
        .create_account(CreateAccountReq {
            name: "QA Verify Hosted Checking".into(),
            kind: "checking".into(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            currency: "USD".into(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: Some("https://bank.example.invalid".into()),
            login_username: Some("qa-verify-user".into()),
            notes: Some("qa-verify-note".into()),
            secret_note: Some("qa-verify-secret-pin-4321".into()),
            last4: Some("4321".into()),
            business: Some(false),
        })
        .expect("create_account hosted");

    let review = svc.needs_review().expect("needs_review hosted");
    assert_eq!(review.rows.len(), 1);
    assert_eq!(review.today, "2026-04-20");

    // Save balance over hosted desktop mode + verify snapshot computed on host + undo works!
    let saved = svc
        .save_balance(SaveBalanceReq {
            account_id: acc.id,
            expected_version: acc.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: Some("500000".into()),
                as_of: "2026-04-20".into(),
            },
        })
        .expect("save_balance hosted");
    assert_eq!(saved.outcome, "applied");
    assert_eq!(saved.row.balance_minor.as_deref(), Some("500000"));
    assert_eq!(
        saved.snapshot.as_ref().map(|s| s.total_minor.as_str()),
        Some("500000")
    );

    // Check Task 8 views over hosted desktop mode (net worth, cards, cash, budget, contributions, tax, loyalty, identity, agenda, custom).
    let nw = svc.net_worth_overview(None).expect("net_worth_overview hosted");
    assert_eq!(nw.live.total_minor, "500000");
    assert_eq!(svc.list_cash_accounts(None).unwrap().rows.len(), 1);
    assert_eq!(svc.get_budget_view(2026, 4).unwrap().year, 2026);
    assert_eq!(svc.get_contributions_overview(2026).unwrap().tax_year, 2026);
    assert!(svc.list_tax_years().unwrap().is_empty());
    assert!(svc.list_loyalty_programs().unwrap().is_empty());
    assert!(svc.list_identity_documents(None).unwrap().is_empty());
    assert_eq!(svc.get_agenda(None, None).unwrap().as_of, "2026-04-20");

    // Local backup_book(dest_path) MUST be refused in hosted mode; hosted_request_backup succeeds!
    assert_eq!(
        svc.backup_book("/tmp/qa-verify-forbidden".into())
            .unwrap_err()
            .code,
        "hosted_mode_unsupported"
    );
    let bkp = svc.hosted_request_backup().expect("hosted_request_backup");
    assert!(bkp.backup_completed);
    let bkp_entries: Vec<_> = fs::read_dir(&backup_dir).unwrap().flatten().collect();
    assert_eq!(bkp_entries.len(), 1);
    let reopened = Book::open(&bkp_entries[0].path(), pass).expect("open hosted backup");
    assert_eq!(reopened.list_people().unwrap().len(), 1);
    drop(reopened);

    // 4. Schema mismatch connects, allows read-only views, reports upgrade_side, and refuses edits!
    let mismatch_status = svc
        .connect_hosted_with_schema_version(
            ConnectHostedReq {
                url: https_url.clone(),
                token: tok.to_string(),
                trusted_cert_pem: cert_a.cert_pem.clone(),
                save_to_keychain: Some(false),
            },
            SCHEMA_VERSION - 1,
        )
        .expect("schema mismatch connects");
    assert!(mismatch_status.schema_mismatch.is_some());
    assert_eq!(svc.needs_review().expect("read-only needs_review under mismatch").today, "2026-04-20");
    assert_eq!(svc.list_accounts(None).expect("read-only list_accounts under mismatch").rows.len(), 1);
    assert_eq!(
        svc.save_balance(SaveBalanceReq {
            account_id: acc.id,
            expected_version: saved.row.version,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::ConfirmUnchanged,
        })
        .unwrap_err()
        .code,
        "schema_mismatch"
    );
    assert_eq!(
        svc.hosted_request_backup().unwrap_err().code,
        "schema_mismatch"
    );

    // 5. Lock drops client + token cleanly; subsequent calls fail locked.
    svc.lock_book();
    let locked_status = svc.book_status().unwrap();
    assert!(!locked_status.unlocked);
    assert_eq!(svc.list_people().unwrap_err().code, "locked");

    proxy_task.abort();
    host.shutdown().await;
}

struct MockClipboardState {
    text: Option<String>,
    dropped: bool,
    clear_calls: usize,
    supports_auto_clear: bool,
}

struct MockClipboardBackend {
    shared: Arc<std::sync::Mutex<MockClipboardState>>,
}

impl caishen_desktop::commands::DesktopClipboardBackend for MockClipboardBackend {
    fn set_text(&mut self, text: &str) -> Result<(), String> {
        self.shared.lock().unwrap().text = Some(text.to_string());
        Ok(())
    }

    fn get_text(&mut self) -> Result<String, String> {
        self.shared
            .lock()
            .unwrap()
            .text
            .clone()
            .ok_or_else(|| "empty".to_string())
    }

    fn clear(&mut self) -> Result<(), String> {
        let mut s = self.shared.lock().unwrap();
        s.text = None;
        s.clear_calls += 1;
        Ok(())
    }

    fn supports_auto_clear(&self) -> bool {
        self.shared.lock().unwrap().supports_auto_clear
    }
}

impl Drop for MockClipboardBackend {
    fn drop(&mut self) {
        self.shared.lock().unwrap().dropped = true;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn desktop_hosted_notifications_nonblocking_lock_clipboard_lifecycle_debug_and_exact_csv() {
    use std::collections::HashMap;
    use std::time::{Duration, Instant};
    use caishen_desktop::commands::{
        CreateBookReq, OpenBookReq, RevealSecretReq,
    };
    use caishen_desktop::commands_agenda::RecordingNotificationDispatcher;
    use caishen_desktop::commands_backup::ExportRegisterCsvReq;
    use caishen_desktop::commands_identity::CreateIdentityDocumentReq;

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("hosted-notif-book");
    let cfg_dir = tmp.path().join("desk-cfg");
    fs::create_dir_all(&cfg_dir).unwrap();
    let pass = "qa-verify-desk-notif-pass-1234";
    let tok = "qa-verify-desk-notif-tok-5678";
    let today = Date::from_ymd(2026, 5, 1);

    let cfg = HostConfig {
        book_dir,
        backup_dir: None,
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let host = run_host_for_test(cfg, pass, tok, Some(today))
        .await
        .expect("start host");

    let cert = generate_localhost_cert();
    let (proxy_addr, proxy_task) = spawn_tls_proxy(&cert, host.addr()).await;
    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());

    let notifier = Arc::new(RecordingNotificationDispatcher::new());
    let cb_state = Arc::new(std::sync::Mutex::new(MockClipboardState {
        text: None,
        dropped: false,
        clear_calls: 0,
        supports_auto_clear: true,
    }));
    let cb_state_factory = Arc::clone(&cb_state);
    let svc = Arc::new(DesktopService::new_with_backends(
        cfg_dir.join("settings.json"),
        notifier.clone(),
        Box::new(move || {
            Ok(Box::new(MockClipboardBackend {
                shared: Arc::clone(&cb_state_factory),
            }))
        }),
        Duration::from_secs(30),
    ));

    // L4: Debug formatting redacts credentials on request DTOs!
    let dbg_create = format!(
        "{:?}",
        CreateBookReq {
            path: "/tmp/x".into(),
            passphrase: "my-secret-passphrase-1234".into(),
            confirmed: "my-secret-passphrase-1234".into(),
            acknowledged_loss: true,
            time_zone: "UTC".into(),
        }
    );
    assert!(!dbg_create.contains("my-secret-passphrase-1234"));
    let dbg_open = format!(
        "{:?}",
        OpenBookReq {
            path: "/tmp/x".into(),
            passphrase: "open-secret-pass-9999".into(),
        }
    );
    assert!(!dbg_open.contains("open-secret-pass-9999"));
    let dbg_conn = format!(
        "{:?}",
        ConnectHostedReq {
            url: https_url.clone(),
            token: "hosted-secret-tok-8888".into(),
            trusted_cert_pem: cert.cert_pem.clone(),
            save_to_keychain: Some(false),
        }
    );
    assert!(!dbg_conn.contains("hosted-secret-tok-8888"));

    // Connect in hosted mode.
    svc.connect_hosted(ConnectHostedReq {
        url: https_url.clone(),
        token: tok.to_string(),
        trusted_cert_pem: cert.cert_pem.clone(),
        save_to_keychain: Some(false),
    })
    .expect("connect hosted");

    // Seed person + expiring passport (agenda item!) + account with secret_note.
    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "Alice".into(),
            preferred_name: "Alice".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    svc.create_identity_document(CreateIdentityDocumentReq {
        person_id: person.id,
        doc_type: "passport".into(),
        issuing_region: Some("US".into()),
        document_number: Some("PASS-SECRET-777".into()),
        last4: Some("0777".into()),
        license_class: None,
        endorsements: None,
        restrictions: None,
        issued_on: Some("2020-01-01".into()),
        expires_on: Some("2026-05-15".into()),
        name_on_document: Some("Alice".into()),
        notes: None,
    })
    .unwrap();
    let acc = svc
        .create_account(CreateAccountReq {
            name: "Secret Checking".into(),
            kind: "checking".into(),
            subtype: None,
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            currency: "USD".into(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: Some("clip-secret-4242".into()),
            last4: None,
            business: Some(false),
        })
        .unwrap();

    // M20 + L9: Hosted sync_agenda_notifications dispatches real local OS notifications with localized labels!
    let mut labels = HashMap::new();
    labels.insert(
        "document_expiration".to_string(),
        "เอกสารใกล้หมดอายุ".to_string(),
    );
    labels.insert("due_prefix".to_string(), "ครบกำหนด".to_string());

    let sync1 = svc
        .sync_agenda_notifications_with_labels(None, Some(labels.clone()))
        .expect("hosted sync_agenda_notifications");
    assert!(sync1.notifications_enabled);
    assert_eq!(sync1.dispatched_count, 1);
    assert_eq!(sync1.dispatched_keys.len(), 1);
    let sent = notifier.snapshot();
    assert_eq!(sent.len(), 1);
    assert!(sent[0].title.contains("เอกสารใกล้หมดอายุ"));
    assert!(sent[0].body.contains("ครบกำหนด"));

    // Deduplicated on second call in the same session!
    let sync2 = svc
        .sync_agenda_notifications_with_labels(None, Some(labels))
        .expect("second sync");
    assert_eq!(sync2.dispatched_count, 0);
    assert_eq!(notifier.snapshot().len(), 1);

    // M19 + M22: Clipboard handle persists in DesktopService and lock_book() immediately cancels & wipes!
    let copy_res = svc
        .copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".into(),
            id: acc.id,
            field: "secret_note".into(),
        })
        .expect("copy secret");
    assert!(copy_res.copied);
    assert!(copy_res.auto_clear_supported);
    assert!(svc.has_pending_clipboard_secret());
    {
        let st = cb_state.lock().unwrap();
        assert_eq!(st.text.as_deref(), Some("clip-secret-4242"));
        assert!(!st.dropped, "clipboard handle must stay alive in DesktopService");
    }

    // H2: lock_book() MUST NOT block behind an in-flight stalled hosted RPC AND immediately wipes clipboard!
    let (stall_entered_tx, stall_entered_rx) = std::sync::mpsc::channel::<()>();
    let (stall_release_tx, stall_release_rx) = std::sync::mpsc::channel::<()>();
    let stall_rel = Arc::new(std::sync::Mutex::new(Some(stall_release_rx)));
    {
        let book = host.book().read().unwrap();
        book.set_in_flight_write_hook(Some(Arc::new(move || {
            let _ = stall_entered_tx.send(());
            if let Some(rx) = stall_rel.lock().unwrap().take() {
                let _ = rx.recv_timeout(Duration::from_secs(5));
            }
        })));
    }

    let svc_bg = Arc::clone(&svc);
    let acc_id = acc.id;
    let acc_ver = acc.version;
    let rpc_thread = std::thread::spawn(move || {
        svc_bg.save_balance(SaveBalanceReq {
            account_id: acc_id,
            expected_version: acc_ver,
            idempotency_key: Uuid::new_v4().to_string(),
            edit: BalanceEditDto::Set {
                amount_minor: Some("1000".into()),
                as_of: "2026-05-01".into(),
            },
        })
    });

    stall_entered_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("hosted save entered server");

    // lock_book() runs while the hosted RPC is still blocked on the server!
    let t0 = Instant::now();
    svc.lock_book();
    let elapsed = t0.elapsed();
    assert!(
        elapsed < Duration::from_millis(500),
        "lock_book() stalled for {:?} behind in-flight RPC!",
        elapsed
    );
    // Clipboard secret immediately cancelled, zeroized, and cleared on lock!
    assert!(!svc.has_pending_clipboard_secret());
    {
        let st = cb_state.lock().unwrap();
        assert_eq!(st.text, None, "clipboard must be cleared immediately on lock_book()");
        assert_eq!(st.clear_calls, 1);
    }

    // Release the stalled server RPC -> client discards stale result with "locked"!
    stall_release_tx.send(()).unwrap();
    let late_res = rpc_thread.join().unwrap();
    assert_eq!(late_res.unwrap_err().code, "locked");

    // L11: Embedded CSV export requires exact untrimmed book directory name!
    let spaced_dir = tmp.path().join(" embedded spaced ");
    svc.create_book(CreateBookReq {
        path: spaced_dir.to_string_lossy().to_string(),
        passphrase: "qa-verify-spaced-pass-1234".into(),
        confirmed: "qa-verify-spaced-pass-1234".into(),
        acknowledged_loss: true,
        time_zone: "UTC".into(),
    })
    .expect("create spaced book");
    let regs = svc.list_exportable_registers().unwrap();
    assert_eq!(regs.book_name, " embedded spaced ");
    assert_eq!(
        svc.export_register_csv(ExportRegisterCsvReq {
            register: "account".into(),
            include_secrets: true,
            typed_book_name: Some("embedded spaced".into()),
            plaintext_confirmed: true,
            output_path: None,
        })
        .unwrap_err()
        .code,
        "secrets_export_confirmation_required"
    );
    let ok_csv = svc
        .export_register_csv(ExportRegisterCsvReq {
            register: "account".into(),
            include_secrets: true,
            typed_book_name: Some(" embedded spaced ".into()),
            plaintext_confirmed: true,
            output_path: None,
        })
        .expect("exact untrimmed book name succeeds");
    assert!(ok_csv.include_secrets);

    proxy_task.abort();
    host.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn desktop_and_hosted_footer_card_total_and_checked_custom_column_undo() {
    use caishen_desktop::commands::{AddQuoteReq, CreateBookReq, UpsertCurrencyReq};
    use caishen_desktop::commands_custom::{CreateCustomColumnDefReq, SetCustomColumnValueReq};

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("card-custom-book");
    let passphrase = "qa-verify-card-custom-passphrase-1234";
    let today = Date::from_ymd(2026, 5, 1);
    let svc = DesktopService::new(tmp.path().join("settings.json"));
    svc.set_today_override(Some(today));

    svc.create_book(CreateBookReq {
        path: book_dir.to_string_lossy().to_string(),
        passphrase: passphrase.into(),
        confirmed: passphrase.into(),
        acknowledged_loss: true,
        time_zone: "UTC".into(),
    })
    .unwrap();

    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "Alice Doe".into(),
            preferred_name: "Alice".into(),
            kind: "adult".into(),
            color: Some("#2563eb".into()),
            relationship: Some("self".into()),
        })
        .unwrap();

    svc.upsert_currency(UpsertCurrencyReq {
        code: "EUR".into(),
        scale: 2,
    })
    .unwrap();
    svc.add_quote(AddQuoteReq {
        base_code: "EUR".into(),
        quote_currency: "USD".into(),
        numerator: "125".into(),
        denominator: "100".into(),
        as_of: "2026-05-01".into(),
    })
    .unwrap();

    let usd_card = svc
        .create_account(CreateAccountReq {
            name: "USD Travel Card".into(),
            kind: "credit_card".into(),
            subtype: None,
            currency: "USD".into(),
            bucket: None,
            business: Some(false),
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            credit_limit_minor: Some("500000".into()),
            due_day: Some(15),
            statement_close_day: Some(1),
            annual_fee_minor: None,
            last4: Some("1111".into()),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
        })
        .unwrap();
    let eur_card = svc
        .create_account(CreateAccountReq {
            name: "EUR Travel Card".into(),
            kind: "credit_card".into(),
            subtype: None,
            currency: "EUR".into(),
            bucket: None,
            business: Some(false),
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            credit_limit_minor: Some("400000".into()),
            due_day: Some(18),
            statement_close_day: Some(2),
            annual_fee_minor: None,
            last4: Some("2222".into()),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
        })
        .unwrap();

    svc.save_balance(SaveBalanceReq {
        account_id: usd_card.id,
        expected_version: usd_card.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("10000".into()),
            as_of: "2026-05-01".into(),
        },
    })
    .unwrap();
    svc.save_balance(SaveBalanceReq {
        account_id: eur_card.id,
        expected_version: eur_card.version,
        idempotency_key: Uuid::new_v4().to_string(),
        edit: BalanceEditDto::Set {
            amount_minor: Some("20000".into()),
            as_of: "2026-05-01".into(),
        },
    })
    .unwrap();

    // Embedded M27: open_card_balance_total_minor converts EUR 200.00 -> USD 250.00 + USD 100.00 = 35000.
    let embedded_view = svc.list_accounts(None).unwrap();
    assert_eq!(embedded_view.footer.open_card_balance_total_minor, "35000");

    // Embedded M25: checked custom column edit rejects stale version, succeeds on current version,
    // bumps parent account version, and supports undo_last!
    let col = svc
        .create_custom_column_def(CreateCustomColumnDefReq {
            register: "account".into(),
            name: "Card Tier".into(),
            col_type: "text".into(),
            sort_order: 1,
        })
        .unwrap();
    let current_usd = embedded_view
        .rows
        .iter()
        .find(|r| r.id == usd_card.id)
        .unwrap();
    let stale_err = svc
        .set_custom_column_value(SetCustomColumnValueReq {
            column_def_id: col.id,
            record_id: usd_card.id,
            value_text: Some("Platinum".into()),
            expected_version: Some(current_usd.version + 99),
            expected_cell_version: None,
        })
        .unwrap_err();
    assert_eq!(stale_err.code, "conflict");

    let saved_cell = svc
        .set_custom_column_value(SetCustomColumnValueReq {
            column_def_id: col.id,
            record_id: usd_card.id,
            value_text: Some("Platinum".into()),
            expected_version: Some(current_usd.version),
            expected_cell_version: Some(None),
        })
        .unwrap()
        .unwrap();
    assert_eq!(saved_cell.value_text.as_deref(), Some("Platinum"));
    let bumped_ver = svc
        .list_accounts(None)
        .unwrap()
        .rows
        .into_iter()
        .find(|r| r.id == usd_card.id)
        .unwrap()
        .version;
    assert_eq!(bumped_ver, current_usd.version + 1);

    let undone = svc.undo_last().unwrap();
    assert_eq!(undone.status, "undone");
    let restored = undone.row.expect("restored row");
    assert_eq!(restored.id, usd_card.id);
    assert_eq!(restored.version, bumped_ver + 1);
    assert!(svc
        .list_custom_column_values("account".into(), Some(usd_card.id))
        .unwrap()
        .is_empty());

    // Lock embedded book and open the SAME book via live TLS host.
    svc.lock_book();
    let cfg = HostConfig {
        book_dir,
        backup_dir: None,
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let token = "hosted-card-custom-token-123456";
    let host = run_host_for_test(cfg, passphrase, token, Some(today))
        .await
        .expect("start host");
    let cert = generate_localhost_cert();
    let (tls_addr, proxy_task) = spawn_tls_proxy(&cert, host.addr()).await;

    let svc = Arc::new(svc);
    let connect_svc = Arc::clone(&svc);
    let url = format!("https://127.0.0.1:{}", tls_addr.port());
    let cert_pem = cert.cert_pem.clone();
    tokio::task::spawn_blocking(move || {
        connect_svc
            .connect_hosted(ConnectHostedReq {
                url,
                token: token.into(),
                trusted_cert_pem: cert_pem,
                save_to_keychain: Some(false),
            })
            .expect("connect hosted");
    })
    .await
    .unwrap();

    let svc_check = Arc::clone(&svc);
    tokio::task::spawn_blocking(move || {
        // Hosted M27: open_card_balance_total_minor propagates identically over remote gateway!
        let hosted_view = svc_check.list_accounts(None).unwrap();
        assert_eq!(hosted_view.footer.open_card_balance_total_minor, "35000");

        let hosted_usd = hosted_view
            .rows
            .iter()
            .find(|r| r.id == usd_card.id)
            .unwrap();
        let hosted_conflict = svc_check
            .set_custom_column_value(SetCustomColumnValueReq {
                column_def_id: col.id,
                record_id: usd_card.id,
                value_text: Some("Reserve".into()),
                expected_version: Some(hosted_usd.version + 77),
                expected_cell_version: None,
            })
            .unwrap_err();
        assert_eq!(hosted_conflict.code, "conflict");

        let hosted_cell = svc_check
            .set_custom_column_value(SetCustomColumnValueReq {
                column_def_id: col.id,
                record_id: usd_card.id,
                value_text: Some("Reserve".into()),
                expected_version: Some(hosted_usd.version),
                expected_cell_version: Some(None),
            })
            .unwrap()
            .unwrap();
        assert_eq!(hosted_cell.value_text.as_deref(), Some("Reserve"));

        let hosted_undone = svc_check.undo_last().unwrap();
        assert_eq!(hosted_undone.status, "undone");
        let restored = hosted_undone.row.expect("hosted restored row");
        assert_eq!(restored.id, usd_card.id);
        assert_eq!(restored.version, hosted_usd.version + 2);
        assert!(svc_check
            .list_custom_column_values("account".into(), Some(usd_card.id))
            .unwrap()
            .is_empty());
    })
    .await
    .unwrap();

    proxy_task.abort();
    host.shutdown().await;
}
