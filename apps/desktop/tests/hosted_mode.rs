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
        key_der: certified.signing_key.serialize_der(),
    }
}

async fn spawn_tls_proxy(
    cert: &GeneratedCert,
    upstream_addr: std::net::SocketAddr,
) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let certs = vec![CertificateDer::from(cert.cert_der.clone())];
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(cert.key_der.clone()));
    let cfg = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("TLS protocol versions")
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
            trust_public_roots: false,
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
            trust_public_roots: false,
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
            trust_public_roots: false,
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

    // Hosted desktop export_register_csv honors output_path with atomic 0o600 write.
    let hosted_csv_path = desktop_cfg_dir.join("hosted-accounts.csv");
    let hosted_csv = svc
        .export_register_csv(caishen_desktop::commands_backup::ExportRegisterCsvReq {
            register: "account".into(),
            include_secrets: false,
            typed_book_name: None,
            plaintext_confirmed: false,
            output_path: Some(hosted_csv_path.to_string_lossy().to_string()),
        })
        .expect("hosted export_register_csv with output_path");
    assert_eq!(
        hosted_csv.saved_path.as_deref(),
        Some(hosted_csv_path.to_string_lossy().as_ref())
    );
    assert_eq!(
        fs::read_to_string(&hosted_csv_path).unwrap(),
        hosted_csv.csv
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&hosted_csv_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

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
                trust_public_roots: false,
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
            remember_passphrase: None,

        }
    );
    assert!(!dbg_open.contains("open-secret-pass-9999"));
    let dbg_conn = format!(
        "{:?}",
        ConnectHostedReq {
            url: https_url.clone(),
            token: "hosted-secret-tok-8888".into(),
            trusted_cert_pem: cert.cert_pem.clone(),
            trust_public_roots: false,
            save_to_keychain: Some(false),
        }
    );
    assert!(!dbg_conn.contains("hosted-secret-tok-8888"));

    // Connect in hosted mode.
    svc.connect_hosted(ConnectHostedReq {
        url: https_url.clone(),
        token: tok.to_string(),
        trusted_cert_pem: cert.cert_pem.clone(),
        trust_public_roots: false,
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
                trust_public_roots: false,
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


struct PerfClipboardState {
    text: Option<String>,
    set_threads: Vec<std::thread::ThreadId>,
    get_calls: usize,
    clear_calls: usize,
    dropped: bool,
}

struct PerfClipboardBackend {
    shared: Arc<std::sync::Mutex<PerfClipboardState>>,
}

impl caishen_desktop::commands::DesktopClipboardBackend for PerfClipboardBackend {
    fn set_text(&mut self, text: &str) -> Result<(), String> {
        let mut s = self.shared.lock().unwrap();
        s.set_threads.push(std::thread::current().id());
        s.text = Some(text.to_string());
        Ok(())
    }

    fn get_text(&mut self) -> Result<String, String> {
        let mut s = self.shared.lock().unwrap();
        s.get_calls += 1;
        s.text.clone().ok_or_else(|| "empty".to_string())
    }

    fn clear(&mut self) -> Result<(), String> {
        let mut s = self.shared.lock().unwrap();
        s.text = None;
        s.clear_calls += 1;
        Ok(())
    }

    fn supports_auto_clear(&self) -> bool {
        true
    }
}

impl Drop for PerfClipboardBackend {
    fn drop(&mut self) {
        self.shared.lock().unwrap().dropped = true;
    }
}

struct BlockingNotificationDispatcher {
    entered_tx: std::sync::Mutex<Option<std::sync::mpsc::Sender<()>>>,
    release_rx: std::sync::Mutex<Option<std::sync::mpsc::Receiver<()>>>,
    finished: Arc<std::sync::atomic::AtomicBool>,
}

impl caishen_desktop::commands_agenda::NotificationDispatcher for BlockingNotificationDispatcher {
    fn send(&self, _key: &str, _title: &str, _body: &str) -> Result<(), String> {
        if let Some(tx) = self.entered_tx.lock().unwrap().take() {
            let _ = tx.send(());
        }
        if let Some(rx) = self.release_rx.lock().unwrap().take() {
            let _ = rx.recv_timeout(std::time::Duration::from_secs(10));
        }
        self.finished.store(true, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }
}

#[test]
fn desktop_perf_clipboard_single_worker_nonblocking_notifications_rwlock_and_settings() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};
    use caishen_desktop::commands::{CreateBookReq, RevealSecretReq};
    use caishen_desktop::commands_identity::CreateIdentityDocumentReq;

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("perf-desktop-book");
    let settings_path = tmp.path().join("settings.json");

    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let notif_finished = Arc::new(AtomicBool::new(false));
    let notifier = Arc::new(BlockingNotificationDispatcher {
        entered_tx: std::sync::Mutex::new(Some(entered_tx)),
        release_rx: std::sync::Mutex::new(Some(release_rx)),
        finished: Arc::clone(&notif_finished),
    });
    let cb_state = Arc::new(std::sync::Mutex::new(PerfClipboardState {
        text: None,
        set_threads: Vec::new(),
        get_calls: 0,
        clear_calls: 0,
        dropped: false,
    }));
    let cb_factory_state = Arc::clone(&cb_state);

    let svc = DesktopService::new_with_backends(
        settings_path,
        notifier,
        Box::new(move || {
            Ok(Box::new(PerfClipboardBackend {
                shared: Arc::clone(&cb_factory_state),
            }))
        }),
        Duration::from_millis(120),
    );
    svc.set_today_override(Some(Date::from_ymd(2026, 5, 1)));

    svc.create_book(CreateBookReq {
        path: book_dir.to_string_lossy().to_string(),
        passphrase: "perf-test-passphrase-1234".into(),
        confirmed: "perf-test-passphrase-1234".into(),
        acknowledged_loss: true,
        time_zone: "UTC".into(),
    })
    .unwrap();

    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "Perf Alice".into(),
            preferred_name: "Alice".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let acc1 = svc
        .create_account(CreateAccountReq {
            name: "Secret One".into(),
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
            secret_note: Some("secret-one-1111".into()),
            last4: None,
            business: Some(false),
        })
        .unwrap();
    let acc2 = svc
        .create_account(CreateAccountReq {
            name: "Secret Two".into(),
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
            secret_note: Some("secret-two-2222".into()),
            last4: None,
            business: Some(false),
        })
        .unwrap();

    // 1. Single dedicated clipboard worker thread + ZERO synchronous get_text() during copy!
    let caller_tid = std::thread::current().id();
    let r1 = svc
        .copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".into(),
            id: acc1.id,
            field: "secret_note".into(),
        })
        .unwrap();
    assert!(r1.copied && r1.auto_clear_supported);
    let r2 = svc
        .copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".into(),
            id: acc2.id,
            field: "secret_note".into(),
        })
        .unwrap();
    assert!(r2.copied && r2.auto_clear_supported);
    {
        let st = cb_state.lock().unwrap();
        assert_eq!(st.set_threads.len(), 2);
        assert_ne!(
            st.set_threads[0], caller_tid,
            "clipboard backend must run on background worker thread"
        );
        assert_eq!(
            st.set_threads[0], st.set_threads[1],
            "multiple copies must reuse the single dedicated clipboard worker thread"
        );
        assert_eq!(
            st.get_calls, 0,
            "copy must NOT perform a synchronous set_text -> get_text round-trip"
        );
        assert_eq!(st.text.as_deref(), Some("secret-two-2222"));
    }

    // Deadline timer on the worker clears secret automatically after 120ms.
    let wait_start = Instant::now();
    while svc.has_pending_clipboard_secret() && wait_start.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(15));
    }
    assert!(!svc.has_pending_clipboard_secret());
    {
        let st = cb_state.lock().unwrap();
        assert_eq!(st.text, None);
        assert_eq!(st.clear_calls, 1);
    }

    // 2. Concurrent RwLock reads and concurrent save_device_settings succeed cleanly.
    let mut handles = Vec::new();
    for i in 0..4 {
        let svc_c = svc.clone();
        handles.push(std::thread::spawn(move || {
            let people = svc_c.list_people().unwrap();
            assert_eq!(people.len(), 1);
            let accts = svc_c.list_accounts(None).unwrap();
            assert_eq!(accts.rows.len(), 2);
            let mut s = svc_c.get_device_settings().unwrap();
            s.density = if i % 2 == 0 {
                "normal".into()
            } else {
                "compact".into()
            };
            svc_c.save_device_settings(s).unwrap();
        }));
    }
    for h in handles {
        h.join().unwrap();
    }
    let final_settings = svc.get_device_settings().unwrap();
    assert!(
        final_settings.density == "normal" || final_settings.density == "compact"
    );

    // 3. sync_agenda_notifications releases DesktopService.state BEFORE calling notifier.send(...)!
    svc.create_identity_document(CreateIdentityDocumentReq {
        person_id: person.id,
        doc_type: "passport".into(),
        issuing_region: Some("US".into()),
        document_number: Some("PERF-PASS-999".into()),
        last4: Some("0999".into()),
        license_class: None,
        endorsements: None,
        restrictions: None,
        issued_on: Some("2020-01-01".into()),
        expires_on: Some("2026-05-10".into()),
        name_on_document: Some("Perf Alice".into()),
        notes: None,
    })
    .unwrap();

    let svc_notif = svc.clone();
    let notif_thread = std::thread::spawn(move || svc_notif.sync_agenda_notifications(None));

    entered_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("notifier.send entered");

    let t0 = Instant::now();
    assert_eq!(svc.list_people().unwrap().len(), 1);
    assert_eq!(svc.list_accounts(None).unwrap().rows.len(), 2);
    assert!(svc.book_status().unwrap().unlocked);
    svc.lock_book();
    let elapsed = t0.elapsed();
    assert!(
        !notif_finished.load(Ordering::SeqCst),
        "reads and lock_book must complete while notifier.send is still blocked (elapsed={elapsed:?})"
    );
    assert!(
        elapsed < Duration::from_secs(3),
        "reads and lock_book stalled for {:?} while notifier.send was blocked!",
        elapsed
    );

    release_tx.send(()).unwrap();
    let sync_res = notif_thread.join().unwrap().unwrap();
    assert_eq!(sync_res.dispatched_count, 0);

    // Dropping DesktopService shuts down clipboard worker and drops backend cleanly.
    drop(svc);
    assert!(cb_state.lock().unwrap().dropped);
}


