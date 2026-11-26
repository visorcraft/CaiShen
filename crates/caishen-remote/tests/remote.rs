use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::{mpsc, Arc};
use std::time::Duration;

use caishen_core::{
    BalanceEdit, Book, Date, NewAccount, NewPerson, RegisterFilter, SaveBalance, SaveOutcome,
    SnapshotDetail, Uuid, SCHEMA_VERSION,
};
use caishen_host::{run_host_for_test, HostConfig, HostServerHandle};
use caishen_remote::{
    Certificate, Client, RemoteError, SchemaMismatchInfo, SecretString, UpgradeSide,
};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::TlsAcceptor;

struct GeneratedCert {
    cert_pem: Vec<u8>,
    cert_der: Vec<u8>,
    key_der: Vec<u8>,
}

fn generate_localhost_cert() -> GeneratedCert {
    let certified = rcgen::generate_simple_self_signed(vec![
        "localhost".to_string(),
        "127.0.0.1".to_string(),
    ])
    .expect("generate self-signed cert");
    let cert_pem = certified.cert.pem().into_bytes();
    let cert_der = certified.cert.der().to_vec();
    let key_der = certified.key_pair.serialize_der();
    GeneratedCert {
        cert_pem,
        cert_der,
        key_der,
    }
}

fn make_tls_acceptor(cert: &GeneratedCert) -> TlsAcceptor {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let certs = vec![CertificateDer::from(cert.cert_der.clone())];
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(cert.key_der.clone()));
    let cfg = rustls::ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .expect("server TLS config");
    TlsAcceptor::from(Arc::new(cfg))
}

/// Spawns a real TLS reverse proxy on `127.0.0.1:0` forwarding to `upstream_addr` (mimicking nginx).
async fn spawn_tls_proxy(
    cert: &GeneratedCert,
    upstream_addr: std::net::SocketAddr,
) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
    let acceptor = make_tls_acceptor(cert);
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

