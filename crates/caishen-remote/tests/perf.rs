use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use caishen_core::{
    book_schema, BalanceEdit, Book, Date, NewAccount, NewAttachment, NewBudgetLine, NewPerson,
    RegisterFilter, SaveBalance, SaveOutcome, Session, Uuid,
};
use caishen_host::{run_host_for_test, HostConfig, HostServerHandle};
use caishen_remote::gateway;
use caishen_remote::{Certificate, Client, SecretString};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use serde_json::{Map, Value};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::TlsAcceptor;

const PASS: &str = "qa-verify-remote-perf-pass-1234";
const TOK: &str = "qa-verify-remote-perf-tok-5678";

fn ref_today() -> Date {
    Date::from_ymd(2026, 4, 25)
}

fn ref_date_seq(offset: usize) -> Date {
    let total_months = offset / 28;
    let day = (offset % 28) as u8 + 1;
    let year = 2024 + (total_months / 12) as i32;
    let month = (total_months % 12) as u8 + 1;
    Date::from_ymd(year, month, day)
}

const REF_PEOPLE: usize = 15;
const REF_ACCOUNTS: usize = 200;
const REF_OBS_PER_ACCOUNT: usize = 500; // 100,000 balance observations
const REF_SNAPSHOTS: usize = 500;
const REF_BUDGET_LINES: usize = 80;
const REF_ATTACHMENT_COUNT: usize = 50;
const REF_ATTACHMENT_BYTES: usize = 4 * 1024 * 1024; // 200 MiB (>= 200 MB)

