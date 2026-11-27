use std::fs;
use std::net::{IpAddr, Ipv4Addr, TcpListener};
use std::path::Path;
use std::process::Command;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use caishen_core::{
    BalanceEdit, Book, Date, NewAccount, NewCustomColumnDef, NewPerson, RegisterFilter,
    SaveBalance, SaveOutcome, Uuid, SCHEMA_VERSION,
};
use caishen_host::{
    run_host_for_test, HostConfig, HostServerHandle, LoadedSecrets, SecretSource,
};

fn caishen_bin() -> &'static str {
    env!("CARGO_BIN_EXE_caishen")
}

fn free_loopback_port() -> u16 {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    listener.local_addr().unwrap().port()
}

fn has_no_catalog(dir: &Path) -> bool {
    if !dir.exists() {
        return true;
    }
    !dir.join("_meta").exists() && !dir.join("kit_schema.json").exists()
}

fn collect_all_files(root: &Path, out: &mut Vec<std::path::PathBuf>) {
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                collect_all_files(&p, out);
            } else if p.is_file() {
                out.push(p);
            }
        }
    }
}

#[test]
fn startup_fails_closed_for_all_eight_missing_or_empty_secret_cases_and_cli_secret_flags() {
    let tmp = tempfile::tempdir().unwrap();
    let valid_pass_file = tmp.path().join("pass.txt");
    let valid_tok_file = tmp.path().join("tok.txt");
    let empty_pass_file = tmp.path().join("empty_pass.txt");
    let empty_tok_file = tmp.path().join("empty_tok.txt");
    let missing_file = tmp.path().join("does_not_exist.txt");

    fs::write(&valid_pass_file, "qa-verify-passphrase-1234\n").unwrap();
    fs::write(&valid_tok_file, "qa-verify-bearer-token-5678\n").unwrap();
    fs::write(&empty_pass_file, "   \n").unwrap();
    fs::write(&empty_tok_file, "\n").unwrap();

    // 4 file cases + 4 env cases from PLAN.md Task 11 Step 1.
    let cases: Vec<(&str, Vec<(&str, String)>)> = vec![
        (
            "file: pass present, token missing",
            vec![
                (
                    "CAISHEN_PASSPHRASE_FILE",
                    valid_pass_file.to_string_lossy().to_string(),
                ),
                (
                    "CAISHEN_TOKEN_FILE",
                    missing_file.to_string_lossy().to_string(),
                ),
            ],
        ),
        (
            "file: pass missing, token present",
            vec![
                (
                    "CAISHEN_PASSPHRASE_FILE",
                    missing_file.to_string_lossy().to_string(),
                ),
                (
                    "CAISHEN_TOKEN_FILE",
                    valid_tok_file.to_string_lossy().to_string(),
                ),
            ],
        ),
        (
            "file: pass empty, token present",
            vec![
                (
                    "CAISHEN_PASSPHRASE_FILE",
                    empty_pass_file.to_string_lossy().to_string(),
                ),
                (
                    "CAISHEN_TOKEN_FILE",
                    valid_tok_file.to_string_lossy().to_string(),
                ),
            ],
        ),
        (
            "file: pass present, token empty",
            vec![
                (
                    "CAISHEN_PASSPHRASE_FILE",
                    valid_pass_file.to_string_lossy().to_string(),
                ),
                (
                    "CAISHEN_TOKEN_FILE",
                    empty_tok_file.to_string_lossy().to_string(),
                ),
            ],
        ),
        (
            "env: pass present, token missing",
            vec![("CAISHEN_PASSPHRASE", "qa-verify-passphrase-1234".into())],
        ),
        (
            "env: pass missing, token present",
            vec![("CAISHEN_TOKEN", "qa-verify-bearer-token-5678".into())],
        ),
        (
            "env: pass empty, token present",
            vec![
                ("CAISHEN_PASSPHRASE", "".into()),
                ("CAISHEN_TOKEN", "qa-verify-bearer-token-5678".into()),
            ],
        ),
        (
            "env: pass present, token empty",
            vec![
                ("CAISHEN_PASSPHRASE", "qa-verify-passphrase-1234".into()),
                ("CAISHEN_TOKEN", "   ".into()),
            ],
        ),
    ];

    for (idx, (label, envs)) in cases.into_iter().enumerate() {
        let book_dir = tmp.path().join(format!("qa-verify-book-case-{idx}"));
        let port = free_loopback_port();
        let mut cmd = Command::new(caishen_bin());
        cmd.args([
            "host",
            "--book-dir",
            book_dir.to_str().unwrap(),
            "--bind",
            &format!("127.0.0.1:{port}"),
        ])
        .env_remove("CAISHEN_PASSPHRASE")
        .env_remove("CAISHEN_TOKEN")
        .env_remove("CAISHEN_PASSPHRASE_FILE")
        .env_remove("CAISHEN_TOKEN_FILE");
        for (k, v) in envs {
            cmd.env(k, v);
        }
        let status = cmd.status().expect("spawn caishen host");
        assert!(
            !status.success(),
            "case '{label}' must exit nonzero before open/create"
        );
        assert!(
            has_no_catalog(&book_dir),
            "case '{label}' must leave directory absent or without catalog"
        );
    }

    // Passing --passphrase or --token CLI flags MUST be rejected nonzero!
    for forbidden_flag in ["--passphrase", "--token"] {
        let book_dir = tmp.path().join(format!("qa-verify-flag-{forbidden_flag}"));
        let status = Command::new(caishen_bin())
            .args([
                "host",
                "--book-dir",
                book_dir.to_str().unwrap(),
                forbidden_flag,
                "qa-verify-secret-1234",
            ])
            .status()
            .unwrap();
        assert!(
            !status.success(),
            "forbidden CLI flag {forbidden_flag} must be rejected"
        );
        assert!(has_no_catalog(&book_dir));
    }

    // Binding to a non-loopback address (0.0.0.0) MUST be refused!
    let book_dir = tmp.path().join("qa-verify-nonloopback");
    let status = Command::new(caishen_bin())
        .args([
            "host",
            "--book-dir",
            book_dir.to_str().unwrap(),
            "--bind",
            "0.0.0.0:8080",
        ])
        .env("CAISHEN_PASSPHRASE", "qa-verify-passphrase-1234")
        .env("CAISHEN_TOKEN", "qa-verify-bearer-token-5678")
        .status()
        .unwrap();
    assert!(!status.success(), "non-loopback bind must be rejected");
    assert!(has_no_catalog(&book_dir));
}