/// Spawns a TLS server that always responds with `302 Found` to test redirect refusal.
async fn spawn_tls_redirect_server(
    cert: &GeneratedCert,
) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
    let acceptor = make_tls_acceptor(cert);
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
                let mut buf = [0u8; 2048];
                let _ = tls_stream.read(&mut buf).await;
                let resp = b"HTTP/1.1 302 Found\r\nLocation: https://127.0.0.1/redirected\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = tls_stream.write_all(resp).await;
                let _ = tls_stream.shutdown().await;
            });
        }
    });

    (local_addr, task)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn remote_client_enforces_tls_pinning_no_redirects_auth_and_disconnected() {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-remote-tls-book");
    let backup_dir = tmp.path().join("qa-verify-remote-tls-backups");
    fs::create_dir_all(&backup_dir).unwrap();
    let pass = "qa-verify-remote-pass-1234";
    let tok = "qa-verify-remote-tok-5678";
    let today = Date::from_ymd(2026, 4, 10);

    let cfg = HostConfig {
        book_dir,
        backup_dir: Some(backup_dir),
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
    let (redir_addr, redir_task) = spawn_tls_redirect_server(&cert_a).await;

    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());
    let http_url = format!("http://127.0.0.1:{}", host.addr().port());
    let redir_url = format!("https://127.0.0.1:{}", redir_addr.port());

    let trusted_a = Certificate(cert_a.cert_pem.clone());
    let trusted_b = Certificate(cert_b.cert_pem.clone());

    // 1. Plain http:// URL MUST fail with InsecureScheme.
    assert_eq!(
        Client::connect(&http_url, SecretString::new(tok), &trusted_a).err(),
        Some(RemoteError::InsecureScheme)
    );
    assert_eq!(
        Client::connect("ftp://127.0.0.1:8443", SecretString::new(tok), &trusted_a).err(),
        Some(RemoteError::InsecureScheme)
    );

    // 2. Certificate mismatch MUST fail closed with UntrustedCertificate.
    assert_eq!(
        Client::connect(&https_url, SecretString::new(tok), &trusted_b).err(),
        Some(RemoteError::UntrustedCertificate)
    );
    assert_eq!(
        Client::connect(&https_url, SecretString::new(tok), &Certificate(vec![])).err(),
        Some(RemoteError::UntrustedCertificate)
    );

    // 3. HTTP redirect (302) MUST fail with RedirectRefused.
    assert_eq!(
        Client::connect(&redir_url, SecretString::new(tok), &trusted_a).err(),
        Some(RemoteError::RedirectRefused)
    );

    // 4. Wrong bearer token MUST fail with Unauthorized.
    assert_eq!(
        Client::connect(&https_url, SecretString::new("qa-verify-wrong-tok"), &trusted_a).err(),
        Some(RemoteError::Unauthorized)
    );

    // 5. Unreachable port MUST fail with Disconnected.
    let dead_listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let dead_port = dead_listener.local_addr().unwrap().port();
    drop(dead_listener);
    assert_eq!(
        Client::connect(
            &format!("https://127.0.0.1:{dead_port}"),
            SecretString::new(tok),
            &trusted_a
        )
        .err(),
        Some(RemoteError::Disconnected)
    );

    // 6. Valid HTTPS + pinned PEM (and DER!) cert + valid token succeeds.
    let client_pem = Client::connect(&https_url, SecretString::new(tok), &trusted_a)
        .expect("connect with pinned PEM cert");
    assert_eq!(client_pem.schema_mismatch(), None);
    let status = client_pem.status().expect("status");
    assert_eq!(status.schema_version, SCHEMA_VERSION);

    let client_der = Client::connect(
        &https_url,
        SecretString::new(tok),
        &Certificate(cert_a.cert_der.clone()),
    )
    .expect("connect with pinned DER cert");
    assert_eq!(client_der.schema_mismatch(), None);

    proxy_task.abort();
    redir_task.abort();
    host.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn remote_client_saves_balances_merges_concurrent_snapshots_conflicts_replays_schema_mismatch_and_backups()
{
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-remote-ops-book");
    let backup_dir = tmp.path().join("qa-verify-remote-ops-backups");
    fs::create_dir_all(&backup_dir).unwrap();
    let pass = "qa-verify-remote-ops-pass-1234";
    let tok = "qa-verify-remote-ops-tok-5678";
    let today = Date::from_ymd(2026, 4, 15);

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

    // Seed person + 2 accounts on the hosted book.
    let (acc1_id, acc1_v1, acc2_id, acc2_v1) = {
        let mut book = host.book().write().unwrap();
        let p = book
            .create_person(NewPerson {
                legal_name: "QA Verify Remote Owner".into(),
                preferred_name: "qa-verify-remote".into(),
                kind: "adult".into(),
                color: None,
                relationship: None,
            })
            .unwrap();
        let a1 = book
            .create_account(NewAccount {
                name: "QA Verify Remote Checking".into(),
                kind: "checking".into(),
                subtype: None,
                primary_owner_id: p.id,
                additional_owner_ids: vec![],
                currency: "USD".into(),
                bucket: None,
                credit_limit: None,
                annual_fee: None,
                due_day: None,
                statement_close_day: None,
                login_url: None,
                login_username: None,
                notes: None,
                secret_note: None,
                last4: Some("1001".into()),
                business: Some(false),
            })
            .unwrap();
        let a2 = book
            .create_account(NewAccount {
                name: "QA Verify Remote Savings".into(),
                kind: "savings".into(),
                subtype: None,
                primary_owner_id: p.id,
                additional_owner_ids: vec![],
                currency: "USD".into(),
                bucket: None,
                credit_limit: None,
                annual_fee: None,
                due_day: None,
                statement_close_day: None,
                login_url: None,
                login_username: None,
                notes: None,
                secret_note: None,
                last4: Some("2002".into()),
                business: Some(false),
            })
            .unwrap();
        (a1.id, a1.version, a2.id, a2.version)
    };

    let cert = generate_localhost_cert();
    let (proxy_addr, proxy_task) = spawn_tls_proxy(&cert, host.addr()).await;
    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());
    let trusted = Certificate(cert.cert_pem.clone());

    let client = Arc::new(
        Client::connect(&https_url, SecretString::new(tok), &trusted).expect("connect remote"),
    );

    // 1. Overlapping concurrent saves of TWO DIFFERENT accounts:
    //    Hold save 1 inside the transaction before commit; run save 2 to completion;
    //    release save 1 -> later snapshot MUST include BOTH ($1,000 + $2,500 = $3,500)!
    let (entered_tx, entered_rx) = mpsc::channel::<()>();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    {
        let book = host.book().read().unwrap();
        book.set_in_flight_write_hook(Some(Arc::new(move || {
            let _ = entered_tx.send(());
            let _ = release_rx
                .lock()
                .unwrap()
                .recv_timeout(Duration::from_secs(10));
        })));
    }

    let key1 = Uuid::new_v4();
    let client1 = Arc::clone(&client);
    let save1_handle = std::thread::spawn(move || {
        client1.save_balance(SaveBalance {
            account_id: acc1_id,
            expected_version: acc1_v1,
            idempotency_key: key1,
            edit: BalanceEdit::Set {
                amount: Some(100_000),
                as_of: today,
            },
        })
    });

    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("save1 entered transaction");

    // Save 2 of DIFFERENT account runs to completion while save 1 is held.
    let key2 = Uuid::new_v4();
    let res2 = client
        .save_balance(SaveBalance {
            account_id: acc2_id,
            expected_version: acc2_v1,
            idempotency_key: key2,
            edit: BalanceEdit::Set {
                amount: Some(250_000),
                as_of: today,
            },
        })
        .expect("save2 succeeds");
    assert!(matches!(res2, SaveOutcome::Applied(ref o) if o.amount == Some(250_000)));

    // Release save 1 and wait for it to finish.
    release_tx.send(()).unwrap();
    let res1 = save1_handle.join().unwrap().expect("save1 succeeds");
    let obs1 = match res1 {
        SaveOutcome::Applied(obs) => obs,
        other => panic!("expected Applied for save1, got {other:?}"),
    };
    assert_eq!(obs1.amount, Some(100_000));

    // Confirm today's snapshot on the host includes BOTH accounts ($3,500 = 350_000 minor units).
    let snaps: Vec<SnapshotDetail> = client
        .rpc("list_snapshots", serde_json::Value::Null)
        .expect("list_snapshots");
    let today_snap = snaps
        .iter()
        .find(|s| s.as_of == today)
        .expect("today snapshot exists");
    assert_eq!(today_snap.total_minor, 350_000);

    // 2. Retried idempotency key returns original Replay without appending a second observation!
    let replay1 = client
        .save_balance(SaveBalance {
            account_id: acc1_id,
            expected_version: acc1_v1,
            idempotency_key: key1,
            edit: BalanceEdit::Set {
                amount: Some(100_000),
                as_of: today,
            },
        })
        .expect("replay save1");
    assert_eq!(replay1, SaveOutcome::Replay(obs1.clone()));

    let rows_after_replay: serde_json::Value = client
        .rpc(
            "list_accounts",
            serde_json::to_value(RegisterFilter::default()).unwrap(),
        )
        .expect("list_accounts");
    let acc1_row = rows_after_replay["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"].as_i64() == Some(acc1_id))
        .unwrap();
    assert_eq!(acc1_row["version"].as_i64(), Some(obs1.version));

    // 3. Same-row stale version conflict returns SaveOutcome::Conflict { current_version }.
    let conflict = client
        .save_balance(SaveBalance {
            account_id: acc1_id,
            expected_version: acc1_v1, // stale!
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(999_000),
                as_of: today,
            },
        })
        .expect("conflict outcome");
    assert_eq!(
        conflict,
        SaveOutcome::Conflict {
            current_version: obs1.version
        }
    );

    // 4. Schema mismatch: older client STILL connects, reports UpgradeSide::Client, refuses edits!
    let older_client = Client::connect_with_schema_version(
        &https_url,
        SecretString::new(tok),
        &trusted,
        SCHEMA_VERSION - 1,
    )
    .expect("schema mismatch must still connect");
    assert_eq!(
        older_client.schema_mismatch(),
        Some(SchemaMismatchInfo {
            client_version: SCHEMA_VERSION - 1,
            book_version: SCHEMA_VERSION,
            upgrade_side: UpgradeSide::Client,
        })
    );
    assert_eq!(
        older_client.save_balance(SaveBalance {
            account_id: acc1_id,
            expected_version: obs1.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::ConfirmUnchanged,
        }),
        Err(RemoteError::SchemaMismatch {
            client_version: SCHEMA_VERSION - 1,
            book_version: SCHEMA_VERSION,
            upgrade_side: UpgradeSide::Client,
        })
    );
    assert_eq!(
        older_client.request_backup(),
        Err(RemoteError::SchemaMismatch {
            client_version: SCHEMA_VERSION - 1,
            book_version: SCHEMA_VERSION,
            upgrade_side: UpgradeSide::Client,
        })
    );

    // Newer client STILL connects, reports UpgradeSide::Server, refuses edits!
    let newer_client = Client::connect_with_schema_version(
        &https_url,
        SecretString::new(tok),
        &trusted,
        SCHEMA_VERSION + 1,
    )
    .expect("newer client must still connect");
    assert_eq!(
        newer_client.schema_mismatch(),
        Some(SchemaMismatchInfo {
            client_version: SCHEMA_VERSION + 1,
            book_version: SCHEMA_VERSION,
            upgrade_side: UpgradeSide::Server,
        })
    );
    assert_eq!(
        newer_client.save_balance(SaveBalance {
            account_id: acc1_id,
            expected_version: obs1.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::ConfirmUnchanged,
        }),
        Err(RemoteError::SchemaMismatch {
            client_version: SCHEMA_VERSION + 1,
            book_version: SCHEMA_VERSION,
            upgrade_side: UpgradeSide::Server,
        })
    );

    // 5. request_backup() takes NO path and creates an encrypted backup on the server!
    client.request_backup().expect("request_backup succeeds");
    let entries: Vec<_> = fs::read_dir(&backup_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .collect();
    assert_eq!(entries.len(), 1, "one backup created in server backup dir");
    let backup_path = entries[0].path();
    let reopened = Book::open(&backup_path, pass).expect("open hosted backup with host passphrase");
    assert_eq!(reopened.list_people().unwrap().len(), 1);
    drop(reopened);

    proxy_task.abort();
    host.shutdown().await;
}