fn build_reference_book(dir: &Path) -> (i64, i64) {
    let mut book = Book::create(dir, &book_schema(), PASS, PASS, true, "UTC").unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(ref_today()));

    let mut person_ids = Vec::with_capacity(REF_PEOPLE);
    for i in 1..=REF_PEOPLE {
        let p = book
            .create_person(NewPerson {
                legal_name: format!("QA Verify Remote Person {i:02}"),
                preferred_name: format!("qa-verify-rp{i:02}"),
                kind: if i <= 10 {
                    "adult".to_string()
                } else if i <= 13 {
                    "minor".to_string()
                } else {
                    "entity".to_string()
                },
                color: Some("#2D7FF9".to_string()),
                relationship: None,
            })
            .unwrap();
        person_ids.push(p.id);
    }

    let kinds = [
        "checking",
        "savings",
        "credit_card",
        "brokerage",
        "retirement",
        "loan",
    ];
    let mut account_ids = Vec::with_capacity(REF_ACCOUNTS);
    for i in 1..=REF_ACCOUNTS {
        let kind = kinds[(i - 1) % kinds.len()];
        let owner_id = person_ids[(i - 1) % person_ids.len()];
        let acc = book
            .create_account(NewAccount {
                name: format!("qa-verify-racct-{i:03}"),
                kind: kind.to_string(),
                subtype: None,
                primary_owner_id: owner_id,
                additional_owner_ids: vec![],
                currency: "USD".to_string(),
                bucket: None,
                credit_limit: if kind == "credit_card" {
                    Some(1_000_000)
                } else {
                    None
                },
                annual_fee: None,
                due_day: None,
                statement_close_day: None,
                login_url: None,
                login_username: None,
                notes: None,
                secret_note: None,
                last4: Some(format!("{:04}", 2000 + i)),
                business: Some(i > 180),
            })
            .unwrap();
        account_ids.push(acc.id);
    }

    let mut batch: Vec<Map<String, Value>> = Vec::with_capacity(REF_ACCOUNTS * REF_OBS_PER_ACCOUNT);
    let mut rec_ts: i64 = 1_700_000_000_000_000;
    let mut next_obs_id: i64 = 1_000_000;
    for (acc_idx, &acc_id) in account_ids.iter().enumerate() {
        for obs_idx in 0..REF_OBS_PER_ACCOUNT {
            rec_ts += 1;
            next_obs_id += 1;
            let as_of = ref_date_seq(obs_idx);
            let amount = ((acc_idx as i64 + 1) * 100_000) + ((obs_idx as i64) * 1_000);
            let mut row = Map::new();
            row.insert("id".to_string(), Value::from(next_obs_id));
            row.insert("account_id".to_string(), Value::from(acc_id));
            row.insert("amount".to_string(), Value::from(amount));
            row.insert("as_of".to_string(), Value::from(as_of.to_string()));
            row.insert("recorded_at".to_string(), Value::from(rec_ts));
            row.insert("source".to_string(), Value::from("manual"));
            row.insert("correction_of".to_string(), Value::Null);
            batch.push(row);
        }
    }
    book.run_txn(|tx| {
        tx.insert_many("balance_observation", batch)?;
        Ok(())
    })
    .unwrap();

    book.run_txn(|tx| {
        let mut snap_rows = Vec::with_capacity(REF_SNAPSHOTS);
        for i in 0..REF_SNAPSHOTS {
            let mut s = Map::new();
            s.insert("id".to_string(), Value::from(1_000_001i64 + i as i64));
            s.insert("as_of".to_string(), Value::from(ref_date_seq(i).to_string()));
            s.insert("origin".to_string(), Value::from("imported"));
            s.insert("revised".to_string(), Value::from(false));
            s.insert("include_entities".to_string(), Value::from(true));
            s.insert("unallocated".to_string(), Value::from(0i64));
            snap_rows.push(s);
        }
        let inserted = tx.insert_many("snapshot", snap_rows)?;
        let mut bucket_rows = Vec::with_capacity(inserted.len());
        for (i, srow) in inserted.iter().enumerate() {
            let sid = srow.values.get("id").and_then(Value::as_i64).unwrap();
            let mut b = Map::new();
            b.insert("id".to_string(), Value::from(1_000_001i64 + i as i64));
            b.insert("snapshot_id".to_string(), Value::from(sid));
            b.insert("bucket".to_string(), Value::from("cash"));
            b.insert("amount".to_string(), Value::from(20_000_000i64 + (i as i64) * 10_000));
            bucket_rows.push(b);
        }
        tx.insert_many("snapshot_bucket", bucket_rows)?;
        Ok(())
    })
    .unwrap();

    for i in 1..=REF_BUDGET_LINES {
        book.create_budget_line(NewBudgetLine {
            name: format!("qa-verify-rbill-{i:02}"),
            amount: 10_000 * (i as i64),
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(account_ids[0]),
            autopay: true,
            url: None,
            category: "bills".to_string(),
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
    }

    let mut payload = vec![0u8; REF_ATTACHMENT_BYTES];
    for (idx, b) in payload.iter_mut().enumerate() {
        *b = ((idx * 17 + 3) & 0xFF) as u8;
    }
    for i in 1..=REF_ATTACHMENT_COUNT {
        payload[0] = i as u8;
        book.add_attachment(NewAttachment {
            record_table: "account".to_string(),
            record_id: account_ids[(i - 1) % account_ids.len()],
            filename: format!("qa-verify-rattach-{i:02}.bin"),
            mime_type: "application/octet-stream".to_string(),
            bytes: payload.clone(),
            notes: None,
        })
        .unwrap();
    }
    book.checkpoint_for_backup().unwrap();
    let target_acc_id = account_ids[0];
    let target_version = book
        .list_accounts(RegisterFilter::default())
        .unwrap()
        .into_iter()
        .find(|a| a.id == target_acc_id)
        .unwrap()
        .version;
    book.close().unwrap();
    (target_acc_id, target_version)
}

async fn spawn_tls_proxy(
    cert_der: Vec<u8>,
    key_der: Vec<u8>,
    upstream_addr: std::net::SocketAddr,
) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let cfg = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("TLS protocol versions")
    .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(cert_der)],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key_der)),
        )
        .expect("tls config");
    let acceptor = TlsAcceptor::from(Arc::new(cfg));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let addr = listener.local_addr().unwrap();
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
    (addr, task)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn hosted_remote_performance_bar_over_tls_reference_book() {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-remote-perf-book");
    std::fs::create_dir_all(&book_dir).unwrap();

    let (target_acc_id, mut target_version) = build_reference_book(&book_dir);

    let cfg = HostConfig {
        book_dir,
        backup_dir: None,
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let today = ref_today();
    let host: HostServerHandle = run_host_for_test(cfg, PASS, TOK, Some(today))
        .await
        .expect("start host on reference book");
    {
        let book = host.book().read().unwrap();
        book.reset_attachment_blob_read_count();
    }

    let certified = rcgen::generate_simple_self_signed(vec![
        "localhost".to_string(),
        "127.0.0.1".to_string(),
    ])
    .unwrap();
    let cert_pem = certified.cert.pem();
    let (proxy_addr, proxy_task) = spawn_tls_proxy(
        certified.cert.der().to_vec(),
        certified.signing_key.serialize_der(),
        host.addr(),
    )
    .await;
    let https_url = format!("https://127.0.0.1:{}", proxy_addr.port());
    let trusted = Certificate::from_pem(&cert_pem);

    // 1. First register interactive within 1 second of healthy response (< 1,000 ms, 0 blob reads).
    let client = Client::connect(&https_url, SecretString::new(TOK), &trusted).expect("connect");
    let session = Session::new();

    let t_first = Instant::now();
    let _status = client.status().unwrap();
    let review = gateway::dispatch(&client, &session, "needs_review", Value::Null).unwrap();
    let accounts = gateway::dispatch(&client, &session, "list_accounts", Value::Null).unwrap();
    let first_register_ms = t_first.elapsed().as_millis();
    let blob_reads_first = host.book().read().unwrap().attachment_blob_read_count();

    assert!(!review["rows"].as_array().unwrap().is_empty());
    assert_eq!(accounts["rows"].as_array().unwrap().len(), REF_ACCOUNTS);
    assert_eq!(
        blob_reads_first, 0,
        "remote register fetch must not read/download attachment bytes"
    );
    println!(
        "[perf:hosted] first register interactive over TLS: {first_register_ms} ms (target < 1000 ms), blob_reads={blob_reads_first}"
    );

    // 2. Balance edit round trip over TLS (< 300 ms, 0 blob reads).
    let mut rtt_ms = Vec::with_capacity(5);
    for step in 0..5 {
        let t_edit = Instant::now();
        let outcome = client
            .save_balance(SaveBalance {
                account_id: target_acc_id,
                expected_version: target_version,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(750_000 + step * 10_000),
                    as_of: today,
                },
            })
            .unwrap();
        let obs = match outcome {
            SaveOutcome::Applied(o) => o,
            other => panic!("expected Applied, got {other:?}"),
        };
        target_version = obs.version;
        rtt_ms.push(t_edit.elapsed().as_millis());
    }
    let blob_reads_edit = host.book().read().unwrap().attachment_blob_read_count();
    let max_rtt_ms = *rtt_ms.iter().max().unwrap();
    let mut sorted = rtt_ms.clone();
    sorted.sort_unstable();
    let median_rtt_ms = sorted[sorted.len() / 2];
    println!(
        "[perf:hosted] balance edit TLS round trip: all={rtt_ms:?} ms, median={median_rtt_ms} ms, max={max_rtt_ms} ms (target < 300 ms), blob_reads={blob_reads_edit}"
    );
    assert_eq!(blob_reads_edit, 0);

    proxy_task.abort();
    host.shutdown().await;

    // 3. 2,000-row register over TLS without downloading attachment bytes.
    let reg2k_dir = tmp.path().join("qa-verify-remote-perf-2k");
    std::fs::create_dir_all(&reg2k_dir).unwrap();
    {
        let mut book2k = Book::create(&reg2k_dir, &book_schema(), PASS, PASS, true, "UTC").unwrap();
        book2k.migrate().unwrap();
        book2k.set_today_override(Some(today));
        let owner = book2k
            .create_person(NewPerson {
                legal_name: "QA Verify Remote 2K".into(),
                preferred_name: "qa-verify-r2k".into(),
                kind: "adult".into(),
                color: None,
                relationship: None,
            })
            .unwrap();
        let acc_ids: Vec<i64> = book2k
            .run_txn(|tx| {
                let mut rows = Vec::with_capacity(2_000);
                for i in 1..=2_000 {
                    let mut a = Map::new();
                    a.insert("id".into(), Value::from(1_000_000i64 + i as i64));
                    a.insert("name".into(), Value::from(format!("qa-verify-r2k-{i:04}")));
                    a.insert("kind".into(), Value::from("checking"));
                    a.insert("currency".into(), Value::from("USD"));
                    a.insert("bucket".into(), Value::from("cash"));
                    a.insert("business".into(), Value::from(false));
                    a.insert("counts_toward_net_worth".into(), Value::from(true));
                    a.insert("version".into(), Value::from(1i64));
                    rows.push(a);
                }
                let inserted = tx.insert_many("account", rows)?;
                Ok(inserted
                    .iter()
                    .map(|r| r.values.get("id").and_then(Value::as_i64).unwrap())
                    .collect())
            })
            .unwrap();
        book2k
            .run_txn(|tx| {
                let mut owners = Vec::with_capacity(acc_ids.len());
                let mut obs = Vec::with_capacity(acc_ids.len());
                for (idx, &aid) in acc_ids.iter().enumerate() {
                    let mut ao = Map::new();
                    ao.insert("id".into(), Value::from(1_000_001i64 + idx as i64));
                    ao.insert("account_id".into(), Value::from(aid));
                    ao.insert("person_id".into(), Value::from(owner.id));
                    ao.insert("position".into(), Value::from(0i64));
                    ao.insert("share_weight".into(), Value::from(1i64));
                    owners.push(ao);

                    let mut ob = Map::new();
                    ob.insert("id".into(), Value::from(1_000_001i64 + idx as i64));
                    ob.insert("account_id".into(), Value::from(aid));
                    ob.insert("amount".into(), Value::from(100_000i64 + idx as i64 * 100));
                    ob.insert("as_of".into(), Value::from(today.to_string()));
                    ob.insert("recorded_at".into(), Value::from(1_700_000_000i64 + idx as i64));
                    ob.insert("source".into(), Value::from("manual"));
                    obs.push(ob);
                }
                tx.insert_many("account_owner", owners)?;
                tx.insert_many("balance_observation", obs)?;
                Ok(())
            })
            .unwrap();
        book2k
            .add_attachment(NewAttachment {
                record_table: "account".into(),
                record_id: 1_000_001,
                filename: "qa-verify-r2k-attach.bin".into(),
                mime_type: "application/octet-stream".into(),
                bytes: vec![99u8; 4 * 1024 * 1024],
                notes: None,
            })
            .unwrap();
        book2k.close().unwrap();
    }
    let host2k = run_host_for_test(
        HostConfig {
            book_dir: reg2k_dir,
            backup_dir: None,
            bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
            time_zone: "UTC".to_string(),
            fail_migrate_for_test: false,
        },
        PASS,
        TOK,
        Some(today),
    )
    .await
    .expect("start host on 2k book");
    host2k.book().read().unwrap().reset_attachment_blob_read_count();
    let (proxy2k_addr, proxy2k_task) = spawn_tls_proxy(
        certified.cert.der().to_vec(),
        certified.signing_key.serialize_der(),
        host2k.addr(),
    )
    .await;
    let client2k = Client::connect(
        &format!("https://127.0.0.1:{}", proxy2k_addr.port()),
        SecretString::new(TOK),
        &trusted,
    )
    .expect("connect 2k");
    let t_2k = Instant::now();
    let resp_2k = gateway::dispatch(&client2k, &session, "list_accounts", Value::Null).unwrap();
    let ms_2k = t_2k.elapsed().as_millis();
    let blob_reads_2k = host2k.book().read().unwrap().attachment_blob_read_count();
    assert_eq!(resp_2k["rows"].as_array().unwrap().len(), 2_000);
    assert_eq!(blob_reads_2k, 0);
    println!(
        "[perf:hosted] 2,000-row register over TLS: {ms_2k} ms, blob_reads={blob_reads_2k}"
    );
    proxy2k_task.abort();
    host2k.shutdown().await;

    assert!(
        first_register_ms < 1_000,
        "SPEC FAIL: hosted first register took {first_register_ms} ms (limit < 1000 ms)"
    );
    assert!(
        max_rtt_ms < 300,
        "SPEC FAIL: hosted balance edit round trip max took {max_rtt_ms} ms (limit < 300 ms; all={rtt_ms:?})"
    );
    assert!(
        ms_2k < 1_000,
        "SPEC FAIL: hosted 2,000-row register took {ms_2k} ms (limit < 1000 ms)"
    );
}