#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn desktop_copy_secret_fenced_against_concurrent_lock_book() {
    use std::time::Duration;
    use caishen_desktop::commands::{ClipboardManager, RevealSecretReq};
    use caishen_desktop::commands_agenda::RecordingNotificationDispatcher;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use zeroize::Zeroizing;

    // 1. Direct ClipboardManager worker-level fence test:
    //    a late `copy_secret_for_session` from an older session_gen MUST be rejected without
    //    calling `set_text()` or arming `has_pending_secret()`, while a newer session succeeds.
    let worker_cb_state = Arc::new(std::sync::Mutex::new(PerfClipboardState {
        text: None,
        set_threads: Vec::new(),
        get_calls: 0,
        clear_calls: 0,
        dropped: false,
    }));
    let worker_cb_factory = Arc::clone(&worker_cb_state);
    let mgr = ClipboardManager::with_factory(
        Box::new(move || {
            Ok(Box::new(PerfClipboardBackend {
                shared: Arc::clone(&worker_cb_factory),
            }))
        }),
        Duration::from_secs(30),
    );
    let ok1 = mgr
        .copy_secret_for_session(Zeroizing::new("gen-1-secret".into()), 1)
        .expect("gen 1 copy succeeds");
    assert!(ok1.copied);
    assert!(mgr.has_pending_secret());
    mgr.clear_for_session_gen(2);
    assert!(!mgr.has_pending_secret());
    assert_eq!(worker_cb_state.lock().unwrap().text, None);

    // Late copy from gen 1 arrives AFTER lock bumped session_gen to 2 -> MUST be rejected!
    let stale = mgr.copy_secret_for_session(Zeroizing::new("late-gen-1-secret".into()), 1);
    assert!(
        stale.is_none(),
        "stale copy from pre-lock session must be rejected by clipboard worker"
    );
    assert!(!mgr.has_pending_secret());
    {
        let st = worker_cb_state.lock().unwrap();
        assert_eq!(st.text, None, "stale copy must never write to OS clipboard");
        assert_eq!(st.set_threads.len(), 1, "set_text must not be invoked for stale copy");
    }

    // Subsequent unlocked session (gen 3) copies cleanly.
    let ok3 = mgr
        .copy_secret_for_session(Zeroizing::new("gen-3-secret".into()), 3)
        .expect("gen 3 copy succeeds");
    assert!(ok3.copied);
    assert_eq!(
        worker_cb_state.lock().unwrap().text.as_deref(),
        Some("gen-3-secret")
    );
    drop(mgr);

    // 2. End-to-end hosted DesktopService race: pause `reveal_secret` response in proxy,
    //    call `lock_book()`, then release response -> copy MUST fail with "locked" and NEVER
    //    write plaintext to the clipboard or arm the 30s timer!
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("copy-lock-race-book");
    let cfg_dir = tmp.path().join("copy-lock-race-cfg");
    fs::create_dir_all(&cfg_dir).unwrap();
    let pass = "copy-lock-race-pass-1234";
    let tok = "copy-lock-race-tok-5678";
    let today = Date::from_ymd(2026, 5, 1);

    let host = run_host_for_test(
        HostConfig {
            book_dir,
            backup_dir: None,
            bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
            time_zone: "UTC".to_string(),
            fail_migrate_for_test: false,
        },
        pass,
        tok,
        Some(today),
    )
    .await
    .expect("start host");

    let cert = generate_localhost_cert();
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let tls_cfg = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("TLS protocol versions")
    .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(cert.cert_der.clone())],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(cert.key_der.clone())),
        )
        .unwrap();
    let acceptor = TlsAcceptor::from(Arc::new(tls_cfg));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let proxy_addr = listener.local_addr().unwrap();
    let upstream_addr = host.addr();

    let (reveal_hit_tx, reveal_hit_rx) = std::sync::mpsc::channel::<()>();
    let (reveal_go_tx, reveal_go_rx) = tokio::sync::oneshot::channel::<()>();
    let reveal_hit_tx = Arc::new(std::sync::Mutex::new(Some(reveal_hit_tx)));
    let reveal_go_rx = Arc::new(tokio::sync::Mutex::new(Some(reveal_go_rx)));

    let proxy_task = tokio::spawn(async move {
        loop {
            let Ok((tcp, _)) = listener.accept().await else {
                break;
            };
            let acceptor = acceptor.clone();
            let hit_tx = Arc::clone(&reveal_hit_tx);
            let go_rx = Arc::clone(&reveal_go_rx);
            tokio::spawn(async move {
                let Ok(tls_stream) = acceptor.accept(tcp).await else {
                    return;
                };
                let Ok(upstream) = TcpStream::connect(upstream_addr).await else {
                    return;
                };
                let (mut tls_r, mut tls_w) = tokio::io::split(tls_stream);
                let (mut up_r, mut up_w) = tokio::io::split(upstream);
                let c2u = async {
                    let mut buf = [0u8; 8192];
                    while let Ok(n) = tls_r.read(&mut buf).await {
                        if n == 0 {
                            break;
                        }
                        if buf[..n]
                            .windows(b"/reveal_secret".len())
                            .any(|w| w == b"/reveal_secret")
                        {
                            if let Some(tx) = hit_tx.lock().unwrap().take() {
                                let _ = tx.send(());
                            }
                            if let Some(rx) = go_rx.lock().await.take() {
                                let _ = rx.await;
                            }
                        }
                        if up_w.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                    let _ = up_w.shutdown().await;
                };
                let u2c = async {
                    let _ = tokio::io::copy(&mut up_r, &mut tls_w).await;
                    let _ = tls_w.shutdown().await;
                };
                let _ = tokio::join!(c2u, u2c);
            });
        }
    });

    let cb_state = Arc::new(std::sync::Mutex::new(PerfClipboardState {
        text: None,
        set_threads: Vec::new(),
        get_calls: 0,
        clear_calls: 0,
        dropped: false,
    }));
    let cb_factory = Arc::clone(&cb_state);
    let svc = DesktopService::new_with_backends(
        cfg_dir.join("settings.json"),
        Arc::new(RecordingNotificationDispatcher::new()),
        Box::new(move || {
            Ok(Box::new(PerfClipboardBackend {
                shared: Arc::clone(&cb_factory),
            }))
        }),
        Duration::from_secs(30),
    );

    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());
    svc.connect_hosted(ConnectHostedReq {
        url: https_url,
        token: tok.to_string(),
        trusted_cert_pem: cert.cert_pem.clone(),
        trust_public_roots: false,
        save_to_keychain: Some(false),
    })
    .unwrap();
    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "Race Owner".into(),
            preferred_name: "Race".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let acc = svc
        .create_account(CreateAccountReq {
            name: "Race Account".into(),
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
            secret_note: Some("never-after-lock-9999".into()),
            last4: None,
            business: Some(false),
        })
        .unwrap();

    let svc_bg = svc.clone();
    let acc_id = acc.id;
    let copy_thread = std::thread::spawn(move || {
        svc_bg.copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".into(),
            id: acc_id,
            field: "secret_note".into(),
        })
    });

    reveal_hit_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("reveal_secret reached proxy");

    // Lock while reveal_secret is in flight!
    svc.lock_book();
    reveal_go_tx.send(()).unwrap();

    let err = copy_thread.join().unwrap().unwrap_err();
    assert_eq!(err.code, "locked");
    assert!(!svc.has_pending_clipboard_secret());
    {
        let st = cb_state.lock().unwrap();
        assert_eq!(st.text, None, "clipboard must remain empty after lock");
        assert!(st.set_threads.is_empty(), "set_text must never be called after lock");
    }

    proxy_task.abort();
    host.shutdown().await;
}


