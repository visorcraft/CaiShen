use std::collections::VecDeque;
use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use caishen_core::{
    BalanceEdit, Book, Date, NewAccount, NewPerson, RegisterFilter, SaveBalance, SaveOutcome,
    SnapshotDetail, Uuid, SCHEMA_VERSION,
};
use caishen_host::{run_host_for_test, HostConfig, HostServerHandle};
use caishen_remote::{
    Certificate, Client, RemoteError, SchemaMismatchInfo, SecretString, TlsTrust, UpgradeSide,
    MAX_ERROR_RESPONSE_BYTES,
};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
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
    let key_der = certified.signing_key.serialize_der();
    GeneratedCert {
        cert_pem,
        cert_der,
        key_der,
    }
}

fn make_tls_acceptor(cert: &GeneratedCert) -> TlsAcceptor {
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
    TlsAcceptor::from(Arc::new(cfg))
}

enum TlsAction {
    Drop,
    Close,
    Truncate(Vec<u8>),
    Reply(Vec<u8>),
}

struct ScriptedTls {
    url: String,
    attempts: Arc<AtomicUsize>,
    bodies: Arc<Mutex<Vec<Vec<u8>>>>,
    task: tokio::task::JoinHandle<()>,
}

impl ScriptedTls {
    async fn start(cert: &GeneratedCert, actions: impl Into<VecDeque<TlsAction>>) -> Self {
        let mut actions = actions.into();
        let acceptor = make_tls_acceptor(cert);
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let url = format!("https://{}", listener.local_addr().unwrap());
        let attempts = Arc::new(AtomicUsize::new(0));
        let bodies = Arc::new(Mutex::new(Vec::new()));
        let accepted = attempts.clone();
        let request_bodies = bodies.clone();
        let task = tokio::spawn(async move {
            while let Ok((tcp, _)) = listener.accept().await {
                accepted.fetch_add(1, Ordering::SeqCst);
                let Ok(tls) = acceptor.accept(tcp).await else {
                    continue;
                };
                let mut stream = BufReader::new(tls);
                let mut line = String::new();
                let mut body_len = 0;
                loop {
                    line.clear();
                    if stream.read_line(&mut line).await.unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                    if let Some((name, value)) = line.split_once(':') {
                        if name.eq_ignore_ascii_case("content-length") {
                            body_len = value.trim().parse().unwrap();
                        }
                    }
                }
                let mut body = vec![0; body_len];
                stream.read_exact(&mut body).await.unwrap();
                request_bodies.lock().unwrap().push(body);

                let stream = stream.get_mut();
                match actions.pop_front().unwrap_or(TlsAction::Drop) {
                    TlsAction::Drop => {}
                    TlsAction::Close => {
                        let _ = stream.shutdown().await;
                    }
                    TlsAction::Truncate(bytes) => {
                        let _ = stream.write_all(&bytes).await;
                        let _ = stream.flush().await;
                    }
                    TlsAction::Reply(bytes) => {
                        let _ = stream.write_all(&bytes).await;
                        let _ = stream.shutdown().await;
                    }
                }
            }
        });
        Self {
            url,
            attempts,
            bodies,
            task,
        }
    }

    fn attempts(&self) -> usize {
        self.attempts.load(Ordering::SeqCst)
    }

    fn connect(&self, trusted: &Certificate) -> Client {
        Client::connect(&self.url, SecretString::new("qa-verify-token"), trusted).unwrap()
    }
}

impl Drop for ScriptedTls {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn http_response(status: &str, headers: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len(),
    )
    .into_bytes()
}

fn status_reply() -> TlsAction {
    let status = json!({
        "schema_version": SCHEMA_VERSION,
        "book_status": {
            "reporting_currency": "USD", "reporting_scale": 2, "time_zone": "UTC",
            "fresh_days": 7, "aging_days": 30, "idle_minutes": 5, "include_entities": false,
        },
        "about_info": caishen_core::about_info(),
    });
    TlsAction::Reply(http_response("200 OK", "", &status.to_string()))
}

