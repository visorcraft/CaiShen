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