#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn desktop_hosted_mode_exercises_all_wave_b_sub_edu_notes_people_and_settings() {
    use caishen_core::{AuditLogFilter, Patch, UpdateBookSettings};
    use caishen_desktop::commands::RevealSecretReq;
    use caishen_desktop::commands_accounts_people::{
        MinorIntArg, UpdateAccountPatch, UpdatePersonPatch,
    };
    use caishen_desktop::commands_education::{
        CreateEducationCourseInput, CreateEducationFundingInput, CreateEducationProfileInput,
        UpdateEducationCoursePatch, UpdateEducationFundingPatch, UpdateEducationProfilePatch,
    };
    use caishen_desktop::commands_signup_bonuses::{
        CreateSignupBonusInput, CreateSignupBonusRequirementInput, UpdateSignupBonusPatch,
        UpsertSignupBonusRequirementInput,
    };

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-hosted-wave-b-book");
    let desktop_cfg_dir = tmp.path().join("qa-verify-hosted-wave-b-cfg");
    fs::create_dir_all(&desktop_cfg_dir).unwrap();

    let pass = "qa-verify-hosted-wb-pass-1234";
    let tok = "qa-verify-hosted-wb-tok-5678";
    let today = Date::from_ymd(2026, 4, 15);

    let cfg = HostConfig {
        book_dir,
        backup_dir: None,
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let host: HostServerHandle = run_host_for_test(cfg, pass, tok, Some(today))
        .await
        .expect("start host");

    let cert = generate_localhost_cert();
    let (proxy_addr, proxy_task) = spawn_tls_proxy(&cert, host.addr()).await;
    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());

    let svc = DesktopService::new(desktop_cfg_dir.join("settings.json"));
    svc.connect_hosted(ConnectHostedReq {
        url: https_url.clone(),
        token: tok.to_string(),
        trusted_cert_pem: cert.cert_pem.clone(),
        trust_public_roots: false,
        save_to_keychain: Some(false),
    })
    .expect("connect hosted");

    // 1. People CRUD + secret dob/tax_id redaction + reveal over TLS.
    let owner = svc
        .create_person(CreatePersonReq {
            legal_name: "Hosted Wave B Owner".into(),
            preferred_name: "Owner".into(),
            kind: "adult".into(),
            color: Some("#2D7FF9".into()),
            relationship: None,
        })
        .unwrap();
    let mut p_patch = UpdatePersonPatch::default();
    p_patch.preferred_name = Some("Hosted Owner".into());
    p_patch.dob = Patch::Set("1988-02-20".into());
    p_patch.tax_id = Patch::Set("987-65-4321".into());
    p_patch.tax_id_kind = Patch::Set("ssn".into());
    let updated_owner = svc.update_person(owner.id, p_patch).unwrap();
    assert_eq!(updated_owner.preferred_name, "Hosted Owner");
    assert!(updated_owner.has_dob);
    assert!(updated_owner.has_tax_id);
    assert_eq!(svc.get_person(owner.id).unwrap().id, owner.id);
    assert!(svc.archive_person(owner.id).unwrap().archived);
    assert!(!svc.unarchive_person(owner.id).unwrap().archived);

    let student = svc
        .create_person(CreatePersonReq {
            legal_name: "Hosted Student".into(),
            preferred_name: "Student".into(),
            kind: "minor".into(),
            color: Some("#10B981".into()),
            relationship: Some("child".into()),
        })
        .unwrap();

    // 2. Credit card notes + secret note + account lifecycle + Bank multi-req SUB over TLS.
    let card = svc
        .create_account(CreateAccountReq {
            name: "Hosted Rewards Card".into(),
            kind: "credit_card".into(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".into(),
            bucket: None,
            credit_limit_minor: Some("1000000".into()),
            annual_fee_minor: Some("9500".into()),
            due_day: Some(12),
            statement_close_day: Some(18),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: Some("4242".into()),
            business: None,
        })
        .unwrap();

    let card = svc
        .update_account_notes(card.id, Some("Hosted card note".into()), card.version)
        .unwrap();
    assert_eq!(card.notes.as_deref(), Some("Hosted card note"));
    let card = svc
        .set_account_secret_note(card.id, Some("Hosted secret pin".into()), card.version)
        .unwrap();
    assert!(card.has_secret_note);
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "account".into(),
            id: card.id,
            field: "secret_note".into(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("Hosted secret pin")
    );

    let card = svc
        .update_account(
            card.id,
            UpdateAccountPatch {
                expected_version: card.version,
                name: Some("Hosted Rewards Card Plus".into()),
                credit_limit_minor: Patch::Set(MinorIntArg::from("1200000")),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(card.name, "Hosted Rewards Card Plus");
    assert_eq!(card.credit_limit_minor.as_deref(), Some("1200000"));
    let card = svc
        .close_account(card.id, "2026-04-15".into(), card.version)
        .unwrap();
    assert_eq!(card.closed_on.as_deref(), Some("2026-04-15"));
    let card = svc.reopen_account(card.id, card.version).unwrap();
    assert_eq!(card.closed_on, None);

    let checking = svc
        .create_account(CreateAccountReq {
            name: "Hosted Checking".into(),
            kind: "checking".into(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".into(),
            bucket: Some("cash".into()),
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

    let sub = svc
        .create_signup_bonus(CreateSignupBonusInput {
            account_id: checking.id,
            title: "Hosted $500 Bank Bonus".into(),
            status: Some("active".into()),
            started_on: "2026-03-15".into(),
            window_days: Some(90),
            deadline_on: None,
            reward_kind: "cash".into(),
            reward_cash_minor: Some(MinorIntArg::from("50000")),
            reward_currency: Some("USD".into()),
            reward_points: None,
            reward_unit: None,
            reward_text: None,
            received_on: None,
            notes: Some("Hosted multi-req".into()),
            requirements: vec![
                CreateSignupBonusRequirementInput {
                    kind: "debit_transactions".into(),
                    label: Some("20 debit uses".into()),
                    target_count: Some(20),
                    current_count: Some(10),
                    window_days: Some(60),
                    ..Default::default()
                },
                CreateSignupBonusRequirementInput {
                    kind: "direct_deposit".into(),
                    label: Some("$5,000 direct deposit".into()),
                    target_amount_minor: Some(MinorIntArg::from("500000")),
                    current_amount_minor: Some(MinorIntArg::from("500000")),
                    currency_code: Some("USD".into()),
                    window_days: Some(90),
                    ..Default::default()
                },
            ],
        })
        .unwrap();
    assert_eq!(sub.requirements.len(), 2);
    assert_eq!(svc.list_signup_bonuses(Some(checking.id), None).unwrap().len(), 1);
    assert_eq!(svc.get_signup_bonus(sub.id).unwrap().id, sub.id);

    let sub = svc
        .update_signup_bonus_requirement_progress(sub.requirements[0].id, None, Some(20), None)
        .unwrap();
    assert!(sub.all_requirements_met);

    let sub = svc
        .upsert_signup_bonus_requirement(
            sub.id,
            UpsertSignupBonusRequirementInput {
                id: None,
                kind: "bill_pay".into(),
                label: Some("1 bill pay".into()),
                target_count: Some(1),
                current_count: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(sub.requirements.len(), 3);
    let sub = svc
        .delete_signup_bonus_requirement(sub.requirements[2].id)
        .unwrap();
    assert_eq!(sub.requirements.len(), 2);

    let sub = svc
        .update_signup_bonus(
            sub.id,
            UpdateSignupBonusPatch {
                expected_version: Some(sub.version),
                status: Some("posted".into()),
                received_on: Patch::Set("2026-04-15".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(sub.status, "posted");
    svc.delete_signup_bonus(sub.id).unwrap();
    assert!(svc.list_signup_bonuses(Some(checking.id), None).unwrap().is_empty());

    // 3. Education profiles (secret portal_password), courses, funding, overview over TLS.
    let prof = svc
        .create_education_profile(CreateEducationProfileInput {
            person_id: student.id,
            school_name: "Hosted Prep School".into(),
            student_id: Some("HP-101".into()),
            current_grade: Some("10th".into()),
            portal_url: Some("https://school.example.invalid".into()),
            portal_username: Some("student1".into()),
            portal_password: Some("hosted-portal-pw-77".into()),
            grade_schedule_notes: None,
            notes: None,
        })
        .unwrap();
    assert!(prof.has_portal_password);
    assert_eq!(svc.list_education_profiles(Some(student.id)).unwrap().len(), 1);
    assert_eq!(
        svc.reveal_secret(RevealSecretReq {
            entity: "education_profile".into(),
            id: prof.id,
            field: "portal_password".into(),
        })
        .unwrap()
        .value
        .as_deref(),
        Some("hosted-portal-pw-77")
    );
    let mut prof_patch = UpdateEducationProfilePatch::default();
    prof_patch.expected_version = Some(prof.version);
    prof_patch.current_grade = Patch::Set("11th".into());
    let prof = svc.update_education_profile(prof.id, prof_patch).unwrap();
    assert_eq!(prof.current_grade.as_deref(), Some("11th"));

    let course = svc
        .create_education_course(CreateEducationCourseInput {
            person_id: student.id,
            profile_id: Some(prof.id),
            grade_or_term: Some("Spring 2026".into()),
            subject: Some("CS".into()),
            course_name: "AP Computer Science".into(),
            status: Some("in_progress".into()),
            estimated_completion_on: Some("2026-06-01".into()),
            completed_on: None,
            credits_bps: Some(10000),
            grade_mark: None,
            notes: None,
        })
        .unwrap();
    let course = svc
        .update_education_course(
            course.id,
            UpdateEducationCoursePatch {
                expected_version: Some(course.version),
                status: Some("completed".into()),
                completed_on: Patch::Set("2026-04-15".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(course.status, "completed");
    assert_eq!(
        svc.list_education_courses(Some(student.id), Some(prof.id), Some("completed".into()))
            .unwrap()
            .len(),
        1
    );

    let funding = svc
        .create_education_funding(CreateEducationFundingInput {
            person_id: student.id,
            recorded_on: "2026-04-10".into(),
            academic_term: Some("Spring 2026".into()),
            kind: "scholarship".into(),
            title: "Hosted Merit Award".into(),
            source_or_institution: Some("Foundation".into()),
            from_account_id: None,
            amount_minor: MinorIntArg::from("250000"),
            currency_code: "USD".into(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();
    let funding = svc
        .update_education_funding(
            funding.id,
            UpdateEducationFundingPatch {
                expected_version: Some(funding.version),
                notes: Patch::Set("Confirmed".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(funding.notes.as_deref(), Some("Confirmed"));
    assert_eq!(
        svc.list_education_funding(Some(student.id), Some("scholarship".into()))
            .unwrap()
            .len(),
        1
    );

    let ov = svc.get_education_overview(Some(student.id)).unwrap();
    assert_eq!(ov.total_courses_completed, 1);
    assert_eq!(ov.total_funding_by_currency[0].scholarship_minor, "250000");

    svc.delete_education_funding(funding.id).unwrap();
    svc.delete_education_course(course.id).unwrap();
    svc.delete_education_profile(prof.id).unwrap();
    svc.delete_account(card.id, card.version).unwrap();
    svc.delete_account(checking.id, checking.version).unwrap();
    svc.delete_person(student.id).unwrap();
    svc.delete_person(owner.id).unwrap();

    // 4. Book settings updates cached hosted status, audit log, health check, and MCP info.
    let layout = ["group-planning", "tax", "group-overview", "register"]
        .map(String::from)
        .to_vec();
    let updated_settings = svc
        .update_book_settings(UpdateBookSettings {
            time_zone: Some("America/New_York".into()),
            fresh_days: Some(10),
            aging_days: Some(45),
            idle_minutes: Some(12),
            include_entities: Some(false),
            sidebar_layout: Some(layout.clone()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(updated_settings.time_zone, "America/New_York");
    assert_eq!(updated_settings.fresh_days, 10);
    assert_eq!(updated_settings.aging_days, 45);
    assert_eq!(updated_settings.idle_minutes, 12);
    assert!(!updated_settings.include_entities);
    let status_after = svc.book_status().unwrap();
    assert_eq!(status_after.time_zone.as_deref(), Some("America/New_York"));
    assert_eq!(status_after.idle_minutes, 12);
    assert_eq!(status_after.fresh_days, Some(10));
    assert_eq!(status_after.aging_days, Some(45));
    assert_eq!(status_after.include_entities, Some(false));

    // Hosted mode also preserves `idle_minutes = 0` ("never auto-lock") in cached status.
    let never_settings = svc
        .update_book_settings(UpdateBookSettings {
            idle_minutes: Some(0),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(never_settings.idle_minutes, 0);
    assert_eq!(svc.book_status().unwrap().idle_minutes, 0);
    assert_eq!(svc.book_status().unwrap().sidebar_layout, layout);

    let second = DesktopService::new(tmp.path().join("qa-verify-hosted-order-settings.json"));
    let connected = second
        .connect_hosted(ConnectHostedReq {
            url: https_url.clone(),
            token: tok.to_string(),
            trusted_cert_pem: cert.cert_pem.clone(),
            trust_public_roots: false,
            save_to_keychain: Some(false),
        })
        .unwrap();
    assert_eq!(connected.sidebar_layout, layout);

    let _audit = svc.list_audit_log(Some(AuditLogFilter::default())).unwrap();
    let health = svc.book_health_check().unwrap();
    assert!(health.healthy);

    let mcp_info = svc.get_mcp_info();
    assert_eq!(mcp_info.tool_count, 38);
    assert_eq!(mcp_info.resource_count, 12);
    assert_eq!(mcp_info.resource_template_count, 12);
    assert_eq!(mcp_info.prompt_count, 12);
    assert_eq!(
        mcp_info.remote_mcp_url.as_deref(),
        Some(format!("{https_url}/mcp").as_str())
    );

    proxy_task.abort();
    host.shutdown().await;
}

fn qa_transition_service(
    path: std::path::PathBuf,
) -> (DesktopService, Arc<std::sync::Mutex<PerfClipboardState>>) {
    use caishen_desktop::commands_agenda::RecordingNotificationDispatcher;
    let state = Arc::new(std::sync::Mutex::new(PerfClipboardState {
        text: None,
        set_threads: Vec::new(),
        get_calls: 0,
        clear_calls: 0,
        dropped: false,
    }));
    let factory_state = Arc::clone(&state);
    let svc = DesktopService::new_with_backends(
        path,
        Arc::new(RecordingNotificationDispatcher::new()),
        Box::new(move || {
            Ok(Box::new(PerfClipboardBackend {
                shared: Arc::clone(&factory_state),
            }))
        }),
        std::time::Duration::from_secs(30),
    );
    svc.set_today_override(Some(Date::from_ymd(2026, 4, 20)));
    (svc, state)
}

fn qa_transition_account(svc: &DesktopService) -> caishen_desktop::commands::AccountRowDto {
    let person = svc
        .create_person(CreatePersonReq {
            legal_name: "qa-verify-owner".into(),
            preferred_name: "qa-verify-owner".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    svc.create_account(CreateAccountReq {
        name: "qa-verify-account".into(),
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
        secret_note: Some("qa-verify-clipboard-secret".into()),
        last4: None,
        business: None,
    })
    .unwrap()
}

fn qa_create_transition_book(svc: &DesktopService, path: &std::path::Path) {
    svc.create_book(caishen_desktop::commands::CreateBookReq {
        path: path.to_string_lossy().into_owned(),
        passphrase: "qa-verify-passphrase".into(),
        confirmed: "qa-verify-passphrase".into(),
        acknowledged_loss: true,
        time_zone: "UTC".into(),
    })
    .unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn desktop_failed_hosted_transitions_preserve_active_sessions_and_undo() {
    use caishen_desktop::commands::RevealSecretReq;
    let tmp = tempfile::tempdir().unwrap();
    let token = "qa-verify-token";
    let host = run_host_for_test(
        HostConfig {
            book_dir: tmp.path().join("qa-verify-host-book"),
            backup_dir: None,
            bind_addr: (Ipv4Addr::LOCALHOST, 0).into(),
            time_zone: "UTC".into(),
            fail_migrate_for_test: false,
        },
        "qa-verify-passphrase",
        token,
        Some(Date::from_ymd(2026, 4, 20)),
    )
    .await
    .unwrap();
    let cert = generate_localhost_cert();
    let wrong_cert = generate_localhost_cert();
    let (addr, proxy) = spawn_tls_proxy(&cert, host.addr()).await;
    let url = format!("https://127.0.0.1:{}", addr.port());
    // Use a closed loopback port to exercise connection refusal.
    let dead_socket = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let dead_addr = dead_socket.local_addr().unwrap();
    drop(dead_socket);
    let dead_url = format!("https://127.0.0.1:{}", dead_addr.port());
    let request = |url: &str, token: &str, pem: &str| ConnectHostedReq {
        url: url.into(),
        token: token.into(),
        trusted_cert_pem: pem.into(),
        trust_public_roots: false,
        save_to_keychain: Some(false),
    };
    let failures = [
        (
            format!("http://127.0.0.1:{}", addr.port()),
            token,
            cert.cert_pem.as_str(),
            "insecure_scheme",
        ),
        (
            url.clone(),
            "qa-verify-bad-token",
            cert.cert_pem.as_str(),
            "unauthorized",
        ),
        (
            url.clone(),
            token,
            wrong_cert.cert_pem.as_str(),
            "certificate_rejected",
        ),
        (
            dead_url.clone(),
            token,
            cert.cert_pem.as_str(),
            "disconnected",
        ),
    ];
    let (svc, clipboard) = qa_transition_service(tmp.path().join("qa-verify-settings.json"));
    let embedded_path = tmp.path().join("qa-verify-embedded-book");
    qa_create_transition_book(&svc, &embedded_path);
    let mut account = qa_transition_account(&svc);
    for (bad_url, bad_token, pem, expected) in &failures {
        let saved = svc
            .save_balance(SaveBalanceReq {
                account_id: account.id,
                expected_version: account.version,
                idempotency_key: Uuid::new_v4().to_string(),
                edit: BalanceEditDto::Set {
                    amount_minor: Some("12345".into()),
                    as_of: "2026-04-20".into(),
                },
            })
            .unwrap();
        assert_eq!(saved.row.balance_minor.as_deref(), Some("12345"));
        assert_eq!(
            svc.connect_hosted(request(bad_url, bad_token, pem))
                .unwrap_err()
                .code,
            *expected
        );
        let status = svc.book_status().unwrap();
        assert_eq!(status.mode, "embedded");
        assert!(status.unlocked);
        assert!(!status.disconnected);
        assert_eq!(status.host_url, None);
        assert_eq!(status.path.as_deref(), embedded_path.to_str());
        assert_eq!(svc.list_people().unwrap().len(), 1);
        assert_eq!(
            svc.list_accounts(None).unwrap().rows[0]
                .balance_minor
                .as_deref(),
            Some("12345")
        );
        let undone = svc.undo_last().unwrap();
        assert_eq!(undone.status, "undone");
        account = undone.row.unwrap();
        assert_eq!(account.balance_minor, None);
    }
    assert!(
        svc.copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".into(),
            id: account.id,
            field: "secret_note".into(),
        })
        .unwrap()
        .copied
    );
    assert!(svc.has_pending_clipboard_secret());
    assert_eq!(
        clipboard.lock().unwrap().text.as_deref(),
        Some("qa-verify-clipboard-secret")
    );
    svc.connect_hosted(request(&url, token, &cert.cert_pem))
        .unwrap();
    assert!(!svc.has_pending_clipboard_secret());
    assert_eq!(clipboard.lock().unwrap().text, None);
    assert_eq!(clipboard.lock().unwrap().clear_calls, 1);
    // The previous embedded handle must have released the directory lock immediately.
    let reopened = Book::open(&embedded_path, "qa-verify-passphrase").unwrap();
    assert_eq!(reopened.list_people().unwrap().len(), 1);
    reopened.close().unwrap();
    let hosted_account = qa_transition_account(&svc);
    for (bad_url, bad_token, pem, expected) in &failures {
        assert_eq!(
            svc.connect_hosted(request(bad_url, bad_token, pem))
                .unwrap_err()
                .code,
            *expected
        );
        let status = svc.book_status().unwrap();
        assert_eq!(status.mode, "hosted");
        assert_eq!(status.host_url.as_deref(), Some(url.as_str()));
        assert!(status.unlocked);
        assert!(!status.disconnected);
        assert_eq!(svc.list_people().unwrap().len(), 1);
        assert_eq!(
            svc.list_accounts(None).unwrap().rows[0].id,
            hosted_account.id
        );
    }
    let (fresh, _) = qa_transition_service(tmp.path().join("qa-verify-fresh-settings.json"));
    assert_eq!(
        fresh
            .connect_hosted(request(&dead_url, token, &cert.cert_pem))
            .unwrap_err()
            .code,
        "disconnected"
    );
    let status = fresh.book_status().unwrap();
    assert_eq!(status.mode, "hosted");
    assert_eq!(status.host_url.as_deref(), Some(dead_url.as_str()));
    assert!(status.disconnected);
    assert!(!status.unlocked);
    assert_eq!(status.path, None);
    assert_eq!(fresh.list_people().unwrap_err().code, "disconnected");
    svc.lock_book();
    proxy.abort();
    host.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn desktop_lock_fences_in_flight_hosted_connection_and_clipboard() {
    use caishen_desktop::commands::RevealSecretReq;
    use std::time::Duration;
    let tmp = tempfile::tempdir().unwrap();
    let (svc, clipboard) = qa_transition_service(tmp.path().join("qa-verify-settings.json"));
    qa_create_transition_book(&svc, &tmp.path().join("qa-verify-book"));
    let account = qa_transition_account(&svc);
    assert!(
        svc.copy_secret_to_clipboard(RevealSecretReq {
            entity: "account".into(),
            id: account.id,
            field: "secret_note".into(),
        })
        .unwrap()
        .copied
    );
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let url = format!(
        "https://127.0.0.1:{}",
        listener.local_addr().unwrap().port()
    );
    let cert = generate_localhost_cert();
    let connecting = svc.clone();
    let thread = std::thread::spawn(move || {
        connecting.connect_hosted(ConnectHostedReq {
            url,
            token: "qa-verify-token".into(),
            trusted_cert_pem: cert.cert_pem,
            trust_public_roots: false,
            save_to_keychain: Some(false),
        })
    });
    // Accept TCP but stall the TLS handshake, ensuring connect_hosted captured the old generation.
    let (stream, _) = tokio::time::timeout(Duration::from_secs(5), listener.accept())
        .await
        .unwrap()
        .unwrap();
    svc.lock_book();
    assert!(!svc.has_pending_clipboard_secret());
    assert_eq!(clipboard.lock().unwrap().text, None);
    drop(stream);
    drop(listener);
    assert_eq!(thread.join().unwrap().unwrap_err().code, "locked");
    let status = svc.book_status().unwrap();
    assert!(!status.unlocked);
    assert!(!status.disconnected);
    assert_eq!(status.host_url, None);
    assert_eq!(svc.list_people().unwrap_err().code, "locked");
    assert!(!svc.has_pending_clipboard_secret());
    assert_eq!(clipboard.lock().unwrap().text, None);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn desktop_hosted_lock_reconnect_recent_hosts_and_os_keyring_lifecycle() {
    let tmp = tempfile::tempdir().unwrap();
    let host_book_dir = tmp.path().join("host-book");
    let local_book_dir = tmp.path().join("local-book");
    let backup_dir = tmp.path().join("backups");
    let settings_path = tmp.path().join("settings.json");

    let cfg = HostConfig {
        book_dir: host_book_dir.clone(),
        backup_dir: Some(backup_dir),
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let host: HostServerHandle = run_host_for_test(
        cfg,
        "qa-verify-passphrase-1",
        "qa-verify-hosted-token-xyz",
        Some(Date::from_ymd(2026, 4, 20)),
    )
    .await
    .expect("start host");
    let cert = generate_localhost_cert();
    let (proxy_addr, proxy_task) = spawn_tls_proxy(&cert, host.addr()).await;
    let tls_url = format!("https://127.0.0.1:{}", proxy_addr.port());

    let keyring = Arc::new(caishen_desktop::keychain::MemoryDesktopKeyring::new(true));
    let svc = DesktopService::new_with_keyring(settings_path.clone(), keyring.clone());

    // 1. Connect hosted with save_to_keychain = true, verify recent_hosted_books + last_opened_mode
    //    and confirm zero secret bytes are written to settings.json.
    let status1 = svc
        .connect_hosted(ConnectHostedReq {
            url: tls_url.clone(),
            token: "qa-verify-hosted-token-xyz".into(),
            trusted_cert_pem: cert.cert_pem.clone(),
            trust_public_roots: false,
            save_to_keychain: Some(true),
        })
        .expect("initial hosted connect");
    assert!(status1.unlocked);
    assert_eq!(status1.mode, "hosted");
    assert_eq!(status1.host_url.as_deref(), Some(tls_url.as_str()));

    let raw_settings = std::fs::read_to_string(&settings_path).unwrap();
    assert!(!raw_settings.contains("qa-verify-hosted-token-xyz"));
    let settings = svc.get_device_settings().unwrap();
    assert_eq!(settings.last_opened_mode.as_deref(), Some("hosted"));
    assert_eq!(settings.recent_hosted_books.len(), 1);
    assert_eq!(settings.recent_hosted_books[0].url, tls_url);
    assert!(!settings.recent_hosted_books[0].trust_public_roots);
    assert!(settings.recent_hosted_books[0].trusted_cert_pem.is_some());

    // 2. Lock hosted session and verify status retains hosted mode + URL without disconnected flag.
    svc.lock_book();
    let locked = svc.book_status().unwrap();
    assert!(!locked.unlocked);
    assert!(!locked.disconnected);
    assert_eq!(locked.mode, "hosted");
    assert_eq!(locked.host_url.as_deref(), Some(tls_url.as_str()));

    // 3. Reconnect manually after lock (post-lock hosted reconnect regression).
    let status2 = svc
        .connect_hosted(ConnectHostedReq {
            url: tls_url.clone(),
            token: "qa-verify-hosted-token-xyz".into(),
            trusted_cert_pem: cert.cert_pem.clone(),
            trust_public_roots: false,
            save_to_keychain: None,
        })
        .expect("reconnect after lock");
    assert!(status2.unlocked);
    assert!(svc.list_people().is_ok());

    // 4. Lock again and reconnect 1-click via saved OS keyring bearer token.
    svc.lock_book();
    let cred_status = svc
        .saved_credentials_status(vec![], vec![tls_url.clone()])
        .unwrap();
    assert!(cred_status.available);
    assert_eq!(cred_status.saved_host_urls, vec![tls_url.clone()]);
    let status3 = svc
        .connect_saved_hosted(caishen_desktop::commands::ConnectSavedHostedReq {
            url: tls_url.clone(),
            trusted_cert_pem: cert.cert_pem.clone(),
            trust_public_roots: false,
        })
        .expect("connect via saved keyring token");
    assert!(status3.unlocked);
    assert!(svc.list_people().is_ok());

    // 5. Forget saved hosted token -> status clears and connect_saved_hosted returns not_found.
    svc.lock_book();
    svc.forget_saved_credential("hosted".into(), tls_url.clone())
        .unwrap();
    let after_forget = svc
        .saved_credentials_status(vec![], vec![tls_url.clone()])
        .unwrap();
    assert!(after_forget.saved_host_urls.is_empty());
    assert_eq!(
        svc.connect_saved_hosted(caishen_desktop::commands::ConnectSavedHostedReq {
            url: tls_url.clone(),
            trusted_cert_pem: cert.cert_pem.clone(),
            trust_public_roots: false,
        })
        .unwrap_err()
        .code,
        "not_found"
    );

    // 6. Local book: remember passphrase -> lock -> unlock_saved_book -> forget.
    qa_create_transition_book(&svc, &local_book_dir);
    let local_path_str = local_book_dir.to_string_lossy().into_owned();
    svc.lock_book();
    svc.open_book(caishen_desktop::commands::OpenBookReq {
        path: local_path_str.clone(),
        passphrase: "qa-verify-passphrase".into(),
        remember_passphrase: Some(true),
    })
    .expect("open local book with remember_passphrase");
    let raw_settings2 = std::fs::read_to_string(&settings_path).unwrap();
    assert!(!raw_settings2.contains("qa-verify-passphrase"));
    assert_eq!(
        svc.get_device_settings().unwrap().last_opened_mode.as_deref(),
        Some("embedded")
    );
    svc.lock_book();
    let local_creds = svc
        .saved_credentials_status(vec![local_path_str.clone()], vec![])
        .unwrap();
    assert_eq!(local_creds.saved_book_paths, vec![local_path_str.clone()]);
    let unlocked_local = svc
        .unlock_saved_book(local_path_str.clone())
        .expect("unlock local book from keyring");
    assert!(unlocked_local.unlocked);
    assert_eq!(unlocked_local.mode, "embedded");
    svc.lock_book();
    svc.forget_saved_credential("local".into(), local_path_str.clone())
        .unwrap();
    assert_eq!(
        svc.unlock_saved_book(local_path_str).unwrap_err().code,
        "not_found"
    );

    // 7. Unavailable keyring degrades cleanly without blocking ordinary unlocks.
    let unavail = DesktopService::new_with_keyring(
        tmp.path().join("unavail-settings.json"),
        Arc::new(caishen_desktop::keychain::MemoryDesktopKeyring::new(false)),
    );
    let st = unavail
        .saved_credentials_status(vec![], vec![tls_url.clone()])
        .unwrap();
    assert!(!st.available);
    assert_eq!(
        unavail
            .connect_saved_hosted(caishen_desktop::commands::ConnectSavedHostedReq {
                url: tls_url,
                trusted_cert_pem: cert.cert_pem,
                trust_public_roots: false,
            })
            .unwrap_err()
            .code,
        "keychain_unavailable"
    );

    proxy_task.abort();
    host.shutdown().await;
}