fn generate_ca() -> rcgen::CertifiedIssuer<'static, rcgen::KeyPair> {
    let mut params = rcgen::CertificateParams::default();
    params.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
    let key = rcgen::KeyPair::generate().unwrap();
    rcgen::CertifiedIssuer::self_signed(params, key).expect("generate CA")
}

fn generate_signed_server_cert(
    san: &str,
    ca: &rcgen::CertifiedIssuer<'_, rcgen::KeyPair>,
) -> GeneratedCert {
    let key = rcgen::KeyPair::generate().unwrap();
    let leaf = rcgen::CertificateParams::new(vec![san.into()])
        .unwrap()
        .signed_by(&key, ca)
        .unwrap();
    GeneratedCert {
        cert_pem: leaf.pem().into_bytes(),
        cert_der: leaf.der().to_vec(),
        key_der: key.serialize_der(),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tls_bundles_and_explicit_webpki_trust() {
    let ca = generate_ca();
    let unrelated_ca = generate_ca();
    let cert = generate_signed_server_cert("127.0.0.1", &ca);
    let server = ScriptedTls::start(&cert, [status_reply(), status_reply(), status_reply()]).await;
    let trusted = Certificate::from_pem(&ca.pem());
    let wrong_pin = Certificate::from_pem(&unrelated_ca.pem());
    let bundle = Certificate::from_pem(&format!("{}{}", unrelated_ca.pem(), ca.pem()));
    let der = Certificate::from_der(ca.der().to_vec());
    let token = || SecretString::new("qa-verify-token");

    server.connect(&bundle);
    server.connect(&der);
    Client::connect_with_trust(
        &server.url,
        token(),
        TlsTrust::from_certificate(&trusted, true),
    )
    .unwrap();
    assert_eq!(server.attempts(), 3);

    let empty = Certificate::from_pem("");
    let whitespace = Certificate::from_pem(" \r\n\t");
    let malformed =
        Certificate::from_pem("-----BEGIN CERTIFICATE-----\n!\n-----END CERTIFICATE-----");
    let invalid_der = Certificate::from_der(vec![1, 2, 3]);
    assert!(empty.is_empty());
    assert!(!whitespace.is_empty());
    for bad_pin in [&empty, &whitespace, &malformed, &invalid_der] {
        assert_eq!(
            Client::connect(&server.url, token(), bad_pin).unwrap_err(),
            RemoteError::UntrustedCertificate
        );
    }
    for extra_roots in [Some(&malformed), Some(&empty), Some(&invalid_der)] {
        assert_eq!(
            Client::connect_with_trust(
                &server.url,
                token(),
                TlsTrust::PublicWebPki { extra_roots }
            )
            .unwrap_err(),
            RemoteError::UntrustedCertificate
        );
    }
    assert_eq!(
        server.attempts(),
        3,
        "invalid trust inputs fail before connecting"
    );

    assert_eq!(
        Client::connect(&server.url, token(), &wrong_pin).unwrap_err(),
        RemoteError::UntrustedCertificate
    );
    assert_eq!(server.attempts(), 4, "TLS certificate errors never retry");
    for trust in [
        TlsTrust::PublicWebPki { extra_roots: None },
        TlsTrust::from_certificate(&whitespace, true),
    ] {
        let before = server.attempts();
        assert_eq!(
            Client::connect_with_trust(&server.url, token(), trust).unwrap_err(),
            RemoteError::UntrustedCertificate
        );
        assert_eq!(server.attempts(), before + 1);
    }

    let wrong_name = generate_signed_server_cert("other.example.invalid", &ca);
    let wrong_name_server = ScriptedTls::start(&wrong_name, []).await;
    assert_eq!(
        Client::connect(&wrong_name_server.url, token(), &trusted).unwrap_err(),
        RemoteError::UntrustedCertificate
    );
    assert_eq!(wrong_name_server.attempts(), 1);

    for trust in [
        TlsTrust::Pinned(&trusted),
        TlsTrust::from_certificate(&trusted, true),
    ] {
        let redirect = ScriptedTls::start(
            &cert,
            [TlsAction::Reply(http_response(
                "302 Found",
                "Location: https://example.invalid/\r\n",
                "",
            ))],
        )
        .await;
        assert_eq!(
            Client::connect_with_trust(&redirect.url, token(), trust).unwrap_err(),
            RemoteError::RedirectRefused
        );
        assert_eq!(redirect.attempts(), 1);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn status_retries_each_kind_of_post_handshake_close_once() {
    let cert = generate_localhost_cert();
    let trusted = Certificate(cert.cert_pem.clone());
    let server = ScriptedTls::start(
        &cert,
        [
            TlsAction::Drop,
            status_reply(),
            TlsAction::Close,
            status_reply(),
        ],
    )
    .await;
    let client = server.connect(&trusted);
    assert_eq!(server.attempts(), 2, "initial status probe");
    assert_eq!(client.status().unwrap().schema_version, SCHEMA_VERSION);
    assert_eq!(server.attempts(), 4, "explicit status refresh");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ordinary_read_retries_with_same_body_and_stops_after_second_reset() {
    let cert = generate_localhost_cert();
    let trusted = Certificate(cert.cert_pem.clone());
    let truncated = TlsAction::Truncate(
        b"HTTP/1.1 200 OK\r\nContent-Length: 20\r\nConnection: close\r\n\r\n[".to_vec(),
    );
    let server = ScriptedTls::start(
        &cert,
        [
            status_reply(),
            TlsAction::Drop,
            TlsAction::Reply(http_response("200 OK", "", "[]")),
            truncated,
            TlsAction::Reply(http_response("200 OK", "", "[]")),
            TlsAction::Drop,
            TlsAction::Close,
        ],
    )
    .await;
    let client = server.connect(&trusted);
    let params = json!({"filter": {"query": "qa-verify-query"}});
    for (attempts, method) in [(3, "list_accounts"), (5, "footer")] {
        assert_eq!(
            client.rpc::<Value>(method, params.clone()).unwrap(),
            json!([])
        );
        assert_eq!(server.attempts(), attempts);
        let bodies = server.bodies.lock().unwrap();
        assert_eq!(bodies[attempts - 2], bodies[attempts - 1]);
        assert_eq!(
            serde_json::from_slice::<Value>(&bodies[attempts - 1]).unwrap(),
            params
        );
    }
    assert_eq!(
        client.rpc::<Value>("list_accounts", params).unwrap_err(),
        RemoteError::Disconnected
    );
    assert_eq!(
        server.attempts(),
        7,
        "the failed read made exactly two attempts"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn mutations_sensitive_reads_and_unknown_rpcs_never_retry_resets() {
    let cert = generate_localhost_cert();
    let server = ScriptedTls::start(&cert, [status_reply()]).await;
    let client = server.connect(&Certificate(cert.cert_pem));
    for method in [
        "save_balance",
        "save_balance_full",
        "create_person",
        "undo_edit",
        "undo_edit_full",
        "reveal_secret",
        "export_csv",
        "list_login_secrets",
        "read_attachment_bytes",
        "preview_import",
        "verify_backup",
        "qa_verify_unknown_rpc",
    ] {
        let before = server.attempts();
        assert_eq!(
            client.rpc::<Value>(method, json!({})).unwrap_err(),
            RemoteError::Disconnected
        );
        assert_eq!(server.attempts(), before + 1, "{method}");
    }

    let before = server.attempts();
    assert_eq!(
        client
            .save_balance(SaveBalance {
                account_id: 1,
                expected_version: 1,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(1),
                    as_of: Date::from_ymd(2026, 4, 10),
                },
            })
            .unwrap_err(),
        RemoteError::Disconnected
    );
    assert_eq!(server.attempts(), before + 1, "save_balance command");
    assert_eq!(
        client.request_backup().unwrap_err(),
        RemoteError::Disconnected
    );
    assert_eq!(server.attempts(), before + 2, "backup command");
    assert_eq!(
        client.request_compact().unwrap_err(),
        RemoteError::Disconnected
    );
    assert_eq!(server.attempts(), before + 3, "compact command");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ordinary_reads_never_retry_http_errors_or_oversized_success_bodies() {
    let cert = generate_localhost_cert();
    let server = ScriptedTls::start(
        &cert,
        [
            status_reply(),
            TlsAction::Reply(http_response("401 Unauthorized", "", "")),
            TlsAction::Reply(http_response("403 Forbidden", "", "")),
            TlsAction::Reply(http_response(
                "302 Found",
                "Location: https://example.invalid/\r\n",
                "",
            )),
            TlsAction::Reply(http_response("400 Bad Request", "", "")),
            TlsAction::Truncate(
                b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 42\r\n\r\n{".to_vec(),
            ),
            TlsAction::Truncate(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n",
                    caishen_remote::MAX_RESPONSE_BYTES + 1,
                )
                .into_bytes(),
            ),
        ],
    )
    .await;
    let client = server.connect(&Certificate(cert.cert_pem));
    for (index, expected) in [
        RemoteError::Unauthorized,
        RemoteError::Unauthorized,
        RemoteError::RedirectRefused,
        RemoteError::Transport("HTTP 400".into()),
        RemoteError::Disconnected,
        RemoteError::Transport(format!(
            "response body exceeds limit of {} bytes",
            caishen_remote::MAX_RESPONSE_BYTES,
        )),
    ]
    .into_iter()
    .enumerate()
    {
        assert_eq!(
            client.rpc::<Value>("list_accounts", json!({})).unwrap_err(),
            expected
        );
        assert_eq!(server.attempts(), index + 2);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn rate_limits_respect_header_precedence_body_caps_and_never_retry() {
    let cert = generate_localhost_cert();
    let oversized_header = format!("Retry-After: {}\r\n", "1".repeat(129));
    let oversized_body = "x".repeat(MAX_ERROR_RESPONSE_BYTES + 1);
    let cases = [
        ("Retry-After: 6\r\n", r#"{"retry_after_secs":30}"#, Some(6)),
        (
            "Retry-After: 60\r\n",
            r#"{"error":"rate_limited","message":"Too many requests"}"#,
            Some(60),
        ),
        ("", r#"{"retry_after_secs":30}"#, Some(30)),
        (
            "Retry-After: invalid\r\n",
            r#"{"retry_after":" 25 "}"#,
            Some(25),
        ),
        ("Retry-After: Wed, 21 Oct 2015 07:28:00 GMT\r\n", "{}", None),
        ("Retry-After: invalid\r\n", "{}", None),
        ("Retry-After: -1\r\n", "{}", None),
        (oversized_header.as_str(), "{}", None),
        ("", "invalid JSON", None),
        ("", oversized_body.as_str(), None),
        ("Retry-After: 60\r\n", oversized_body.as_str(), Some(60)),
    ];
    let actions: VecDeque<_> = std::iter::once(status_reply())
        .chain(cases.iter().map(|(headers, body, _)| {
            TlsAction::Reply(http_response("429 Too Many Requests", headers, body))
        }))
        // A broken error body still yields the HTTP 429 result.
        .chain([TlsAction::Truncate(
            b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 20\r\n\r\n{".to_vec(),
        )])
        .collect();
    let server = ScriptedTls::start(&cert, actions).await;
    let client = server.connect(&Certificate(cert.cert_pem));
    for (index, (_, _, retry_after_secs)) in cases.into_iter().enumerate() {
        assert_eq!(
            client.rpc::<Value>("list_accounts", json!({})).unwrap_err(),
            RemoteError::RateLimited { retry_after_secs },
        );
        assert_eq!(server.attempts(), index + 2);
    }
    assert_eq!(
        client.status().unwrap_err(),
        RemoteError::RateLimited {
            retry_after_secs: None
        }
    );
    assert_eq!(server.attempts(), cases.len() + 2);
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

/// Spawns a TLS server returning an oversized response body to verify M15 response caps.
async fn spawn_tls_oversized_server(
    cert: &GeneratedCert,
    status_line: &'static str,
    body_len: usize,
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
                let header = format!(
                    "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {body_len}\r\nConnection: close\r\n\r\n"
                );
                let _ = tls_stream.write_all(header.as_bytes()).await;
                let chunk = vec![b'X'; 32 * 1024];
                let mut sent = 0usize;
                while sent < body_len {
                    let take = (body_len - sent).min(chunk.len());
                    if tls_stream.write_all(&chunk[..take]).await.is_err() {
                        break;
                    }
                    sent += take;
                }
                let _ = tls_stream.shutdown().await;
            });
        }
    });

    (local_addr, task)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn remote_client_enforces_response_caps_server_undo_tax_defaults_and_money_overflow() {
    let cert = generate_localhost_cert();
    let trusted = Certificate(cert.cert_pem.clone());

    // M15: Oversized status (> 1 MiB) and oversized 500 error (> 64 KiB) are refused!
    let (big_ok_addr, big_ok_task) =
        spawn_tls_oversized_server(&cert, "200 OK", 2 * 1024 * 1024).await;
    let (big_err_addr, big_err_task) =
        spawn_tls_oversized_server(&cert, "500 Internal Server Error", 128 * 1024).await;
    let (big_unauth_addr, big_unauth_task) =
        spawn_tls_oversized_server(&cert, "401 Unauthorized", 2 * 1024 * 1024).await;

    let res_ok = Client::connect(
        &format!("https://127.0.0.1:{}", big_ok_addr.port()),
        SecretString::new("tok"),
        &trusted,
    );
    assert!(matches!(
        res_ok,
        Err(RemoteError::Transport(ref m)) if m.contains("exceeds limit")
    ));

    let res_err = Client::connect(
        &format!("https://127.0.0.1:{}", big_err_addr.port()),
        SecretString::new("tok"),
        &trusted,
    );
    assert!(matches!(
        res_err,
        Err(RemoteError::Transport(ref m)) if m.contains("exceeds limit")
    ));

    // 401 is rejected immediately without buffering body!
    let res_unauth = Client::connect(
        &format!("https://127.0.0.1:{}", big_unauth_addr.port()),
        SecretString::new("tok"),
        &trusted,
    );
    assert_eq!(res_unauth.err(), Some(RemoteError::Unauthorized));

    big_ok_task.abort();
    big_err_task.abort();
    big_unauth_task.abort();

    // H3 + L7 + L10 against a real host over TLS:
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("remote-h3-l7-l10");
    let pass = "qa-verify-remote-h3-pass-1234";
    let tok = "qa-verify-remote-h3-tok-5678";
    let today = Date::from_ymd(2026, 4, 25);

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
    let (proxy_addr, proxy_task) = spawn_tls_proxy(&cert, host.addr()).await;
    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());
    let client = Client::connect(&https_url, SecretString::new(tok), &trusted).expect("connect");

    // L10: parse_money_input overflow maps to `"money_overflow"` (matching desktop)!
    let overflow_err = caishen_remote::gateway::dispatch(
        &client,
        &caishen_core::Session::new(),
        "parse_money_input",
        serde_json::json!({
            "input": "999999999999999999999999999",
            "currency_code": "USD",
        }),
    )
    .unwrap_err();
    assert_eq!(overflow_err.code, "money_overflow");

    // L7: create_tax_year defaults seed_us_quarterly to true (matching desktop)!
    let ty = caishen_remote::gateway::dispatch(
        &client,
        &caishen_core::Session::new(),
        "create_tax_year",
        serde_json::json!({ "req": { "year": 2026 } }),
    )
    .expect("create_tax_year");
    assert_eq!(
        ty["installments"].as_array().map(Vec::len),
        Some(4),
        "hosted create_tax_year must default seed_us_quarterly to true"
    );

    // L7: out-of-range year rejected with invalid_constraint (no silent wrapping cast)!
    let bad_ty = caishen_remote::gateway::dispatch(
        &client,
        &caishen_core::Session::new(),
        "create_tax_year",
        serde_json::json!({ "req": { "year": i64::MAX } }),
    )
    .unwrap_err();
    assert_eq!(bad_ty.code, "invalid_constraint");

    // H3: Gateway save_balance records opaque server-issued undo token & undo_last undoes it cleanly!
    let person = caishen_remote::gateway::dispatch(
        &client,
        &caishen_core::Session::new(),
        "create_person",
        serde_json::json!({
            "req": { "legal_name": "Alice", "preferred_name": "Alice", "kind": "adult" }
        }),
    )
    .unwrap();
    let acc = caishen_remote::gateway::dispatch(
        &client,
        &caishen_core::Session::new(),
        "create_account",
        serde_json::json!({
            "req": { "name": "Checking", "kind": "checking", "primary_owner_id": person["id"] }
        }),
    )
    .unwrap();
    let saved = caishen_remote::gateway::dispatch(
        &client,
        &caishen_core::Session::new(),
        "save_balance",
        serde_json::json!({
            "req": {
                "account_id": acc["id"],
                "expected_version": acc["version"],
                "idempotency_key": Uuid::new_v4().to_string(),
                "edit": { "kind": "set", "amount_minor": "75000", "as_of": "2026-04-25" }
            }
        }),
    )
    .unwrap();
    assert_eq!(saved["outcome"].as_str(), Some("applied"));
    assert!(client.peek_undo_token().is_some());

    let undone = caishen_remote::gateway::dispatch(
        &client,
        &caishen_core::Session::new(),
        "undo_last",
        serde_json::Value::Null,
    )
    .unwrap();
    assert_eq!(undone["status"].as_str(), Some("undone"));
    assert!(undone["row"]["balance_minor"].is_null());
    assert!(client.peek_undo_token().is_none());

    proxy_task.abort();
    host.shutdown().await;
}


/// Spawns a TLS proxy that counts every plaintext `POST /rpc ` request forwarded to the host
/// so tests can assert exact RTT counts.
async fn spawn_counting_tls_proxy(
    cert: &GeneratedCert,
    upstream_addr: std::net::SocketAddr,
) -> (
    std::net::SocketAddr,
    Arc<std::sync::atomic::AtomicUsize>,
    tokio::task::JoinHandle<()>,
) {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let acceptor = make_tls_acceptor(cert);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let local_addr = listener.local_addr().unwrap();
    let rpc_count = Arc::new(AtomicUsize::new(0));
    let rpc_count_bg = Arc::clone(&rpc_count);

    let task = tokio::spawn(async move {
        loop {
            let Ok((tcp, _)) = listener.accept().await else {
                break;
            };
            let acceptor = acceptor.clone();
            let counter = Arc::clone(&rpc_count_bg);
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
                    let mut tail = Vec::new();
                    while let Ok(n) = tls_r.read(&mut buf).await {
                        if n == 0 {
                            break;
                        }
                        let mut window = Vec::with_capacity(tail.len() + n);
                        window.extend_from_slice(&tail);
                        window.extend_from_slice(&buf[..n]);
                        let needle = b"POST /api/v1/rpc/";
                        let hits = window
                            .windows(needle.len())
                            .filter(|w| *w == needle)
                            .count();
                        if hits > 0 {
                            counter.fetch_add(hits, Ordering::SeqCst);
                        }
                        let keep = (needle.len() - 1).min(window.len());
                        tail = window[window.len() - keep..].to_vec();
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

    (local_addr, rpc_count, task)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn remote_perf_currency_scale_cache_and_composite_1rtt_rpcs() {
    use std::sync::atomic::Ordering;
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("remote-perf-1rtt");
    let pass = "qa-verify-remote-1rtt-pass-1234";
    let tok = "qa-verify-remote-1rtt-tok-5678";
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
    let (proxy_addr, rpc_count, proxy_task) = spawn_counting_tls_proxy(&cert, host.addr()).await;
    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());
    let trusted = Certificate(cert.cert_pem.clone());

    let client = Client::connect(&https_url, SecretString::new(tok), &trusted).expect("connect");
    let session = caishen_core::Session::new();

    // Seed person + checking + credit card.
    let person = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "create_person",
        serde_json::json!({
            "req": { "legal_name": "Perf Owner", "preferred_name": "Perf", "kind": "adult" }
        }),
    )
    .unwrap();
    let acc = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "create_account",
        serde_json::json!({
            "req": { "name": "Perf Checking", "kind": "checking", "primary_owner_id": person["id"] }
        }),
    )
    .unwrap();
    let _card = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "create_account",
        serde_json::json!({
            "req": { "name": "Perf Card", "kind": "credit_card", "primary_owner_id": person["id"] }
        }),
    )
    .unwrap();

    // 1. Currency scale cache: 1st parse_money_input warms cache (1 RPC), 2nd does 0 RPCs,
    //    and upsert_currency invalidates cache so updated scale takes effect!
    rpc_count.store(0, Ordering::SeqCst);
    let m1 = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "parse_money_input",
        serde_json::json!({ "input": "12.34", "currency_code": "USD" }),
    )
    .unwrap();
    assert_eq!(m1.as_str(), Some("1234"));
    assert_eq!(rpc_count.load(Ordering::SeqCst), 1, "first lookup warms scale cache");

    rpc_count.store(0, Ordering::SeqCst);
    let m2 = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "parse_money_input",
        serde_json::json!({ "input": "56.78", "currency_code": "USD" }),
    )
    .unwrap();
    assert_eq!(m2.as_str(), Some("5678"));
    assert_eq!(
        rpc_count.load(Ordering::SeqCst),
        0,
        "cached currency_scale must require 0 HTTPS RTTs"
    );

    caishen_remote::gateway::dispatch(
        &client,
        &session,
        "upsert_currency",
        serde_json::json!({ "req": { "code": "XAU", "scale": 4 } }),
    )
    .unwrap();
    // upsert_currency invalidated the cache, so 1st XAU lookup refreshes (1 RPC) and sees scale=4.
    rpc_count.store(0, Ordering::SeqCst);
    let xau4 = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "parse_money_input",
        serde_json::json!({ "input": "1.2345", "currency_code": "XAU" }),
    )
    .unwrap();
    assert_eq!(xau4.as_str(), Some("12345"));
    assert_eq!(rpc_count.load(Ordering::SeqCst), 1, "post-upsert lookup refreshes invalidated scale cache");

    rpc_count.store(0, Ordering::SeqCst);
    let xau4_cached = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "parse_money_input",
        serde_json::json!({ "input": "2.5000", "currency_code": "XAU" }),
    )
    .unwrap();
    assert_eq!(xau4_cached.as_str(), Some("25000"));
    assert_eq!(rpc_count.load(Ordering::SeqCst), 0, "subsequent XAU lookup hits cache with 0 RTTs");

    // Another client adds JPY (scale 0) and BTC (scale 8) while `client`'s scale cache is warm:
    // unknown currency code must miss the warm cache and refresh instead of mis-scaling as 2!
    let client2 =
        Client::connect(&https_url, SecretString::new(tok), &trusted).expect("connect client2");
    caishen_remote::gateway::dispatch(
        &client2,
        &session,
        "upsert_currency",
        serde_json::json!({ "req": { "code": "JPY", "scale": 0 } }),
    )
    .unwrap();
    caishen_remote::gateway::dispatch(
        &client2,
        &session,
        "upsert_currency",
        serde_json::json!({ "req": { "code": "BTC", "scale": 8 } }),
    )
    .unwrap();

    rpc_count.store(0, Ordering::SeqCst);
    let jpy = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "parse_money_input",
        serde_json::json!({ "input": "1000", "currency_code": "JPY" }),
    )
    .unwrap();
    assert_eq!(jpy.as_str(), Some("1000"), "JPY must use scale 0, not stale fallback 2");
    assert_eq!(rpc_count.load(Ordering::SeqCst), 1, "missing currency refreshes scale cache once");

    rpc_count.store(0, Ordering::SeqCst);
    let btc = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "parse_money_input",
        serde_json::json!({ "input": "1.23456789", "currency_code": "BTC" }),
    )
    .unwrap();
    assert_eq!(btc.as_str(), Some("123456789"), "BTC must use scale 8 from refreshed cache");
    assert_eq!(rpc_count.load(Ordering::SeqCst), 0, "BTC now hits refreshed cache with 0 RTTs");

    // 2. Verify composite gateway commands each take EXACTLY 1 HTTPS RPC!
    for (cmd, args) in [
        ("list_accounts", serde_json::json!({})),
        ("needs_review", serde_json::Value::Null),
        ("list_investments", serde_json::json!({})),
        ("list_retirement_and_education", serde_json::json!({})),
        ("list_loans", serde_json::json!({})),
        ("list_properties", serde_json::json!({})),
        ("net_worth_overview", serde_json::json!({})),
        ("list_cards", serde_json::json!({})),
        ("list_cash_accounts", serde_json::json!({})),
    ] {
        rpc_count.store(0, Ordering::SeqCst);
        let _ = caishen_remote::gateway::dispatch(&client, &session, cmd, args)
            .unwrap_or_else(|e| panic!("{cmd} failed: {e:?}"));
        assert_eq!(
            rpc_count.load(Ordering::SeqCst),
            1,
            "{cmd} must complete in exactly 1 RPC RTT"
        );
    }

    // save_balance + undo_last each take 1 RPC RTT!
    rpc_count.store(0, Ordering::SeqCst);
    let saved = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "save_balance",
        serde_json::json!({
            "req": {
                "account_id": acc["id"],
                "expected_version": acc["version"],
                "idempotency_key": Uuid::new_v4().to_string(),
                "edit": { "kind": "set", "amount_minor": "250000", "as_of": "2026-05-01" }
            }
        }),
    )
    .unwrap();
    assert_eq!(rpc_count.load(Ordering::SeqCst), 1, "save_balance must take 1 RPC RTT");
    assert_eq!(saved["outcome"].as_str(), Some("applied"));
    assert_eq!(saved["snapshot"]["total_minor"].as_str(), Some("250000"));

    rpc_count.store(0, Ordering::SeqCst);
    let undone = caishen_remote::gateway::dispatch(
        &client,
        &session,
        "undo_last",
        serde_json::Value::Null,
    )
    .unwrap();
    assert_eq!(rpc_count.load(Ordering::SeqCst), 1, "undo_last must take 1 RPC RTT");
    assert_eq!(undone["status"].as_str(), Some("undone"));

    // 3. Schema-mismatch client permits ALL read-only composite RPCs and refuses mutating composite RPCs!
    let older = Client::connect_with_schema_version(
        &https_url,
        SecretString::new(tok),
        &trusted,
        SCHEMA_VERSION - 1,
    )
    .unwrap();
    for (cmd, args) in [
        ("list_accounts", serde_json::json!({})),
        ("needs_review", serde_json::Value::Null),
        ("list_investments", serde_json::json!({})),
        ("list_retirement_and_education", serde_json::json!({})),
        ("list_loans", serde_json::json!({})),
        ("list_properties", serde_json::json!({})),
        ("net_worth_overview", serde_json::json!({})),
        ("list_cards", serde_json::json!({})),
        ("list_cash_accounts", serde_json::json!({})),
    ] {
        caishen_remote::gateway::dispatch(&older, &session, cmd, args)
            .unwrap_or_else(|e| panic!("read-only {cmd} failed under schema mismatch: {e:?}"));
    }
    let write_err = caishen_remote::gateway::dispatch(
        &older,
        &session,
        "save_balance",
        serde_json::json!({
            "req": {
                "account_id": acc["id"],
                "expected_version": acc["version"],
                "idempotency_key": Uuid::new_v4().to_string(),
                "edit": { "kind": "confirm_unchanged" }
            }
        }),
    )
    .unwrap_err();
    assert_eq!(write_err.code, "schema_mismatch");

    proxy_task.abort();
    host.shutdown().await;
}