struct ChildGuard(Option<std::process::Child>);

impl ChildGuard {
    fn new(child: std::process::Child) -> Self {
        Self(Some(child))
    }

    fn id(&self) -> u32 {
        self.0.as_ref().expect("child active").id()
    }

    fn try_wait(&mut self) -> std::io::Result<Option<std::process::ExitStatus>> {
        self.0.as_mut().expect("child active").try_wait()
    }

    fn stop(&mut self) {
        if let Some(mut c) = self.0.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        self.stop();
    }
}

fn wait_until_healthy(
    rt: &tokio::runtime::Runtime,
    client: &reqwest::Client,
    port: u16,
    child: &mut ChildGuard,
    label: &str,
) {
    for _ in 0..300 {
        if let Some(status) = child.try_wait().expect("try_wait") {
            panic!("caishen host ({label}) exited early with {status}");
        }
        if let Ok(resp) =
            rt.block_on(client.get(format!("http://127.0.0.1:{port}/api/v1/health")).send())
        {
            if resp.status().is_success() {
                return;
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("caishen host ({label}) did not become healthy on 127.0.0.1:{port} within 30s");
}

#[test]
fn valid_file_and_env_secrets_bind_loopback_clear_env_keep_cmdline_clean_and_fail_on_bad_migration()
{
    let tmp = tempfile::tempdir().unwrap();
    let pass = "qa-verify-host-pass-9876";
    let tok = "qa-verify-host-token-5432";

    // Case 1: valid FILE secrets -> starts, binds 127.0.0.1 only, /proc/<pid>/cmdline clean.
    let pass_file = tmp.path().join("pass_ok");
    let tok_file = tmp.path().join("tok_ok");
    fs::write(&pass_file, format!("{pass}\n")).unwrap();
    fs::write(&tok_file, format!("{tok}\n")).unwrap();

    let book_dir_file = tmp.path().join("qa-verify-file-book");
    let port1 = free_loopback_port();
    let mut child1 = ChildGuard::new(
        Command::new(caishen_bin())
            .args([
                "host",
                "--book-dir",
                book_dir_file.to_str().unwrap(),
                "--bind",
                &format!("127.0.0.1:{port1}"),
            ])
            .env_remove("CAISHEN_PASSPHRASE")
            .env_remove("CAISHEN_TOKEN")
            .env("CAISHEN_PASSPHRASE_FILE", &pass_file)
            .env("CAISHEN_TOKEN_FILE", &tok_file)
            .spawn()
            .expect("spawn caishen host (file)"),
    );

    // Wait for health endpoint on 127.0.0.1.
    let rt = tokio::runtime::Runtime::new().unwrap();
    let client = reqwest::Client::new();
    wait_until_healthy(&rt, &client, port1, &mut child1, "file secrets");

    // Verify /proc/<pid>/cmdline contains neither secret.
    if let Ok(cmdline) = fs::read(format!("/proc/{}/cmdline", child1.id())) {
        let cmdline_str = String::from_utf8_lossy(&cmdline);
        assert!(!cmdline_str.contains(pass), "passphrase leaked in cmdline");
        assert!(!cmdline_str.contains(tok), "token leaked in cmdline");
    }

    // Verify auth check + status endpoint.
    let unauth = rt
        .block_on(client.get(format!("http://127.0.0.1:{port1}/api/v1/status")).send())
        .unwrap();
    assert_eq!(unauth.status().as_u16(), 401);
    let authed = rt
        .block_on(
            client
                .get(format!("http://127.0.0.1:{port1}/api/v1/status"))
                .header("Authorization", format!("Bearer {tok}"))
                .send(),
        )
        .unwrap();
    assert_eq!(authed.status().as_u16(), 200);
    let body: serde_json::Value = rt.block_on(authed.json()).unwrap();
    assert_eq!(body["schema_version"].as_i64(), Some(SCHEMA_VERSION));

    child1.stop();

    // Case 2: valid ENV secrets -> process clears both env vars cleanly!
    let loaded = LoadedSecrets::load_from_source(SecretSource::ProcessEnvWithVars(
        Some(pass.to_string()),
        Some(tok.to_string()),
    ))
    .expect("load env secrets");
    assert!(!loaded.token_bytes().is_empty());

    let book_dir_env = tmp.path().join("qa-verify-env-book");
    let port2 = free_loopback_port();
    let mut child2 = ChildGuard::new(
        Command::new(caishen_bin())
            .args([
                "host",
                "--book-dir",
                book_dir_env.to_str().unwrap(),
                "--bind",
                &format!("127.0.0.1:{port2}"),
            ])
            .env("CAISHEN_PASSPHRASE", pass)
            .env("CAISHEN_TOKEN", tok)
            .env_remove("CAISHEN_PASSPHRASE_FILE")
            .env_remove("CAISHEN_TOKEN_FILE")
            .spawn()
            .expect("spawn caishen host (env)"),
    );

    wait_until_healthy(&rt, &client, port2, &mut child2, "env secrets");
    // Verify via authenticated status that env vars were cleared inside the process.
    let status2 = rt
        .block_on(
            client
                .get(format!("http://127.0.0.1:{port2}/api/v1/status"))
                .header("Authorization", format!("Bearer {tok}"))
                .send(),
        )
        .unwrap();
    let body2: serde_json::Value = rt.block_on(status2.json()).unwrap();
    assert_eq!(body2["env_secrets_cleared"].as_bool(), Some(true));
    child2.stop();

    // Case 3: migration failure exits nonzero BEFORE listening!
    let bad_mig_dir = tmp.path().join("qa-verify-bad-migrate");
    let port3 = free_loopback_port();
    let status3 = Command::new(caishen_bin())
        .args([
            "host",
            "--book-dir",
            bad_mig_dir.to_str().unwrap(),
            "--bind",
            &format!("127.0.0.1:{port3}"),
        ])
        .env("CAISHEN_PASSPHRASE", pass)
        .env("CAISHEN_TOKEN", tok)
        .env("CAISHEN_TEST_FAIL_MIGRATE", "1")
        .status()
        .unwrap();
    assert!(!status3.success(), "migration error must exit nonzero before listen");
    // Port3 must NOT be listening.
    assert!(TcpListener::bind((Ipv4Addr::LOCALHOST, port3)).is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_save_balance_merges_snapshot_conflicts_same_row_replays_idempotency_and_hosted_backup()
{
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-concurrent-host");
    let backup_dir = tmp.path().join("qa-verify-host-backups");
    fs::create_dir_all(&backup_dir).unwrap();
    let pass = "qa-verify-concurrent-pass-1234";
    let tok = "qa-verify-concurrent-tok-5678";
    let today = Date::from_ymd(2026, 4, 1);

    let cfg = HostConfig {
        book_dir: book_dir.clone(),
        backup_dir: Some(backup_dir.clone()),
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let handle: HostServerHandle = run_host_for_test(cfg, pass, tok, Some(today))
        .await
        .expect("start host");
    assert_eq!(handle.addr().ip(), IpAddr::V4(Ipv4Addr::LOCALHOST));

    // Seed 1 person + 2 accounts on the hosted book.
    let (acc1_id, acc1_v1, acc2_id, acc2_v1) = {
        let mut book = handle.book().write().unwrap();
        let p = book
            .create_person(NewPerson {
                legal_name: "QA Verify Host Owner".into(),
                preferred_name: "qa-verify-host".into(),
                kind: "adult".into(),
                color: None,
                relationship: None,
            })
            .unwrap();
        let a1 = book
            .create_account(NewAccount {
                name: "qa-verify-acc-1".into(),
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
                last4: None,
                business: Some(false),
            })
            .unwrap();
        let a2 = book
            .create_account(NewAccount {
                name: "qa-verify-acc-2".into(),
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
                last4: None,
                business: Some(false),
            })
            .unwrap();
        (a1.id, a1.version, a2.id, a2.version)
    };

    let base = format!("http://{}", handle.addr());
    let client = reqwest::Client::new();

    // 1. Schema version mismatch header MUST refuse edits with upgrade_side!
    let bad_ver_resp = client
        .post(format!("{base}/api/v1/commands/save_balance"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", (SCHEMA_VERSION - 1).to_string())
        .json(&SaveBalance {
            account_id: acc1_id,
            expected_version: acc1_v1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(100_000),
                as_of: today,
            },
        })
        .send()
        .await
        .unwrap();
    assert_eq!(bad_ver_resp.status().as_u16(), 409);
    let mismatch: serde_json::Value = bad_ver_resp.json().await.unwrap();
    assert_eq!(mismatch["code"].as_str(), Some("schema_mismatch"));
    assert_eq!(mismatch["upgrade_side"].as_str(), Some("client"));

    // 2. Concurrent save_balance of TWO DIFFERENT accounts:
    //    Hold Save A (acc1 = 100_000) inside the transaction before commit,
    //    run Save B (acc2 = 250_000) to completion, then release Save A.
    //    The final snapshot for `today` MUST include BOTH (total = 350_000)!
    let (save_a_entered_tx, save_a_entered_rx) = mpsc::channel::<()>();
    let (save_a_release_tx, save_a_release_rx) = mpsc::channel::<()>();
    let release_holder = Arc::new(Mutex::new(Some(save_a_release_rx)));
    {
        let book = handle.book().read().unwrap();
        book.set_in_flight_write_hook(Some(Arc::new(move || {
            let _ = save_a_entered_tx.send(());
            if let Some(rx) = release_holder.lock().unwrap().take() {
                let _ = rx.recv();
            }
        })));
    }

    let idem_a = Uuid::new_v4();
    let client_a = client.clone();
    let url_save = format!("{base}/api/v1/commands/save_balance");
    let tok_s = tok.to_string();
    let task_a = tokio::spawn(async move {
        client_a
            .post(&url_save)
            .header("Authorization", format!("Bearer {tok_s}"))
            .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
            .json(&SaveBalance {
                account_id: acc1_id,
                expected_version: acc1_v1,
                idempotency_key: idem_a,
                edit: BalanceEdit::Set {
                    amount: Some(100_000),
                    as_of: today,
                },
            })
            .send()
            .await
            .unwrap()
            .json::<SaveOutcome>()
            .await
            .unwrap()
    });

    // Wait until Save A is paused inside its Kit transaction before commit.
    save_a_entered_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("Save A paused in-flight");
    // Clear hook so Save B completes without pausing.
    {
        let book = handle.book().read().unwrap();
        book.set_in_flight_write_hook(None);
    }

    // Run Save B (acc2 = 250_000) to completion while Save A is held!
    let outcome_b: SaveOutcome = client
        .post(format!("{base}/api/v1/commands/save_balance"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&SaveBalance {
            account_id: acc2_id,
            expected_version: acc2_v1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(250_000),
                as_of: today,
            },
        })
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(matches!(outcome_b, SaveOutcome::Applied(_)));

    // Release Save A to finish committing (recomputing today's snapshot with BOTH accounts!).
    save_a_release_tx.send(()).unwrap();
    let outcome_a = task_a.await.unwrap();
    assert!(matches!(outcome_a, SaveOutcome::Applied(_)));

    // Verify today's snapshot includes BOTH acc1 (100_000) and acc2 (250_000) = 350_000!
    {
        let book = handle.book().read().unwrap();
        let snaps = book.list_snapshots().unwrap();
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].total_minor, 350_000);
    }

    // 3. Idempotency replay on idem_a returns SaveOutcome::Replay without appending a second observation!
    let replay_a: SaveOutcome = client
        .post(format!("{base}/api/v1/commands/save_balance"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&SaveBalance {
            account_id: acc1_id,
            expected_version: acc1_v1,
            idempotency_key: idem_a,
            edit: BalanceEdit::Set {
                amount: Some(100_000),
                as_of: today,
            },
        })
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(matches!(replay_a, SaveOutcome::Replay(_)));

    // 4. Stale expected_version on the SAME row returns SaveOutcome::Conflict { current_version }!
    let conflict_resp: SaveOutcome = client
        .post(format!("{base}/api/v1/commands/save_balance"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&SaveBalance {
            account_id: acc1_id,
            expected_version: acc1_v1, // stale!
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(999_000),
                as_of: today,
            },
        })
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        conflict_resp,
        SaveOutcome::Conflict {
            current_version: acc1_v1 + 1
        }
    );

    // 5. Hosted backup: MUST reject client-supplied destination path!
    let bad_backup = client
        .post(format!("{base}/api/v1/commands/backup"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({ "dest_path": "/tmp/evil" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_backup.status().as_u16(), 400);

    // Hosted backup with empty body: pause mid-copy, verify new save + compaction WAIT until copy ends!
    let (copy_entered_tx, copy_entered_rx) = mpsc::channel::<()>();
    let (copy_release_tx, copy_release_rx) = mpsc::channel::<()>();
    let copy_rel_holder = Arc::new(Mutex::new(Some(copy_release_rx)));
    {
        let book = handle.book().read().unwrap();
        book.set_backup_copy_hook(Some(Arc::new(move || {
            let _ = copy_entered_tx.send(());
            if let Some(rx) = copy_rel_holder.lock().unwrap().take() {
                let _ = rx.recv();
            }
        })));
    }

    let client_bk = client.clone();
    let url_bk = format!("{base}/api/v1/commands/backup");
    let tok_bk = tok.to_string();
    let backup_task = tokio::spawn(async move {
        client_bk
            .post(&url_bk)
            .header("Authorization", format!("Bearer {tok_bk}"))
            .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
            .json(&serde_json::json!({}))
            .send()
            .await
            .unwrap()
            .json::<serde_json::Value>()
            .await
            .unwrap()
    });

    copy_entered_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("hosted backup paused inside copy");

    // Start a write AND a compaction during the copy -> BOTH must wait!
    let (write_done_tx, write_done_rx) = mpsc::channel::<()>();
    let client_w = client.clone();
    let url_w = format!("{base}/api/v1/commands/save_balance");
    let tok_w = tok.to_string();
    let write_task = tokio::spawn(async move {
        let res = client_w
            .post(&url_w)
            .header("Authorization", format!("Bearer {tok_w}"))
            .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
            .json(&SaveBalance {
                account_id: acc1_id,
                expected_version: acc1_v1 + 1,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(500_000),
                    as_of: today,
                },
            })
            .send()
            .await
            .unwrap()
            .json::<SaveOutcome>()
            .await
            .unwrap();
        let _ = write_done_tx.send(());
        res
    });

    let (compact_done_tx, compact_done_rx) = mpsc::channel::<()>();
    let client_c = client.clone();
    let url_c = format!("{base}/api/v1/commands/compact");
    let tok_c = tok.to_string();
    let compact_task = tokio::spawn(async move {
        let resp = client_c
            .post(&url_c)
            .header("Authorization", format!("Bearer {tok_c}"))
            .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
            .send()
            .await
            .unwrap();
        let status = resp.status().as_u16();
        let _ = compact_done_tx.send(());
        status
    });

    assert!(
        write_done_rx
            .recv_timeout(Duration::from_millis(200))
            .is_err(),
        "write during hosted backup must wait"
    );
    assert!(
        compact_done_rx
            .recv_timeout(Duration::from_millis(200))
            .is_err(),
        "compaction during hosted backup must wait"
    );

    // Release backup copy -> backup finishes, then write & compaction unblock!
    copy_release_tx.send(()).unwrap();
    let bk_json = backup_task.await.unwrap();
    let dest_str = bk_json["dest_path"].as_str().expect("dest_path returned");
    let dest_path = std::path::PathBuf::from(dest_str);
    assert!(dest_path.starts_with(&backup_dir));

    write_done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("write unblocked after backup");
    compact_done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("compaction unblocked after backup");
    assert!(matches!(write_task.await.unwrap(), SaveOutcome::Applied(_)));
    assert_eq!(compact_task.await.unwrap(), 200);

    // Verify backup copy has zero passphrase files and opens with the same passphrase showing pre-500_000 state (100_000)!
    let mut files = Vec::new();
    collect_all_files(&backup_dir, &mut files);
    assert!(!files.is_empty());
    for file in &files {
        let bytes = fs::read(file).unwrap();
        assert!(!bytes.windows(pass.len()).any(|w| w == pass.as_bytes()));
    }
    let reopened = Book::open(&dest_path, pass).expect("open hosted backup");
    let rows = reopened.list_accounts(RegisterFilter::default()).unwrap();
    let a1 = rows.iter().find(|r| r.id == acc1_id).unwrap();
    assert_eq!(a1.balance_minor, Some(100_000));
    reopened.close().unwrap();

    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn host_hardening_regression_suite_undo_tokens_headers_auth_limits_scale_symlink_and_csv() {
    let tmp = tempfile::tempdir().unwrap();
    // L11: Book directory name with leading/trailing spaces tests exact untrimmed confirmation.
    let book_dir = tmp.path().join(" spaced host book ");
    let backup_dir = tmp.path().join("host-backups");
    fs::create_dir_all(&backup_dir).unwrap();
    let pass = "qa-verify-harden-pass-1234";
    let tok = "qa-verify-harden-tok-5678";
    let today = Date::from_ymd(2026, 4, 25);

    // L4: CLI secret flag rejection must NEVER echo the secret value to stderr!
    let cli_out = Command::new(caishen_bin())
        .args([
            "host",
            "--book-dir",
            book_dir.to_str().unwrap(),
            "--token=TOP_SECRET_SHOULD_NOT_ECHO_123",
        ])
        .output()
        .unwrap();
    assert!(!cli_out.status.success());
    let stderr = String::from_utf8_lossy(&cli_out.stderr);
    assert!(
        !stderr.contains("TOP_SECRET_SHOULD_NOT_ECHO_123"),
        "stderr leaked --token value: {stderr}"
    );
    assert!(stderr.contains("--token"));

    let cli_pass_out = Command::new(caishen_bin())
        .args([
            "host",
            "--book-dir",
            book_dir.to_str().unwrap(),
            "--passphrase=TOP_SECRET_PASS_456",
        ])
        .output()
        .unwrap();
    assert!(!cli_pass_out.status.success());
    let stderr_p = String::from_utf8_lossy(&cli_pass_out.stderr);
    assert!(!stderr_p.contains("TOP_SECRET_PASS_456"));
    assert!(stderr_p.contains("--passphrase"));

    // L4: SecretSource Debug redacts secrets.
    let src_dbg = format!(
        "{:?}",
        SecretSource::ProcessEnvWithVars(
            Some("secret-pass-xyz".to_string()),
            Some("secret-tok-xyz".to_string()),
        )
    );
    assert!(!src_dbg.contains("secret-pass-xyz"));
    assert!(!src_dbg.contains("secret-tok-xyz"));

    let cfg = HostConfig {
        book_dir: book_dir.clone(),
        backup_dir: Some(backup_dir.clone()),
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let handle = run_host_for_test(cfg, pass, tok, Some(today))
        .await
        .expect("start host");

    let (acc1_id, acc1_v1, acc2_id) = {
        let mut book = handle.book().write().unwrap();
        let p = book
            .create_person(NewPerson {
                legal_name: "Hardening Owner".into(),
                preferred_name: "Owner".into(),
                kind: "adult".into(),
                color: None,
                relationship: None,
            })
            .unwrap();
        let a1 = book
            .create_account(NewAccount {
                name: "Primary Checking".into(),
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
                secret_note: Some("pin-9876".into()),
                last4: None,
                business: Some(false),
            })
            .unwrap();
        let a2 = book
            .create_account(NewAccount {
                name: "Secondary Savings".into(),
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
                last4: None,
                business: Some(false),
            })
            .unwrap();
        (a1.id, a1.version, a2.id)
    };

    let base = format!("http://{}", handle.addr());
    let client = reqwest::Client::new();

    // M11: Missing, blank, or malformed X-Caishen-Schema-Version MUST fail closed on ALL mutating routes!
    for bad_header in [None, Some(""), Some("   "), Some("not-an-int")] {
        let mut req = client
            .post(format!("{base}/api/v1/commands/compact"))
            .header("Authorization", format!("Bearer {tok}"));
        if let Some(val) = bad_header {
            req = req.header("X-Caishen-Schema-Version", val);
        }
        let resp = req.send().await.unwrap();
        assert_eq!(
            resp.status().as_u16(),
            400,
            "compact with header {:?} must be rejected with 400",
            bad_header
        );

        let mut rpc_req = client
            .post(format!("{base}/api/v1/rpc/set_include_entities"))
            .header("Authorization", format!("Bearer {tok}"))
            .json(&serde_json::json!({ "include": true }));
        if let Some(val) = bad_header {
            rpc_req = rpc_req.header("X-Caishen-Schema-Version", val);
        }
        let rpc_resp = rpc_req.send().await.unwrap();
        assert_eq!(
            rpc_resp.status().as_u16(),
            400,
            "mutating RPC with header {:?} must be rejected with 400",
            bad_header
        );
    }

    // M13 + M17: Unauthenticated request with a huge Content-Length receives 401 IMMEDIATELY
    // after headers, BEFORE sending a single body byte (proving auth runs before body buffering)!
    {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut raw = tokio::net::TcpStream::connect(handle.addr()).await.unwrap();
        let req_headers = format!(
            "POST /api/v1/rpc/add_attachment HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Caishen-Schema-Version: {SCHEMA_VERSION}\r\nContent-Type: application/json\r\nContent-Length: 5242880\r\n\r\n"
        );
        raw.write_all(req_headers.as_bytes()).await.unwrap();
        let mut resp_buf = [0u8; 512];
        let n = tokio::time::timeout(Duration::from_secs(3), raw.read(&mut resp_buf))
            .await
            .expect("host must reply 401 immediately without waiting for unauthenticated body")
            .unwrap();
        let resp_str = String::from_utf8_lossy(&resp_buf[..n]);
        assert!(
            resp_str.starts_with("HTTP/1.1 401"),
            "expected immediate 401 before body read, got: {resp_str}"
        );
    }

    // Tight limit on save_balance rejects oversized authenticated body (> 64 KiB) with 413!
    let oversized_save = client
        .post(format!("{base}/api/v1/commands/save_balance"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .header("Content-Type", "application/json")
        .body(vec![b' '; 80 * 1024])
        .send()
        .await;
    match oversized_save {
        Ok(resp) => assert_eq!(resp.status().as_u16(), 413),
        Err(err) => {
            // Early rejection closing the connection before body write finishes is also valid,
            // verify explicit 413 via raw headers with Content-Length > 64 KiB.
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let _ = err;
            let mut raw = tokio::net::TcpStream::connect(handle.addr()).await.unwrap();
            let req_headers = format!(
                "POST /api/v1/commands/save_balance HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {tok}\r\nX-Caishen-Schema-Version: {SCHEMA_VERSION}\r\nContent-Type: application/json\r\nContent-Length: 102400\r\n\r\n"
            );
            raw.write_all(req_headers.as_bytes()).await.unwrap();
            let mut resp_buf = [0u8; 512];
            let n = tokio::time::timeout(Duration::from_secs(3), raw.read(&mut resp_buf))
                .await
                .unwrap()
                .unwrap();
            let resp_str = String::from_utf8_lossy(&resp_buf[..n]);
            assert!(
                resp_str.starts_with("HTTP/1.1 413"),
                "expected 413 for oversized save_balance, got: {resp_str}"
            );
        }
    }

    // M17: Authenticated 4 MiB binary attachment (~5.33 MiB base64 JSON) succeeds on /api/v1/rpc/add_attachment!
    let raw_4mib = vec![0x5Au8; 4 * 1024 * 1024];
    let b64_4mib = caishen_core::encode_base64(&raw_4mib);
    let att_resp = client
        .post(format!("{base}/api/v1/rpc/add_attachment"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({
            "record_table": "account",
            "record_id": acc1_id,
            "filename": "statement-4mib.bin",
            "mime_type": "application/octet-stream",
            "bytes_base64": b64_4mib,
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(att_resp.status().as_u16(), 200);
    let att_meta: serde_json::Value = att_resp.json().await.unwrap();
    assert_eq!(att_meta["byte_len"].as_i64(), Some(4 * 1024 * 1024));

    // H3: save_balance issues an opaque X-Caishen-Undo-Token; forged SessionEdit & forged tokens are rejected!
    let save_resp = client
        .post(format!("{base}/api/v1/commands/save_balance"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&SaveBalance {
            account_id: acc1_id,
            expected_version: acc1_v1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(123_456),
                as_of: today,
            },
        })
        .send()
        .await
        .unwrap();
    assert_eq!(save_resp.status().as_u16(), 200);
    let undo_token = save_resp
        .headers()
        .get("x-caishen-undo-token")
        .expect("server must issue X-Caishen-Undo-Token")
        .to_str()
        .unwrap()
        .to_string();
    let save_outcome: SaveOutcome = save_resp.json().await.unwrap();
    let obs_id = match save_outcome {
        SaveOutcome::Applied(obs) => obs.id,
        other => panic!("expected Applied, got {other:?}"),
    };

    // Attempt forged SessionEdit trying to delete acc1's observation via acc2 -> REJECTED 400!
    let forged_edit_resp = client
        .post(format!("{base}/api/v1/rpc/undo_edit"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({
            "account_id": acc2_id,
            "previous_version": 1,
            "written_version": 1,
            "previous_last_checked": null,
            "inserted_observation_id": obs_id,
            "edit_as_of": today.to_string(),
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(forged_edit_resp.status().as_u16(), 400);

    // Attempt unknown forged UUID undo_token -> REJECTED 400 invalid_undo_token!
    let forged_tok_resp = client
        .post(format!("{base}/api/v1/rpc/undo_edit"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({ "undo_token": Uuid::new_v4() }))
        .send()
        .await
        .unwrap();
    assert_eq!(forged_tok_resp.status().as_u16(), 400);
    let forged_tok_body: serde_json::Value = forged_tok_resp.json().await.unwrap();
    assert_eq!(forged_tok_body["code"].as_str(), Some("invalid_undo_token"));

    // Valid server-issued undo_token succeeds and undoes acc1's edit!
    let valid_undo_resp = client
        .post(format!("{base}/api/v1/rpc/undo_edit"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({ "undo_token": undo_token }))
        .send()
        .await
        .unwrap();
    assert_eq!(valid_undo_resp.status().as_u16(), 200);
    let undone_body: serde_json::Value = valid_undo_resp.json().await.unwrap();
    assert!(undone_body.get("Undone").is_some());

    // Reusing the already-consumed undo_token fails with 400 invalid_undo_token!
    let reuse_resp = client
        .post(format!("{base}/api/v1/rpc/undo_edit"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({ "undo_token": undo_token }))
        .send()
        .await
        .unwrap();
    assert_eq!(reuse_resp.status().as_u16(), 400);

    // M16: Huge scale in parse_money_input is rejected immediately (no 4B-iteration CPU DoS)!
    for bad_scale in [19i64, -1, 4_000_000_000] {
        let resp = client
            .post(format!("{base}/api/v1/rpc/parse_money_input"))
            .header("Authorization", format!("Bearer {tok}"))
            .json(&serde_json::json!({ "input": "0", "scale": bad_scale }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status().as_u16(), 400);
        let body: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(body["code"].as_str(), Some("invalid_constraint"));
    }

    // L7: Narrowing integer overflow on year/month/tax_year/scale rejected with 400 invalid_constraint!
    let bad_budget = client
        .post(format!("{base}/api/v1/rpc/get_budget_view"))
        .header("Authorization", format!("Bearer {tok}"))
        .json(&serde_json::json!({ "year": i64::MAX, "month": 300 }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_budget.status().as_u16(), 400);

    let bad_contrib = client
        .post(format!("{base}/api/v1/rpc/contributions_overview"))
        .header("Authorization", format!("Bearer {tok}"))
        .json(&serde_json::json!({ "tax_year": i64::MAX }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_contrib.status().as_u16(), 400);

    // L11: export_csv with include_secrets matches exact untrimmed book directory name!
    let trimmed_fail = client
        .post(format!("{base}/api/v1/rpc/export_csv"))
        .header("Authorization", format!("Bearer {tok}"))
        .json(&serde_json::json!({
            "register": "account",
            "include_secrets": true,
            "plaintext_confirmed": true,
            "typed_book_name": "spaced host book",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(trimmed_fail.status().as_u16(), 400);

    let exact_ok = client
        .post(format!("{base}/api/v1/rpc/export_csv"))
        .header("Authorization", format!("Bearer {tok}"))
        .json(&serde_json::json!({
            "register": "account",
            "include_secrets": true,
            "plaintext_confirmed": true,
            "typed_book_name": " spaced host book ",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(exact_ok.status().as_u16(), 200);
    let csv_body: serde_json::Value = exact_ok.json().await.unwrap();
    assert!(csv_body["csv"].as_str().unwrap().contains("pin-9876"));

    handle.shutdown().await;

    // L6: Symlinked backup_root MUST be rejected closed!
    #[cfg(unix)]
    {
        let real_dir = tmp.path().join("real-backups");
        let symlink_backup_dir = tmp.path().join("symlink-backups");
        fs::create_dir_all(&real_dir).unwrap();
        std::os::unix::fs::symlink(&real_dir, &symlink_backup_dir).unwrap();

        let sym_cfg = HostConfig {
            book_dir: tmp.path().join("sym-book"),
            backup_dir: Some(symlink_backup_dir),
            bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
            time_zone: "UTC".to_string(),
            fail_migrate_for_test: false,
        };
        let sym_handle = run_host_for_test(sym_cfg, pass, tok, Some(today))
            .await
            .expect("start sym host");
        let sym_base = format!("http://{}", sym_handle.addr());
        let resp = client
            .post(format!("{sym_base}/api/v1/commands/backup"))
            .header("Authorization", format!("Bearer {tok}"))
            .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status().as_u16(), 400);
        let body: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(body["code"].as_str(), Some("invalid_backup_root"));
        sym_handle.shutdown().await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn http_mcp_endpoint_enforces_bearer_auth_sessions_tools_resources_and_delete() {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("mcp-http-book");
    let backup_dir = tmp.path().join("mcp-http-backups");
    fs::create_dir_all(&backup_dir).unwrap();
    let pass = "mcp-http-passphrase-1234";
    let tok = "mcp-http-bearer-token-5678";
    let today = Date::from_ymd(2026, 7, 1);

    let cfg = HostConfig {
        book_dir,
        backup_dir: Some(backup_dir),
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let handle = run_host_for_test(cfg, pass, tok, Some(today))
        .await
        .expect("start host for MCP HTTP test");
    let base = format!("http://{}", handle.addr());
    let mcp_url = format!("{base}/mcp");
    let client = reqwest::Client::new();

    // 1. Unauthenticated POST/GET/DELETE /mcp MUST fail with 401!
    let unauth_post = client
        .post(&mcp_url)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "protocolVersion": "2025-03-26" }
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_post.status().as_u16(), 401);

    let unauth_get = client.get(&mcp_url).send().await.unwrap();
    assert_eq!(unauth_get.status().as_u16(), 401);

    let unauth_del = client.delete(&mcp_url).send().await.unwrap();
    assert_eq!(unauth_del.status().as_u16(), 401);

    // 2. Authenticated initialize returns 200 OK + Mcp-Session-Id + security headers.
    let init_resp = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "protocolVersion": "2025-03-26" }
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(init_resp.status().as_u16(), 200);
    assert_eq!(
        init_resp
            .headers()
            .get("cache-control")
            .and_then(|v| v.to_str().ok()),
        Some("no-store")
    );
    let session_id = init_resp
        .headers()
        .get(caishen_host::HEADER_MCP_SESSION_ID)
        .and_then(|v| v.to_str().ok())
        .expect("Mcp-Session-Id header")
        .to_string();
    let init_body: serde_json::Value = init_resp.json().await.unwrap();
    assert_eq!(
        init_body["result"]["protocolVersion"].as_str(),
        Some("2025-03-26")
    );
    assert_eq!(
        init_body["result"]["serverInfo"]["name"].as_str(),
        Some("caishen")
    );

    // 3. Notification returns 202 Accepted.
    let notif_resp = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(notif_resp.status().as_u16(), 202);

    // 4. tools/list returns consolidated CaiShen tools under safe-by-default scopes (37 tools; reveal_secret hidden until ledger:secrets opted in!).
    let list_resp = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(list_resp.status().as_u16(), 200);
    let list_body: serde_json::Value = list_resp.json().await.unwrap();
    assert_eq!(
        list_body["result"]["tools"].as_array().unwrap().len(),
        caishen_mcp::CORE_TOOL_COUNT - 1
    );

    // 5. Create person, create account, set balance, query balance over HTTP /mcp.
    let person_resp: serde_json::Value = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "manage_people",
                "arguments": {
                    "action": "create",
                    "legal_name": "Bob Tanaka",
                    "preferred_name": "Bob",
                    "kind": "adult"
                }
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let person_id = person_resp["result"]["structuredContent"]["id"]
        .as_i64()
        .unwrap_or_else(|| panic!("manage_people create failed: {person_resp}"));

    let acct_resp: serde_json::Value = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "manage_accounts",
                "arguments": {
                    "action": "create",
                    "name": "Household Savings",
                    "kind": "savings",
                    "primary_owner_id": person_id,
                    "additional_owner_ids": [],
                    "currency": "USD"
                }
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let account_id = acct_resp["result"]["structuredContent"]["id"]
        .as_i64()
        .unwrap_or_else(|| panic!("manage_accounts create failed: {acct_resp}"));

    let save_resp: serde_json::Value = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "set_account_balance",
                "arguments": {
                    "account_id": account_id,
                    "amount_input": "$2,500.75"
                }
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(save_resp["result"]["isError"].as_bool(), Some(false));
    assert_eq!(
        save_resp["result"]["structuredContent"]["row"]["balance_minor"].as_i64(),
        Some(250_075)
    );

    // Query with Accept: text/event-stream returns SSE-framed JSON-RPC response!
    let sse_resp = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .header("Accept", "text/event-stream")
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {
                "name": "get_account_balance",
                "arguments": { "name": "savings" }
            }
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(sse_resp.status().as_u16(), 200);
    assert!(sse_resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|ct| ct.contains("text/event-stream")));
    let sse_text = sse_resp.text().await.unwrap();
    let data_line = sse_text
        .lines()
        .find_map(|l| l.strip_prefix("data: "))
        .expect("SSE data line");
    let bal_json: serde_json::Value = serde_json::from_str(data_line).unwrap();
    assert_eq!(
        bal_json["result"]["structuredContent"]["accounts"][0]["balance_minor"].as_i64(),
        Some(250_075)
    );

    // Hosted MCP MUST reject local filesystem paths in manage_import!
    let local_path_err: serde_json::Value = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {
                "name": "manage_import",
                "arguments": { "action": "preview", "path": "/etc/passwd" }
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(local_path_err["result"]["isError"].as_bool(), Some(true));
    assert_eq!(
        local_path_err["result"]["structuredContent"]["error"]["code"].as_str(),
        Some("local_path_forbidden")
    );

    // 6. DELETE /mcp terminates the session; subsequent calls with that session ID return 404.
    let del_resp = client
        .delete(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .send()
        .await
        .unwrap();
    assert_eq!(del_resp.status().as_u16(), 204);

    let after_del = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(caishen_host::HEADER_MCP_SESSION_ID, &session_id)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 8,
            "method": "ping",
            "params": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(after_del.status().as_u16(), 404);

    handle.shutdown().await;
}

#[test]
fn caishen_mcp_local_stdio_subcommand_serves_jsonrpc_and_rejects_cli_secrets() {
    use std::io::Write;
    use std::process::Stdio;

    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("mcp-stdio-book");
    let pass_file = tmp.path().join("pass.txt");
    fs::write(&pass_file, "mcp-stdio-passphrase-1234\n").unwrap();

    // Forbidden secret flags rejected nonzero before creating catalog.
    for flag in ["--passphrase", "--token"] {
        let status = Command::new(caishen_bin())
            .args([
                "mcp",
                "--book",
                book_dir.to_str().unwrap(),
                flag,
                "secret-in-argv",
            ])
            .status()
            .unwrap();
        assert!(!status.success(), "{flag} must be rejected on caishen mcp");
    }
    assert!(has_no_catalog(&book_dir));

    // Spawn `caishen mcp --book <dir>` with CAISHEN_PASSPHRASE_FILE and drive stdio JSON-RPC.
    let mut child = Command::new(caishen_bin())
        .args(["mcp", "--book", book_dir.to_str().unwrap()])
        .env_remove("CAISHEN_PASSPHRASE")
        .env_remove("CAISHEN_TOKEN")
        .env_remove("CAISHEN_TOKEN_FILE")
        .env("CAISHEN_PASSPHRASE_FILE", &pass_file)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn caishen mcp --book");

    {
        let stdin = child.stdin.as_mut().expect("child stdin");
        writeln!(
            stdin,
            "{}",
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2025-03-26" }
            })
        )
        .unwrap();
        writeln!(
            stdin,
            "{}",
            serde_json::json!({
                "jsonrpc": "2.0",
                "method": "notifications/initialized"
            })
        )
        .unwrap();
        writeln!(
            stdin,
            "{}",
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": "manage_book", "arguments": { "action": "status" } }
            })
        )
        .unwrap();
    }

    let output = child.wait_with_output().expect("wait caishen mcp");
    assert!(
        output.status.success(),
        "caishen mcp exited nonzero; stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).unwrap();
    let lines: Vec<&str> = stdout.lines().collect();
    assert_eq!(lines.len(), 2, "expected 2 stdout JSON-RPC lines:\n{stdout}");

    let r1: serde_json::Value = serde_json::from_str(lines[0]).unwrap();
    assert_eq!(r1["result"]["serverInfo"]["name"].as_str(), Some("caishen"));
    let r2: serde_json::Value = serde_json::from_str(lines[1]).unwrap();
    assert_eq!(r2["result"]["isError"].as_bool(), Some(false));
    assert_eq!(
        r2["result"]["structuredContent"]["about_info"]["product_name"].as_str(),
        Some("CaiShen")
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn host_rpc_as_of_footer_default_include_entities_and_chained_custom_column_undo() {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("host-math-parity");
    let pass = "host-math-parity-pass-1234";
    let tok = "host-math-parity-tok-5678";
    let past = Date::from_ymd(2026, 4, 1);
    let today = Date::from_ymd(2026, 4, 25);

    let cfg = HostConfig {
        book_dir,
        backup_dir: None,
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    };
    let handle = run_host_for_test(cfg, pass, tok, Some(today))
        .await
        .expect("start host");

    let (personal_id, cc_def_id) = {
        let mut book = handle.book().write().unwrap();
        let adult = book
            .create_person(NewPerson {
                legal_name: "Alice".into(),
                preferred_name: "Alice".into(),
                kind: "adult".into(),
                color: None,
                relationship: None,
            })
            .unwrap();
        let llc = book
            .create_person(NewPerson {
                legal_name: "Acme LLC".into(),
                preferred_name: "Acme".into(),
                kind: "entity".into(),
                color: None,
                relationship: None,
            })
            .unwrap();
        let personal = book
            .create_account(NewAccount {
                name: "Personal Checking".into(),
                kind: "checking".into(),
                subtype: None,
                primary_owner_id: adult.id,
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
                last4: None,
                business: Some(false),
            })
            .unwrap();
        let biz = book
            .create_account(NewAccount {
                name: "Biz Checking".into(),
                kind: "checking".into(),
                subtype: None,
                primary_owner_id: llc.id,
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
                last4: None,
                business: Some(true),
            })
            .unwrap();
        // Set opened_on to 2026-01-01 so both accounts are open on `past` (2026-04-01).
        book.run_txn(|tx| {
            for id in [personal.id, biz.id] {
                let mut patch = serde_json::Map::new();
                patch.insert("opened_on".to_string(), serde_json::Value::from("2026-01-01"));
                tx.update("account", &serde_json::Value::from(id), patch)?;
            }
            Ok(())
        })
        .unwrap();

        // Past balance = 10_000 (personal), Today balance = 50_000 (personal) + 40_000 (biz).
        book.save_balance(SaveBalance {
            account_id: personal.id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(10_000),
                as_of: past,
            },
        })
        .unwrap();
        book.save_balance(SaveBalance {
            account_id: personal.id,
            expected_version: 2,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(50_000),
                as_of: today,
            },
        })
        .unwrap();
        book.save_balance(SaveBalance {
            account_id: biz.id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(40_000),
                as_of: today,
            },
        })
        .unwrap();
        book.set_include_entities(false).unwrap();

        let def = book
            .create_custom_column_def(NewCustomColumnDef {
                register: "account".into(),
                name: "Tag".into(),
                col_type: "text".into(),
                sort_order: 0,
            })
            .unwrap();
        (personal.id, def.id)
    };

    let base = format!("http://{}", handle.addr());
    let client = reqwest::Client::new();

    // 1. `needs_review` and `needs_review_view` with explicit `as_of = past` must evaluate footer on `past` (10_000), not `today` (50_000).
    for method in ["needs_review", "needs_review_view"] {
        let resp = client
            .post(format!("{base}/api/v1/rpc/{method}"))
            .header("Authorization", format!("Bearer {tok}"))
            .json(&serde_json::json!({ "as_of": "2026-04-01" }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status().as_u16(), 200);
        let body: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(
            body["footer"]["visible_total_minor"].as_i64(),
            Some(10_000),
            "{method} footer must respect as_of=2026-04-01"
        );
    }

    // 2. `live_net_worth` with `include_entities` omitted must default to `book.settings().include_entities` (false -> 50_000, not 90_000).
    let nw_resp = client
        .post(format!("{base}/api/v1/rpc/live_net_worth"))
        .header("Authorization", format!("Bearer {tok}"))
        .json(&serde_json::json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(nw_resp.status().as_u16(), 200);
    let nw_body: serde_json::Value = nw_resp.json().await.unwrap();
    assert_eq!(nw_body["include_entities"].as_bool(), Some(false));
    assert_eq!(nw_body["total_minor"].as_i64(), Some(50_000));

    // 3. Chained hosted undo across `set_custom_column_value` -> `save_balance`:
    // Edit 1 (custom column): version 3 -> 4, returns undo_token_cc.
    let cc_resp = client
        .post(format!("{base}/api/v1/rpc/set_custom_column_value"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({
            "column_def_id": cc_def_id,
            "record_id": personal_id,
            "value_text": "priority",
            "expected_record_version": 3
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(cc_resp.status().as_u16(), 200);
    let undo_token_cc = cc_resp
        .headers()
        .get("x-caishen-undo-token")
        .expect("custom column undo token")
        .to_str()
        .unwrap()
        .to_string();

    // Edit 2 (balance): version 4 -> 5, returns undo_token_bal.
    let bal_resp = client
        .post(format!("{base}/api/v1/commands/save_balance"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&SaveBalance {
            account_id: personal_id,
            expected_version: 4,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(75_000),
                as_of: today,
            },
        })
        .send()
        .await
        .unwrap();
    assert_eq!(bal_resp.status().as_u16(), 200);
    let undo_token_bal = bal_resp
        .headers()
        .get("x-caishen-undo-token")
        .expect("balance undo token")
        .to_str()
        .unwrap()
        .to_string();

    // Undo Edit 2 (balance): version 5 -> 6, must rechain `undo_token_cc`!
    let undo_bal_resp = client
        .post(format!("{base}/api/v1/rpc/undo_edit"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({ "undo_token": undo_token_bal }))
        .send()
        .await
        .unwrap();
    assert_eq!(undo_bal_resp.status().as_u16(), 200);
    let undo_bal_body: serde_json::Value = undo_bal_resp.json().await.unwrap();
    assert_eq!(undo_bal_body["Undone"]["balance_minor"].as_i64(), Some(50_000));
    assert_eq!(undo_bal_body["Undone"]["version"].as_i64(), Some(6));

    // Undo Edit 1 (custom column): version 6 -> 7, must succeed (NOT VersionMismatch!) and clear cell.
    let undo_cc_resp = client
        .post(format!("{base}/api/v1/rpc/undo_edit"))
        .header("Authorization", format!("Bearer {tok}"))
        .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
        .json(&serde_json::json!({ "undo_token": undo_token_cc }))
        .send()
        .await
        .unwrap();
    assert_eq!(undo_cc_resp.status().as_u16(), 200);
    let undo_cc_body: serde_json::Value = undo_cc_resp.json().await.unwrap();
    assert_eq!(undo_cc_body["Undone"]["version"].as_i64(), Some(7));

    let vals = handle
        .book()
        .read()
        .unwrap()
        .list_custom_column_values("account", Some(personal_id))
        .unwrap();
    assert!(vals.is_empty(), "custom column value must be cleared by chained undo");

    handle.shutdown().await;
}
